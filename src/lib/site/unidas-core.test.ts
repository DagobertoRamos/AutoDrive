import { describe, expect, it } from 'vitest'
import { dedupeUnidas, parseUnidasConfig, splitUnidasTitle, unidasItem, unidasPhotos, unidasSearchUrl, type UnidasApiCar } from './unidas-core'

const car: UnidasApiCar = {
  id: 343426, placa: 'GTN-6E46', veiculo: 'CHEVROLET ONIX 1.0 FLEX MANUAL', valor: 60990, ativo: true,
  updatedAt: '2026-11-13T09:32:20', anoModelo: 2025, anoFabricacao: 2024, quilometragem: 48160,
  codigoLoja: 'VRC2', tituloLoja: 'Caxangá - Recife', cidadeLoja: 'Recife', ufEstadoLoja: 'pe',
  slug: 'CHEVROLET-ONIX-1.0 FLEX MANUAL-2024-2025-Manual-Flex-Vermelho-343426', corVeiculo: { nome: 'Vermelho' },
  fotos: [
    { ordem: 2, uri: 'https://www.autocerto.com/fotos/1/2_a.jpg?u=1' },
    { ordem: 1, uri: 'https://www.autocerto.com/fotos/1/1_a.jpg?u=1' },
    { ordem: 3, uri: 'https://www.autocerto.com/fotos/1/2_aselo.jpg?u=1' },
    { ordem: 4, uri: 'https://www.autocerto.com/fotos/1/2_a.jpg?u=2' },
  ],
}

describe('unidas-core', () => {
  it('config', () => {
    expect(parseUnidasConfig({ enabled: true, estado: 'SP' })).toEqual({ enabled: true, estado: 'sp', discount: 100 })
    expect(parseUnidasConfig({ enabled: true, estado: 'sao paulo' })).toBeNull()
    expect(parseUnidasConfig({ enabled: false, estado: 'sp', discount: 250 })?.discount).toBe(250)
  })

  it('url de busca por estado (pagina pelo Offset)', () => {
    expect(unidasSearchUrl('sp', 200)).toContain('Estado=sp&Ordenacao=Destaques&Pagina=1&ItensPorPagina=100&Offset=200')
  })

  it('remove repetidos', () => {
    expect(dedupeUnidas([{ extId: 'a' }, { extId: 'b' }, { extId: 'a' }]).map((x) => x.extId)).toEqual(['a', 'b'])
  })

  it('título → marca/modelo/versão', () => {
    expect(splitUnidasTitle('CHEVROLET ONIX 1.0 FLEX MANUAL')).toEqual({ brand: 'Chevrolet', model: 'Onix', version: '1.0 Flex Manual' })
    expect(splitUnidasTitle('VW POLO 1.0 TSI')).toEqual({ brand: 'Volkswagen', model: 'Polo', version: '1.0 TSI' })
    expect(splitUnidasTitle('LAND ROVER DISCOVERY SPORT')).toMatchObject({ brand: 'Land Rover', model: 'Discovery' })
    expect(splitUnidasTitle('BYD DOLPHIN MINI')).toMatchObject({ brand: 'BYD', model: 'Dolphin' })
    expect(splitUnidasTitle('VOLKSWAGEN T-CROSS 1.0 TSI')).toMatchObject({ brand: 'Volkswagen', model: 'T-Cross' })
  })

  it('fotos em ordem, sem selo nem repetidas', () => {
    expect(unidasPhotos(car.fotos)).toEqual(['https://www.autocerto.com/fotos/1/1_a.jpg?u=1', 'https://www.autocerto.com/fotos/1/2_a.jpg?u=1'])
  })

  it('carro completo com desconto', () => {
    const i = unidasItem(car, 100)!
    expect(i.extId).toBe('unidas:343426')
    expect(i.price).toBe(60890)
    expect(i.unidasPrice).toBe(60990)
    expect(i.plate).toBe('GTN6E46')
    expect(i.fuel).toBe('FLEX')
    expect(i.transmission).toBe('MANUAL')
    expect(i.year).toBe(2024)
    expect(i.modelYear).toBe(2025)
    expect(i.store).toEqual({ code: 'VRC2', name: 'Caxangá - Recife', city: 'Recife', uf: 'PE' })
    expect(i.sourceUrl).toBe('https://seminovos.unidas.com.br/veiculo/chevrolet-onix-1-0-flex-manual-2024-manual-flex-vermelho-343426')
  })

  it('descarta sem preço, sem título ou inativo', () => {
    expect(unidasItem({ ...car, valor: 0 }, 100)).toBeNull()
    expect(unidasItem({ ...car, veiculo: ' ' }, 100)).toBeNull()
    expect(unidasItem({ ...car, ativo: false }, 100)).toBeNull()
  })
})
