// =============================================================================
// Folha e comissões — carga do mês (Prisma) e pagamento.
//   loadPayrollMonth → colaboradores da loja + salário (lançamentos das despesas
//                      fixas do colaborador), benefícios, adiantamentos e
//                      comissões do período, com o fechamento calculado
//                      (payroll-core.ts).
//   payEmployee      → baixa salário/benefícios/comissões numa conta e data,
//                      descontando os adiantamentos pagos no salário. A baixa
//                      de comissão passa por applyStatusSideEffects (comissão
//                      fica PAGO no sistema de comissões).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { periodError } from './period-lock'
import { commissionHoldReason } from './commission-release'
import { ensureFinanceSetup } from './setup'
import { getFolhaConfig } from '@/lib/commission/folha-config'
import { calcularPrevia, filtroDoAlvo } from '@/lib/commission/previa-service'
import { getTrimestralConfig } from '@/lib/commission/trimestral-service'
import { applyStatusSideEffects } from './entry-settlement'
import { syncTenantFinance } from './finance-sync'
import {
  COMMISSION_TYPE_LABEL, PAYROLL_CODES, classifyPayrollEntry, commissionPaid, computeEmployeeMonth, computePreviaMonth, discountedMonth,
  monthLabel, monthRange, planAdvanceDiscount, planNetPayment, shiftMonth, withDiscountTag, type EmployeeMonth, type PayrollKind, type PreviaFolha,
} from './payroll-core'

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d))
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export interface PayrollCategories { salaryId: string | null; benefitId: string | null; advanceId: string | null; proLaboreId: string | null }

const CODE_FALLBACK_NAME: Record<string, string> = {
  [PAYROLL_CODES.SALARIO]: 'salários', [PAYROLL_CODES.BENEFICIO]: 'benefícios',
  [PAYROLL_CODES.ADIANTAMENTO]: 'adiantamentos e vales', [PAYROLL_CODES.PRO_LABORE]: 'pró-labore',
}

/** Categorias da folha no plano da loja (por código; cai no nome se o código mudou). */
export async function payrollCategories(tenantId: string): Promise<PayrollCategories> {
  await ensureFinanceSetup(tenantId)
  const rows = await prisma.financialCategory.findMany({ where: { tenantId, kind: 'DESPESA' }, select: { id: true, code: true, name: true, active: true } })
  const find = (code: string) => rows.find((r) => r.code === code)?.id
    ?? rows.find((r) => r.name.trim().toLowerCase() === CODE_FALLBACK_NAME[code])?.id ?? null
  return {
    salaryId: find(PAYROLL_CODES.SALARIO), benefitId: find(PAYROLL_CODES.BENEFICIO),
    advanceId: find(PAYROLL_CODES.ADIANTAMENTO), proLaboreId: find(PAYROLL_CODES.PRO_LABORE),
  }
}

export interface PayrollEntryRow {
  id: string; kind: PayrollKind; description: string; amount: number; originalAmount: number | null
  status: string; date: string | null; paidDate: string | null; notes: string | null
  discountedMonth: string | null; accountId: string | null; recurrenceId: string | null; categoryId: string | null
}
/** dealId gravado no ruleDetails da comissão. */
function dealIdOf(details: unknown): string | null {
  const v = details && typeof details === 'object' ? (details as Record<string, unknown>).dealId : null
  return typeof v === 'string' && v ? v : null
}

export interface PayrollCommissionRow {
  id: string; ruleType: string; label: string; description: string; value: number; status: string
  entryId: string | null; entryStatus: string | null; paidAmount: number | null; paid: boolean; createdAt: string
  /** Negociação de origem (ruleDetails.dealId). */
  dealId?: string | null
}
export interface PayrollRecurrenceRow {
  id: string; description: string; amount: number; dayOfMonth: number; active: boolean
  categoryId: string | null; accountId: string | null; startDate: string; endDate: string | null; kind: PayrollKind
}
export interface PayrollEmployee {
  userId: string; name: string; email: string; role: string; status: string
  cargo: string | null; unit: string | null; cpf: string | null
  recurrences: PayrollRecurrenceRow[]
  entries: PayrollEntryRow[]
  commissions: PayrollCommissionRow[]
  /** Prévia configurada (Meu Extrato): a folha é o pagamento feito neste mês. */
  previa: PreviaFolha | null
  summary: EmployeeMonth
}

