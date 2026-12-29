import { describe, expect, it } from 'vitest'
import { PROMO, byStatus, commissionSeries, commissionTotals, commissionType, groupCommissions, quartersOf, type CommissionFact } from './commissions-core'

let n = 0
const c = (p: Partial<CommissionFact> = {}): CommissionFact => ({ id: `c${++n}`, period: '2026-12', type: 'VENDA', status: 'PREVISTO', value: 100, base: 1000, earnerKey: 's:1', unitId: 'un1', dealId: 'd1', ...p })
const list = [c({ value: 0.1 }), c({ value: 0.2, type: 'GARANTIA' }), c({ status: 'PAGO', value: 50, dealId: 'd2', earnerKey: 'm:1' }), c({ status: 'CANCELADO', value: 999, dealId: 'd3' }), c({ type: 'BONUS_META', dealId: null, value: 10, period: '2026-11' })]

describe('comissões', () => {
  it('estornada fica fora do total e aparece à parte; centavos exatos', () => {
    expect(commissionTotals(list)).toEqual({ total: 60.3, count: 4, paid: 50, pending: 10.3, canceled: 999, canceledCount: 1, deals: 2, perDeal: 25.15, earners: 2 })
  })
  it('grupos somam o total', () => {
    const g = groupCommissions(list, (x) => x.earnerKey, (k) => k)
    expect(g.map((x) => [x.key, x.total])).toEqual([['m:1', 50], ['s:1', 10.3]])
    expect(g[1].byType).toEqual({ VENDA: 0.1, GARANTIA: 0.2, BONUS_META: 10 })
  })
  it('situação mostra a estornada', () => expect(byStatus(list).map((s) => [s.key, s.total])).toEqual([['PREVISTO', 10.3], ['PAGO', 50], ['CANCELADO', 999]]))
  it('venda com promoção é um tipo à parte; promoção nula é venda', () => {
    expect(commissionType('VENDA', { promocao: { nome: 'TP' } })).toBe(PROMO)
    expect(commissionType('VENDA', { promocao: null })).toBe('VENDA')
    expect(commissionType('RETORNO', { promocao: { nome: 'TP' } })).toBe('RETORNO')
  })
  it('mês a mês com o período anterior', () => {
    const s = commissionSeries(list, [c({ period: '2026-09', value: 7 })], { from: '2026-11', to: '2026-12' }, { from: '2026-09', to: '2026-10' })
    expect(s.map((x) => [x.cur, x.prev])).toEqual([[10, 7], [50.3, 0]])
  })
  it('trimestres do período', () => expect(quartersOf('2026-09', '2027-01')).toEqual(['2026-T3', '2026-T4', '2027-T1']))
})
