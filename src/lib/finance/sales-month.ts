// =============================================================================
// Vendas do mês (Centro Financeiro) — carga. Junta, para um mês:
//   • as vendas (mesma data e contagem do dashboard e das comissões);
//   • o que entrou e saiu do caixa (mesmos movimentos do Fluxo de caixa);
//   • a conferência de cada venda com os lançamentos dela.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { commissionEligibleDealWindowWhere, commissionReferenceDate } from '@/lib/commission/status'
import { getManuais } from '@/lib/commission/trimestral-service'
import { FACT_DEAL_SELECT, factTotals } from '@/lib/sales/facts'
import { SALE_DEAL_TYPES, loadFinanceRefs, monthBounds, type FinanceRefs } from './dre'
import { DRE_GROUP_BY_KEY, isThirdPartyFunding } from './dre-core'
import { EXTERNAL_DEAL_SOURCES } from './external-deals'
import { cashItems, makeScope, monthEnd, monthStart, spYmd, type CashItem } from './ledger'
import { loadAccounts, loadPending, loadRealized, type CenterEntry } from './ledger-server'
import { round2 as r2, sumMoney } from './money'
import { classifyEntries, isDealReceiptSource } from './result-centers'
import { PRODUCTS, cashLines, checkSale, saleParts, type CashMove } from './sales-month-core'
import { baseSource } from './settlement-core'

const PAYROLL_LABEL = 'Folha de pagamento'

const SALE_SELECT = {
  ...FACT_DEAL_SELECT,
  dealNumber: true, saleAmount: true, purchaseAmount: true, vehicleValue: true, discountAmount: true, changeAmount: true,
  customer: { select: { name: true } }, person: { select: { nomeCompleto: true } },
  seller: { select: { fullName: true, shortName: true } },
  vehicles: { select: { role: true, agreedValue: true, evaluatedValue: true, plate: true, brand: true, model: true, year: true } },
  debts: { select: { id: true, type: true, value: true, responsavel: true } },
  services: { select: { id: true, name: true, kind: true, notes: true, value: true, cost: true, supplier: true } },
  discountRequests: { select: { status: true, approvedValue: true, requestedValue: true } },
  warrantySales: { where: { status: 'ATIVA' as const }, select: { id: true, finalPrice: true, costValue: true, status: true } },
  payments: { where: { type: 'FINANCIAMENTO' }, select: { addOns: true, value: true, status: true } },
  financeProposals: {
    where: FACT_DEAL_SELECT.financeProposals.where,
    select: { productSales: { select: { description: true, value: true, product: { select: { name: true, kind: true } } } } },
  },
}

const FI_PARTS = [
  { key: 'RETORNO', label: 'Retorno', prefix: 'NEG_RETORNO_', help: 'Valor que o banco paga à loja pelo financiamento, já sem os descontos.' },
  { key: 'PLUS', label: 'PLUS', prefix: 'NEG_PLUS_', help: 'Valor fixo por contrato pago pelo banco.' },
  { key: 'AGREGADOS', label: 'Agregados', prefix: 'NEG_AGREG_', help: 'Parte da loja nos produtos embutidos no financiamento.' },
  { key: 'CHARGEBACK', label: 'Retorno devolvido', prefix: 'NEG_CHARGEBACK_', help: 'Retorno que o banco pediu de volta.' },
]

