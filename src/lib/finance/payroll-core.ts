// =============================================================================
// Folha e comissões — regras PURAS do fechamento do mês (testadas).
//   • classifica os lançamentos do colaborador (salário, benefício, adiantamento);
//   • agrupa as comissões do período por tipo de regra;
//   • calcula bruto, descontos (adiantamentos pagos e ainda não descontados) e
//     líquido a pagar;
//   • planeja o desconto dos adiantamentos no salário na hora do pagamento;
//   • colaborador com a PRÉVIA configurada (Comissões › Meu Extrato): a folha do
//     mês M é o pagamento feito em M — comissões do mês trabalhado M−1 + salário +
//     DSR + extras − INSS − IRRF − descontos — e o Pagar baixa esse líquido.
// I/O (Prisma) em payroll.ts.
// =============================================================================

export const PAYROLL_CODES = {
  SALARIO: '12.1',
  BENEFICIO: '12.3',
  PRO_LABORE: '12.4',
  ADIANTAMENTO: '12.5',
} as const

export type PayrollKind = 'SALARIO' | 'BENEFICIO' | 'ADIANTAMENTO'

export const COMMISSION_TYPE_LABEL: Record<string, string> = {
  VENDA: 'Venda', TROCA: 'Troca', COMPRA: 'Compra', CONSIGNACAO: 'Consignação', GARANTIA: 'Garantia',
  RETORNO: 'Retorno', SERVICO: 'Serviço', DOCUMENTO: 'Documento', BONUS_META: 'Bônus de meta',
  BONUS_DEZENA: 'Bônus por dezena', EXCECAO: 'Exceção',
}

const round = (n: number) => Math.round(n * 100) / 100

/** Mês "YYYY-MM" válido. */
export function isMonth(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s)
}

/** Intervalo UTC [início, fim) do mês. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split('-').map(Number)
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) }
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-')
  return `${m}/${y}`
}

// ── Marcação de adiantamento descontado (fica nas observações do lançamento) ──

const DISCOUNT_RE = /\[descontado:(\d{4}-\d{2})\]/

export function discountTag(month: string): string {
  return `[descontado:${month}]`
}

/** Mês em que o adiantamento foi descontado na folha (ou null). */
export function discountedMonth(notes: string | null | undefined): string | null {
  const m = notes ? DISCOUNT_RE.exec(notes) : null
  return m ? m[1] : null
}

export function withDiscountTag(notes: string | null | undefined, month: string, note?: string | null): string {
  const base = removeDiscountTag(notes)
  const extra = note?.trim() ? ` ${note.trim()}` : ''
  return `${base ? `${base}\n` : ''}${discountTag(month)}${extra}`.slice(0, 2000)
}

export function removeDiscountTag(notes: string | null | undefined): string {
  if (!notes) return ''
  return notes.split('\n').filter((l) => !DISCOUNT_RE.test(l)).join('\n').trim()
}

// ── Classificação ────────────────────────────────────────────────────────────

/** Tipo do lançamento do colaborador pelo código da categoria (ou pela recorrência). */
export function classifyPayrollEntry(categoryCode: string | null | undefined): PayrollKind {
  if (categoryCode === PAYROLL_CODES.ADIANTAMENTO) return 'ADIANTAMENTO'
  if (categoryCode === PAYROLL_CODES.BENEFICIO) return 'BENEFICIO'
  return 'SALARIO'
}

// ── Fechamento ───────────────────────────────────────────────────────────────

export interface PayrollEntryIn {
  id: string
  kind: PayrollKind
  description: string
  amount: number
  /** Valor antes do desconto de adiantamentos (salário pago com desconto). */
  grossAmount?: number | null
  status: string // PREVISTO | PAGO | CANCELADO
  date: string | null
  paidDate?: string | null
  notes?: string | null
}

export interface CommissionIn {
  id: string
  ruleType: string
  description: string
  value: number
  status: string // PREVISTO | APROVADO | AJUSTADO | PAGO | CANCELADO
  entryId?: string | null
  entryStatus?: string | null
  /** Valor que saiu do caixa na baixa (menor que `value` quando houve retenção na folha). */
  paidAmount?: number | null
}

