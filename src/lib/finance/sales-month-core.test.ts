import { describe, expect, it } from 'vitest'
import { emptyTotals } from '@/lib/sales/metrics-core'
import { resolveDreGroup } from './dre-core'
import { buildCashflow, cashItems, makeScope, type LedgerAccount, type LedgerEntry } from './ledger'
import { sumMoney } from './money'
import { dealRevenueComponents } from './result-centers-core'
import { cashLines, checkSale, saleParts, type SaleInput } from './sales-month-core'

const sale = (o: Partial<SaleInput> = {}): SaleInput => ({ external: false, saleAmount: 100000, vehicles: [{ role: 'VENDIDO' }], debts: [], services: [], discountRequests: [], warrantySales: [], addOns: [], fiProducts: [], ...o })
const n = (o = {}) => ({ ...emptyTotals(), vendas: 1, carros: 1, ...o })
const noCost = (_s: string, f: number) => f
const get = (p: ReturnType<typeof saleParts>, k: string) => p.products.find((x) => x.key === k)

describe('saleParts', () => {
  const full = sale({
    discountAmount: 1000, documentationFee: 1500, warrantyPaidBy: 'CLIENTE',
    discountRequests: [{ status: 'APROVADO', approvedValue: 500 }, { status: 'RECUSADO', requestedValue: 9999 }],
    debts: [{ id: 'd1', type: 'DOCUMENTACAO', value: 300, responsavel: 'COMPRADOR' }, { id: 'd2', type: 'MULTA', value: 195.23 }],
    services: [{ id: 's1', name: 'Película', value: 450.1, kind: 'ESTETICA', cost: 200 }, { id: 's2', name: 'Prestamista', value: 890, kind: 'SEGURO' }],
    warrantySales: [{ id: 'w1', finalPrice: 2350, costValue: 1500, status: 'ATIVA' }],
  })
  it('soma igual à receita reconhecida na DRE', () => {
    const p = saleParts(full, n({ docs: 1, garantias: 1, spf: 1 }), noCost)
    expect(p.total).toBe(sumMoney(dealRevenueComponents(full as never).map((c) => c.amount)))
    expect(p.carValue).toBe(98500)
    expect(p.debts).toBe(195.23)
    expect(p.billed).toBe(sumMoney([p.total, -2350]))
    expect(get(p, 'DOCUMENTACAO')).toMatchObject({ qty: 1, value: 1800 })
    expect(get(p, 'GARANTIA')).toMatchObject({ qty: 1, value: 2350, cost: 1500 })
    expect(get(p, 'ESTETICA')).toMatchObject({ qty: 1, value: 450.1, cost: 200 })
  })
  it('custo lançado no financeiro vence o do cadastro', () => {
    expect(get(saleParts(full, n(), (s, f) => (s === 'NEG_SERV_s1' ? 250 : f)), 'ESTETICA')?.cost).toBe(250)
  })
  it('Unidas: sem desconto em dobro nem despachante em dobro', () => {
    const p = saleParts(sale({
      external: true, discountAmount: 4000, documentationFee: 1330, documentationPaidBy: 'CLIENTE',
      services: [{ id: 'a', name: 'Despachante', value: 1330, kind: 'DOCUMENTACAO', notes: 'Pago pelo cliente.' }, { id: 'b', name: 'Cotação Seguro Auto', value: 0, kind: 'SEGURO' }],
    }), n({ docs: 1 }), noCost)
    expect(p).toMatchObject({ carValue: 100000, productsValue: 1330, total: 101330 })
    expect(p.products).toHaveLength(1)
  })
  it('cortesia aparece separada e sem valor', () => {
    const p = saleParts(sale({ external: true, documentationFee: 1330, documentationPaidBy: 'LOJA', services: [{ id: 'a', name: 'Despachante', value: 0, kind: 'DOCUMENTACAO', notes: 'Gratuito (cortesia).' }] }), n(), noCost)
    expect(get(p, 'DOCUMENTACAO')).toMatchObject({ qty: 0, courtesy: 1, value: 0 })
  })
  it('seguro no contrato e na ficha entra uma vez e fica fora do saldo', () => {
    const p = saleParts(sale({ addOns: [[{ name: 'Seguro prestamista', kind: 'SEGURO', amount: 1500 }]], fiProducts: [{ name: 'Prestamista', value: 1500 }] }), n({ spf: 1 }), noCost)
    expect(get(p, 'SPF')).toMatchObject({ qty: 1, value: 1500 })
    expect(p).toMatchObject({ total: 101500, billed: 100000 })
  })
})