/** Vendas de uma janela, com os valores de cada uma. `scope` recorta por vendedor ou unidade (relatório de vendas). */
export async function loadSales(tenantId: string, window: { start: Date; end: Date }, scope: Prisma.DealWhereInput = {}) {
  const [deals, manuais] = await Promise.all([
    prisma.deal.findMany({
      where: { AND: [scope, { tenantId, type: { in: [...SALE_DEAL_TYPES] }, ...commissionEligibleDealWindowWhere(window) }] },
      select: SALE_SELECT,
    }),
    getManuais(tenantId).catch(() => ({} as Awaited<ReturnType<typeof getManuais>>)),
  ])
  const entries = deals.length
    ? await prisma.financialEntry.findMany({
        where: { tenantId, dealId: { in: deals.map((d) => d.id) }, status: { not: 'CANCELADO' }, transferGroupId: null },
        select: { dealId: true, type: true, status: true, source: true, amount: true, chargedAmount: true, interestAmount: true, discountAmount: true },
      })
    : []
  const byDeal = new Map<string, typeof entries>()
  for (const e of entries) byDeal.set(e.dealId as string, [...(byDeal.get(e.dealId as string) ?? []), e])

  const fi = { contracts: 0, financed: 0, parts: FI_PARTS.map(({ prefix: _p, ...p }) => ({ ...p, value: 0, received: 0 })) }
  const rows = deals.map((d) => {
    const external = EXTERNAL_DEAL_SOURCES.includes(String(d.source ?? '').toUpperCase())
    const mine = byDeal.get(d.id) ?? []
    const costOf = (source: string, fallback: number) => {
      const list = mine.filter((e) => e.type === 'DESPESA' && baseSource(e.source) === source)
      return list.length ? sumMoney(list.map((e) => e.amount)) : fallback
    }
    const n = factTotals(d, manuais)
    const parts = saleParts({
      ...d, external, addOns: d.payments.map((p) => p.addOns),
      fiProducts: d.financeProposals.flatMap((p) => p.productSales.map((x) => ({ name: x.product?.name ?? x.description, kind: x.product?.kind, value: x.value }))),
    }, n, costOf)

    // Valor do título: o cobrado na venda, sem taxa de cartão, juros ou desconto da baixa.
    const principal = (e: (typeof entries)[number]) => (e.chargedAmount != null ? Number(e.chargedAmount) : Number(e.amount) - Number(e.interestAmount ?? 0) + Number(e.discountAmount ?? 0))
    const receipts = mine.filter((e) => e.type === 'RECEITA' && isDealReceiptSource(e.source))
    const repasse = (type: string) => sumMoney(mine.filter((e) => e.type === type && isThirdPartyFunding(e.source)).map((e) => e.amount))
    const ledger = {
      posted: sumMoney(receipts.map(principal)), received: sumMoney(receipts.filter((e) => e.status === 'RECEBIDO').map(principal)),
      repasseIn: repasse('RECEITA'), repasseOut: repasse('DESPESA'),
    }

    for (const p of d.payments) if (!['CANCELADO', 'RECUSADO', 'ESTORNADO'].includes(p.status ?? '')) { fi.contracts++; fi.financed += Number(p.value) }
    FI_PARTS.forEach((p, i) => {
      for (const e of mine) if (e.source?.startsWith(p.prefix)) {
        const v = e.type === 'RECEITA' ? Number(e.amount) : -Number(e.amount)
        fi.parts[i].value += v
        if (e.status !== 'PREVISTO') fi.parts[i].received += v
      }
    })

    const sold = d.vehicles.filter((v) => v.role === 'VENDIDO')
    const trades = d.vehicles.filter((v) => v.role === 'TROCA')
    const v = sold[0]
    return {
      sellerId: d.sellerId, unitId: d.unitId, counts: n,
      dealId: d.id, dealNumber: d.dealNumber, date: spYmd(commissionReferenceDate(d))!, external,
      customer: d.person?.nomeCompleto ?? d.customer?.name ?? null,
      vehicle: v ? [v.brand, v.model, v.year].filter(Boolean).join(' ') || null : null, plate: v?.plate ?? null,
      seller: d.seller ? d.seller.shortName || d.seller.fullName : null,
      cars: n.carros, trades: n.trocas, tradeValue: sumMoney(trades.map((t) => t.agreedValue ?? t.evaluatedValue)),
      ...parts, ...ledger, ...checkSale({ external, billed: parts.billed, change: Number(d.changeAmount ?? 0), ...ledger }),
    }
  }).sort((a, b) => b.date.localeCompare(a.date) || String(b.dealNumber).localeCompare(String(a.dealNumber)))

  const group = (list: typeof rows) => {
    const cars = list.reduce((s, r) => s + r.cars, 0), value = sumMoney(list.map((r) => r.carValue))
    return { sales: list.length, cars, value, average: cars ? r2(value / cars) : 0 }
  }
  const own = rows.filter((r) => !r.external), third = rows.filter((r) => r.external)
  const products = PRODUCTS.map((p) => {
    const list = rows.flatMap((r) => r.products.filter((x) => x.key === p.key).map((x) => ({ ...x, r })))
    const value = sumMoney(list.map((x) => x.value)), cost = sumMoney(list.map((x) => x.cost))
    return {
      key: p.key, label: p.label, help: p.help, value, cost, margin: r2(value - cost),
      qty: list.reduce((s, x) => s + x.qty, 0), courtesy: list.reduce((s, x) => s + x.courtesy, 0),
      noValue: list.filter((x) => x.qty > 0 && !x.value).reduce((s, x) => s + x.qty, 0),
      items: list.map((x) => ({ dealId: x.r.dealId, dealNumber: x.r.dealNumber, customer: x.r.customer, plate: x.r.plate, qty: x.qty, courtesy: x.courtesy, value: x.value })),
    }
  }).filter((p) => p.items.length)
  return {
    rows: rows.map(({ products: _p, sellerId: _s, unitId: _u, counts: _c, ...r }) => r),
    /** Vendedor, unidade e quantidades por venda: só para os relatórios, não vai para a tela do mês. */
    facts: rows.map((r) => ({ dealId: r.dealId, sellerId: r.sellerId, unitId: r.unitId, n: r.counts })),
    cars: { all: group(rows), own: group(own), third: group(third) },
    trades: { count: rows.reduce((s, r) => s + r.trades, 0), value: sumMoney(rows.map((r) => r.tradeValue)) },
    products,
    totals: { vehicles: sumMoney(rows.map((r) => r.carValue)), products: sumMoney(rows.map((r) => r.productsValue)), debts: sumMoney(rows.map((r) => r.debts)), total: sumMoney(rows.map((r) => r.total)) },
    fi: { contracts: fi.contracts, financed: r2(fi.financed), parts: fi.parts.map((p) => ({ ...p, value: r2(p.value), received: r2(p.received) })).filter((p) => p.value || p.received) },
    check: {
      billed: sumMoney(own.map((r) => r.billed)), posted: sumMoney(own.map((r) => r.posted)), received: sumMoney(own.map((r) => r.received)),
      toReceive: sumMoney(own.map((r) => r.posted - r.received)),
      repasseIn: sumMoney(third.map((r) => r.repasseIn)), repasseOut: sumMoney(third.map((r) => r.repasseOut)),
      pending: rows.filter((r) => r.status === 'DIVERGENTE' || r.status === 'SEM_LANCAMENTO').length,
    },
  }
}

