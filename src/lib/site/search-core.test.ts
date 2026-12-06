import { describe, expect, it } from 'vitest'
import { bodyCategory, bodyFromStored, colorKey, isAutomatic, parseBodies, queryScore, searchDoc, transmissionMatches } from './search-core'

describe('bodyCategory', () => {
  const car = (model: string, version = '', bodyType: string | null = null, brand = '') => bodyCategory({ model, version, bodyType, brand, vehicleType: 'CAR' })
  it('modelos sem carroceria cadastrada (parceiros)', () => {
    expect(car('Polo')).toBe('hatch')
    expect(car('T-cross')).toBe('suv')
    expect(car('Nivus')).toBe('suv')
    expect(car('Virtus')).toBe('sedan')
    expect(car('HB20S')).toBe('sedan')
    expect(car('HB20')).toBe('hatch')
    expect(car('Saveiro')).toBe('picape')
    expect(car('Ducato')).toBe('utilitario')
    expect(car('Spin')).toBe('minivan')
    expect(car('SPIN PREMIER 1.8 8V Econo.Flex 5p Aut.')).toBe('minivan')
  })
  it('palavra-chave na versão/modelo manda', () => {
    expect(car('Polo Sedan')).toBe('sedan')
    expect(car('Onix', 'Plus LTZ')).toBe('sedan')
    expect(car('Corolla')).toBe('sedan')
    expect(car('COROLLA CROSS')).toBe('suv')
    expect(car('Palio Weekend')).toBe('perua')
    expect(car('HILUX SW4')).toBe('suv')
    expect(car('Duster', 'Oroch 2.0')).toBe('picape')
    expect(car('Cruze Sport6')).toBe('hatch')
    expect(car('S10 Cabine Dupla')).toBe('picape')
  })
  it('modelo conhecido vence cadastro errado; desconhecido usa o cadastro', () => {
    expect(car('Toro', '', 'Hatch')).toBe('picape')
    expect(car('Virtus', '', 'Hatch')).toBe('sedan')
    expect(car('XPTO', '', 'SUV / Utilitário Esportivo')).toBe('suv')
    expect(car('XPTO')).toBeNull()
  })
  it('motos', () => {
    expect(bodyCategory({ vehicleType: 'MOTORCYCLE', model: 'HONDA BIZ 125', bodyType: 'Scooter' })).toBe('scooter')
    expect(bodyCategory({ brand: 'Honda', model: 'HONDA CG 150 MIX' , vehicleType: 'MOTORCYCLE' })).toBe('street')
    expect(bodyCategory({ brand: 'YAMAHA', model: 'XTZ LANDER 250' })).toBe('trail')
    expect(bodyCategory({ vehicleType: 'MOTORCYCLE', model: 'METEOR 350', bodyType: 'Custom' })).toBe('custom')
  })
})

describe('bodyFromStored', () => {
  it('rótulos do cadastro', () => {
    expect(bodyFromStored('SUV / Utilitário Esportivo')).toBe('suv')
    expect(bodyFromStored('Sedã')).toBe('sedan')
    expect(bodyFromStored('Picapes')).toBe('picape')
    expect(bodyFromStored('Van/Utilitário')).toBe('utilitario')
    expect(bodyFromStored('Wagon/Perua')).toBe('perua')
    expect(bodyFromStored('Conversível/Cupê')).toBe('cupe')
    expect(bodyFromStored('')).toBeNull()
  })
})