export interface EmployeeMonth {
  salary: { total: number; paid: number; pending: number }
  benefits: { total: number; paid: number; pending: number }
  commissions: {
    total: number; paid: number; pending: number
    byType: { ruleType: string; label: string; count: number; total: number; pending: number }[]
  }
  advances: { total: number; toDiscount: number; discountedHere: number; scheduled: number }
  /** DSR, horas extras e trimestral (só com a prévia configurada). */
  extras: number
  /** Só na folha pela prévia: em aberto antes dos adiantamentos e quanto deles a prévia já desconta. */
  previa?: { open: number; covered: number }
  gross: number
  deductions: number
  net: number
  status: 'SEM_VALORES' | 'ABERTO' | 'PARCIAL' | 'PAGO'
}

const isPaid = (s: string) => s === 'PAGO' || s === 'RECEBIDO'

/**
 * Comissão conta como paga quando o sistema de comissões ou o lançamento
 * financeiro dela está PAGO.
 */
export function commissionPaid(c: Pick<CommissionIn, 'status' | 'entryStatus'>): boolean {
  return c.status === 'PAGO' || c.entryStatus === 'PAGO'
}

export function computeEmployeeMonth(month: string, entries: PayrollEntryIn[], commissions: CommissionIn[]): EmployeeMonth {
  const live = entries.filter((e) => e.status !== 'CANCELADO')
  const sum = (arr: { amount: number }[]) => round(arr.reduce((s, e) => s + e.amount, 0))

  const sal = live.filter((e) => e.kind === 'SALARIO')
  const ben = live.filter((e) => e.kind === 'BENEFICIO')
  const adv = live.filter((e) => e.kind === 'ADIANTAMENTO')

  const salTotal = round(sal.reduce((s, e) => s + (e.grossAmount ?? e.amount), 0))
  const salPending = sum(sal.filter((e) => !isPaid(e.status)))
  const salary = { total: salTotal, paid: round(salTotal - salPending), pending: salPending }
  const benefits = { total: sum(ben), paid: sum(ben.filter((e) => isPaid(e.status))), pending: sum(ben.filter((e) => !isPaid(e.status))) }

  const com = commissions.filter((c) => c.status !== 'CANCELADO')
  const byTypeMap = new Map<string, { ruleType: string; label: string; count: number; total: number; pending: number }>()
  for (const c of com) {
    const row = byTypeMap.get(c.ruleType) ?? { ruleType: c.ruleType, label: COMMISSION_TYPE_LABEL[c.ruleType] ?? c.ruleType, count: 0, total: 0, pending: 0 }
    row.count += 1
    row.total = round(row.total + c.value)
    if (!commissionPaid(c)) row.pending = round(row.pending + c.value)
    byTypeMap.set(c.ruleType, row)
  }
  const comTotal = round(com.reduce((s, c) => s + c.value, 0))
  const comPending = round(com.filter((c) => !commissionPaid(c)).reduce((s, c) => s + c.value, 0))
  const commissions_ = {
    total: comTotal, paid: round(comTotal - comPending), pending: comPending,
    byType: [...byTypeMap.values()].sort((a, b) => b.total - a.total),
  }

  // Adiantamento PAGO e não descontado → desconta no líquido. Os já descontados
  // neste mês aparecem só como informação; os agendados (PREVISTO) ainda não saíram.
  const toDiscount = sum(adv.filter((e) => isPaid(e.status) && !discountedMonth(e.notes)))
  const discountedHere = sum(adv.filter((e) => discountedMonth(e.notes) === month))
  const scheduled = sum(adv.filter((e) => !isPaid(e.status)))
  const advances = { total: sum(adv), toDiscount, discountedHere, scheduled }

  const gross = round(salary.total + benefits.total + commissions_.total)
  const pendingGross = round(salary.pending + benefits.pending + commissions_.pending)
  // O desconto só abate do salário ainda não pago (comissão vem fechada do sistema de comissões).
  const deductions = round(Math.min(toDiscount, salary.pending))
  const net = round(Math.max(0, pendingGross - deductions))

  let status: EmployeeMonth['status']
  if (gross === 0 && advances.total === 0) status = 'SEM_VALORES'
  else if (pendingGross === 0) status = 'PAGO'
  else if (round(salary.paid + benefits.paid + commissions_.paid) > 0) status = 'PARCIAL'
  else status = 'ABERTO'

  return { salary, benefits, commissions: commissions_, advances, extras: 0, gross, deductions, net, status }
}