describe('checkSale', () => {
  const z = { posted: 0, received: 0, repasseIn: 0, repasseOut: 0, change: 0, external: false, billed: 1000 }
  it('venda da loja', () => {
    expect(checkSale(z)).toEqual({ status: 'SEM_LANCAMENTO', diff: -1000 })
    expect(checkSale({ ...z, posted: 1000, received: 400 }).status).toBe('A_RECEBER')
    expect(checkSale({ ...z, posted: 1000, received: 1000 }).status).toBe('RECEBIDA')
    expect(checkSale({ ...z, posted: 900 })).toEqual({ status: 'DIVERGENTE', diff: -100 })
    expect(checkSale({ ...z, posted: 1200, received: 1200, change: 200 }).status).toBe('RECEBIDA')
  })
  it('venda de terceiro: entrada = saída', () => {
    const e = { ...z, external: true }
    expect(checkSale(e).status).toBe('TERCEIRO')
    expect(checkSale({ ...e, repasseIn: 500, repasseOut: 500 }).status).toBe('REPASSADA')
    expect(checkSale({ ...e, repasseIn: 500 })).toEqual({ status: 'DIVERGENTE', diff: 500 })
  })
})

describe('entra e sai = fluxo de caixa', () => {
  const acc: LedgerAccount[] = [{ id: 'a', name: 'A', openingBalance: 0, openingDate: null, includeInTotal: true, active: true }, { id: 'b', name: 'B', openingBalance: 0, openingDate: null, includeInTotal: true, active: true }]
  const at = (d: string) => new Date(`${d}T15:00:00Z`)
  const e = (id: string, type: 'RECEITA' | 'DESPESA', status: LedgerEntry['status'], amount: number, d: string, o: Partial<LedgerEntry> = {}): LedgerEntry =>
    ({ id, type, status, amount, dueDate: at(d), paidDate: status === 'PREVISTO' ? null : at(d), accountId: 'a', ...o })
  it('mesmos totais, com vencido no mês atual e transferência fora', () => {
    const today = '2026-12-26'
    const realized = [e('1', 'RECEITA', 'RECEBIDO', 0.1, '2026-12-01'), e('2', 'RECEITA', 'RECEBIDO', 0.2, '2026-12-02'), e('3', 'DESPESA', 'PAGO', 50, '2026-11-30'),
      e('t1', 'DESPESA', 'PAGO', 9, '2026-12-03', { transferGroupId: 'g' }), e('t2', 'RECEITA', 'RECEBIDO', 9, '2026-12-03', { transferGroupId: 'g', accountId: 'b' })]
    const pending = [e('4', 'DESPESA', 'PREVISTO', 70, '2026-10-10'), e('5', 'DESPESA', 'PREVISTO', 30, '2027-01-05')]
    const all = cashItems(realized, pending, makeScope(acc, 'all'), { today, includeOverdue: true, consolidated: true })
    const items = [...all.realized, ...all.pending]
    const { ins, outs } = cashLines(items.filter((x) => x.ymd.startsWith('2026-12')).map((x) => ({ ...x, id: x.entry.id, description: '', counterparty: null, dealId: null, key: 'k', label: 'k', help: null })))
    const [b] = buildCashflow({ from: '2026-12-01', to: '2026-12-31', today, granularity: 'month', items, startBalance: 0, currentBalance: null })
    expect([ins[0].done, outs[0].open]).toEqual([0.3, 70])
    expect([b.realizedIn, b.projectedOut]).toEqual([0.3, 70])
    expect(all.overdue).toEqual({ count: 1, in: 0, out: 70 })
  })
  it('repasse de terceiro não é receita nem custo, mesmo com categoria', () => {
    expect(resolveDreGroup({ type: 'DESPESA', source: 'FI_REPASSE_OUT_x', categoryId: 'c' }, () => 'CMV_AQUISICAO')).toBe('NAO_OPERACIONAL')
  })
})
