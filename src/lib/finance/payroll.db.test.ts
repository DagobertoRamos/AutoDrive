// Folha pela prévia: Pagar baixa exatamente o líquido (Postgres real; ver fi/orchestrator.db.test.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const DB = vi.hoisted(() => {
  const url = process.env.FI_TEST_DATABASE_URL
  if (url) { process.env.DATABASE_URL = url; process.env.DIRECT_URL = url }
  return url
})

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { normalizeFolhaConfig, saveFolhaConfig } from '@/lib/commission/folha-config'
import { historicoColaborador } from '@/lib/commission/colaboradores'
import { loadPayrollMonth, payEmployee, payrollCategories } from './payroll'
import { reverseSettlement } from './settlement'

const run = randomUUID().slice(0, 8)
let tenantId = '', userId = '', outroId = '', sellerId = '', accountId = ''
const dia = (s: string) => new Date(`${s}T12:00:00Z`)
const pagar = (month: string, uid: string, extra = {}) => payEmployee(tenantId, { month, userId: uid, accountId, paidDate: '2026-12-29', ...extra })
const caixa = async () => Number((await prisma.financialEntry.aggregate({ where: { tenantId, status: 'PAGO' }, _sum: { amount: true } }))._sum.amount ?? 0)

describe.runIf(!!DB)('folha pela prévia', () => {
  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { publicId: `FOL-${run}`, slug: `fol-${run}`, name: `Loja ${run}` } })).id
    const unit = await prisma.unit.create({ data: { tenantId, name: 'Matriz', cnpj: run } as never })
    const user = (n: string) => prisma.user.create({ data: { tenantId, name: n, email: `${n}-${run}@teste.local`, role: 'VENDEDOR', status: 'ATIVO', passwordHash: 'x' } as never })
    userId = (await user('comprevia')).id
    outroId = (await user('semprevia')).id
    sellerId = (await prisma.seller.create({ data: { userId, unitId: unit.id, fullName: 'Com Prévia', shortName: 'Com' } as never })).id
    accountId = (await prisma.financialAccount.create({ data: { tenantId, name: 'Conta', type: 'BANCO' } as never })).id
    const { salaryId } = await payrollCategories(tenantId)
    for (const u of [userId, outroId]) await prisma.financialEntry.create({ data: { tenantId, type: 'DESPESA', status: 'PREVISTO', description: 'Salário', amount: 2000, employeeUserId: u, categoryId: salaryId, dueDate: dia('2026-12-05'), competenceDate: dia('2026-12-05') } })
    for (const [period, v] of [['2026-11', 1000], ['2026-11', 2425.71], ['2026-12', 9428.30]] as const) {
      await prisma.commissionCalculation.create({ data: { tenantId, sellerId, period, ruleType: 'VENDA', description: `Venda ${period}`, baseValue: 1, commissionValue: v, status: 'APROVADO' } as never })
    }
    const d = (nome: string, valor: number) => ({ id: nome, nome, valor, inicio: '2026-12', parcelas: null })
    await saveFolhaConfig(tenantId, normalizeFolhaConfig({ colaboradores: { [userId]: {
      salarioFixo: 2000, dependentes: 1, horasExtras: { '2026-12': 111.41 },
      descontos: [d('Adiantamento', 800), d('Médica', 97.09), d('Odonto', 9.6), d('VR', 155.07), d('C1', 554.77), d('C2', 87.64), d('C3', 313.52)],
    } } }))
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('a folha de dezembro traz as comissões de novembro e o líquido do Meu Extrato', async () => {
    const m = await loadPayrollMonth(tenantId, '2026-12')
    expect(m.employees.find((e) => e.userId === userId)!.summary).toMatchObject({ net: 3114.42, gross: 6217.34, status: 'ABERTO' })
    expect(m.employees.find((e) => e.userId === outroId)!).toMatchObject({ previa: null, summary: { net: 2000 } })
  })

  it('valor diferente do que a tela mostrou não paga nada', async () => {
    expect(await pagar('2026-12', userId, { expectedNet: 11428.3 })).toHaveProperty('error')
    expect(await caixa()).toBe(0)
  })

  it('Pagar baixa o líquido, só as comissões de novembro, e não paga duas vezes', async () => {
    expect(await pagar('2026-12', userId, { expectedNet: 3114.42 })).toMatchObject({ result: { total: 3114.42, paidCommissions: 2 } })
    expect(await caixa()).toBeCloseTo(3114.42, 2)
    const coms = await prisma.commissionCalculation.findMany({ where: { tenantId }, orderBy: { commissionValue: 'asc' } })
    expect(coms.map((c) => c.status)).toEqual(['PAGO', 'PAGO', 'APROVADO'])
    expect((await loadPayrollMonth(tenantId, '2026-12', userId)).employees[0].summary).toMatchObject({ net: 0, status: 'PAGO' })
    expect(await pagar('2026-12', userId)).toHaveProperty('error')
    expect(await caixa()).toBeCloseTo(3114.42, 2)
    const h = await historicoColaborador(tenantId, { userId, sellerId, managerId: null, nome: '' })
    expect(h.ultimoPago?.total).toBeCloseTo(3114.42, 2)
  })

  it('estornar a baixa reabre o valor, e pagar de novo volta ao mesmo líquido', async () => {
    const pagos = await prisma.financialEntry.findMany({ where: { tenantId, status: 'PAGO' } })
    for (const p of pagos) expect(await reverseSettlement(tenantId, p.id, 'teste', { id: userId, name: 'x', role: 'ADM' } as never)).toBeNull()
    expect((await loadPayrollMonth(tenantId, '2026-12', userId)).employees[0].summary).toMatchObject({ net: 3114.42, status: 'ABERTO' })
    expect(await pagar('2026-12', userId)).toMatchObject({ result: { total: 3114.42 } })
    expect(await caixa()).toBeCloseTo(3114.42, 2)
  })

  it('adiantamento de 1.000 no Financeiro: 800 já estão na prévia, abate só 200 e fecha como pago', async () => {
    for (const p of await prisma.financialEntry.findMany({ where: { tenantId, status: 'PAGO' } })) await reverseSettlement(tenantId, p.id, 'teste', { id: userId, name: 'x', role: 'ADM' } as never)
    const { advanceId } = await payrollCategories(tenantId)
    const adv = await prisma.financialEntry.create({ data: { tenantId, type: 'DESPESA', status: 'PAGO', description: 'Vale', amount: 1000, employeeUserId: userId, categoryId: advanceId, dueDate: dia('2026-12-15'), competenceDate: dia('2026-12-15'), paidDate: dia('2026-12-15') } })
    expect(await pagar('2026-12', userId, { expectedNet: 2914.42 })).toMatchObject({ result: { total: 2914.42, discounted: 200 } })
    expect(await caixa()).toBeCloseTo(3914.42, 2)
    expect((await loadPayrollMonth(tenantId, '2026-12', userId)).employees[0].summary).toMatchObject({ net: 0, status: 'PAGO' })
    await prisma.financialEntry.delete({ where: { id: adv.id } })
  })

  it('sem descontos, o DSR e as horas extras entram como lançamento e a soma fecha', async () => {
    const antes = await caixa()
    await saveFolhaConfig(tenantId, normalizeFolhaConfig({ colaboradores: { [userId]: { salarioFixo: 2000, dependentes: 1 }, [outroId]: { salarioFixo: 2000, horasExtras: { '2026-12': 100 } } } }))
    const net = (await loadPayrollMonth(tenantId, '2026-12', outroId)).employees[0].summary.net
    expect(await pagar('2026-12', outroId, { expectedNet: net })).toMatchObject({ result: { total: net } })
    expect(await caixa() - antes).toBeCloseTo(net, 2)
  })
})