/** Nome da linha do caixa: de onde veio ou para onde foi o dinheiro. */
function lineOf(e: { type: string; source: string | null; transferGroupId: string | null }, group: string): { key: string; label: string; help: string | null } {
  const s = baseSource(e.source) ?? ''
  if (e.transferGroupId) return { key: 'TRANSFERENCIA', label: 'Transferências entre contas', help: 'Transferência com uma conta que não entra no saldo total.' }
  if (isThirdPartyFunding(s)) return e.type === 'RECEITA'
    ? { key: 'REPASSE', label: 'Financiamentos de terceiros', help: 'O banco paga à loja o financiamento de um carro que é de terceiro. O mesmo valor sai em repasse.' }
    : { key: 'REPASSE', label: 'Repasses de financiamento', help: 'Valor do financiamento repassado ao dono do carro. É igual ao que entrou do banco.' }
  if (s.startsWith('NEG_TROCA_')) return { key: 'TROCA', label: 'Carros recebidos na troca', help: 'Carro que o cliente deu como parte do pagamento. Conta como entrada, mas não é dinheiro na conta.' }
  if (isDealReceiptSource(s)) return { key: 'VENDAS', label: 'Recebimentos de vendas', help: 'Sinal, entrada, PIX, cartão e financiamento pagos nas vendas da loja: carro, documentação e serviços.' }
  return { key: group, label: DRE_GROUP_BY_KEY[group]?.label ?? 'Outros', help: null }
}

