import { describe, it, expect } from 'vitest'
import { montarRelatorioClientes, mascararDocumento, escolherGranularidade, type FichaClienteRow } from './report-clientes-core'

let n = 0
const row = (over: Partial<FichaClienteRow>): FichaClienteRow => ({
  id: `f${++n}`, code: `FI-${n}`, createdAt: new Date('2026-12-01T15:00:00Z'), status: 'ENVIADA', originMeta: null,
  proponentId: `p${n}`, nome: 'Cliente', cpf: null, cnpj: null, personType: 'PF', ...over,
})

describe('relatório fichas × clientes', () => {
  it('conta total, clientes únicos e repetidas pelo CPF (com ou sem máscara)', () => {
    const r = montarRelatorioClientes([
      row({ cpf: '123.456.789-09', proponentId: 'a' }),
      row({ cpf: '12345678909', proponentId: 'b', createdAt: new Date('2026-12-02T15:00:00Z'), originMeta: { refeita: { fromId: 'f1' } } }),
      row({ cpf: '12345678909', proponentId: 'a', createdAt: new Date('2026-12-03T15:00:00Z') }),
      row({ cpf: '98765432100' }),
      row({ cpf: null }),
    ], { from: '2026-12-01', to: '2026-12-07' })
    expect(r.totalFichas).toBe(5)
    expect(r.clientesUnicos).toBe(3)
    expect(r.fichasRepetidas).toBe(2)
    expect(r.clientesComRepeticao).toBe(1)
    expect(r.fichasDeClientesRepetidos).toBe(3)
    expect(r.refeitas).toBe(1)
    expect(r.novasDoMesmoCliente).toBe(1)
    expect(r.semDocumento).toBe(1)
    expect(r.repetidos[0].documento).toBe('***.456.789-**')
    expect(r.repetidos[0].lista.map((f) => f.refeita)).toEqual([false, true, false])
    expect(r.granularidade).toBe('dia')
    expect(r.serie).toHaveLength(7)
    expect(r.serie[0]).toMatchObject({ rotulo: '01/12', fichas: 3, clientes: 3, repetidas: 0 })
  })

  it('PJ agrupa por CNPJ e a série respeita o fuso de SP', () => {
    const r = montarRelatorioClientes([
      row({ personType: 'PJ', cnpj: '12.345.678/0001-95', createdAt: new Date('2026-12-02T02:00:00Z') }), // 01/12 23h SP
      row({ personType: 'PJ', cnpj: '12345678000195', createdAt: new Date('2026-12-01T12:00:00Z') }),
    ], { from: '2026-12-01', to: '2026-12-01' })
    expect(r.clientesUnicos).toBe(1)
    expect(r.serie).toEqual([{ chave: '2026-12-01', rotulo: '01/12', fichas: 2, clientes: 1, repetidas: 1 }])
  })

  it('granularidade e máscara', () => {
    expect(escolherGranularidade('2026-12-01', '2026-12-31')).toBe('dia')
    expect(escolherGranularidade('2026-10-01', '2026-12-31')).toBe('semana')
    expect(escolherGranularidade('2026-01-01', '2026-12-31')).toBe('mes')
    expect(mascararDocumento('12345678000195')).toBe('**.345.678/0001-**')
  })

  it('sem fichas', () => {
    const r = montarRelatorioClientes([])
    expect(r).toMatchObject({ totalFichas: 0, clientesUnicos: 0, fichasRepetidas: 0, serie: [] })
  })
})
