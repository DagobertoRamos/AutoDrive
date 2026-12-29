// =============================================================================
// Relatório de comissões — contas (PURO, testado). Soma o que o motor já gravou
// (CommissionCalculation); nunca recalcula. Estornada fica fora dos totais, como
// na tela Lançamentos.
// =============================================================================

import { monthLabel, monthsBetween } from '@/lib/finance/reports-core'
import { round2 } from '@/lib/finance/money'
import { pct } from './period-core'

export interface CommissionFact {
  id: string
  period: string
  type: string
  status: string
  value: number
  base: number
  /** s:<seller> | m:<manager> | u:<user>, igual ao filtro de Lançamentos. */
  earnerKey: string
  unitId: string | null
  dealId: string | null
}

export const CANCELED = 'CANCELADO'
export const PROMO = 'VENDA_PROMOCAO'

const TYPE_LABEL: Record<string, string> = {
  VENDA: 'Vendas', [PROMO]: 'Vendas com promoção', TROCA: 'Trocas', COMPRA: 'Compras', CONSIGNACAO: 'Consignação', GARANTIA: 'Garantias',
  RETORNO: 'F&I (retorno)', SERVICO: 'Serviços', DOCUMENTO: 'Documentação', BONUS_META: 'Bônus de meta', BONUS_DEZENA: 'Bônus da dezena', EXCECAO: 'Exceções',
}
const STATUS_LABEL: Record<string, string> = { PREVISTO: 'Prevista', APROVADO: 'Liberada', PAGO: 'Paga', AJUSTADO: 'Ajustada', CANCELADO: 'Estornada' }
export const commissionTypeLabel = (k: string) => TYPE_LABEL[k] ?? k
export const commissionStatusLabel = (k: string) => STATUS_LABEL[k] ?? k
export const COMMISSION_TYPES = Object.entries(TYPE_LABEL).map(([id, name]) => ({ id, name }))
export const COMMISSION_STATUSES = Object.entries(STATUS_LABEL).map(([id, name]) => ({ id, name }))

/** Tipo no relatório: a venda paga com percentual de promoção aparece à parte. */
export function commissionType(ruleType: string, details: Record<string, unknown>): string {
  return ruleType === 'VENDA' && details.promocao ? PROMO : ruleType
}

const active = (list: CommissionFact[]) => list.filter((f) => f.status !== CANCELED)
const sum = (list: CommissionFact[]) => round2(list.reduce((s, f) => s + f.value, 0))

export interface CommissionTotals {
  total: number; count: number; paid: number; pending: number; canceled: number; canceledCount: number
  deals: number; perDeal: number | null; earners: number
}
export function commissionTotals(list: CommissionFact[]): CommissionTotals {
  const on = active(list), off = list.filter((f) => f.status === CANCELED)
  const total = sum(on), paid = sum(on.filter((f) => f.status === 'PAGO'))
  const deals = new Set(on.flatMap((f) => (f.dealId ? [f.dealId] : []))).size
  return {
    total, count: on.length, paid, pending: round2(total - paid), canceled: sum(off), canceledCount: off.length,
    deals, perDeal: deals ? round2(sum(on.filter((f) => f.dealId)) / deals) : null, earners: new Set(on.map((f) => f.earnerKey)).size,
  }
}

export interface CommissionGroup { key: string; label: string; count: number; total: number; share: number | null; paid: number; pending: number; byType: Record<string, number> }
export function groupCommissions(list: CommissionFact[], keyOf: (f: CommissionFact) => string, labelOf: (k: string) => string): CommissionGroup[] {
  const on = active(list), all = sum(on)
  const map = new Map<string, CommissionFact[]>()
  for (const f of on) { const k = keyOf(f); const g = map.get(k); if (g) g.push(f); else map.set(k, [f]) }
  return [...map].map(([key, g]) => {
    const total = sum(g), paid = sum(g.filter((f) => f.status === 'PAGO'))
    const byType: Record<string, number> = {}
    for (const f of g) byType[f.type] = round2((byType[f.type] ?? 0) + f.value)
    return { key, label: labelOf(key), count: g.length, total, share: pct(total, all), paid, pending: round2(total - paid), byType }
  }).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'pt-BR'))
}

/** Situação: inclui a estornada, que não soma no total. */
export function byStatus(list: CommissionFact[]): { key: string; label: string; count: number; total: number }[] {
  return COMMISSION_STATUSES.map(({ id, name }) => {
    const g = list.filter((f) => f.status === id)
    return { key: id, label: name, count: g.length, total: sum(g) }
  }).filter((g) => g.count)
}

/** Mês a mês, com o mês de mesma posição no período anterior. */
export function commissionSeries(cur: CommissionFact[], prev: CommissionFact[], range: { from: string; to: string }, before: { from: string; to: string }) {
  const a = monthsBetween(range.from, range.to), b = monthsBetween(before.from, before.to)
  const of = (list: CommissionFact[], m: string | undefined) => (m ? sum(active(list).filter((f) => f.period === m)) : null)
  return a.map((m, i) => ({ label: monthLabel(m), prevLabel: b[i] ? monthLabel(b[i]) : null, cur: of(cur, m), prev: of(prev, b[i]) }))
}

/** Trimestres (AAAA-Tn) tocados pelo período. */
export const quartersOf = (from: string, to: string) => [...new Set(monthsBetween(from, to).map((m) => `${m.slice(0, 4)}-T${Math.ceil(Number(m.slice(5)) / 3)}`))]
