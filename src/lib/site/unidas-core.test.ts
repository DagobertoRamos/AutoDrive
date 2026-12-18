import { describe, expect, it } from 'vitest'
import { DEFAULT_UNIDAS_MARKUP, UNIDAS_MARKUP_FAIXAS, dedupeUnidas, onePerPlate, parseUnidasConfig, splitUnidasTitle, transmissionFromTitle, unidasItem, unidasMarkup, unidasPhotos, unidasSearchUrl, unidasSitePrice, keepManualPrice, type UnidasApiCar } from './unidas-core'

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
    expect(parseUnidasConfig({ enabled: true, estado: 'SP' })).toEqual({ enabled: true, estado: 'sp', markup: DEFAULT_UNIDAS_MARKUP })
    expect(parseUnidasConfig({ enabled: true, estado: 'sao paulo' })).toBeNull()
    // config antiga com desconto: passa a usar as faixas padrão
    expect(parseUnidasConfig({ enabled: true, estado: 'sp', discount: 100 })?.markup).toEqual(DEFAULT_UNIDAS_MARKUP)
    // faixas próprias (fora de ordem) são ordenadas; sem faixa aberta → padrão
    // acréscimo gravado sem customMarkup (padrão antigo salvo pela importação) é ignorado
    expect(parseUnidasConfig({ enabled: true, estado: 'sp', markup: [{ upTo: null, add: 0 }] })?.markup).toEqual(DEFAULT_UNIDAS_MARKUP)
    expect(parseUnidasConfig({ enabled: true, estado: 'sp', customMarkup: true, markup: [{ upTo: null, add: 9000 }, { upTo: 50000, add: 1000 }] })?.markup)
      .toEqual([{ upTo: 50000, add: 1000 }, { upTo: null, add: 9000 }])
    expect(parseUnidasConfig({ enabled: true, estado: 'sp', customMarkup: true, markup: [{ upTo: 50000, add: 1000 }] })?.markup).toEqual(DEFAULT_UNIDAS_MARKUP)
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

  it('padrão: preço da Unidas + R$ 4.000 em cada carro', () => {
    expect(unidasMarkup(60990)).toBe(4000)
    expect(unidasSitePrice(54500)).toBe(58500)
    expect(unidasSitePrice(99990)).toBe(103990)
    expect(unidasSitePrice(219900)).toBe(223900)
  })

  it('acréscimo por faixa, quando configurado (limites exatos)', () => {
    const F = UNIDAS_MARKUP_FAIXAS
    expect(unidasMarkup(60990, F)).toBe(2500)
    expect(unidasMarkup(99999.99, F)).toBe(2500)
    expect(unidasMarkup(100000, F)).toBe(4000)
    expect(unidasMarkup(199999.99, F)).toBe(4000)
    expect(unidasMarkup(200000, F)).toBe(7000)
    expect(unidasSitePrice(159900, F)).toBe(163900)
    expect(unidasItem(car, F)!.price).toBe(63490)
  })

  it('carro completo, preço da Unidas + R$ 4.000', () => {
    const i = unidasItem(car)!
    expect(i.extId).toBe('unidas:343426')
    expect(i.price).toBe(64990)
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
    expect(unidasItem({ ...car, valor: 0 })).toBeNull()
    expect(unidasItem({ ...car, veiculo: ' ' })).toBeNull()
    expect(unidasItem({ ...car, ativo: false })).toBeNull()
  })
})

describe('câmbio da Unidas', () => {
  it('nome do carro vence o campo câmbio cadastrado errado', () => {
    const base = { id: 1, valor: 70000, ativo: true }
    const manual = unidasItem({ ...base, veiculo: 'HYUNDAI HB20 1.0 12V FLEX COMFORT PLUS MANUAL', slug: 'HYUNDAI-HB20-1.0 12V FLEX COMFORT PLUS MANUAL-2024-2025-Automático-Flex-Branco-1' })
    expect(manual?.transmission).toBe('MANUAL')
    const auto = unidasItem({ ...base, veiculo: 'HYUNDAI HB20 1.0 TGDI FLEX COMFORT PLUS AUTOMÁTICO', slug: 'HYUNDAI-HB20-1.0 TGDI FLEX COMFORT PLUS AUTOMÁTICO-2024-2025-Manual-Flex-Azul-2' })
    expect(auto?.transmission).toBe('AUTOMATICO')
    const sem = unidasItem({ ...base, veiculo: 'JEEP COMPASS 1.3 T270 LONGITUDE', slug: 'JEEP-COMPASS-1.3 T270 LONGITUDE-2024-2025-Automático-Flex-Preto-3' })
    expect(sem?.transmission).toBe('AUTOMATICO')
  })
  it('apelidos de câmbio', () => {
    expect(transmissionFromTitle('RENAULT DUSTER 1.6 16V SCE FLEX ICONIC PLUS X-TRONIC')).toBe('CVT')
    expect(transmissionFromTitle('TOYOTA COROLLA 2.0 XEI CVT')).toBe('CVT')
    expect(transmissionFromTitle('VW POLO 1.0 TSI HIGHLINE AUT')).toBe('AUTOMATICO')
    expect(transmissionFromTitle('JEEP COMPASS 1.3 T270 LONGITUDE')).toBeNull()
  })
})

describe('uma por placa', () => {
  const it3 = (id: number, plate: string | null, unidasPrice: number) => ({ extId: `unidas:${id}`, plate, unidasPrice })
  it('fica só o mais barato de cada placa; sem placa passa', () => {
    const r = onePerPlate([it3(1, 'ABC1D23', 90_000), it3(2, 'ABC1D23', 85_000), it3(3, null, 50_000), it3(4, 'XYZ9A88', 70_000)], {})
    expect(r.items.map((x) => x.extId)).toEqual(['unidas:2', 'unidas:3', 'unidas:4'])
  })
  it('empate de preço → o que já está no ar', () => {
    const r = onePerPlate([it3(1, 'ABC1D23', 80_000), it3(2, 'ABC1D23', 80_000)], { 'unidas:2': 'v2' }, new Set(['v2']))
    expect(r.items.map((x) => x.extId)).toEqual(['unidas:2'])
  })
  it('vencedor novo reaproveita a ficha de outra loja da mesma placa', () => {
    const r = onePerPlate([it3(1, 'ABC1D23', 90_000), it3(2, 'ABC1D23', 85_000)], { 'unidas:1': 'v1' }, new Set(['v1']))
    expect(r.items.map((x) => x.extId)).toEqual(['unidas:2'])
    expect(r.map['unidas:2']).toBe('v1')
  })
})

describe('keepManualPrice', () => {
  const at = new Date('2026-12-18T14:40:00Z')
  it('sem precificação manual, a importação manda', () => {
    expect(keepManualPrice({ pricedAt: null, salePrice: 99900 }, 85975)).toBe(false)
  })
  it('preço manual acima do custo Unidas é mantido', () => {
    expect(keepManualPrice({ pricedAt: at, salePrice: 99900, promoPrice: 91900, isPromo: true }, 85975)).toBe(true)
  })
  it('promoção abaixo do custo Unidas volta ao preço da importação', () => {
    expect(keepManualPrice({ pricedAt: at, salePrice: 99900, promoPrice: 84000, isPromo: true }, 85975)).toBe(false)
  })
  it('promoção desligada usa o preço de venda', () => {
    expect(keepManualPrice({ pricedAt: at, salePrice: 90000, promoPrice: 1000, isPromo: false }, 85975)).toBe(true)
  })
})