// ── Folha pela prévia do pagamento ───────────────────────────────────────────

/** Parte da Previa (commission/folha-previa.ts) usada na folha. */
export interface PreviaFolha {
  period: string
  pagamentoEm: string
  salarioFixo: number
  comissoes: number
  dsr: { valor: number } | null
  horasExtras: number
  dsrHorasExtras: number
  outros: { rotulo: string; valor: number }[]
  bruto: number
  inss: number
  irrf: { valor: number }
  descontos: { id: string; nome: string; valor: number; parcela: number | null; de: number | null }[]
  totalDescontos: number
  aReceber: number
}

export interface FolhaLinha { label: string; ref?: string; value: number; discount: boolean }

/** Linhas do holerite: proventos e descontos (somadas dão `aReceber`). */
export function previaLinhas(p: PreviaFolha): FolhaLinha[] {
  const prov = (label: string, value: number, ref?: string): FolhaLinha => ({ label, value, ref, discount: false })
  const desc = (label: string, value: number, ref?: string): FolhaLinha => ({ label, value, ref, discount: true })
  return [
    prov('Salário fixo', p.salarioFixo),
    prov('Comissões', p.comissoes, monthLabel(p.period)),
    prov('DSR sobre comissões', p.dsr?.valor ?? 0),
    prov('Horas extras', p.horasExtras),
    prov('DSR sobre horas extras', p.dsrHorasExtras),
    ...p.outros.map((o) => prov(o.rotulo, o.valor)),
    desc('INSS', p.inss),
    desc('IRRF', p.irrf.valor),
    ...p.descontos.map((d) => desc(d.nome, d.valor, d.parcela ? `parcela ${d.parcela} de ${d.de}` : undefined)),
  ].filter((l) => l.value > 0)
}

// Adiantamento abatido ALÉM da prévia no pagamento da folha (na linha da marca de desconto).
const CUT_RE = /\[abatido:(\d+(?:\.\d+)?)\]/
export const advanceCutTag = (value: number) => `[abatido:${value.toFixed(2)}]`
const advanceCut = (notes: string | null | undefined) => Number(CUT_RE.exec(notes ?? '')?.[1] ?? 0)

/**
 * Adiantamentos (inteiros, mais antigos primeiro) a marcar como descontados. O que a
 * prévia já desconta ("Adiantamento quinzenal") não é abatido de novo: só o excedente.
 */
export function planPreviaAdvances(advances: { id: string; amount: number; date: string | null }[], p: { open: number; covered: number }): { cuts: { id: string; cut: number }[]; total: number } {
  const plan = planAdvanceDiscount([{ id: 'net', amount: round(p.open + p.covered) }], advances)
  let covered = p.covered
  const cuts = plan.advanceIds.map((id) => {
    const amount = advances.find((a) => a.id === id)!.amount
    const free = Math.min(amount, covered)
    covered = round(covered - free)
    return { id, cut: round(amount - free) }
  })
  return { cuts, total: round(cuts.reduce((s, c) => s + c.cut, 0)) }
}

/**
 * Fechamento pela prévia. O que já saiu do caixa (salário, benefícios e comissões
 * baixados) abate do líquido; benefícios lançados na folha somam e adiantamentos
 * pagos no Financeiro só descontam no que passar do adiantamento já descontado na prévia.
 */
