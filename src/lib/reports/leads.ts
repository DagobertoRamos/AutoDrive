// =============================================================================
// Relatório de leads — carga. Uma leitura da loja no recorte do colaborador;
// as contas ficam em leads-core.
//
// Recorte: vendedor vê os leads dele; gerente e vendedor líder, a unidade;
// ADM, a loja. Nunca passa do que o CRM já libera para a pessoa.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionUser } from '@/lib/auth-guards'
import { getNegotiationActorIds } from '@/lib/negotiation-access'
import { applyCrmScope, crmStageLabel, resolveCrmScope, type CrmScope } from '@/lib/crm/shared'
import { loadCrmSettings, sourceLabelOf } from '@/lib/crm/settings'
import { CLOSED_LEAD_STATUSES } from '@/lib/crm/lead-follow-up-core'
import { spDayEnd, spDayStart } from '@/lib/dashboard/tz'
import { compareSeries, previousDayRange, spDay, type DayRange } from './period-core'
import { groupLeads, isContactInteraction, leadTotals, lossReasons, reasonLabel, responseBands, responseMinutes, wasContacted, type LeadFact } from './leads-core'

export interface LeadReportFilters { unitId?: string | null; sellerId?: string | null; source?: string | null }

/** Mesmo prazo do filtro "Atrasados" da lista de leads. */
export const DELAYED_HOURS = 48
const NO_SELLER = 'none'

/** Gerente fica na unidade dele mesmo quando o CRM mostra a loja toda. */
export async function reportLeadScope(user: SessionUser): Promise<{ scope: CrmScope; user: SessionUser } | null> {
  const scope = await resolveCrmScope(user)
  if (!scope) return null
  const unitScope = scope === 'unit' || (scope === 'all' && user.role === 'GERENTE')
  if (!unitScope) return { scope, user }
  return { scope: 'unit', user: { ...user, unitId: user.unitId ?? (await getNegotiationActorIds(user)).unitId } }
}

