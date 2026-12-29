import { describe, it, expect } from 'vitest'
import {
  classifyPayrollEntry, computeEmployeeMonth, computePreviaMonth, discountedMonth, isMonth, monthRange, planAdvanceDiscount, planNetPayment, planPreviaAdvances, previaLinhas,
  removeDiscountTag, shiftMonth, withDiscountTag, type CommissionIn, type PayrollEntryIn,
} from './payroll-core'

const e = (p: Partial<PayrollEntryIn>): PayrollEntryIn => ({ id: 'x', kind: 'SALARIO', description: '', amount: 0, status: 'PREVISTO', date: '2026-10-05', ...p })
const c = (p: Partial<CommissionIn>): CommissionIn => ({ id: 'c', ruleType: 'VENDA', description: '', value: 0, status: 'APROVADO', ...p })

describe('mês', () => {
  it('valida e calcula intervalo', () => {
    expect(isMonth('2026-10')).toBe(true)
    expect(isMonth('2026-13')).toBe(false)
    const r = monthRange('2026-12')
    expect(r.start.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(r.end.toISOString()).toBe('2027-01-01T00:00:00.000Z')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })
})

describe('marcação de desconto', () => {
  it('adiciona, lê e remove', () => {
    const n = withDiscountTag('Vale', '2026-10', 'folha')
    expect(discountedMonth(n)).toBe('2026-10')
    expect(removeDiscountTag(n)).toBe('Vale')
    expect(discountedMonth(withDiscountTag(n, '2026-11'))).toBe('2026-11')
  })
})

describe('classificação', () => {
  it('pelo código', () => {
    expect(classifyPayrollEntry('12.5')).toBe('ADIANTAMENTO')
    expect(classifyPayrollEntry('12.3')).toBe('BENEFICIO')
    expect(classifyPayrollEntry('12.1')).toBe('SALARIO')
    expect(classifyPayrollEntry(null)).toBe('SALARIO')
  })
})

describe('computeEmployeeMonth', () => {
  it('soma salário + comissões − adiantamentos', () => {
    const r = computeEmployeeMonth('2026-10', [
      e({ id: 's', amount: 3000 }),
      e({ id: 'a1', kind: 'ADIANTAMENTO', amount: 500, status: 'PAGO' }),
      e({ id: 'a2', kind: 'ADIANTAMENTO', amount: 200, status: 'PREVISTO' }),
      e({ id: 'x', amount: 999, status: 'CANCELADO' }),
    ], [
      c({ id: 'c1', value: 800, ruleType: 'VENDA' }),
      c({ id: 'c2', value: 200, ruleType: 'VENDA', status: 'PREVISTO' }),
      c({ id: 'c3', value: 150, ruleType: 'RETORNO', status: 'PAGO' }),
      c({ id: 'c4', value: 999, status: 'CANCELADO' }),
    ])
    expect(r.salary.total).toBe(3000)
    expect(r.commissions.total).toBe(1150)
    expect(r.commissions.pending).toBe(1000)
    expect(r.commissions.byType[0]).toMatchObject({ ruleType: 'VENDA', count: 2, total: 1000 })
    expect(r.advances).toMatchObject({ toDiscount: 500, scheduled: 200 })
    expect(r.gross).toBe(4150)
    expect(r.deductions).toBe(500)
    expect(r.net).toBe(3500)
    expect(r.status).toBe('PARCIAL')
  })

  it('adiantamento já descontado não desconta de novo; tudo pago → PAGO', () => {
    const r = computeEmployeeMonth('2026-10', [
      e({ id: 's', amount: 2500, status: 'PAGO' }),
      e({ id: 'a', kind: 'ADIANTAMENTO', amount: 500, status: 'PAGO', notes: '[descontado:2026-10]' }),
    ], [c({ value: 100, entryStatus: 'PAGO', status: 'APROVADO' })])
    expect(r.deductions).toBe(0)
    expect(r.advances.discountedHere).toBe(500)
    expect(r.net).toBe(0)
    expect(r.status).toBe('PAGO')
  })

  it('desconto limitado ao salário pendente', () => {
    const r = computeEmployeeMonth('2026-10', [
      e({ amount: 300 }),
      e({ id: 'a', kind: 'ADIANTAMENTO', amount: 1000, status: 'PAGO' }),
    ], [c({ value: 500 })])
    expect(r.deductions).toBe(300)
    expect(r.net).toBe(500)
  })

  it('salário pago com desconto mostra o bruto', () => {
    const r = computeEmployeeMonth('2026-10', [e({ amount: 2500, grossAmount: 3000, status: 'PAGO' })], [])
    expect(r.salary).toEqual({ total: 3000, paid: 3000, pending: 0 })
    expect(r.status).toBe('PAGO')
  })

  it('sem valores', () => {
    expect(computeEmployeeMonth('2026-10', [], []).status).toBe('SEM_VALORES')
  })
})

describe('planAdvanceDiscount', () => {
  it('desconta adiantamentos inteiros que cabem, mais antigos primeiro', () => {
    const p = planAdvanceDiscount([{ id: 's1', amount: 1000 }, { id: 's2', amount: 200 }], [
      { id: 'a2', amount: 900, date: '2026-10-10' },
      { id: 'a1', amount: 400, date: '2026-10-01' },
      { id: 'a3', amount: 700, date: '2026-10-15' },
    ])
    expect(p.advanceIds).toEqual(['a1', 'a3'])
    expect(p.total).toBe(1100)
    expect(p.salary).toEqual([{ id: 's1', original: 1000, amount: 0 }, { id: 's2', original: 200, amount: 100 }])
  })

  it('pode zerar salário e passar para o próximo lançamento', () => {
    const p = planAdvanceDiscount([{ id: 's1', amount: 500 }, { id: 's2', amount: 300 }], [{ id: 'a', amount: 700, date: null }])
    expect(p.salary).toEqual([{ id: 's1', original: 500, amount: 0 }, { id: 's2', original: 300, amount: 100 }])
  })
})

describe('folha pela prévia', () => {
  const previa = {
    period: '2026-11', pagamentoEm: '2026-12-30', salarioFixo: 2000, comissoes: 3425.71, dsr: { valor: 658.79 }, horasExtras: 111.41, dsrHorasExtras: 21.43,
    outros: [], bruto: 6217.34, inss: 671.92, irrf: { valor: 413.31 }, descontos: [{ id: 'a', nome: 'Descontos', valor: 2017.69, parcela: null, de: null }], totalDescontos: 2017.69, aReceber: 3114.42,
  }
  const sal = e({ id: 's', amount: 2000 })
  const com = c({ id: 'k', value: 3425.71 })

  it('mostra o líquido da prévia e as linhas fecham com ele', () => {
    expect(computePreviaMonth('2026-12', [sal], [com], previa)).toMatchObject({ net: 3114.42, gross: 6217.34, extras: 791.63, deductions: 3102.92, status: 'ABERTO' })
    const soma = previaLinhas(previa).reduce((s, l) => s + (l.discount ? -l.value : l.value), 0)
    expect(soma).toBeCloseTo(3114.42, 2)
  })
  it('já pago abate pelo valor que saiu do caixa; benefício soma e adiantamento desconta', () => {
    expect(computePreviaMonth('2026-12', [{ ...sal, amount: 0, grossAmount: 2000, status: 'PAGO' }], [{ ...com, status: 'PAGO', paidAmount: 3114.42 }], previa)).toMatchObject({ net: 0, status: 'PAGO' })
    expect(computePreviaMonth('2026-12', [{ ...sal, status: 'PAGO' }], [com], previa)).toMatchObject({ net: 1114.42, status: 'PARCIAL' })
    expect(computePreviaMonth('2026-12', [sal, e({ id: 'b', kind: 'BENEFICIO', amount: 100 }), e({ id: 'v', kind: 'ADIANTAMENTO', amount: 300, status: 'PAGO' })], [com], previa).net).toBe(2914.42)
  })
  it('adiantamento que a prévia já desconta não é abatido de novo', () => {
    const p800 = { ...previa, descontos: [{ id: 'q', nome: 'Adiantamento quinzenal', valor: 800, parcela: null, de: null }, { id: 'o', nome: 'Outros', valor: 1217.69, parcela: null, de: null }] }
    const adv = (amount: number, notes: string | null = null) => e({ id: 'v', kind: 'ADIANTAMENTO', amount, status: 'PAGO', notes })
    const net = (a: PayrollEntryIn) => computePreviaMonth('2026-12', [sal, a], [com], p800).net
    expect(net(adv(800, withDiscountTag(null, '2026-12')))).toBe(3114.42) // marcado à mão
    expect(net(adv(800))).toBe(3114.42) // ainda não marcado
    expect(net(adv(1000))).toBe(2914.42) // só o excedente
    expect(planPreviaAdvances([{ id: 'v', amount: 1000, date: null }], { open: 3114.42, covered: 800 })).toEqual({ cuts: [{ id: 'v', cut: 200 }], total: 200 })
  })
  it('distribui o líquido: corta na ordem ou completa', () => {
    const cut = planNetPayment([{ id: 's', amount: 2000 }, { id: 'k', amount: 3425.71 }], 3114.42)
    expect(cut).toEqual({ lines: [{ id: 's', original: 2000, amount: 0 }, { id: 'k', original: 3425.71, amount: 3114.42 }], complement: 0 })
    expect(planNetPayment([{ id: 's', amount: 2000 }], 2500.5)).toEqual({ lines: [{ id: 's', original: 2000, amount: 2000 }], complement: 500.5 })
  })
})
