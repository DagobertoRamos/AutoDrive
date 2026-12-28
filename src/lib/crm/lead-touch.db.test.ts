// =============================================================================
// Atualização do lead × atraso × próximo contato — BANCO REAL (local).
//   CRM_DB_TEST=1 DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_dev npx vitest run src/lib/crm/lead-touch.db.test.ts
// Tudo o que cria é apagado no fim.
// =============================================================================
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const URL_OK = /@(localhost|127\.0\.0\.1):5433\//.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.CRM_DB_TEST === '1' && URL_OK
if (process.env.CRM_DB_TEST === '1' && !URL_OK) throw new Error('Recusado: DATABASE_URL precisa ser o Postgres LOCAL (localhost:5433).')

/* eslint-disable @typescript-eslint/no-explicit-any */
const d = RUN ? describe : describe.skip
const H = 3_600_000

d('leadUpdated (banco local)', () => {
  let prisma: any
  let touch: typeof import('./lead-touch')
  let tenantId = ''
  const ids: string[] = []
  const now = new Date()
  const late = new Date(now.getTime() - 5 * H)

  const mk = async (status: string) => {
    const l = await prisma.marketingLead.create({ data: { tenantId, status, source: 'SITE', name: 'Lead teste retorno', metadata: { veiculo: 'Onix' } } })
    ids.push(l.id)
    await prisma.marketingLeadTask.create({ data: { tenantId, leadId: l.id, title: 'Vencido', dueAt: late } })
    await prisma.marketingLeadSla.create({ data: { tenantId, leadId: l.id, slaSeconds: 60, deadline: late, breachedAt: late, status: 'BREACHED' } })
    return l.id as string
  }
  const pending = (leadId: string) => prisma.marketingLeadTask.findMany({ where: { leadId, status: 'PENDING' } })

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    touch = await import('./lead-touch')
    tenantId = (await prisma.tenant.findFirst({ select: { id: true } })).id
  })
  afterAll(async () => {
    await prisma.marketingLeadTask.deleteMany({ where: { leadId: { in: ids } } })
    await prisma.marketingLead.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  })

  it('aberto: sai do atraso, marca 24 h e preserva o metadata', async () => {
    const id = await mk('WORKING')
    await touch.leadUpdated({ tenantId, leadId: id, now })
    const p = await pending(id)
    expect(p).toHaveLength(1)
    expect(p[0].dueAt.getTime()).toBe(now.getTime() + 24 * H)
    const l = await prisma.marketingLead.findUnique({ where: { id }, include: { slas: true } })
    expect(l.metadata).toMatchObject({ veiculo: 'Onix', lastUpdateAt: now.toISOString() })
    expect(l.slas[0]).toMatchObject({ status: 'MET', breachedAt: late })
  })
  it('dois cliques ao mesmo tempo deixam um retorno só', async () => {
    const id = await mk('WORKING')
    await Promise.all([1, 2, 3].map(() => touch.leadUpdated({ tenantId, leadId: id })))
    expect(await pending(id)).toHaveLength(1)
  })
  it.each(['CONVERTED', 'LOST', 'DISCARDED'])('%s: sai do atraso e não marca contato', async (s) => {
    const id = await mk(s)
    await touch.leadUpdated({ tenantId, leadId: id })
    expect(await pending(id)).toHaveLength(0)
  })
  it('encerrar depois cancela o retorno automático', async () => {
    const id = await mk('WORKING')
    await touch.leadUpdated({ tenantId, leadId: id })
    await prisma.marketingLead.update({ where: { id }, data: { status: 'LOST' } })
    await touch.leadUpdated({ tenantId, leadId: id })
    expect(await pending(id)).toHaveLength(0)
  })
  it('filtro dos painéis ignora encerrado e mantém tarefa sem lead', async () => {
    const id = await mk('LOST')
    const solta = await prisma.marketingLeadTask.create({ data: { tenantId, title: 'Sem lead', dueAt: late } })
    const { CLOSED_LEAD_STATUSES } = await import('./lead-follow-up-core')
    const rows = await prisma.marketingLeadTask.findMany({ where: { OR: [{ leadId: id }, { id: solta.id }], NOT: { lead: { status: { in: [...CLOSED_LEAD_STATUSES] } } } }, select: { id: true } })
    await prisma.marketingLeadTask.delete({ where: { id: solta.id } })
    expect(rows).toEqual([{ id: solta.id }])
  })
})
