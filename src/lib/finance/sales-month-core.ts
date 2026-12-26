// =============================================================================
// Vendas do mês — PURO (testado). Separa cada venda em carro, débitos e
// produtos pela MESMA composição da DRE (dealRevenueComponents) e confere o
// total com o que está lançado no financeiro.
// Venda de terceiro (Unidas): saleAmount já é o preço final (o desconto da
// chamada é só informativo), o despachante vem em dois campos e o dinheiro do
// carro não é da loja — só o financiamento passa pelo caixa (repasse).
// =============================================================================

import { insuranceKind, isCourtesy, type SalesTotals } from '@/lib/sales/metrics-core'
import { parseAddOns } from './fi-receipt-core'
import { round2 as r2, sumMoney } from './money'
import { isChargedDocDebt, serviceKindOf } from './result-centers-core'

export const PRODUCTS = [
  { key: 'DOCUMENTACAO', label: 'Documentação', help: 'Transferência e despachante cobrados do cliente.' },
  { key: 'GARANTIA', label: 'Garantia', help: 'Garantias vendidas ao cliente.' },
  { key: 'SPF', label: 'Seguro SPF', help: 'Seguro prestamista / proteção financeira do financiamento.' },
  { key: 'SEGURO_AUTO', label: 'Seguro do carro', help: 'Seguro ou proteção veicular vendidos. Cotação não conta.' },
  { key: 'ACESSORIO', label: 'Acessórios', help: 'Acessórios vendidos junto com o carro.' },
  { key: 'ESTETICA', label: 'Estética', help: 'Polimento, vitrificação, película e outros.' },
  { key: 'FUNILARIA', label: 'Funilaria e pintura', help: 'Funilaria e pintura cobradas do cliente.' },
  { key: 'OUTRO', label: 'Outros serviços', help: 'Demais serviços cobrados na venda.' },
] as const
export type ProductKey = (typeof PRODUCTS)[number]['key']

const num = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0 }

export interface SaleInput {
  external: boolean
  saleAmount?: unknown; purchaseAmount?: unknown; vehicleValue?: unknown
  discountAmount?: unknown; documentationFee?: unknown
  documentationPaidBy?: string | null; warrantyPaidBy?: string | null
  vehicles: { role: string; agreedValue?: unknown }[]
  debts: { id: string; type: string; value: unknown; responsavel?: string | null }[]
  services: { id: string; name: string; value: unknown; kind?: string | null; supplier?: string | null; notes?: string | null; cost?: unknown }[]
  discountRequests: { status: string; approvedValue?: unknown; requestedValue?: unknown }[]
  warrantySales: { id: string; finalPrice: unknown; status: string; costValue?: unknown }[]
  addOns: unknown[]
  fiProducts: { name: string; kind?: string | null; value: unknown }[]
}

export interface ProductPart { key: ProductKey; qty: number; courtesy: number; value: number; cost: number }

export interface SaleParts {
  /** Preço do carro já com o desconto. */
  carValue: number
  /** Débitos somados ao total da negociação (multas, IPVA, quitação…), fora a documentação cobrada. */
  debts: number
  products: ProductPart[]
  productsValue: number
  total: number
  /** Parte do total que entra no saldo da negociação (é o que o financeiro lança a receber). */
  billed: number
}

