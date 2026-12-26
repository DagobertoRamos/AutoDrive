// =============================================================================
// Vendas — números do dashboard (puro, testado; serve no cliente e no servidor).
// Uma negociação vira um FATO com as quantidades de cada produto. Metas,
// ranking e dashboard somam os mesmos fatos, então nunca divergem.
// Conta na mesma data da comissão (aprovação → liberação → finalização → venda).
// =============================================================================

import type { GoalType } from '@prisma/client'
import { parseAddOns } from '@/lib/finance/fi-receipt-core'
import { serviceKindOf } from '@/lib/finance/result-centers-core'

export const SALES_METRICS = ['vendas', 'trocas', 'compras', 'consignacao', 'docs', 'garantias', 'spf', 'seguroAuto', 'carros'] as const
export type SalesMetric = (typeof SALES_METRICS)[number]
export type SalesTotals = Record<SalesMetric, number>

export const METRIC_LABEL: Record<SalesMetric, string> = {
  vendas: 'Vendas', trocas: 'Trocas', compras: 'Compras', consignacao: 'Consignação', docs: 'Docs vendidos',
  garantias: 'Garantias', spf: 'Seguros SPF', seguroAuto: 'Seguros do carro', carros: 'Carros vendidos',
}

/** Métricas com meta própria (carros vendidos segue a meta de vendas). */
export const METRIC_GOAL: Partial<Record<SalesMetric, GoalType>> = {
  vendas: 'SALES_EXCHANGE', trocas: 'TRADE_IN', compras: 'PURCHASE', consignacao: 'CONSIGNMENT',
  docs: 'DOCUMENTATION', garantias: 'EXTENDED_WARRANTY', spf: 'PAYMENT_INSURANCE', seguroAuto: 'CAR_INSURANCE',
}

export const emptyTotals = (): SalesTotals => Object.fromEntries(SALES_METRICS.map((m) => [m, 0])) as SalesTotals

export interface SalesFact { date: Date; sellerId: string | null; unitId: string | null; n: SalesTotals }

export interface DealForFact {
  type: string
  documentationFee?: unknown
  documentationPaidBy?: string | null
  warrantyPaidBy?: string | null
  vehicles: { role: string }[]
  services: { name: string; kind?: string | null; notes?: string | null }[]
  /** Garantias ativas vendidas na negociação. */
  warrantySales: number
  /** Agregados dos financiamentos (DealPayment.addOns). */
  addOns: unknown[]
  /** Produtos vendidos na ficha F&I ligada. */
  fiProducts: { name: string; kind?: string | null }[]
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export const isCourtesy = (notes: string | null | undefined) => /cortesia|gratuit/.test(fold(notes ?? ''))

/** SPF = seguro da dívida (prestamista / proteção financeira); o resto de seguro é do carro. Cotação não é venda. */
export function insuranceKind(name: string, kind?: string | null): 'spf' | 'seguroAuto' | null {
  const n = fold(name)
  if (/cotacao/.test(n)) return null
  if (/prestamista|protecao financeira|\bspf\b/.test(n)) return 'spf'
  if (kind === 'SEGURO' || /\bseguro\b/.test(n) || /protecao veicular/.test(n)) return 'seguroAuto'
  return null
}

function countInsurance(items: { name: string; kind?: string | null }[]) {
  const out = { spf: 0, seguroAuto: 0 }
  for (const i of items) { const k = insuranceKind(i.name, i.kind); if (k) out[k]++ }
  return out
}

export interface ManualCounts { spf?: unknown; seguroAuto?: unknown; doc?: unknown; garantia?: unknown; troca?: unknown }

export function dealTotals(d: DealForFact, manual?: ManualCounts | null): SalesTotals {
  const t = emptyTotals()
  if (d.type === 'COMPRA') { t.compras = 1; return t }
  if (d.type === 'CONSIGNACAO') { t.consignacao = 1; return t }
  t.vendas = 1
  t.carros = Math.max(1, d.vehicles.filter((v) => v.role === 'VENDIDO').length)
  t.trocas = Math.max(d.type === 'TROCA' ? 1 : 0, d.vehicles.filter((v) => v.role === 'TROCA').length)

  const paid = d.services.filter((s) => !isCourtesy(s.notes))
  if (d.documentationPaidBy !== 'LOJA') {
    const service = paid.some((s) => serviceKindOf(s) === 'DOCUMENTACAO' && !/laudo|vistoria/.test(fold(s.name)))
    t.docs = service || Number(d.documentationFee ?? 0) > 0 ? 1 : 0
  }
  if (d.warrantyPaidBy !== 'LOJA') t.garantias = Math.max(d.warrantySales, paid.filter((s) => serviceKindOf(s) === 'GARANTIA').length)

  // O mesmo seguro pode estar no serviço, no pagamento e na ficha: vale a maior contagem, sem somar.
  const sources = [paid, d.addOns.flatMap((a) => parseAddOns(a)), d.fiProducts].map(countInsurance)
  t.spf = Math.max(...sources.map((s) => s.spf))
  t.seguroAuto = Math.max(...sources.map((s) => s.seguroAuto))

  // Marcação manual da comissão trimestral (fichas Unidas) vence a automática.
  if (manual) {
    const set = (k: SalesMetric, v: unknown) => { if (v != null && Number.isFinite(Number(v))) t[k] = Math.max(0, Math.round(Number(v))) }
    set('spf', manual.spf); set('seguroAuto', manual.seguroAuto); set('docs', manual.doc); set('garantias', manual.garantia); set('trocas', manual.troca)
  }
  return t
}

export interface FactFilter { sellerId?: string | null; unitId?: string | null; excludeUnitIds?: string[] }

export function sumFacts(facts: SalesFact[], w: { start: Date; end: Date }, f: FactFilter = {}): SalesTotals {
  const t = emptyTotals()
  const a = w.start.getTime(), b = w.end.getTime()
  for (const x of facts) {
    const at = x.date.getTime()
    if (at < a || at > b) continue
    if (f.sellerId && x.sellerId !== f.sellerId) continue
    if (f.unitId ? x.unitId !== f.unitId : !!x.unitId && !!f.excludeUnitIds?.includes(x.unitId)) continue
    for (const m of SALES_METRICS) t[m] += x.n[m]
  }
  return t
}
