// Venda faturada finaliza negociação, F&I e financeiro (Postgres real; ver orchestrator.db.test.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const DB = vi.hoisted(() => {
  const url = process.env.FI_TEST_DATABASE_URL
  if (url) { process.env.DATABASE_URL = url; process.env.DIRECT_URL = url }
  return url
})
vi.mock('@/services/notification.service', () => ({ notify: vi.fn(async () => {}), notifyMany: vi.fn(async () => {}) }))

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { syncTenantFinance } from '@/lib/finance/finance-sync'
import { afterDealChanged } from './deal-link'
import { displayStatus } from './finalized-core'
import { finalizeInvoicedSales } from './invoiced'

const run = randomUUID().slice(0, 8)
let tenantId = ''
let person = ''

const ficha = (nfStatus: string | null) => ({
  situacao: 'Pendente Emissão CRV', emissao: '2026-11-20', liberacaoFinanceira: null, cliente: { documento: null, celular: null, telefones: ['(11) 99999-0000'] },
  etapas: [{ etapa: 'Pendente Emissão NF', em: '21/11/2026 10:00' }, { etapa: 'Pendente Emissão CRV', em: '22/11/2026 15:00' }],
  notas: [{ referencia: 'VEICULO', numero: '77', serie: '1', status: nfStatus }],
})
async function venda(n: string, nfStatus: string | null, valor: number) {
  const d = await prisma.deal.create({
    data: {
      tenantId, type: 'VENDA', status: 'APROVADA', source: 'UNIDAS', externalId: `UNIDAS:${n}`, dealNumber: `UNIDAS-${n}`, saleAmount: 80000,
      sourceSectionHashes: { unidas: { unidade: 'VAUT', ficha: ficha(nfStatus) } } as never,
      vehicles: { create: { role: 'VENDIDO', plate: 'TST1A23', source: 'UNIDAS' } },
      payments: { create: { tenantId, type: 'FINANCIAMENTO', status: 'CONFIRMADO', value: valor, paidAt: new Date('2026-11-22T15:00:00Z'), source: 'UNIDAS' } },
    } as never,
  })
  return d.id
}
async function fichaFi(financiado: number, situacao = 'PAGO/DIGITAL', status = 'APROVADA') {
  const p = await prisma.financeProposal.create({ data: { tenantId, proponentId: person, vehicle: 'Carro — placa TST1A23', amountRequested: financiado, status: status as never } })
  await prisma.financeProposalSubmission.create({
    data: { tenantId, proposalId: p.id, status, approvedAmount: financiado - 500, terms: { fandiMonitor: { faturada: true, lider: { id: 1, banco: 'C6', situacao, financiado, parcela: 1500, prazo: 48 } } } } as never,
  })
  return p.id
}

describe.runIf(!!DB)('venda faturada finaliza tudo', () => {
  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { publicId: `INV-${run}`, slug: `inv-${run}`, name: `Loja ${run}` } })).id
    person = (await prisma.financeProponent.create({ data: { tenantId, personType: 'PF', nomeCompleto: 'Cliente Teste', cpf: '52998224725', celular: '11999990000' } })).id
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('negociação, F&I e financeiro; nada de venda cheia como receita; cancelou, desfaz', async () => {
    const dealId = await venda(`1${run}`, '100', 50000)
    const outra = await venda(`2${run}`, null, 41000)
    const paga = await fichaFi(50000, 'PAGO/DIGITAL', 'EXPIRADA')
    const naoPaga = await fichaFi(41000, 'APROV. NÃO PAGO')

    expect(await finalizeInvoicedSales({ tenantId })).toEqual({ deals: 1, proposals: 1 })
    const d = await prisma.deal.findUniqueOrThrow({ where: { id: dealId } })
    expect(d.status).toBe('FINALIZADA')
    expect(d.finalizedAt?.toISOString()).toBe('2026-11-22T18:00:00.000Z')
    const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id: paga } })
    expect(p).toMatchObject({ dealId, status: 'APROVADA', fundingStatus: 'PAGO', formalizationStatus: 'CONCLUIDA' })
    expect(Number(p.fundedAmount)).toBe(50000)
    expect(displayStatus(p).status).toBe('FINALIZADA')
    expect((p.originMeta as { acompanhamento?: { notified?: string } }).acompanhamento?.notified).toBe('FINALIZADO') // venda antiga: sem e-mail
    // não faturada / não paga ficam como estavam
    expect((await prisma.deal.findUniqueOrThrow({ where: { id: outra } })).status).toBe('APROVADA')
    expect((await prisma.financeProposal.findUniqueOrThrow({ where: { id: naoPaga } })).fundingStatus).toBe('NAO_ESPERADO')

    await syncTenantFinance(tenantId)
    const e = await prisma.financialEntry.findMany({ where: { tenantId }, orderBy: { type: 'asc' } })
    expect(e.map((x) => [x.type, x.status, Number(x.amount)]).sort()).toEqual([['DESPESA', 'PAGO', 50000], ['RECEITA', 'RECEBIDO', 50000]])

    // repetir não muda nada
    expect(await finalizeInvoicedSales({ tenantId })).toEqual({ deals: 0, proposals: 0 })
    expect(await prisma.financialEntry.count({ where: { tenantId } })).toBe(2)

    await prisma.deal.update({ where: { id: dealId }, data: { status: 'CANCELADA' } })
    await afterDealChanged(dealId)
    const back = await prisma.financeProposal.findUniqueOrThrow({ where: { id: paga } })
    expect(back).toMatchObject({ status: 'EXPIRADA', fundingStatus: 'NAO_ESPERADO', formalizationStatus: 'NAO_INICIADA', fundedAt: null })
    expect((await prisma.financialEntry.findMany({ where: { tenantId } })).every((x) => x.status === 'CANCELADO')).toBe(true)
  })
})