export function computePreviaMonth(month: string, entries: PayrollEntryIn[], commissions: CommissionIn[], p: PreviaFolha): EmployeeMonth {
  const base = computeEmployeeMonth(month, entries, commissions)
  const live = entries.filter((e) => e.status !== 'CANCELADO' && e.kind !== 'ADIANTAMENTO')
  const coms = commissions.filter((c) => c.status !== 'CANCELADO')
  const paid = round(live.filter((e) => isPaid(e.status)).reduce((s, e) => s + e.amount, 0)
    + coms.filter(commissionPaid).reduce((s, c) => s + (c.paidAmount ?? c.value), 0))
  const here = entries.filter((e) => e.kind === 'ADIANTAMENTO' && e.status !== 'CANCELADO' && discountedMonth(e.notes) === month)
  const cutHere = round(here.reduce((s, e) => s + advanceCut(e.notes), 0))
  const inPrevia = p.descontos.filter((d) => /adiantamento/i.test(d.nome)).reduce((s, d) => s + d.valor, 0)
  const covered = Math.max(0, round(inPrevia - (base.advances.discountedHere - cutHere)))
  const due = round(p.aReceber + base.benefits.total - cutHere)
  const open = Math.max(0, round(due - paid))
  const cut = round(Math.min(Math.max(0, base.advances.toDiscount - covered), open))
  const net = round(open - cut)
  const gross = round(p.bruto + base.benefits.total)
  const pending = live.some((e) => !isPaid(e.status)) || coms.some((c) => !commissionPaid(c))

  let status: EmployeeMonth['status']
  if (gross === 0 && base.advances.total === 0) status = 'SEM_VALORES'
  else if (net === 0 && !pending) status = 'PAGO'
  else if (paid > 0) status = 'PARCIAL'
  else status = 'ABERTO'

  return {
    ...base,
    salary: { ...base.salary, total: p.salarioFixo },
    extras: round((p.dsr?.valor ?? 0) + p.horasExtras + p.dsrHorasExtras + p.outros.reduce((s, o) => s + o.valor, 0)),
    gross, net, status, previa: { open, covered },
    deductions: round(p.inss + p.irrf.valor + p.totalDescontos + cutHere + cut),
  }
}

export interface NetPlan {
  lines: { id: string; original: number; amount: number }[]
  /** Falta para chegar ao líquido (DSR, horas extras...): vira um lançamento novo. */
  complement: number
}

/**
 * Distribui o líquido nos lançamentos em aberto (na ordem recebida o corte sai
 * primeiro): a soma das linhas + complemento é sempre igual a `net`.
 */
export function planNetPayment(lines: { id: string; amount: number }[], net: number): NetPlan {
  const total = round(lines.reduce((s, l) => s + l.amount, 0))
  let cutLeft = Math.max(0, round(total - net))
  const out = lines.map((l) => {
    const cut = round(Math.min(l.amount, cutLeft))
    cutLeft = round(cutLeft - cut)
    return { id: l.id, original: l.amount, amount: round(l.amount - cut) }
  })
  return { lines: out, complement: Math.max(0, round(net - total)) }
}

// ── Desconto dos adiantamentos no pagamento ──────────────────────────────────

export interface DiscountPlan {
  /** Adiantamentos que serão marcados como descontados. */
  advanceIds: string[]
  total: number
  /** Novo valor de cada lançamento de salário (amount 0 → quitado pelo adiantamento). */
  salary: { id: string; original: number; amount: number }[]
}

/**
 * Desconta adiantamentos inteiros (do mais antigo ao mais novo) enquanto
 * couberem no salário a pagar; abate primeiro do maior lançamento de salário.
 */
export function planAdvanceDiscount(
  salaryEntries: { id: string; amount: number }[],
  advances: { id: string; amount: number; date: string | null }[],
): DiscountPlan {
  const available = round(salaryEntries.reduce((s, e) => s + e.amount, 0))
  const ordered = [...advances].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  const advanceIds: string[] = []
  let total = 0
  for (const a of ordered) {
    if (!(a.amount > 0)) continue
    if (round(total + a.amount) > available) continue
    advanceIds.push(a.id)
    total = round(total + a.amount)
  }
  let left = total
  const salary = [...salaryEntries]
    .sort((a, b) => b.amount - a.amount)
    .map((e) => {
      const cut = round(Math.min(e.amount, left))
      left = round(left - cut)
      return { id: e.id, original: e.amount, amount: round(e.amount - cut) }
    })
  return { advanceIds, total, salary }
}