describe('cor, câmbio e busca', () => {
  it('cores unificadas', () => {
    expect(colorKey('PRETA')).toBe('Preto')
    expect(colorKey('preta')).toBe('Preto')
    expect(colorKey('VERMELHA')).toBe('Vermelho')
    expect(colorKey('Cinza Grafite')).toBe('Cinza')
    expect(colorKey('')).toBeNull()
  })
  it('automático amplo', () => {
    expect(isAutomatic('CVT')).toBe(true)
    expect(isAutomatic('Automático')).toBe(true)
    expect(isAutomatic('MANUAL')).toBe(false)
    expect(transmissionMatches('auto', 'AUTOMATIZADO')).toBe(true)
    expect(transmissionMatches('manual', 'MANUAL')).toBe(true)
    expect(transmissionMatches('AUTOMATICO', 'Automático')).toBe(true)
  })
  const virtus = searchDoc({ brand: 'Volkswagen', model: 'Virtus', others: ['Highline 1.0 200 TSI', 2022, 'Branco'], body: 'sedan', automatic: true })
  const tcross = searchDoc({ brand: 'VW - VolksWagen', model: 'T-Cross', others: ['Comfortline 1.0 TSI', 2023, 'Preto'], body: 'suv', automatic: true })
  const onix = searchDoc({ brand: 'GM - Chevrolet', model: 'Onix', others: ['LT 1.0 Turbo', 2021, 'Prata'], body: 'hatch', automatic: false })
  it('todas as palavras, em qualquer ordem, com sinônimos', () => {
    expect(queryScore(virtus, 'sedan automático 2022')).toBeGreaterThan(0)
    expect(queryScore(virtus, 'virtus branco')).toBeGreaterThan(0)
    expect(queryScore(virtus, 'virtus preto')).toBe(0)
    expect(queryScore(virtus, '')).toBeGreaterThan(0)
  })
  it('grafias do modelo e apelidos de marca', () => {
    for (const q of ['t-cross', 'tcross', 't cross', 'T-CROSS', 'vw tcross', 'volks t-cross']) expect(queryScore(tcross, q), q).toBeGreaterThan(0)
    expect(queryScore(onix, 'gm onix')).toBeGreaterThan(0)
    expect(queryScore(onix, 'chevrolet onix 1.0')).toBeGreaterThan(0)
    expect(queryScore(virtus, 'vw virtus')).toBeGreaterThan(0)
  })
  it('não casa por letra ou pedaço solto', () => {
    expect(queryScore(virtus, 'cross')).toBe(0)
    expect(queryScore(onix, 't')).toBe(0)
    expect(queryScore(virtus, 'suv')).toBe(0)
    expect(queryScore(onix, '2022')).toBe(0)
  })
  it('tolera um erro de digitação', () => {
    expect(queryScore(virtus, 'virtos')).toBeGreaterThan(0)
  })
  it('modelo exato pontua mais que versão', () => {
    const polo = searchDoc({ brand: 'Volkswagen', model: 'Polo', others: ['Track'], body: 'hatch', automatic: false })
    const virtusPolo = searchDoc({ brand: 'Volkswagen', model: 'Virtus', others: ['Polo Sedan'], body: 'sedan', automatic: false })
    expect(queryScore(polo, 'polo')).toBeGreaterThan(queryScore(virtusPolo, 'polo'))
  })
  it('lista de carrocerias da URL', () => {
    expect(parseBodies('suv,sedan,xx')).toEqual(['suv', 'sedan'])
    expect(parseBodies(['suv', 'hatch'])).toEqual(['suv', 'hatch'])
  })
})

describe('busca sem falso acerto', () => {
  it('"s10" não casa com "TSI 1.0"; "hb20" casa com "HB 20"', () => {
    const tcross = searchDoc({ brand: 'Volkswagen', model: 'T-Cross', others: ['1.0 200 TSI Total Flex'], body: 'suv', automatic: true })
    expect(queryScore(tcross, 's10')).toBe(0)
    const hb = searchDoc({ brand: 'Hyundai', model: 'HB 20', others: ['1.0 Sense'], body: 'hatch', automatic: false })
    expect(queryScore(hb, 'hb20')).toBeGreaterThan(0)
  })
})

describe('erro de digitação só no modelo', () => {
  it('"mobi" não casa com Mogi das Cruzes', () => {
    const polo = searchDoc({ brand: 'Volkswagen', model: 'Polo', others: ['1.0 TSI', 'Mogi das Cruzes', 'SP'], body: 'hatch', automatic: false })
    expect(queryScore(polo, 'mobi')).toBe(0)
    expect(queryScore(polo, 'mogi')).toBeGreaterThan(0)
  })
})
