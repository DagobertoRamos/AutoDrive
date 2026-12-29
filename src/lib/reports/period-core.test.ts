import { describe, expect, it } from 'vitest'
import { buckets, compareSeries, granularityOf, parseRange, presetRange, previousDayRange, variation } from './period-core'

describe('período anterior', () => {
  it.each([
    ['mês fechado', '2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'],
    ['mês em andamento compara até o mesmo dia', '2026-12-01', '2026-12-28', '2026-11-01', '2026-11-28'],
    ['dia 31 em mês curto', '2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28'],
    ['três meses', '2026-10-01', '2026-12-31', '2026-07-01', '2026-09-30'],
    ['ano até hoje', '2026-01-01', '2026-12-28', '2025-01-01', '2025-12-28'],
    ['7 dias', '2026-12-22', '2026-12-28', '2026-12-15', '2026-12-21'],
  ])('%s', (_n, from, to, pf, pt) => expect(previousDayRange({ from, to })).toEqual({ from: pf, to: pt }))
})

describe('leitura do período', () => {
  it('inválido vira o mês atual; invertido é corrigido; longo é limitado', () => {
    expect(parseRange('2026-02-31', '2026-03-01', '2026-12-28')).toEqual({ from: '2026-12-01', to: '2026-12-28' })
    expect(parseRange('2026-05-10', '2026-05-01', '2026-12-28')).toEqual({ from: '2026-05-01', to: '2026-05-10' })
    expect(parseRange('2010-01-01', '2026-12-28', '2026-12-28').from).toBe('2023-12-28')
  })
  it('atalhos', () => {
    expect(presetRange('mes-passado', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(presetRange('3m', '2026-01-15')).toEqual({ from: '2025-11-01', to: '2026-01-15' })
    expect(presetRange('30d', '2026-12-28').from).toBe('2026-11-29')
  })
})

describe('série', () => {
  it('escolhe dia, semana ou mês e cobre o período sem buraco', () => {
    expect(granularityOf({ from: '2026-12-01', to: '2026-12-31' })).toBe('dia')
    expect(granularityOf({ from: '2026-10-01', to: '2026-12-31' })).toBe('semana')
    expect(granularityOf({ from: '2026-01-01', to: '2026-12-31' })).toBe('mes')
    const b = buckets({ from: '2026-01-15', to: '2026-03-10' }, 'mes')
    expect(b.map((x) => [x.from, x.to])).toEqual([['2026-01-15', '2026-01-31'], ['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-10']])
  })
  it('compara por posição e a soma bate com o total', () => {
    const cur = { from: '2026-03-01', to: '2026-03-31' }, prev = previousDayRange(cur)
    const s = compareSeries(['2026-03-01', '2026-03-31', '2026-03-31'], ['2026-02-28'], cur, prev, (x) => x)
    expect(s).toHaveLength(31)
    expect(s.reduce((n, p) => n + (p.cur ?? 0), 0)).toBe(3)
    expect(s[27]).toMatchObject({ prev: 1, prevLabel: '28/02' })
    expect(s[30].prev).toBeNull()
  })
  it('variação sem base não inventa percentual', () => {
    expect(variation(5, 0)).toBeNull()
    expect(variation(15, 10)).toBe(50)
  })
})