async function loadCash(tenantId: string, month: string, refs: FinanceRefs, canSeePayroll: boolean) {
  const today = spYmd(new Date())!
  const from = monthStart(month), to = monthEnd(month)
  const [accounts, realized, pending, undated] = await Promise.all([
    loadAccounts(tenantId), loadRealized(tenantId), loadPending(tenantId),
    prisma.financialEntry.groupBy({ by: ['type'], where: { tenantId, status: 'PREVISTO', dueDate: null, transferGroupId: null }, _sum: { amount: true }, _count: { _all: true } }),
  ])
  const all = cashItems(realized, pending, makeScope(accounts, 'all'), { today, includeOverdue: true, consolidated: true })
  const items: CashItem<CenterEntry>[] = [...all.realized, ...all.pending].filter((x) => x.ymd >= from && x.ymd <= to)
  const rows = items.length
    ? await prisma.financialEntry.findMany({
        where: { tenantId, id: { in: items.map((x) => x.entry.id) } },
        select: {
          id: true, type: true, status: true, amount: true, dueDate: true, paidDate: true, competenceDate: true, categoryId: true, costCenterId: true,
          vehicleId: true, dealId: true, supplierId: true, counterparty: true, source: true, employeeUserId: true, unitId: true, sellerId: true,
          transferGroupId: true, description: true, commissionCalculationId: true,
        },
      })
    : []
  // Sem rateio: aqui cada lançamento aparece inteiro, como no extrato.
  const classified = await classifyEntries(tenantId, rows.map((r) => ({ ...r, type: r.type as 'RECEITA' | 'DESPESA', amount: Number(r.amount) })), refs, { split: false })
  const byId = new Map(classified.map((r) => [r.id, r]))
  const moves = items.map((x): CashMove => {
    const e = byId.get(x.entry.id)
    const base = { ymd: x.ymd, amount: x.amount, realized: x.realized, overdue: x.overdue }
    if (!e) return { ...base, id: null, description: 'Lançamento', counterparty: null, dealId: null, key: 'OUTROS', label: 'Outros', help: null }
    const hide = !!e.employeeUserId && !canSeePayroll
    return {
      ...base, id: hide ? null : e.id, description: hide ? PAYROLL_LABEL : e.description || 'Lançamento', counterparty: hide ? null : e.counterparty,
      dealId: hide ? null : e.dealId, ...lineOf(e, e.groupOverride ?? refs.groupOf(e)),
    }
  })
  const { ins, outs } = cashLines(moves)
  const side = (lines: typeof ins) => ({ lines, done: sumMoney(lines.map((l) => l.done)), open: sumMoney(lines.map((l) => l.open)), total: sumMoney(lines.map((l) => l.total)) })
  const noDate = (type: string) => { const u = undated.find((x) => x.type === type); return { count: u?._count._all ?? 0, total: r2(u?._sum.amount ?? 0) } }
  const i = side(ins), o = side(outs)
  return {
    in: i, out: o,
    balance: { done: r2(i.done - o.done), open: r2(i.open - o.open), total: r2(i.total - o.total) },
    undated: { in: noDate('RECEITA'), out: noDate('DESPESA') },
  }
}

export async function getSalesMonth(p: { tenantId: string; month: string; canSeePayroll: boolean }) {
  const refs = await loadFinanceRefs(p.tenantId)
  const [{ facts: _facts, ...sales }, cash] = await Promise.all([loadSales(p.tenantId, monthBounds(p.month, p.month)), loadCash(p.tenantId, p.month, refs, p.canSeePayroll)])
  return { month: p.month, sales, cash }
}
export type SalesMonth = Awaited<ReturnType<typeof getSalesMonth>>