interface EmployeeRef {
  userId: string; name: string; email: string; role: string; status: string; cpf: string | null
  cargo: string | null; unit: string | null; sellerIds: string[]; managerIds: string[]
}

async function loadEmployeeRefs(tenantId: string, onlyUserId?: string, extraUserIds: string[] = []): Promise<EmployeeRef[]> {
  const where: Prisma.UserWhereInput = onlyUserId
    ? { tenantId, id: onlyUserId }
    : { tenantId, OR: [{ status: { in: ['ATIVO', 'SUSPENSO'] } }, ...(extraUserIds.length ? [{ id: { in: extraUserIds } }] : [])] }
  const users = await prisma.user.findMany({
    where,
    select: {
      id: true, name: true, email: true, role: true, status: true, cpf: true,
      position: { select: { name: true } }, unit: { select: { name: true } },
      seller: { select: { id: true, fullName: true, cargo: true, position: { select: { name: true } }, unit: { select: { name: true } } } },
      manager: { select: { id: true, fullName: true, position: { select: { name: true } }, unit: { select: { name: true } } } },
    },
    orderBy: { name: 'asc' },
  })
  return users.map((u) => ({
    userId: u.id, name: u.seller?.fullName || u.manager?.fullName || u.name, email: u.email, role: u.role, status: u.status, cpf: u.cpf,
    cargo: u.seller?.position?.name ?? u.manager?.position?.name ?? u.position?.name ?? u.seller?.cargo ?? null,
    unit: u.seller?.unit?.name ?? u.manager?.unit?.name ?? u.unit?.name ?? null,
    sellerIds: u.seller ? [u.seller.id] : [],
    managerIds: u.manager ? [u.manager.id] : [],
  }))
}

export interface PayrollMonth {
  month: string
  monthLabel: string
  categories: PayrollCategories
  employees: PayrollEmployee[]
  totals: { gross: number; deductions: number; net: number; salary: number; commissions: number; extras: number; advancesToDiscount: number }
}

