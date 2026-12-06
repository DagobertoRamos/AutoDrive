// Testes da tabela de taxas (simulação do F&I).
import { describe, it, expect } from 'vitest'
import { availableTerms, cetMonthly, DEFAULT_RATE_TABLE, MARKET_TEMPLATE, parseRateTable, rateTableSchema, simulateWith, type RateTable } from './rate-table-core'
import { decideFi } from '../fi-permissions-core'

const now = new Date('2026-12-06T12:00:00Z')
const market: RateTable = { ...DEFAULT_RATE_TABLE, ...MARKET_TEMPLATE }

describe('simulateWith — tabela padrão', () => {
  it('reproduz a simulação do site (80 mil, 20 mil de entrada, 48x a 2,2%)', () => {
    const r = simulateWith(DEFAULT_RATE_TABLE, { vehicleValue: 80000, downPayment: 20000, installments: 48, now })
    expect(r.prestamista).toBeCloseTo(5600, 2)
    expect(r.fees).toBe(1730)
    expect(r.iof).toBeCloseTo(2271.04, 1)
    expect(r.installmentValue).toBeCloseTo(2362.45, 1)
    expect(r.rate).toBeCloseTo(0.022, 6)
    expect(r.issues).toEqual([])
  })
  it('taxas por prazo: 12x 2,7 · 24/36x 2,4 · 48/60x 2,2', () => {
    const rate = (n: number) => simulateWith(DEFAULT_RATE_TABLE, { vehicleValue: 50000, downPayment: 10000, installments: n, now }).rate
    expect([rate(12), rate(24), rate(36), rate(48), rate(60)].map((x) => Math.round(x * 10000) / 10000)).toEqual([0.027, 0.024, 0.024, 0.022, 0.022])
  })
  it('CET fica acima da taxa nominal (seguro, tarifas e IOF)', () => {
    const r = simulateWith(DEFAULT_RATE_TABLE, { vehicleValue: 80000, downPayment: 20000, installments: 48, now })
    expect(r.cetMonthly!).toBeGreaterThan(r.rate)
    expect(r.cetYearly!).toBeGreaterThan(r.cetMonthly! * 12)
  })
  it('sem valor a financiar não cobra nada', () => {
    const r = simulateWith(DEFAULT_RATE_TABLE, { vehicleValue: 50000, downPayment: 50000, installments: 48, now })
    expect(r.financed).toBe(0); expect(r.installmentValue).toBe(0)
  })
})

describe('política de crédito', () => {
  it('carro antigo: prazo limitado e taxa maior; muito antigo: fora da política', () => {
    expect(availableTerms(market, 10)).toEqual([12, 24, 36, 48])
    expect(availableTerms(market, 14)).toEqual([12, 24, 36])
    expect(availableTerms(market, 20)).toEqual([])
    const r = simulateWith(market, { vehicleValue: 60000, downPayment: 12000, installments: 48, modelYear: 2016, now })
    expect(r.ageAdjust).toBeCloseTo(0.003, 6)
  })
  it('mais entrada = taxa menor', () => {
    const low = simulateWith(market, { vehicleValue: 60000, downPayment: 6000, installments: 48, modelYear: 2022, now })
    const high = simulateWith(market, { vehicleValue: 60000, downPayment: 30000, installments: 48, modelYear: 2022, now })
    expect(low.rate).toBeGreaterThan(high.rate)
  })
  it('avisa entrada mínima e prazo fora da faixa', () => {
    const t = { ...market, minDownPct: 20 }
    const r = simulateWith(t, { vehicleValue: 60000, downPayment: 5000, installments: 60, modelYear: 2012, now })
    expect(r.issues.join(' ')).toMatch(/prazo máximo é 36x/)
    expect(r.issues.join(' ')).toMatch(/Entrada mínima/)
  })
})

describe('validação e permissão', () => {
  it('rejeita prazo repetido e tabela sem prazo ativo', () => {
    expect(rateTableSchema.safeParse({ ...DEFAULT_RATE_TABLE, rates: [{ installments: 48, rate: 2, active: true }, { installments: 48, rate: 3, active: true }] }).success).toBe(false)
    expect(rateTableSchema.safeParse({ ...DEFAULT_RATE_TABLE, rates: [{ installments: 48, rate: 2, active: false }] }).success).toBe(false)
  })
  it('valor salvo inválido cai no padrão', () => {
    expect(parseRateTable({ rates: 'x' })).toEqual(DEFAULT_RATE_TABLE)
  })
  it('cetMonthly devolve a própria taxa quando não há custos', () => {
    const pmt = (10000 * 0.02) / (1 - Math.pow(1.02, -24))
    expect(cetMonthly(10000, pmt, 24)!).toBeCloseTo(0.02, 6)
  })
  it('configurarTaxas: padrão para ADM/gerência geral/adm/financeiro; vendedor não', () => {
    expect(decideFi(null, 'configurarTaxas', 'FINANCEIRO')).toBe(true)
    expect(decideFi(null, 'configurarTaxas', 'VENDEDOR')).toBe(false)
    expect(decideFi({ _v: 2, configurarTaxas: ['GERENTE'] }, 'configurarTaxas', 'GERENTE')).toBe(true)
  })
})
