import { describe, expect, it } from 'vitest'
import { dealTotals, insuranceKind, sumFacts, type DealForFact } from './metrics-core'
import { buildComparison, carPeriodRange, goalPace, monthPace } from './periods-core'

const deal = (o: Partial<DealForFact> = {}): DealForFact => ({ type: 'VENDA', vehicles: [{ role: 'VENDIDO' }], services: [], warrantySales: 0, addOns: [], fiProducts: [], ...o })
const agora = new Date('2026-12-26T15:00:00Z')

describe('dealTotals', () => {
  it('venda com troca, docs, garantia e SPF', () => {
    const t = dealTotals(deal({
      vehicles: [{ role: 'VENDIDO' }, { role: 'TROCA' }], documentationFee: 1330, documentationPaidBy: 'CLIENTE', warrantyPaidBy: 'CLIENTE',
      services: [{ name: 'Garantia: Garantia Estendida Unidas', kind: 'GARANTIA', notes: 'Pago pelo cliente.' }, { name: 'Seguro Prestamista', kind: 'SEGURO', notes: null }, { name: 'Cotação Seguro Auto', kind: 'SEGURO', notes: null }],
    }))
    expect(t).toEqual({ vendas: 1, carros: 1, trocas: 1, compras: 0, consignacao: 0, docs: 1, garantias: 1, spf: 1, seguroAuto: 0 })
  })
  it('cortesia da loja não é venda', () => {
    const t = dealTotals(deal({ documentationFee: 900, documentationPaidBy: 'LOJA', warrantyPaidBy: 'LOJA', warrantySales: 1, services: [{ name: 'Despachante', kind: 'DOCUMENTACAO', notes: 'Gratuito (cortesia).' }] }))
    expect(t).toMatchObject({ docs: 0, garantias: 0 })
  })
  it('o mesmo seguro em dois lugares conta uma vez', () => {
    const addOns = [[{ name: 'Seguro prestamista', kind: 'SEGURO', amount: 1500, beneficiary: 'TERCEIRO' }]]
    expect(dealTotals(deal({ addOns, fiProducts: [{ name: 'Prestamista', kind: 'SEGURO' }] })).spf).toBe(1)
  })
  it('compra e consignação não contam como venda', () => {
    expect(dealTotals(deal({ type: 'COMPRA' }))).toMatchObject({ compras: 1, vendas: 0, carros: 0 })
    expect(dealTotals(deal({ type: 'CONSIGNACAO' }))).toMatchObject({ consignacao: 1, vendas: 0 })
  })
  it('marcação manual vence', () => {
    expect(dealTotals(deal(), { seguroAuto: 1, doc: 1 })).toMatchObject({ seguroAuto: 1, docs: 1 })
  })
  it('laudo não é documentação; insulfilm não é seguro', () => {
    expect(dealTotals(deal({ services: [{ name: 'Laudo cautelar', kind: 'DOCUMENTACAO' }] })).docs).toBe(0)
    expect(insuranceKind('Insulfilm')).toBeNull()
    expect(insuranceKind('Seguro auto', 'SEGURO')).toBe('seguroAuto')
  })
})

describe('buildComparison', () => {
  it('mês atual × anterior por dia, com o mesmo ponto do mês', () => {
    const c = buildComparison('mes', agora)
    expect([c.curLabel, c.prevLabel, c.buckets.length]).toEqual(['dez/26', 'nov/26', 31])
    expect(c.cur.start.toISOString()).toBe('2026-12-01T03:00:00.000Z')
    expect(c.prevToDate!.end.toISOString()).toBe('2026-11-26T15:00:00.000Z')
    expect(c.buckets[25].future).toBe(false)
    expect(c.buckets[26].future).toBe(true)
  })
  it('mês mais curto não vaza para o seguinte', () => {
    expect(buildComparison('mes', new Date('2026-03-31T15:00:00Z')).prevToDate!.end.toISOString()).toBe('2026-03-01T02:59:59.999Z')
  })
  it('N meses × os N anteriores, atravessando o ano', () => {
    const c = buildComparison('3m', new Date('2026-02-10T15:00:00Z'))
    expect(c.buckets.map((b) => b.label)).toEqual(['dez/25', 'jan/26', 'fev/26'])
    expect(c.buckets.map((b) => b.prevLabel)).toEqual(['set/25', 'out/25', 'nov/25'])
    expect(c.prevToDate!.end.toISOString()).toBe('2025-11-10T15:00:00.000Z')
  })
  it('ano × ano passado e vários anos', () => {
    expect(buildComparison('ano', agora)).toMatchObject({ curLabel: '2026', prevLabel: '2025', granularity: 'month' })
    const c = buildComparison('2a', agora)
    expect(c.buckets.map((b) => b.label)).toEqual(['2025', '2026'])
    expect(c.prev).toBeNull()
  })
  it('chave desconhecida cai no padrão', () => { expect(buildComparison('xx', agora).key).toBe('mes') })
})

it('virada do dia em São Paulo decide o mês', () => {
  const n = dealTotals(deal())
  const facts = [{ date: new Date('2026-12-01T02:30:00Z'), sellerId: 'a', unitId: 'u', n }, { date: new Date('2026-12-01T03:30:00Z'), sellerId: 'a', unitId: null, n }]
  const c = buildComparison('mes', agora)
  expect(sumFacts(facts, c.cur).vendas).toBe(1)
  expect(sumFacts(facts, c.prev!).vendas).toBe(1)
  expect(sumFacts(facts, c.cur, { sellerId: 'b' }).vendas).toBe(0)
  expect(sumFacts(facts, c.prev!, { excludeUnitIds: ['u'] }).vendas).toBe(0)
})

it('período dos carros, projeção e ritmo', () => {
  expect(carPeriodRange('12m', agora).start.toISOString()).toBe('2026-01-01T03:00:00.000Z')
  expect(carPeriodRange('3m', agora).start.toISOString()).toBe('2026-10-01T03:00:00.000Z')
  expect(monthPace(10, agora)).toMatchObject({ projected: 12, daysLeft: 5 })
  expect(goalPace(10, 10, 0.5)).toBe('batida')
  expect(goalPace(3, 10, 0.5)).toBe('atrasada')
})
