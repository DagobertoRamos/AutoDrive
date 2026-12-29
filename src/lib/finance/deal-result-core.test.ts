import { describe, expect, it } from 'vitest'
import { vehicleProfit } from './reports-core'
import { dealResult, documentationCharge, groupServices, saleDiscount, thirdPartyCarProfit } from './deal-result-core'

describe('dealResult', () => {
  it('soma receitas e custos da venda completa', () => {
    const r = dealResult({
      vehicleSale: 100_000, discount: 2_000,
      vehicleCost: { acquisition: 80_000, preparation: 3_000, documentation: 500 },
      fi: 1_800,
      services: [{ kind: 'GARANTIA', label: 'Garantia', charged: 2_350, cost: 1_500 }, { kind: 'DOCUMENTACAO', label: 'Documentação', charged: 1_500, cost: 725 }],
      storeDebts: 300, commissions: 1_200,
    })
    expect(r.revenue.total).toBe(98_000 + 3_850 + 1_800)
    expect(r.cost.total).toBe(83_500 + 2_225 + 300 + 1_200)
    expect(r.profit).toBe(103_650 - 87_225)
    expect(r.vehicleMargin).toBe(14_500)
    expect(r.margin).toBeCloseTo((16_425 / 103_650) * 100, 1)
  })

  it('sem receita não tem margem', () => {
    const r = dealResult({ vehicleSale: 0, discount: 0, vehicleCost: { acquisition: 0, preparation: 0, documentation: 0 }, fi: 0, services: [], storeDebts: 0, commissions: 0 })
    expect(r.margin).toBeNull()
    expect(r.profit).toBe(0)
  })

  it('carro de terceiro: conta só a parte da loja', () => {
    const r = dealResult({
      external: true, vehicleSale: 80_000, discount: 1_000,
      vehicleCost: { acquisition: 75_000, preparation: 200, documentation: 0 },
      fi: 1_500, services: [{ kind: 'DOCUMENTACAO', label: 'Documentação', charged: 1_330, cost: 700 }],
      storeDebts: 0, commissions: 640,
    })
    expect(r.revenue).toEqual({ vehicle: 0, services: 1_330, fi: 1_500, total: 2_830 })
    expect(r.cost.vehicle).toBe(200)
    expect(r.profit).toBe(2_830 - 200 - 700 - 640)
    expect(r.lines.map((l) => l.key)).toEqual(['preparacao', 'fi', 'srv_DOCUMENTACAO_r', 'srv_DOCUMENTACAO_c', 'comissoes'])
    expect(r.lines.reduce((s, l) => s + l.sign * l.value, 0)).toBe(r.profit)
  })

  it('carro de terceiro: o lucro por veículo é igual ao resultado da negociação', () => {
    const r = dealResult({
      external: true, vehicleSale: 80_000, discount: 0, vehicleCost: { acquisition: 0, preparation: 200, documentation: 50 },
      fi: 1_500, services: [{ kind: 'DOCUMENTACAO', label: 'Documentação', charged: 1_330, cost: 700 }], storeDebts: 100, commissions: 640,
    })
    const p = vehicleProfit({ acquisition: 0, preparation: 200, documentation: 50, ...thirdPartyCarProfit(r) })
    expect(p.saleValue).toBe(530)
    expect(p.profit).toBe(r.profit)
    expect(thirdPartyCarProfit(r, 0.5)).toEqual({ saleValue: 265, commissions: 320, fiReturn: 750 })
  })

  it('venda de terceiro: o preço já vem com o desconto', () => {
    expect(saleDiscount(true, 5_200, [300])).toBe(0)
    expect(saleDiscount(false, 5_200, [300])).toBe(5_500)
  })

  it('venda de terceiro: a taxa de documentação conta uma vez só', () => {
    expect(documentationCharge({ external: true, fee: 1_330, paidByStore: false })).toEqual({ fee: 1_330, serviceRepeats: true })
    expect(documentationCharge({ external: true, fee: 0, paidByStore: false })).toEqual({ fee: 0, serviceRepeats: false })
    expect(documentationCharge({ external: true, fee: 1_330, paidByStore: true })).toEqual({ fee: 0, serviceRepeats: false })
    expect(documentationCharge({ external: false, fee: 1_330, paidByStore: true })).toEqual({ fee: 1_330, serviceRepeats: false })
  })

  it('agrupa serviços do mesmo tipo', () => {
    expect(groupServices([
      { kind: 'ESTETICA', label: 'Estética', charged: 100.1, cost: 50 },
      { kind: 'ESTETICA', label: 'Estética', charged: 200.2, cost: 25.5 },
    ])).toEqual([{ kind: 'ESTETICA', label: 'Estética', charged: 300.3, cost: 75.5 }])
  })
})