/** `costOf(source, cadastro)` devolve o custo lançado no financeiro ou, sem lançamento, o do cadastro. */
export function saleParts(d: SaleInput, n: SalesTotals, costOf: (source: string, fallback: number) => number): SaleParts {
  const acc = new Map<ProductKey, ProductPart>()
  const at = (key: ProductKey) => {
    let p = acc.get(key)
    if (!p) { p = { key, qty: 0, courtesy: 0, value: 0, cost: 0 }; acc.set(key, p) }
    return p
  }
  const firstAgreed = d.vehicles.find((v) => num(v.agreedValue) > 0)?.agreedValue
  const price = num([d.saleAmount, d.purchaseAmount, d.vehicleValue, firstAgreed].find((v) => v != null))
  const discount = d.external ? 0 : num(d.discountAmount) + d.discountRequests.filter((r) => r.status === 'APROVADO').reduce((s, r) => s + num(r.approvedValue ?? r.requestedValue), 0)

  const docFee = d.external && d.documentationPaidBy === 'LOJA' ? 0 : num(d.documentationFee)
  let debts = 0
  at('DOCUMENTACAO').value += docFee
  for (const x of d.debts) {
    if (isChargedDocDebt(x)) { at('DOCUMENTACAO').value += num(x.value); at('DOCUMENTACAO').cost += costOf(`NEG_DEBITO_${x.id}`, 0) }
    else debts += num(x.value)
  }

  let docCourtesy = d.documentationPaidBy === 'LOJA' && num(d.documentationFee) > 0, garCourtesy = false
  for (const s of d.services) {
    const kind = serviceKindOf(s)
    const ins = insuranceKind(s.name, s.kind)
    const key: ProductKey = ins === 'spf' ? 'SPF' : ins === 'seguroAuto' ? 'SEGURO_AUTO' : kind === 'SEGURO' ? 'OUTRO' : kind as ProductKey
    const free = isCourtesy(s.notes)
    // Ficha Única: a mesma taxa vem em documentationFee e no serviço "Despachante".
    const repeated = d.external && key === 'DOCUMENTACAO' && docFee > 0
    if (!repeated) at(key).value += num(s.value)
    at(key).cost += costOf(`NEG_SERV_${s.id}`, num(s.cost))
    if (key === 'DOCUMENTACAO') docCourtesy ||= free || d.documentationPaidBy === 'LOJA'
    else if (key === 'GARANTIA') garCourtesy ||= free || d.warrantyPaidBy === 'LOJA'
    else if (kind !== 'SEGURO' && !ins) at(key)[free ? 'courtesy' : 'qty']++
    else if (free) at(key).courtesy++
  }
  const billedProducts = sumMoney([...acc.values()].map((p) => p.value))

  // Fora do saldo da negociação: garantia de catálogo e seguro embutido no financiamento.
  for (const w of d.warrantySales) {
    if (w.status !== 'ATIVA') continue
    if (d.warrantyPaidBy === 'LOJA') garCourtesy = true
    else at('GARANTIA').value += num(w.finalPrice)
    at('GARANTIA').cost += costOf(`NEG_GAR_${w.id}`, num(w.costValue))
  }
  const lists = [d.addOns.flatMap((a) => parseAddOns(a)).map((a) => ({ name: a.name, kind: a.kind as string, value: a.amount })), d.fiProducts.map((p) => ({ ...p, value: num(p.value) }))]
  for (const [ins, key] of [['spf', 'SPF'], ['seguroAuto', 'SEGURO_AUTO']] as const) {
    // O mesmo seguro aparece no serviço, no contrato e na ficha: vale o maior, sem somar.
    const best = Math.max(0, ...lists.map((l) => l.filter((x) => insuranceKind(x.name, x.kind) === ins).reduce((s, x) => s + x.value, 0)))
    if (best > (acc.get(key)?.value ?? 0)) at(key).value = best
  }

  // Quantidades: as mesmas do dashboard, das metas e do ranking.
  at('DOCUMENTACAO').qty = n.docs
  at('GARANTIA').qty = n.garantias
  at('SPF').qty = n.spf
  at('SEGURO_AUTO').qty = n.seguroAuto
  if (docCourtesy && !n.docs) at('DOCUMENTACAO').courtesy = 1
  if (garCourtesy && !n.garantias) at('GARANTIA').courtesy = 1

  const products = PRODUCTS.map((p) => acc.get(p.key)).filter((p): p is ProductPart => !!p && (p.qty > 0 || p.courtesy > 0 || p.value !== 0 || p.cost !== 0))
    .map((p) => ({ ...p, value: r2(p.value), cost: r2(p.cost) }))
  const carValue = r2(price - discount)
  const productsValue = sumMoney(products.map((p) => p.value))
  return { carValue, debts: r2(debts), products, productsValue, total: sumMoney([carValue, debts, productsValue]), billed: sumMoney([carValue, debts, billedProducts]) }
}

// ── Conferência da venda com o financeiro ───────────────────────────────────
export type SaleStatus = 'RECEBIDA' | 'A_RECEBER' | 'REPASSADA' | 'TERCEIRO' | 'SEM_LANCAMENTO' | 'DIVERGENTE'

export interface SaleLedger { posted: number; received: number; repasseIn: number; repasseOut: number }

/** `diff` = lançado − esperado (ou entrada − saída do repasse); 0 = casado. */
export function checkSale(o: { external: boolean; billed: number; change: number } & SaleLedger): { status: SaleStatus; diff: number } {
  if (o.external) {
    if (!o.repasseIn && !o.repasseOut) return { status: 'TERCEIRO', diff: 0 }
    const diff = r2(o.repasseIn - o.repasseOut)
    return { status: diff ? 'DIVERGENTE' : 'REPASSADA', diff }
  }
  if (!o.posted) return { status: 'SEM_LANCAMENTO', diff: r2(-o.billed) }
  let diff = r2(o.posted - o.billed)
  // Pagou a mais e recebeu troco: a sobra é o troco cadastrado na negociação.
  if (diff > 0 && o.change > 0 && !r2(diff - o.change)) diff = 0
  if (diff) return { status: 'DIVERGENTE', diff }
  return { status: r2(o.posted - o.received) > 0 ? 'A_RECEBER' : 'RECEBIDA', diff: 0 }
}

// ── Linhas do que entra e do que sai ────────────────────────────────────────
export interface CashMove {
  id: string | null; description: string; counterparty: string | null; ymd: string; dealId: string | null
  /** Com sinal: positivo entra, negativo sai. */
  amount: number
  realized: boolean; overdue: boolean; key: string; label: string; help: string | null
}
export interface CashLine { key: string; label: string; help: string | null; done: number; open: number; total: number; count: number; items: Omit<CashMove, 'key' | 'label' | 'help'>[] }

export function cashLines(moves: CashMove[]): { ins: CashLine[]; outs: CashLine[] } {
  const side = (sign: 1 | -1) => {
    const map = new Map<string, CashMove[]>()
    for (const m of moves) if (sign > 0 ? m.amount >= 0 : m.amount < 0) map.set(m.key, [...(map.get(m.key) ?? []), m])
    return [...map.values()].map((list): CashLine => {
      const sum = (f: (m: CashMove) => boolean) => sumMoney(list.filter(f).map((m) => Math.abs(m.amount)))
      return {
        key: list[0].key, label: list[0].label, help: list[0].help, count: list.length,
        done: sum((m) => m.realized), open: sum((m) => !m.realized), total: sum(() => true),
        items: [...list].sort((a, b) => a.ymd.localeCompare(b.ymd)).map(({ key: _k, label: _l, help: _h, ...m }) => ({ ...m, amount: Math.abs(m.amount) })),
      }
    }).sort((a, b) => b.total - a.total)
  }
  return { ins: side(1), outs: side(-1) }
}