export async function getLeadsReport(p: { user: SessionUser; tenantId: string; range: DayRange; filters?: LeadReportFilters; now?: Date }) {
  const now = p.now ?? new Date()
  const access = await reportLeadScope(p.user)
  if (!access) return null
  const { tenantId, range } = p
  const f = p.filters ?? {}
  const before = previousDayRange(range)

  // O recorte é um AND à parte: filtro da tela nunca substitui o escopo.
  const scopeWhere = applyCrmScope({ tenantId, deletedAt: null }, access.scope, access.user)
  const pick: Prisma.MarketingLeadWhereInput = {
    ...(f.unitId ? { unitId: f.unitId } : {}),
    ...(f.sellerId ? { assignedToUserId: f.sellerId === NO_SELLER ? null : f.sellerId } : {}),
    ...(f.source ? { source: f.source } : {}),
  }
  const where: Prisma.MarketingLeadWhereInput = { AND: [scopeWhere, pick] }
  const inRange = (r: DayRange) => ({ createdAt: { gte: spDayStart(r.from), lte: spDayEnd(r.to) } })
  const openWhere: Prisma.MarketingLeadWhereInput = { AND: [where, { status: { notIn: [...CLOSED_LEAD_STATUSES] } }] }
  const lateLimit = new Date(now.getTime() - DELAYED_HOURS * 3_600_000)
  const NOW_SELECT = { id: true, leadNumber: true, name: true, status: true, source: true, assignedToUserId: true, unitId: true, lastContactAt: true, createdAt: true } as const

  const [rows, settings, delayed, tasks, visits, users, units, sources] = await Promise.all([
    prisma.marketingLead.findMany({
      where: { AND: [where, { OR: [inRange(range), inRange(before)] }] },
      select: { id: true, leadNumber: true, name: true, status: true, source: true, assignedToUserId: true, unitId: true, createdAt: true, lostReason: true, slas: { select: { breachedAt: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    loadCrmSettings(tenantId),
    prisma.marketingLead.findMany({ where: { AND: [openWhere, { lastContactAt: { lt: lateLimit } }] }, select: NOW_SELECT, orderBy: { lastContactAt: 'asc' } }),
    prisma.marketingLeadTask.findMany({
      where: { tenantId, status: 'PENDING', dueAt: { lt: now }, lead: { is: openWhere } },
      select: { dueAt: true, title: true, lead: { select: NOW_SELECT } }, orderBy: { dueAt: 'asc' },
    }),
    prisma.crmLeadVisit.findMany({ where: { tenantId, scheduledAt: { gte: spDayStart(range.from), lte: spDayEnd(range.to) } }, select: { leadId: true, status: true, scheduledAt: true } }),
    prisma.user.findMany({ where: { tenantId }, select: { id: true, name: true, unitId: true, status: true, seller: { select: { id: true, unitId: true } } } }),
    prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.marketingLead.groupBy({ by: ['source'], where: scopeWhere, _count: { _all: true } }),
  ])

  // 1º atendimento de cada lead do período (e do anterior).
  const ids = rows.map((r) => r.id)
  const first = new Map<string, Date>()
  if (ids.length) {
    const inter = await prisma.crmLeadInteraction.findMany({
      where: { tenantId, leadId: { in: ids } }, orderBy: { occurredAt: 'asc' },
      select: { leadId: true, type: true, channel: true, result: true, authorId: true, occurredAt: true },
    })
    for (const i of inter) if (!first.has(i.leadId) && isContactInteraction(i)) first.set(i.leadId, i.occurredAt)
  }

  const facts = rows.map((r): LeadFact => ({
    id: r.id, number: r.leadNumber, name: r.name, status: r.status, source: (r.source ?? '').trim().toUpperCase(), sellerId: r.assignedToUserId, unitId: r.unitId,
    createdAt: r.createdAt, firstContactAt: first.get(r.id) ?? null, reason: r.lostReason, breached: r.slas.some((s) => s.breachedAt), hasSla: r.slas.length > 0,
  }))
  const start = spDayStart(range.from)
  const cur = facts.filter((l) => l.createdAt >= start), prev = facts.filter((l) => l.createdAt < start)

  const userName = new Map(users.map((u) => [u.id, u.name])), unitName = new Map(units.map((u) => [u.id, u.name]))
  const sellerOf = (id: string) => userName.get(id) ?? 'Colaborador removido'
  const unitOf = (id: string) => unitName.get(id) ?? 'Unidade removida'
  const sourceOf = (code: string) => sourceLabelOf(settings, code)

  // Visitas: só das que são de leads no recorte.
  const visitLeads = [...new Set(visits.map((v) => v.leadId))]
  const mine = visitLeads.length ? new Set((await prisma.marketingLead.findMany({ where: { AND: [where, { id: { in: visitLeads } }] }, select: { id: true } })).map((l) => l.id)) : new Set<string>()
  const myVisits = visits.filter((v) => mine.has(v.leadId))
  const visitCount = (...s: string[]) => myVisits.filter((v) => s.includes(v.status)).length

  const base = (l: { id: string; leadNumber: number | null; name: string | null; status: string; source: string | null; assignedToUserId: string | null; unitId: string | null }) => ({
    id: l.id, number: l.leadNumber, name: l.name || 'Sem nome', status: crmStageLabel(l.status), source: sourceOf(l.source ?? ''),
    seller: l.assignedToUserId ? sellerOf(l.assignedToUserId) : 'Sem responsável', unit: l.unitId ? unitOf(l.unitId) : 'Sem unidade',
  })
  const firstTask = new Map<string, { dueAt: Date; title: string }>()
  for (const t of tasks) if (t.lead && t.dueAt && !firstTask.has(t.lead.id)) firstTask.set(t.lead.id, { dueAt: t.dueAt, title: t.title })
  const attention = new Map([...delayed, ...tasks.flatMap((t) => (t.lead ? [t.lead] : []))].map((l) => [l.id, l]))

  const teamUsers = users.filter((u) => access.scope === 'all' || (u.seller?.unitId ?? u.unitId) === access.user.unitId)
  return {
    range, before, scope: access.scope,
    filters: {
      units: access.scope === 'all' ? units : [],
      sellers: access.scope === 'own' ? [] : [
        ...teamUsers.filter((u) => u.seller || cur.some((l) => l.sellerId === u.id)).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
        { id: NO_SELLER, name: 'Sem responsável' },
      ],
      sources: sources.filter((s) => s.source).map((s) => ({ id: s.source as string, name: sourceOf(s.source as string) })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    },
    totals: leadTotals(cur), previous: leadTotals(prev),
    series: compareSeries(cur, prev, range, before, (l) => spDay(l.createdAt)),
    bySource: groupLeads(cur, (l) => l.source || null, sourceOf, 'Sem origem'),
    bySeller: groupLeads(cur, (l) => l.sellerId, sellerOf, 'Sem responsável'),
    byUnit: groupLeads(cur, (l) => l.unitId, unitOf, 'Sem unidade'),
    byStage: groupLeads(cur, (l) => l.status, crmStageLabel, '').map((g) => ({ label: g.label, count: g.received })),
    bands: responseBands(cur),
    reasons: lossReasons(cur),
    visits: { total: myVisits.length, done: visitCount('COMPLETED'), noShow: visitCount('NO_SHOW'), canceled: visitCount('CANCELLED'), open: visitCount('SCHEDULED', 'CONFIRMED', 'RESCHEDULED') },
    now: {
      delayed: delayed.length, overdueTasks: firstTask.size,
      rows: [...attention.values()].map((l) => ({
        ...base(l), lastContactAt: l.lastContactAt, delayed: !!l.lastContactAt && l.lastContactAt < lateLimit,
        dueAt: firstTask.get(l.id)?.dueAt ?? null, task: firstTask.get(l.id)?.title ?? null,
      })).sort((a, b) => (a.dueAt ?? a.lastContactAt ?? now).getTime() - (b.dueAt ?? b.lastContactAt ?? now).getTime()),
    },
    rows: cur.map((l) => ({
      ...base({ ...l, leadNumber: l.number, assignedToUserId: l.sellerId }), code: l.status, createdAt: l.createdAt,
      contacted: wasContacted(l), minutes: responseMinutes(l), breached: l.breached,
      reason: l.status === 'LOST' || l.status === 'DISCARDED' ? reasonLabel(l.reason) : null,
    })),
  }
}
export type LeadsReport = NonNullable<Awaited<ReturnType<typeof getLeadsReport>>>
