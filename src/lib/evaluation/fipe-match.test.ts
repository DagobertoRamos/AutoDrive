import { describe, it, expect } from 'vitest'
import { pickFipeYear, parseFipePrice, topFipeMatches, rankFipeMatches, tokenizeVehicleName, normalizeBrandName } from './fipe-match'

const years = [
  { code: '2014-5', name: '2014 Flex' },
  { code: '2013-1', name: '2013 Gasolina' },
  { code: '2013-5', name: '2013 Flex' },
  { code: '2012-5', name: '2012 Flex' },
]

describe('pickFipeYear', () => {
  it('ano único → escolhe direto', () => {
    expect(pickFipeYear(years, 2014).pick?.code).toBe('2014-5')
  })
  it('ano com 2 combustíveis → desempata pelo combustível', () => {
    expect(pickFipeYear(years, 2013, 'FLEX').pick?.code).toBe('2013-5')
    expect(pickFipeYear(years, 2013, 'Álcool/Gasolina').pick?.code).toBe('2013-5')
    expect(pickFipeYear(years, 2013, 'Gasolina').pick?.code).toBe('2013-1')
  })
  it('sem combustível → devolve as opções para o usuário escolher', () => {
    const r = pickFipeYear(years, 2013, null)
    expect(r.pick).toBeNull()
    expect(r.options.map((o) => o.code)).toEqual(['2013-1', '2013-5'])
  })
  it('ano inexistente → nada', () => {
    expect(pickFipeYear(years, 2005)).toEqual({ pick: null, options: [] })
  })
})

describe('helpers FIPE', () => {
  it('parseFipePrice', () => {
    expect(parseFipePrice('R$ 32.450,00')).toBe(32450)
    expect(parseFipePrice('')).toBeNull()
  })
  it('topFipeMatches devolve os empatados no melhor score', () => {
    const list = [
      { code: '1', name: 'TIIDA S 1.8/1.8 Flex 16V Aut.' },
      { code: '2', name: 'TIIDA S 1.8/1.8 Flex 16V Mec.' },
      { code: '3', name: 'MARCH 1.0' },
    ]
    expect(topFipeMatches(list, 'TIIDA 18SL FLEX').map((m) => m.code).sort()).toEqual(['1', '2'])
  })
  it('normalizeBrandName resolve apelidos', () => {
    expect(normalizeBrandName('VW - VolksWagen')).toBe('VOLKSWAGEN')
    expect(normalizeBrandName('NISSAN')).toBe(normalizeBrandName('Nissan'))
  })
})

describe('cilindrada e acabamento pesam na escolha da versão', () => {
  it('tokeniza a cilindrada inteira', () => {
    expect(tokenizeVehicleName('FIT LX 1.4 16V FLEX')).toEqual(['FIT', 'LX', '14', '16V', 'FLEX'])
    expect(tokenizeVehicleName('TIIDA S 1.8/1.8 Flex')).toEqual(['TIIDA', '18', '18', 'FLEX'])
  })
  it('Onix LT 1.0 2019: LT 1.0 vence Joy 1.0 e LT 1.4', () => {
    const list = [
      { code: 'joy', name: 'ONIX HATCH Joy 1.0 8V Flex 5p Mec.' },
      { code: 'lt14', name: 'ONIX HATCH LT 1.4 8V FlexPower 5p Mec.' },
      { code: 'lt10', name: 'ONIX HATCH LT 1.0 8V FlexPower 5p Mec.' },
      { code: 'activ', name: 'ONIX HATCH ACTIV 1.4 8V Flex 5p Mec.' },
    ]
    const r = rankFipeMatches(list, 'ONIX HATCH LT 1.0 12V Flex 5p Mec. 1.0MT LT')
    expect(r[0].item.code).toBe('lt10')
    expect(r[0].score).toBeGreaterThan(r[1].score)
  })
})

describe('abreviações do CRLV', () => {
  it('separa cilindrada colada e traduz câmbio/acabamento', () => {
    expect(tokenizeVehicleName('ONIX 1.0MT LT')).toEqual(['ONIX', '10', 'MEC', 'LT'])
    expect(tokenizeVehicleName('COROLLA XEI20FLEX')).toEqual(['COROLLA', 'XEI', '20', 'FLEX'])
    expect(tokenizeVehicleName('NIVUS HL TSI')).toEqual(['NIVUS', 'HIGHLINE', 'TSI'])
    expect(tokenizeVehicleName('GOL 1.0L')).toEqual(['GOL', '10'])
    expect(tokenizeVehicleName('HB20 16V 5P')).toEqual(['HB20', '16V', '5P'])
  })
  it('câmbio oposto ao do documento perde', () => {
    const list = [
      { code: 'mec', name: 'Fit LX 1.5 Flexone 16V 5p Mec.' },
      { code: 'aut', name: 'Fit LX 1.5 Flexone 16V 5p Aut.' },
    ]
    expect(rankFipeMatches(list, 'FIT LX CVT')[0].item.code).toBe('aut')
  })
})
