import { describe, expect, it } from 'vitest'
import { agingBands, average, bandOf, byModel, coverageDays, evalSituation, expectedMargin, modelKey, plateKey, stockDays, tally } from './stock-core'

const now = new Date('2026-12-29T15:00:00Z')
const ago = (d: number, h = 0) => new Date(now.getTime() - d * 86_400_000 - h * 3_600_000)

describe('relatório de estoque', () => {
  it('faixas de tempo cortam no mesmo instante do dashboard', () => {
    expect(bandOf(stockDays(ago(30), now))).toBe('ate30')
    expect(bandOf(stockDays(ago(30, 1), now))).toBe('de31a60')
    expect(bandOf(stockDays(ago(90), now))).toBe('de61a90')
    expect(bandOf(stockDays(ago(90, 1), now))).toBe('acima90')
    expect(stockDays(null, now)).toBeNull()
    expect(bandOf(null)).toBe('ate30')
    expect(stockDays(ago(-2), now)).toBe(0)
  })
  it('faixas somam todos os carros e valores', () => {
    const b = agingBands([{ days: 5, price: 10.1 }, { days: null, price: 20.2 }, { days: 95, price: 30 }])
    expect(b.map((x) => x.count)).toEqual([2, 0, 0, 1])
    expect(b[0].value).toBe(30.3)
  })
  it('margem inclui a preparação e só existe com compra informada', () => {
    expect(expectedMargin(100_000, 80_000, 5_000)).toEqual({ cost: 85_000, margin: 15_000, marginPct: 15 })
    expect(expectedMargin(70_000, 80_000, 0)!.margin).toBe(-10_000)
    expect(expectedMargin(100_000, null, 5_000)).toBeNull()
    expect(expectedMargin(100_000, 0, 0)).toBeNull()
    expect(expectedMargin(0, 80_000, 0)).toBeNull()
  })
  it('média ignora quem não tem data', () => {
    expect(average([10, null, 20])).toBe(15)
    expect(average([null])).toBeNull()
  })
  it('ritmo de venda', () => {
    expect(coverageDays(60, 30, 30)).toBe(60)
    expect(coverageDays(60, 0, 30)).toBeNull()
  })
  it('por modelo junta caixa e espaços diferentes', () => {
    const k = modelKey(' Fiat', 'argo ')
    expect(k).toBe('FIAT ARGO')
    expect(modelKey(null, '')).toBe('SEM MODELO')
    expect(modelKey('Chevrolet', 'ONIX SEDAN Plus LTZ 1.0 12V TB Flex Aut. 2023')).toBe('CHEVROLET ONIX')
    expect(modelKey(null, 'Chevrolet ONIX HATCH LT 1.4 2015')).toBe('CHEVROLET ONIX')
    expect(modelKey('GM - Chevrolet', 'ONIX')).toBe('CHEVROLET ONIX')
    expect(modelKey(null, 'Caoa Chery/Chery Tiggo 5X')).toBe(modelKey('Caoa Chery', 'Tiggo 7'))
    expect(modelKey('Fiat', 'Fiat Grand Siena 1.4')).toBe('FIAT GRAND SIENA')
    expect(byModel([{ model: k, cars: 1, days: 10, value: 50 }, { model: k, cars: 1, days: null, value: 70 }], new Map([[k, 3]])))
      .toEqual([{ key: k, label: k, cars: 2, days: 10, ticket: 60, inStock: 3 }])
    expect(plateKey('abc-1d23')).toBe('ABC1D23')
  })
  it('agrupa do maior para o menor', () => {
    expect(tally(['b', 'a', 'a'], (x) => x, (x) => x, () => 2)).toEqual([{ key: 'a', label: 'a', count: 2, value: 4 }, { key: 'b', label: 'b', count: 1, value: 2 }])
  })
  it('situação da avaliação', () => {
    const e = { result: 'PENDENTE', status: 'DRAFT', cancelledAt: null }
    expect(evalSituation(e)).toBe('PENDENTE')
    expect(evalSituation({ ...e, status: 'LIBERADA' })).toBe('APROVADA')
    expect(evalSituation({ ...e, result: 'APROVADO', cancelledAt: now })).toBe('CANCELADA')
    expect(evalSituation({ ...e, result: 'RECUSADO' })).toBe('RECUSADA')
  })
})
