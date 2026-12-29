import { describe, expect, it } from 'vitest'
import { emptyTotals } from '@/lib/sales/metrics-core'
import { groupSales, salesSummary, type SaleRow } from './sales-core'

const s = (sellerId: string | null, carros: number, carValue: number, extra = {}): SaleRow => ({ dealId: `${sellerId}${carValue}`, date: '2026-12-01', sellerId, unitId: 'un1', n: { ...emptyTotals(), vendas: 1, carros, ...extra }, carValue, total: carValue + 100 })

describe('vendas', () => {
  const list = [s('a', 1, 50000, { docs: 1, spf: 1 }), s('a', 2, 90000, { trocas: 1, seguroAuto: 1 }), s(null, 1, 30000)]
  it('média é por carro, não por negociação', () => expect(salesSummary(list)).toEqual({ sales: 3, cars: 4, trades: 1, docs: 1, warranties: 0, insurance: 2, value: 170000, total: 170300, ticket: 42500 }))
  it('sem venda não divide por zero', () => expect(salesSummary([]).ticket).toBeNull())
  it('grupos somam o total', () => {
    const g = groupSales(list, (r) => r.sellerId, (k) => k, 'Sem vendedor')
    expect(g.map((x) => [x.label, x.cars, x.value])).toEqual([['a', 3, 140000], ['Sem vendedor', 1, 30000]])
  })
})
