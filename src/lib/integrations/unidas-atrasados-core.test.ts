import { describe, it, expect } from 'vitest'
import { diffAtrasados, montarAvisosAtrasados, normalizarAtrasados, parseAtrasados } from './unidas-atrasados-core'

const now = new Date('2026-12-07T13:00:00Z')

describe('leads atrasados da Unidas', () => {
  it('avisa só quem entrou na lista desde a última leitura', () => {
    const prev = parseAtrasados({ ids: { '1': '2026-12-07T12:00:00.000Z', '2': '2026-12-07T12:00:00.000Z' } })
    const { next, novos } = diffAtrasados(prev, normalizarAtrasados([{ unidasId: '1' }, { unidasId: '3', nome: 'Ana' }]), now)
    expect(novos.map((l) => l.unidasId)).toEqual(['3'])
    expect(next.ids).toEqual({ '1': '2026-12-07T12:00:00.000Z', '3': now.toISOString() })
  })

  it('quem saiu da lista e voltou é atraso novo', () => {
    const a = diffAtrasados(parseAtrasados(null), [{ unidasId: '9' }], now)
    const b = diffAtrasados(a.next, [], now)
    const c = diffAtrasados(b.next, [{ unidasId: '9' }], now)
    expect(c.novos).toHaveLength(1)
  })

  it('normaliza códigos, ignora duplicados e lixo', () => {
    expect(normalizarAtrasados([{ unidasId: 'L-12' }, { unidasId: '12' }, null, { unidasId: '' }, 'x'])).toEqual([{ unidasId: '12', nome: null, telefone: null, midia: null, etapa: null }])
    expect(normalizarAtrasados('x')).toEqual([])
  })

  it('até 5 avisos individuais; acima, um resumo', () => {
    const cinco = Array.from({ length: 5 }, (_, i) => ({ unidasId: String(i), nome: `C${i}` }))
    expect(montarAvisosAtrasados(cinco)).toHaveLength(5)
    expect(montarAvisosAtrasados(cinco)[0].title).toBe('Chegou um novo lead atrasado')
    const oito = Array.from({ length: 8 }, (_, i) => ({ unidasId: String(i), nome: `C${i}` }))
    const r = montarAvisosAtrasados(oito)
    expect(r).toHaveLength(1)
    expect(r[0].title).toBe('Chegaram 8 novos leads atrasados')
    expect(r[0].message).toContain('e mais 3')
    expect(montarAvisosAtrasados([])).toEqual([])
  })
})
