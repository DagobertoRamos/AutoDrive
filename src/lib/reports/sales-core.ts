// =============================================================================
// Relatório de vendas — contas (PURO, testado). Quantidades e valores chegam
// prontos (src/lib/sales e Vendas do mês); aqui só se agrupa e divide.
// =============================================================================

import { round2, sumMoney } from '@/lib/finance/money'
import type { SalesTotals } from '@/lib/sales/metrics-core'

export interface SaleRow { dealId: string; date: string; sellerId: string | null; unitId: string | null; n: SalesTotals; carValue: number; total: number }

export interface SalesSummary {
  sales: number; cars: number; trades: number; docs: number; warranties: number; insurance: number
  value: number; total: number; ticket: number | null
}
export function salesSummary(list: SaleRow[]): SalesSummary {
  const n = (k: keyof SalesTotals) => list.reduce((s, r) => s + r.n[k], 0)
  const cars = n('carros'), value = sumMoney(list.map((r) => r.carValue))
  return {
    sales: n('vendas'), cars, trades: n('trocas'), docs: n('docs'), warranties: n('garantias'), insurance: n('spf') + n('seguroAuto'),
    value, total: sumMoney(list.map((r) => r.total)), ticket: cars ? round2(value / cars) : null,
  }
}

export interface SalesGroup extends SalesSummary { key: string; label: string }
export function groupSales(list: SaleRow[], keyOf: (r: SaleRow) => string | null, labelOf: (k: string) => string, none: string): SalesGroup[] {
  const map = new Map<string, SaleRow[]>()
  for (const r of list) { const k = keyOf(r) ?? ''; const g = map.get(k); if (g) g.push(r); else map.set(k, [r]) }
  return [...map].map(([key, g]) => ({ key, label: key ? labelOf(key) : none, ...salesSummary(g) }))
    .sort((a, b) => b.cars - a.cars || b.value - a.value || a.label.localeCompare(b.label, 'pt-BR'))
}
