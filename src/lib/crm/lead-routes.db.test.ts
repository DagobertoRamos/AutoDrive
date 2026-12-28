// =============================================================================
// Rotas do CRM × próximo contato — BANCO REAL (local), sessão simulada.
//   CRM_DB_TEST=1 DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_dev npx vitest run src/lib/crm/lead-routes.db.test.ts
// Tudo o que cria é apagado no fim.
// =============================================================================
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL_OK = /@(localhost|127\.0\.0\.1):5433\//.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.CRM_DB_TEST === '1' && URL_OK
if (process.env.CRM_DB_TEST === '1' && !URL_OK) throw new Error('Recusado: DATABASE_URL precisa ser o Postgres LOCAL (localhost:5433).')

/* eslint-disable @typescript-eslint/no-explicit-any */
const session = vi.hoisted(() => ({ user: null as any }))
vi.mock('@/lib/auth-guards', async (orig) => ({ ...(await orig<any>()), getSessionUser: async () => session.user, createSafeAuditLog: async () => {} }))
vi.mock('@/lib/crm/automations', () => ({ fireAutomations: async () => 0 }))
vi.mock('@/lib/crm/sdr-rescue', () => ({ rescueLostLeadToSdr: async () => false }))
vi.mock('@/services/notification.service', () => ({ notify: async () => {}, notifyMany: async () => {}, notifyByRole: async () => {} }))

const d = RUN ? describe : describe.skip
const H = 3_600_000

d('rotas do CRM (banco local)', () => {
  let prisma: any
  let tenantId = ''
  const ids: string[] = []
  const mk = async () => {
    const l = await prisma.marketingLead.create({ data: { tenantId, status: 'WORKING', source: 'SITE', name: 'Lead teste rota', phone: '11900000000', assignedToUserId: session.user.id } })
    ids.push(l.id)
    await prisma.marketingLeadTask.create({ data: { tenantId, leadId: l.id, title: 'Vencido', dueAt: new Date(Date.now() - 5 * H) } })
    return l.id as string
  }
  const call = async (mod: any, method: string, id: string, body: unknown, extra: object = {}) => {
    const res = await mod[method](new Request('http://localhost/x', { method, body: JSON.stringify(body) }), { params: Promise.resolve({ id, ...extra }) })
    const json = await res.json()
    expect(json, JSON.stringify(json)).toMatchObject({ success: true })
    return json
  }
  const pending = (leadId: string) => prisma.marketingLeadTask.findMany({ where: { leadId, status: 'PENDING' } })
  const in24h = (t: any) => Math.abs(t.dueAt.getTime() - Date.now() - 24 * H) < 60_000

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    session.user = await prisma.user.findFirst({ where: { role: 'ADM', status: 'ATIVO', tenantId: { not: null } }, select: { id: true, name: true, role: true, tenantId: true, unitId: true } })
    tenantId = session.user.tenantId
  })
  afterAll(async () => {
    await prisma.marketingLeadTask.deleteMany({ where: { leadId: { in: ids } } })
    await prisma.crmLeadInteraction.deleteMany({ where: { leadId: { in: ids } } })
    await prisma.crmLeadPlacement.deleteMany({ where: { leadId: { in: ids } } })
    await prisma.marketingLead.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  })

  it.each(['LOST', 'DISCARDED'])('encerrar como %s: sai do atraso sem novo contato', async (outcome) => {
    const id = await mk()
    await call(await import('@/app/api/crm/leads/[id]/lose/route'), 'POST', id, { outcome, reason: 'Teste' })
    expect(await pending(id)).toHaveLength(0)
  })
  it('mover no kanban para perdido: sem novo contato', async () => {
    const id = await mk()
    await call(await import('@/app/api/crm/leads/[id]/route'), 'PATCH', id, { status: 'LOST', lostReason: 'Teste' })
    expect(await pending(id)).toHaveLength(0)
  })
  it('mudar de situação sem data: novo contato em 24 h', async () => {
    const id = await mk()
    await call(await import('@/app/api/crm/leads/[id]/route'), 'PATCH', id, { status: 'ASSIGNED' })
    const p = await pending(id)
    expect(p).toHaveLength(1)
    expect(in24h(p[0])).toBe(true)
  })
  it('interação com data: vale a data escolhida; sem data: 24 h', async () => {
    const route = await import('@/app/api/crm/leads/[id]/interactions/route')
    const at = new Date(Date.now() + 72 * H)
    const a = await mk(), b = await mk()
    await call(route, 'POST', a, { type: 'WHATSAPP', summary: 'oi', nextActionAt: at.toISOString() })
    expect((await pending(a)).map((t: any) => t.dueAt.getTime())).toEqual([at.getTime()])
    await call(route, 'POST', b, { type: 'NO_CONTACT', summary: 'não atendeu' })
    const p = await pending(b)
    expect(p).toHaveLength(1)
    expect(in24h(p[0])).toBe(true)
  })
  it('concluir o retorno marca o próximo; agendar depois substitui o automático', async () => {
    const id = await mk()
    const [t] = await pending(id)
    const { PATCH } = await import('@/app/api/crm/tasks/[taskId]/route')
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ status: 'DONE' }) }), { params: Promise.resolve({ taskId: t.id }) })
    expect(res.status).toBe(200)
    expect(in24h((await pending(id))[0])).toBe(true)
    const at = new Date(Date.now() + 48 * H)
    await call(await import('@/app/api/crm/leads/[id]/tasks/route'), 'POST', id, { title: 'Ligar', dueAt: at.toISOString() })
    expect((await pending(id)).map((x: any) => x.title)).toEqual(['Ligar'])
  })
})
