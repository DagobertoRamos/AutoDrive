// =============================================================================
// Relatórios × telas que já existiam — BANCO REAL (local), só leitura.
//   REPORTS_DB_TEST=1 DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_dev npx vitest run src/lib/reports/reports.db.test.ts
// Confere os totais com Lançamentos, lista do CRM, dashboard e Vendas do mês, e
// o recorte de vendedor, gerente e loja.
// =============================================================================
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL_OK = /@(localhost|127\.0\.0\.1):5433\//.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.REPORTS_DB_TEST === '1' && URL_OK
if (process.env.REPORTS_DB_TEST === '1' && !URL_OK) throw new Error('Recusado: DATABASE_URL precisa ser o Postgres LOCAL (localhost:5433).')

/* eslint-disable @typescript-eslint/no-explicit-any */
const session = vi.hoisted(() => ({ user: null as any }))
vi.mock('@/lib/auth-guards', async (orig) => ({ ...(await orig<any>()), getSessionUser: async () => session.user }))

const d = RUN ? describe : describe.skip
const ALL = { from: '2025-01-01', to: '2027-01-31' }
const cents = (n: number) => Math.round(n * 100)

d('relatórios (banco local)', () => {
  let prisma: any
  let tenants: string[] = []
  const as = (tenantId: string, role: string, extra: object = {}) => ({ id: 'relatorio-teste', name: 'Teste', email: 't@local.test', role, tenantId, unitId: null, status: 'ATIVO', ...extra }) as any
  const get = async (route: any, qs: string) => { const r = await route.GET(new Request(`http://localhost/x?${qs}`)); return { status: r.status, json: await r.json() } }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    tenants = (await prisma.commissionCalculation.groupBy({ by: ['tenantId'] })).map((t: any) => t.tenantId)
    expect(tenants.length).toBeGreaterThan(1)
  })
  afterAll(async () => { await prisma?.$disconnect() })

  it('comissões: cada mês bate com a tela Lançamentos (total, tipo e colaborador)', async () => {
    const report = await import('@/app/api/reports/commissions/route'), screen = await import('@/app/api/commissions/calculations/route')
    let checked = 0
    for (const t of tenants) {
      session.user = as(t, 'ADM')
      for (const { period } of await prisma.commissionCalculation.findMany({ where: { tenantId: t }, distinct: ['period'], select: { period: true } })) {
        const a = (await get(report, `from=${period}&to=${period}`)).json.data, b = (await get(screen, `period=${period}`)).json
        expect(cents(a.totals.total)).toBe(cents(b.grandTotal))
        const promo = a.byType.find((x: any) => x.key === 'VENDA_PROMOCAO')?.total ?? 0
        for (const x of b.totalsByType) expect(cents((a.byType.find((y: any) => y.key === x.ruleType)?.total ?? 0) + (x.ruleType === 'VENDA' ? promo : 0))).toBe(cents(x.total))
        for (const e of a.byEarner.slice(0, 3)) expect(cents(e.total)).toBe(cents((await get(screen, `period=${period}&collaborator=${e.key}`)).json.grandTotal))
        checked++
      }
    }
    expect(checked).toBeGreaterThan(1)
  })

  it('comissões: vendedor vê só as dele, mesmo pedindo outro', async () => {
    const report = await import('@/app/api/reports/commissions/route')
    const earners = await prisma.commissionCalculation.findMany({ where: { sellerId: { not: null } }, distinct: ['sellerId'], select: { sellerId: true } })
    const s = await prisma.seller.findFirst({ where: { id: { in: earners.map((x: any) => x.sellerId) } }, select: { id: true, userId: true, unit: { select: { tenantId: true } } } })
    session.user = as(s.unit.tenantId, 'VENDEDOR', { id: s.userId })
    const mine = (await get(report, 'from=2025-02&to=2027-01')).json.data
    expect(mine.scope).toBe('proprio')
    expect(mine.byEarner.map((e: any) => e.key)).toEqual([`s:${s.id}`])
    expect((await get(report, 'from=2025-02&to=2027-01&earner=s:outro')).json.data.rows).toHaveLength(0)
  })

  it('leads: total da loja, recorte por vendedor e unidade, atrasados iguais aos da lista', async () => {
    const { getLeadsReport } = await import('./leads')
    const list = await import('@/app/api/crm/leads/route')
    const g = await prisma.marketingLead.groupBy({ by: ['tenantId'], _count: { _all: true }, orderBy: { _count: { tenantId: 'desc' } } })
    const t = g[0].tenantId, where = { tenantId: t, deletedAt: null, createdAt: { gte: new Date('2025-01-01T03:00:00Z') } }
    const adm = (await getLeadsReport({ user: as(t, 'ADM'), tenantId: t, range: ALL }))!
    expect(adm.totals.received).toBe(await prisma.marketingLead.count({ where }))
    for (const k of ['bySource', 'bySeller', 'byUnit'] as const) expect(adm[k].reduce((s, x) => s + x.received, 0)).toBe(adm.totals.received)
    expect(adm.byStage.reduce((s, x) => s + x.count, 0)).toBe(adm.totals.received)
    expect(adm.series.reduce((s, x) => s + (x.cur ?? 0), 0)).toBe(adm.totals.received)
    expect(adm.rows).toHaveLength(adm.totals.received)

    session.user = as(t, 'ADM')
    const delayed = await get(list, 'delayed=true')
    expect(delayed.status).toBe(200)
    expect(adm.now.delayed).toBe(delayed.json.meta.total)

    const seller = adm.bySeller.find((x) => x.key)!
    const own = (await getLeadsReport({ user: as(t, 'VENDEDOR', { id: seller.key }), tenantId: t, range: ALL, filters: { sellerId: 'outro' } }))!
    expect(own.rows).toHaveLength(0)
    const mine = (await getLeadsReport({ user: as(t, 'VENDEDOR', { id: seller.key }), tenantId: t, range: ALL }))!
    expect(mine.scope).toBe('own')
    expect(mine.totals.received).toBe(await prisma.marketingLead.count({ where: { ...where, OR: [{ assignedToUserId: seller.key }, { claimedByUserId: seller.key }] } }))

    const unit = adm.byUnit.find((x) => x.key)!
    const ger = (await getLeadsReport({ user: as(t, 'GERENTE', { unitId: unit.key }), tenantId: t, range: ALL }))!
    expect(ger.scope).toBe('unit')
    expect(ger.totals.received).toBe(unit.received)
    expect((await getLeadsReport({ user: as(t, 'GERENTE'), tenantId: t, range: ALL }))!.totals.received).toBeLessThan(adm.totals.received)
  })

  it('vendas: carros iguais aos do dashboard e valor igual ao de Vendas do mês', async () => {
    const [{ getSalesReport }, { loadSalesFacts }, { getSalesMonth }] = await Promise.all([import('./sales'), import('@/lib/sales/facts'), import('@/lib/finance/sales-month')])
    const { spDayStart, spDayEnd } = await import('@/lib/dashboard/tz')
    let cars = 0
    for (const t of tenants) for (const m of ['2026-06', '2026-07', '2026-11', '2026-12']) {
      const range = { from: `${m}-01`, to: new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).toISOString().slice(0, 10) }
      const [r, facts, month] = await Promise.all([
        getSalesReport({ user: as(t, 'ADM'), tenantId: t, range }), loadSalesFacts(t, { start: spDayStart(range.from), end: spDayEnd(range.to) }), getSalesMonth({ tenantId: t, month: m, canSeePayroll: true }),
      ])
      expect(r.totals.cars).toBe(facts.reduce((s, f) => s + f.n.carros, 0))
      expect(cents(r.totals.value)).toBe(cents(month.sales.totals.vehicles))
      expect(cents(r.totals.total)).toBe(cents(month.sales.totals.total))
      expect(r.series.reduce((s, x) => s + (x.cur ?? 0), 0)).toBe(r.totals.cars)
      expect(month.sales).not.toHaveProperty('facts')
      cars += r.totals.cars
      const s = r.bySeller.find((x) => x.key)
      if (s) {
        const u = await prisma.seller.findUnique({ where: { id: s.key }, select: { userId: true } })
        if (u?.userId) expect((await getSalesReport({ user: as(t, 'VENDEDOR', { id: u.userId }), tenantId: t, range })).bySeller.map((x) => x.key)).toEqual([s.key])
      }
    }
    expect(cars).toBeGreaterThan(0)
  }, 60_000)

  it('trimestral: soma igual à da tela, vendedor por vendedor', async () => {
    const [{ getQuarterlyReport }, { montarTrimestral }] = await Promise.all([import('./commissions'), import('@/lib/commission/trimestral-service')])
    let n = 0
    for (const t of tenants) for (const q of (await getQuarterlyReport({ user: as(t, 'ADM'), tenantId: t, range: { from: '2026-07', to: '2026-12' } })).quarters) for (const s of q.sellers) {
      expect(cents(s.total)).toBe(cents((await montarTrimestral(t, s.sellerId, q.key)).total)); n++
    }
    expect(n).toBeGreaterThan(0)
  })
})
