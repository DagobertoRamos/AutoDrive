import { describe, expect, it } from 'vitest'
import { analiseDaVenda, fichaDaVenda, pagoNoFandi, situacaoPaga, type FichaCand, type SubLite } from './invoiced-core'

const sub = (o: Partial<SubLite> = {}): SubLite => ({ id: 's', status: 'APROVADA', active: true, approvedAmount: 50000, pago: null, ...o })
const pago = (financiado: number) => ({ banco: 'C6', financiado, parcela: 1000, prazo: 48, contrato: null })
const ficha = (o: Partial<FichaCand> = {}): FichaCand => ({ id: 'f', status: 'APROVADA', linked: false, doc: '52998224725', phone: '11999990000', plate: 'TST1A23', subs: [sub()], ...o })
const venda = { valor: 50000, doc: null, phones: ['11999990000'], plate: 'TST1A23' }

describe('operação paga no FANDI', () => {
  it('só quando o banco pagou', () => {
    expect(situacaoPaga('PAGO/DIGITAL')).toBe(true)
    expect(situacaoPaga('APROV. NÃO PAGO')).toBe(false)
    expect(situacaoPaga('APROV. PEND DOC')).toBe(false)
  })
  it('lê a operação paga e só usa o contrato da mesma operação', () => {
    const lider = { id: 1, banco: 'C6', situacao: 'PAGO/DIGITAL', financiado: 49900 }
    expect(pagoNoFandi({ fandiMonitor: { lider, aprovacao: { id: 2, contrato: 'X' } } })).toMatchObject({ financiado: 49900, contrato: null })
    expect(pagoNoFandi({ fandiMonitor: { lider, aprovacao: { id: 1, contrato: 'X' } } })).toMatchObject({ contrato: 'X' })
    expect(pagoNoFandi({ fandiMonitor: { faturada: true, lider: { situacao: 'APROV. NÃO PAGO' } } })).toBeNull()
    expect(pagoNoFandi(null)).toBeNull()
  })
})

describe('ficha que financiou a venda', () => {
  it('sem CPF na venda: celular/placa + valor pago', () => {
    expect(fichaDaVenda([ficha({ id: 'a', subs: [sub({ pago: pago(50000) })] }), ficha({ id: 'b' })], venda)?.id).toBe('a')
  })
  it('aprovação vencida, mas paga, vale', () => {
    expect(fichaDaVenda([ficha({ id: 'a', status: 'EXPIRADA', subs: [sub({ status: 'EXPIRADA', approvedAmount: 47000, pago: pago(50000) })] })], venda)?.id).toBe('a')
  })
  it('não pega ficha solta sem prova de pagamento, de outra pessoa ou cancelada', () => {
    expect(fichaDaVenda([ficha()], venda)).toBeNull()
    const p = { subs: [sub({ pago: pago(50000) })] }
    expect(fichaDaVenda([ficha({ ...p, phone: null, plate: null })], venda)).toBeNull()
    expect(fichaDaVenda([ficha({ ...p })], { ...venda, doc: '11144477735' })).toBeNull()
    expect(fichaDaVenda([ficha({ ...p, status: 'CANCELADA' })], venda)).toBeNull()
  })
  it('duas possíveis: não escolhe', () => {
    const p = { subs: [sub({ pago: pago(50000) })] }
    expect(fichaDaVenda([ficha({ id: 'a', ...p }), ficha({ id: 'b', ...p })], venda)).toBeNull()
  })
  it('a já ligada vale sozinha; a paga vence a apenas ligada', () => {
    expect(fichaDaVenda([ficha({ id: 'a', linked: true, subs: [] })], venda)?.id).toBe('a')
    expect(fichaDaVenda([ficha({ id: 'a', linked: true }), ficha({ id: 'b', subs: [sub({ pago: pago(50000) })] })], venda)?.id).toBe('b')
  })
})

describe('análise que financiou', () => {
  it('paga → mesmo valor → única aprovada', () => {
    expect(analiseDaVenda([sub({ id: 'a' }), sub({ id: 'b', approvedAmount: 1, pago: pago(50000) })], 50000)?.id).toBe('b')
    expect(analiseDaVenda([sub({ id: 'a', approvedAmount: 1 }), sub({ id: 'b' })], 50000)?.id).toBe('b')
    expect(analiseDaVenda([sub({ id: 'a', approvedAmount: null })], 50000)?.id).toBe('a')
    expect(analiseDaVenda([sub({ id: 'a', approvedAmount: 1 }), sub({ id: 'b', approvedAmount: 2 })], 50000)).toBeNull()
  })
})
