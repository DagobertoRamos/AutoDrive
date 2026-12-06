import { describe, expect, it } from 'vitest'
import { bodyCategory, bodyFromStored, colorKey, isAutomatic, matchesQuery, parseBodies, searchHaystack, transmissionMatches } from './search-core'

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
  it('todas as palavras, em qualquer ordem, com sinônimos', () => {
    const h = searchHaystack(['Volkswagen', 'Virtus', 'Highline', 2022, 'Branco'], 'sedan', true)
    expect(matchesQuery(h, 'sedan automático 2022')).toBe(true)
    expect(matchesQuery(h, 'virtus branco')).toBe(true)
    expect(matchesQuery(h, 'virtus preto')).toBe(false)
    expect(matchesQuery(h, '')).toBe(true)
  })
  it('lista de carrocerias da URL', () => {
    expect(parseBodies('suv,sedan,xx')).toEqual(['suv', 'sedan'])
    expect(parseBodies(['suv', 'hatch'])).toEqual(['suv', 'hatch'])
  })
})