export async function loadPayrollMonth(tenantId: string, month: string, onlyUserId?: string): Promise<PayrollMonth> {
  const categories = await payrollCategories(tenantId)
  const { start, end } = monthRange(month)
  const advanceCat = categories.advanceId

  // Lançamentos do colaborador: competência (ou vencimento) no mês; adiantamentos
  // pagos ainda não descontados de meses anteriores vêm junto (descontam agora).
  const or: Prisma.FinancialEntryWhereInput[] = [
    { competenceDate: { gte: start, lt: end } },
    { competenceDate: null, dueDate: { gte: start, lt: end } },
  ]
  if (advanceCat) {
    or.push({ categoryId: advanceCat, status: 'PAGO', dueDate: { lt: end }, OR: [{ notes: null }, { NOT: { notes: { contains: '[descontado:' } } }] })
    or.push({ categoryId: advanceCat, notes: { contains: `[descontado:${month}]` } })
  }
  const entryRows = await prisma.financialEntry.findMany({
    where: { tenantId, employeeUserId: onlyUserId ? onlyUserId : { not: null }, status: { not: 'CANCELADO' }, commissionCalculationId: null, OR: or },
    select: {
      id: true, employeeUserId: true, description: true, amount: true, chargedAmount: true, status: true, dueDate: true, competenceDate: true,
      paidDate: true, notes: true, accountId: true, recurrenceId: true, categoryId: true, category: { select: { code: true } },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  })

  const recRows = await prisma.financialRecurrence.findMany({
    where: { tenantId, type: 'DESPESA', employeeUserId: onlyUserId ? onlyUserId : { not: null } },
    select: { id: true, employeeUserId: true, description: true, amount: true, dayOfMonth: true, active: true, categoryId: true, accountId: true, startDate: true, endDate: true, category: { select: { code: true } } },
    orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
  })

  const extraIds = [...new Set([...entryRows.map((e) => e.employeeUserId!), ...recRows.filter((r) => r.active).map((r) => r.employeeUserId!)])]
  const refs = await loadEmployeeRefs(tenantId, onlyUserId, extraIds)

  // Comissões do período (gravadas por Seller.id ou, no gerente, Manager.id / User.id).
  const sellerToUser = new Map<string, string>()
  const managerToUser = new Map<string, string>()
  for (const r of refs) {
    r.sellerIds.forEach((s) => sellerToUser.set(s, r.userId))
    r.managerIds.forEach((m) => managerToUser.set(m, r.userId))
    managerToUser.set(r.userId, r.userId)
  }
  const comSelect = { id: true, sellerId: true, managerId: true, ruleType: true, description: true, commissionValue: true, status: true, createdAt: true, ruleDetails: true } as const
  const monthRows = refs.length
    ? await prisma.commissionCalculation.findMany({
        where: {
          tenantId, period: month, status: { not: 'CANCELADO' },
          OR: [{ sellerId: { in: [...sellerToUser.keys()] } }, { managerId: { in: [...managerToUser.keys()] } }],
        },
        select: comSelect,
        orderBy: { createdAt: 'asc' },
      })
    : []

  // Prévia configurada → mesma conta do Meu Extrato: comissões do mês ANTERIOR
  // (pagas neste mês), com DSR, impostos e descontos. Erro aqui derruba a carga
  // de propósito: melhor que mostrar (e pagar) o valor sem os descontos.
  const cfg = await getFolhaConfig(tenantId)
  const configured = refs.filter((r) => cfg.colaboradores[r.userId])
  const tcfg = configured.length ? await getTrimestralConfig(tenantId) : undefined
  const worked = shiftMonth(month, -1)
  const previaByUser = new Map<string, { previa: PreviaFolha; rows: typeof monthRows }>()
  for (const r of configured) {
    const alvo = { userId: r.userId, sellerId: r.sellerIds[0] ?? null, managerId: r.managerIds[0] ?? null, nome: r.name }
    const [{ previa }, rows] = await Promise.all([
      calcularPrevia(tenantId, alvo, worked, { cfg, tcfg }),
      prisma.commissionCalculation.findMany({ where: { tenantId, period: worked, status: { not: 'CANCELADO' }, OR: filtroDoAlvo(alvo) as never }, select: comSelect, orderBy: { createdAt: 'asc' } }),
    ])
    previaByUser.set(r.userId, { previa, rows })
  }
  const comRows = [...monthRows, ...[...previaByUser.values()].flatMap((p) => p.rows)]
  const comEntries = comRows.length
    ? await prisma.financialEntry.findMany({ where: { commissionCalculationId: { in: comRows.map((c) => c.id) } }, select: { id: true, commissionCalculationId: true, status: true, amount: true } })
    : []
  const entryByCom = new Map(comEntries.map((e) => [e.commissionCalculationId!, e]))

  const employees: PayrollEmployee[] = refs.map((r) => {
    const entries: PayrollEntryRow[] = entryRows.filter((e) => e.employeeUserId === r.userId).map((e) => ({
      id: e.id, kind: classifyPayrollEntry(e.category?.code), description: e.description, amount: num(e.amount),
      originalAmount: e.chargedAmount == null ? null : num(e.chargedAmount), status: e.status,
      date: iso(e.competenceDate ?? e.dueDate), paidDate: iso(e.paidDate), notes: e.notes,
      discountedMonth: discountedMonth(e.notes), accountId: e.accountId, recurrenceId: e.recurrenceId, categoryId: e.categoryId,
    }))
    const own = previaByUser.get(r.userId)
    const commissions: PayrollCommissionRow[] = (own?.rows ?? monthRows)
      .filter((c) => own || (c.sellerId && sellerToUser.get(c.sellerId) === r.userId) || (!(c.sellerId && sellerToUser.has(c.sellerId)) && c.managerId && managerToUser.get(c.managerId) === r.userId))
      .map((c) => {
        const fe = entryByCom.get(c.id)
        const row = { id: c.id, ruleType: c.ruleType, label: COMMISSION_TYPE_LABEL[c.ruleType] ?? c.ruleType, description: c.description, value: num(c.commissionValue), status: c.status, entryId: fe?.id ?? null, entryStatus: fe?.status ?? null, paidAmount: fe?.status === 'PAGO' ? num(fe.amount) : null, createdAt: c.createdAt.toISOString(), dealId: dealIdOf(c.ruleDetails) }
        return { ...row, paid: commissionPaid(row) }
      })
    const recurrences: PayrollRecurrenceRow[] = recRows.filter((x) => x.employeeUserId === r.userId).map((x) => ({
      id: x.id, description: x.description, amount: num(x.amount), dayOfMonth: x.dayOfMonth, active: x.active,
      categoryId: x.categoryId, accountId: x.accountId, startDate: x.startDate.toISOString(), endDate: iso(x.endDate),
      kind: classifyPayrollEntry(x.category?.code),
    }))
    const entriesIn = entries.map((e) => ({ ...e, grossAmount: e.kind === 'SALARIO' ? e.originalAmount : null }))
    const summary = own ? computePreviaMonth(month, entriesIn, commissions, own.previa) : computeEmployeeMonth(month, entriesIn, commissions)
    return { userId: r.userId, name: r.name, email: r.email, role: r.role, status: r.status, cargo: r.cargo, unit: r.unit, cpf: r.cpf, recurrences, entries, commissions, previa: own?.previa ?? null, summary }
  })

  const r2 = (n: number) => Math.round(n * 100) / 100
  const totals = employees.reduce((t, e) => ({
    gross: r2(t.gross + e.summary.gross), deductions: r2(t.deductions + e.summary.deductions), net: r2(t.net + e.summary.net),
    salary: r2(t.salary + e.summary.salary.total), commissions: r2(t.commissions + e.summary.commissions.total), extras: r2(t.extras + e.summary.extras),
    advancesToDiscount: r2(t.advancesToDiscount + e.summary.advances.toDiscount),
  }), { gross: 0, deductions: 0, net: 0, salary: 0, commissions: 0, extras: 0, advancesToDiscount: 0 })

  return { month, monthLabel: monthLabel(month), categories, employees, totals }
}

// ── Pagamento ────────────────────────────────────────────────────────────────

export interface PayInput {
  month: string
  userId: string
  accountId: string
  paidDate: string // YYYY-MM-DD
  /** Lançamentos de salário/benefício a pagar (padrão: todos os pendentes do mês). */
  entryIds?: string[]
  /** Comissões a pagar (padrão: todas as pendentes do período). */
  commissionIds?: string[]
  /** Desconta no salário os adiantamentos pagos ainda não descontados (padrão: sim). */
  discountAdvances?: boolean
  note?: string | null
  /** Líquido que o usuário viu na tela (folha pela prévia): se mudou, não paga. */
  expectedNet?: number
}

export interface PayResult { paidEntries: number; paidCommissions: number; discounted: number; total: number; /** Comissões não pagas por aguardarem o recebimento. */ held: string[] }

const noon = (ymd: string) => new Date(`${ymd.slice(0, 10)}T12:00:00.000Z`)

/** Baixa da folha: só título em aberto (trava otimista); comissão respeita a liberação da loja. */
async function settle(id: string, paidDate: Date, accountId: string, extra: Prisma.FinancialEntryUncheckedUpdateInput = {}): Promise<boolean | string> {
  const existing = await prisma.financialEntry.findUnique({ where: { id }, select: { tenantId: true, status: true, paidDate: true, source: true, commissionCalculationId: true } })
  if (!existing || existing.status !== 'PREVISTO') return false
  const hold = await commissionHoldReason(existing.tenantId, existing.commissionCalculationId)
  if (hold) return hold
  const r = await prisma.financialEntry.updateMany({ where: { id, status: 'PREVISTO' }, data: { ...extra, status: 'PAGO', paidDate, accountId } })
  if (r.count !== 1) return false
  await applyStatusSideEffects(existing, 'PAGO', paidDate)
  return true
}

/**
 * Pagamento pela prévia: baixa salário, benefícios e comissões do fechamento de
 * uma vez, somando exatamente o líquido. O retido (INSS, IRRF, descontos) sai
 * primeiro do salário e depois das comissões (o valor cheio fica em
 * chargedAmount); o que falta (DSR, horas extras) vira um lançamento da folha.
 * Tudo numa transação: ou baixa tudo, ou nada.
 */
async function payByPrevia(tenantId: string, input: PayInput, emp: PayrollEmployee, categories: PayrollCategories): Promise<{ error: string } | { result: PayResult }> {
  const pendingComs = emp.commissions.filter((c) => !c.paid)
  if (pendingComs.some((c) => c.entryStatus !== 'PREVISTO')) return { error: 'Há comissão sem lançamento em aberto no financeiro. Sincronize e tente de novo.' }
  for (const c of pendingComs) {
    const hold = await commissionHoldReason(tenantId, c.id)
    if (hold) return { error: hold }
  }
  const closed = await periodError(tenantId, [input.paidDate])
  if (closed) return { error: closed }

  const advances = emp.entries.filter((e) => e.kind === 'ADIANTAMENTO' && e.status === 'PAGO' && !e.discountedMonth)
  // summary.net já abate os adiantamentos; volta ao valor cheio e abate só os inteiros que cabem.
  const open = computePreviaMonth(input.month, emp.entries.filter((e) => !advances.includes(e)), emp.commissions, emp.previa!).net
  const adv = planAdvanceDiscount([{ id: 'net', amount: open }], input.discountAdvances === false ? [] : advances.map((a) => ({ id: a.id, amount: a.amount, date: a.date })))
  const net = Math.round((open - adv.total) * 100) / 100
  if (input.expectedNet != null && Math.abs(input.expectedNet - net) > 0.009) return { error: 'O valor da folha mudou. Feche e abra o pagamento de novo.' }

  const full = (e: PayrollEntryRow) => (e.kind === 'SALARIO' ? e.originalAmount ?? e.amount : e.amount)
  const openEntries = emp.entries.filter((e) => e.kind !== 'ADIANTAMENTO' && e.status === 'PREVISTO')
  const lines = [
    ...openEntries.filter((e) => e.kind === 'SALARIO').map((e) => ({ id: e.id, amount: full(e) })),
    ...pendingComs.map((c) => ({ id: c.entryId!, amount: c.value })),
    ...openEntries.filter((e) => e.kind === 'BENEFICIO').map((e) => ({ id: e.id, amount: full(e) })),
  ]
  if (!lines.length && net <= 0) return { error: 'Nada a pagar para este colaborador no mês.' }

  const plan = planNetPayment(lines, net)
  const paidDate = noon(input.paidDate)
  const note = input.note?.trim() || null
  const label = `Folha ${monthLabel(input.month)}`
  const money = (n: number) => n.toFixed(2).replace('.', ',')
  try {
    await prisma.$transaction(async (tx) => {
      for (const l of plan.lines) {
        const cut = Math.round((l.original - l.amount) * 100) / 100
        const row = await tx.financialEntry.findUnique({ where: { id: l.id }, select: { notes: true } })
        const notes = [row?.notes, cut > 0 ? `${label}: retido ${money(cut)} (impostos e descontos)` : null, note].filter(Boolean).join('\n').slice(0, 2000) || null
        const r = await tx.financialEntry.updateMany({
          where: { id: l.id, tenantId, status: 'PREVISTO' },
          data: { status: 'PAGO', paidDate, accountId: input.accountId, amount: l.amount, notes, ...(cut > 0 ? { chargedAmount: l.original } : {}) },
        })
        if (r.count !== 1) throw new Error('FOLHA_ALTERADA')
      }
      if (pendingComs.length) {
        await tx.commissionCalculation.updateMany({ where: { id: { in: pendingComs.map((c) => c.id) }, tenantId, status: { notIn: ['CANCELADO', 'PAGO'] } }, data: { status: 'PAGO', paidAt: paidDate } })
      }
      if (plan.complement > 0) {
        await tx.financialEntry.create({
          data: {
            tenantId, type: 'DESPESA', status: 'PAGO', source: 'MANUAL', employeeUserId: emp.userId, counterparty: emp.name,
            description: `${label} — ${openEntries.some((e) => e.kind === 'SALARIO') ? 'DSR e adicionais' : 'salário, DSR e adicionais'}`,
            amount: plan.complement, categoryId: categories.salaryId, accountId: input.accountId, paidDate,
            dueDate: noon(emp.previa!.pagamentoEm), competenceDate: noon(emp.previa!.pagamentoEm), notes: note,
          },
        })
      }
      for (const a of advances.filter((x) => adv.advanceIds.includes(x.id))) {
        await tx.financialEntry.update({ where: { id: a.id }, data: { notes: withDiscountTag(a.notes, input.month, note) } })
      }
    }, { timeout: 30_000 })
  } catch (err) {
    if (err instanceof Error && err.message === 'FOLHA_ALTERADA') return { error: 'A folha foi alterada por outra operação. Atualize a tela.' }
    throw err
  }
  return { result: { paidEntries: openEntries.length + (plan.complement > 0 ? 1 : 0), paidCommissions: pendingComs.length, discounted: adv.total, total: net, held: [] } }
}

export async function payEmployee(tenantId: string, input: PayInput): Promise<{ error: string } | { result: PayResult }> {
  let month = await loadPayrollMonth(tenantId, input.month, input.userId)
  let emp = month.employees[0]
  if (!emp) return { error: 'Colaborador não encontrado.' }

  // Comissão sem lançamento financeiro ainda → sincroniza antes de pagar.
  const wantedCom = (c: PayrollCommissionRow) => !c.paid && (!input.commissionIds || input.commissionIds.includes(c.id))
  if (emp.commissions.some((c) => wantedCom(c) && !c.entryId)) {
    await syncTenantFinance(tenantId)
    month = await loadPayrollMonth(tenantId, input.month, input.userId)
    emp = month.employees[0]
    if (!emp) return { error: 'Colaborador não encontrado.' }
  }
  if (emp.previa) return payByPrevia(tenantId, input, emp, month.categories)
  const coms = emp.commissions.filter(wantedCom)
  if (coms.some((c) => !c.entryId)) return { error: 'Há comissão sem lançamento no financeiro. Sincronize e tente de novo.' }

  const pendingPay = emp.entries.filter((e) => e.kind !== 'ADIANTAMENTO' && e.status === 'PREVISTO' && (!input.entryIds || input.entryIds.includes(e.id)))
  if (!pendingPay.length && !coms.length) return { error: 'Nada a pagar para este colaborador no mês.' }

  const paidDate = noon(input.paidDate)
  const note = input.note?.trim() || null
  const closed = await periodError(tenantId, [input.paidDate])
  if (closed) return { error: closed }

  // Desconto dos adiantamentos no salário.
  const salaryEntries = pendingPay.filter((e) => e.kind === 'SALARIO')
  const advances = input.discountAdvances === false ? [] : emp.entries.filter((e) => e.kind === 'ADIANTAMENTO' && e.status === 'PAGO' && !e.discountedMonth)
  const plan = planAdvanceDiscount(salaryEntries.map((e) => ({ id: e.id, amount: e.amount })), advances.map((a) => ({ id: a.id, amount: a.amount, date: a.date })))

  let paidEntries = 0
  let total = 0
  for (const e of pendingPay) {
    const cut = plan.salary.find((s) => s.id === e.id)
    if (cut && cut.amount !== cut.original) {
      const row = await prisma.financialEntry.findUnique({ where: { id: e.id }, select: { notes: true, chargedAmount: true } })
      const tag = `Desconto de adiantamentos na folha ${monthLabel(input.month)}: ${(cut.original - cut.amount).toFixed(2).replace('.', ',')}`
      const notes = [row?.notes, tag, note].filter(Boolean).join('\n').slice(0, 2000)
      // amount 0 = salário inteiro coberto por adiantamentos (o custo já está neles).
      if ((await settle(e.id, paidDate, input.accountId, { amount: cut.amount, chargedAmount: row?.chargedAmount ?? cut.original, notes })) === true) { paidEntries++; total += cut.amount }
      continue
    }
    const extra = note ? { notes: [e.notes, note].filter(Boolean).join('\n').slice(0, 2000) } : {}
    if ((await settle(e.id, paidDate, input.accountId, extra)) === true) { paidEntries++; total += e.amount }
  }

  let paidCommissions = 0
  const held: string[] = []
  for (const c of coms) {
    if (!c.entryId) continue
    const r = await settle(c.entryId, paidDate, input.accountId)
    if (r === true) { paidCommissions++; total += c.value } else if (typeof r === 'string') held.push(r)
  }

  for (const id of plan.advanceIds) {
    const a = await prisma.financialEntry.findUnique({ where: { id }, select: { notes: true } })
    await prisma.financialEntry.update({ where: { id }, data: { notes: withDiscountTag(a?.notes, input.month, note) } })
  }

  return { result: { paidEntries, paidCommissions, discounted: plan.total, total: Math.round(total * 100) / 100, held } }
}
