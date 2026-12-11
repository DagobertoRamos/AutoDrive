import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROMOCOES, comissaoPromocional, errosDaPromocao, janelaDasPromocoes, normalizePromocoes, promocoesQueValem, valoresComPromocao,
} from './promocoes'
import { DEFAULT_TRIMESTRAL_VALORES } from './trimestral'

const tp = (over: Record<string, unknown> = {}) => normalizePromocoes({ promocoes: [{ ...DEFAULT_PROMOCOES.promocoes[0], ativo: true, inicio: '2026-12-01', fim: '2026-12-31', ...over }] })

describe('promoções de comissão', () => {
  it('sem configuração: TP cadastrada e desligada', () => {
    const c = normalizePromocoes(null)
    expect(c.promocoes).toHaveLength(1)
    expect(c.promocoes[0]).toMatchObject({ id: 'tp', ativo: false, comissaoPct: 1.6, alcance: 'MARCADAS' })
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-10', placa: 'ABC1D23', marcadas: ['tp'] })).toHaveLength(0)
  })

  it('MARCADAS: só a ficha marcada, dentro do período', () => {
    const c = tp()
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-10', placa: null, marcadas: ['tp'] })).toHaveLength(1)
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-10', placa: null, marcadas: [] })).toHaveLength(0)
    expect(promocoesQueValem(c, { faturadaEm: '2026-11-30', placa: null, marcadas: ['tp'] })).toHaveLength(0)
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-31', placa: null, marcadas: ['tp'] })).toHaveLength(1)
    expect(promocoesQueValem(c, { faturadaEm: null, placa: null, marcadas: ['tp'] })).toHaveLength(0) // não faturada
  })

  it('PLACAS e TODAS', () => {
    const c = tp({ alcance: 'PLACAS', placas: 'abc-1d23, XYZ9K88' })
    expect(c.promocoes[0].placas).toEqual(['ABC1D23', 'XYZ9K88'])
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-05', placa: 'ABC1D23', marcadas: [] })).toHaveLength(1)
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-05', placa: 'QQQ1A11', marcadas: [] })).toHaveLength(0)
    expect(promocoesQueValem(tp({ alcance: 'TODAS' }), { faturadaEm: '2026-12-05', placa: null, marcadas: [] })).toHaveLength(1)
  })

  it('CUPOM: prefixo do cupom da ficha (ex.: SUPERTP) ou marcada à mão', () => {
    const c = tp({ alcance: 'CUPOM', cupons: 'supertp', comissaoPct: 1.8 })
    expect(c.promocoes[0].cupons).toEqual(['SUPERTP'])
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-05', placa: null, cupom: 'SUPERTP7KDEZ26', marcadas: [] })).toHaveLength(1)
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-05', placa: null, cupom: 'BLACK10', marcadas: [] })).toHaveLength(0)
    expect(promocoesQueValem(c, { faturadaEm: '2026-12-05', placa: null, cupom: null, marcadas: ['tp'] })).toHaveLength(1)
    expect(promocoesQueValem(c, { faturadaEm: null, placa: null, cupom: 'SUPERTP7KDEZ26', marcadas: [] })).toHaveLength(0) // não faturada
  })

  it('datas em branco = sem limite', () => {
    const c = tp({ inicio: null, fim: null })
    expect(promocoesQueValem(c, { faturadaEm: '2020-01-01', placa: null, marcadas: ['tp'] })).toHaveLength(1)
    const soInicio = tp({ fim: null })
    expect(promocoesQueValem(soInicio, { faturadaEm: '2027-06-01', placa: null, marcadas: ['tp'] })).toHaveLength(1)
    expect(promocoesQueValem(soInicio, { faturadaEm: '2026-11-30', placa: null, marcadas: ['tp'] })).toHaveLength(0)
  })

  it('comissão: 1,6% substitui 0,8%, nunca reduz', () => {
    const p = tp().promocoes
    expect(comissaoPromocional(p, 0.8)?.pct).toBe(1.6)
    expect(comissaoPromocional(p, 2)).toBeNull()
    expect(comissaoPromocional(tp({ comissaoPct: null }).promocoes, 0.8)).toBeNull()
  })

  it('itens do trimestral: maior valor vence', () => {
    const p = tp({ itens: { retorno: [200, null, '', 300, null], doc: '120', troca: 50 } }).promocoes
    const { valores, aplicadas } = valoresComPromocao(DEFAULT_TRIMESTRAL_VALORES, p)
    expect(valores.retorno).toEqual([200, 200, 300, 400, 500])
    expect(valores.doc).toBe(120)
    expect(valores.troca).toBe(100) // 50 < 100: não reduz
    expect(aplicadas).toHaveLength(1)
  })

  it('validação para ligar', () => {
    const semData = normalizePromocoes({ promocoes: [{ nome: 'X', ativo: true, comissaoPct: 1.6 }] }).promocoes[0]
    expect(errosDaPromocao(semData)).toEqual([]) // datas em branco = sem limite
    const cupomVazio = normalizePromocoes({ promocoes: [{ nome: 'X', ativo: true, alcance: 'CUPOM', comissaoPct: 1.8 }] }).promocoes[0]
    expect(errosDaPromocao(cupomVazio).join()).toMatch(/cupom/)
    const invertida = normalizePromocoes({ promocoes: [{ nome: 'X', inicio: '2026-12-10', fim: '2026-12-01' }] }).promocoes[0]
    expect(errosDaPromocao(invertida).join()).toMatch(/antes do início/)
    expect(errosDaPromocao(tp().promocoes[0])).toEqual([])
  })

  it('janela junta configuração antiga e nova', () => {
    expect(janelaDasPromocoes(tp(), tp({ inicio: '2026-11-15', fim: '2026-12-20' }))).toEqual({ de: '2026-11-15', ate: '2026-12-31' })
    expect(janelaDasPromocoes(normalizePromocoes(null))).toEqual({ de: '0000-01-01', ate: '9999-12-31' })
    expect(janelaDasPromocoes({ promocoes: [] })).toBeNull()
  })
})
