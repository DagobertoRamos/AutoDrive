// =============================================================================
// Relatório de comissões — carga. Lê os lançamentos do motor com a mesma regra
// de acesso das telas de comissão (buildCommissionAccessWhere): ADM, gerente
// geral e financeiro veem a loja; os demais, só a própria comissão.
// A trimestral vem de montarTrimestral e fica à parte: é paga por trimestre.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionUser } from '@/lib/auth-guards'
import { buildCommissionAccessWhere, getNegotiationActorIds } from '@/lib/negotiation-access'
import { getTrimestralConfig, montarTrimestral } from '@/lib/commission/trimestral-service'
import { VE_TODOS } from '@/lib/commission/alvo'
import { previousRange } from '@/lib/finance/reports-core'
import { round2 } from '@/lib/finance/money'
import {
  COMMISSION_STATUSES, byStatus, commissionSeries, commissionStatusLabel, commissionTotals, commissionType, commissionTypeLabel,
  groupCommissions, quartersOf, type CommissionFact,
} from './commissions-core'

export interface CommissionReportFilters { unitId?: string | null; earner?: string | null; type?: string | null; status?: string | null }
export interface MonthRange { from: string; to: string }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
const uniq = (list: (string | null | undefined)[]) => [...new Set(list.filter((x): x is string => !!x))]
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR')

export async function getCommissionsReport(p: { user: SessionUser; tenantId: string; range: MonthRange; filters?: CommissionReportFilters }) {
  const { user, tenantId, range } = p
  const f = p.filters ?? {}
  const before = previousRange(range.from, range.to)
  // tenantId explícito: para o MASTER a regra de acesso não filtra loja.
  const where: Prisma.CommissionCalculationWhereInput = {
    AND: [await buildCommissionAccessWhere(user, { tenantId }), { tenantId, period: { gte: before.from, lte: range.to } }],
  }
  const raw = await prisma.commissionCalculation.findMany({
    where, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, ruleType: true, description: true, baseValue: true, rateApplied: true, commissionValue: true, status: true, period: true, paidAt: true, sellerId: true, managerId: true, unitId: true, ruleDetails: true },
  })
  const rows = raw.map((r) => {
    const d = obj(r.ruleDetails)
    const earnerKey = r.sellerId ? `s:${r.sellerId}` : r.managerId ? `m:${r.managerId}` : `u:${str(d.employeeUserId) ?? ''}`
    const fact: CommissionFact = {
      id: r.id, period: r.period, type: commissionType(r.ruleType, d), status: r.status, value: Number(r.commissionValue ?? 0), base: Number(r.baseValue ?? 0),
      earnerKey, unitId: r.unitId, dealId: str(d.dealId),
    }
    return { fact, r, promo: str(obj(d.promocao).nome) }
  })

  const [sellers, managers, users, units, deals] = await Promise.all([
    prisma.seller.findMany({ where: { id: { in: uniq(raw.map((r) => r.sellerId)) } }, select: { id: true, fullName: true, shortName: true } }),
    prisma.manager.findMany({ where: { id: { in: uniq(raw.map((r) => r.managerId)) } }, select: { id: true, fullName: true, user: { select: { name: true } } } }),
    prisma.user.findMany({ where: { id: { in: uniq(rows.filter((x) => x.fact.earnerKey.startsWith('u:')).map((x) => x.fact.earnerKey.slice(2))) } }, select: { id: true, name: true } }),
    prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    prisma.deal.findMany({
      where: { tenantId, id: { in: uniq(rows.map((x) => x.fact.dealId)) } },
      select: { id: true, dealNumber: true, person: { select: { nomeCompleto: true } }, customer: { select: { name: true } }, vehicles: { select: { role: true, brand: true, model: true, plate: true } } },
    }),
  ])
  const earners = new Map<string, string>([
    ...sellers.map((s): [string, string] => [`s:${s.id}`, s.shortName || s.fullName]),
    ...managers.map((m): [string, string] => [`m:${m.id}`, m.fullName || m.user?.name || 'Gerente']),
    ...users.map((u): [string, string] => [`u:${u.id}`, u.name]),
  ])
  const earnerOf = (k: string) => earners.get(k) ?? 'Sem responsável'
  const unitName = new Map(units.map((u) => [u.id, u.name]))
  const unitOf = (id: string | null) => (id ? unitName.get(id) ?? 'Unidade removida' : 'Sem unidade')
  const dealById = new Map(deals.map((d) => [d.id, d]))

  // As listas dos filtros saem do período inteiro; o recorte vem depois.
  const inPeriod = rows.filter((x) => x.fact.period >= range.from)
  const keep = ({ fact }: { fact: CommissionFact }) =>
    (!f.unitId || fact.unitId === f.unitId) && (!f.earner || fact.earnerKey === f.earner) && (!f.type || fact.type === f.type) && (!f.status || fact.status === f.status)
  const curRows = inPeriod.filter(keep)
  const cur = curRows.map((x) => x.fact), prev = rows.filter((x) => x.fact.period < range.from).filter(keep).map((x) => x.fact)

  const canSeeStore = VE_TODOS.has(user.role)
  return {
    range, before, scope: canSeeStore ? 'loja' as const : 'proprio' as const,
    filters: {
      units: uniq(inPeriod.map((x) => x.fact.unitId)).map((id) => ({ id, name: unitOf(id) })).sort(byName),
      earners: uniq(inPeriod.map((x) => x.fact.earnerKey)).map((id) => ({ id, name: earnerOf(id) })).sort(byName),
      types: uniq(inPeriod.map((x) => x.fact.type)).map((id) => ({ id, name: commissionTypeLabel(id) })).sort(byName),
      statuses: COMMISSION_STATUSES.filter((s) => inPeriod.some((x) => x.fact.status === s.id)),
    },
    totals: commissionTotals(cur), previous: commissionTotals(prev),
    series: commissionSeries(cur, prev, range, before),
    byEarner: groupCommissions(cur, (x) => x.earnerKey, earnerOf),
    byType: groupCommissions(cur, (x) => x.type, commissionTypeLabel),
    byUnit: groupCommissions(cur, (x) => x.unitId ?? '', (k) => unitOf(k || null)),
    byStatus: byStatus(cur),
    rows: curRows.map(({ fact, r, promo }) => {
      const d = fact.dealId ? dealById.get(fact.dealId) : undefined
      const v = d?.vehicles.find((x) => x.role === 'VENDIDO') ?? d?.vehicles[0]
      return {
        id: fact.id, period: fact.period, earner: earnerOf(fact.earnerKey), unit: unitOf(fact.unitId),
        type: commissionTypeLabel(fact.type), status: fact.status, statusLabel: commissionStatusLabel(fact.status),
        description: r.description, promo, dealId: d?.id ?? null, dealNumber: d?.dealNumber ?? null,
        customer: d?.person?.nomeCompleto ?? d?.customer?.name ?? null, vehicle: v ? [v.brand, v.model].filter(Boolean).join(' ') || null : null, plate: v?.plate ?? null,
        base: fact.base, value: fact.value, paidAt: r.paidAt,
      }
    }),
  }
}
export type CommissionsReport = Awaited<ReturnType<typeof getCommissionsReport>>

/** Comissão trimestral dos agregados, por vendedor. Os valores são os da tela Trimestral. */
export async function getQuarterlyReport(p: { user: SessionUser; tenantId: string; range: MonthRange; unitId?: string | null }) {
  const { user, tenantId, range } = p
  const cfg = await getTrimestralConfig(tenantId)
  if (!cfg.ativo) return { quarters: [], total: 0 }
  const own = VE_TODOS.has(user.role) ? null : (await getNegotiationActorIds(user)).sellerId
  if (!VE_TODOS.has(user.role) && !own) return { quarters: [], total: 0 }
  const withDeals = await prisma.deal.findMany({
    where: { tenantId, source: 'UNIDAS', sellerId: own ?? { not: null }, ...(p.unitId ? { unitId: p.unitId } : {}) }, distinct: ['sellerId'],
    select: { sellerId: true, seller: { select: { fullName: true, shortName: true } } },
  })
  const quarters = []
  for (const key of quartersOf(range.from, range.to)) {
    const list = await Promise.all(withDeals.map(async (s) => ({ s, r: await montarTrimestral(tenantId, s.sellerId as string, key, cfg) })))
    const sellers = list.filter((x) => x.r.fichas.length).map(({ s, r }) => ({
      sellerId: s.sellerId as string, name: s.seller?.shortName || s.seller?.fullName || 'Vendedor', sales: r.fichas.length, total: r.total,
      items: r.fichas.map((x) => ({ dealId: x.dealId, dealNumber: x.dealNumber, customer: x.cliente, vehicle: x.veiculo, date: x.faturadaEm, total: x.total, lines: x.linhas.map((l) => ({ label: l.rotulo, qty: l.qtd, value: l.valor })) })),
    })).sort((a, b) => b.total - a.total)
    if (sellers.length) quarters.push({ key, label: list[0].r.trimestre.label, payOn: list[0].r.trimestre.pagamentoEm, total: round2(sellers.reduce((t, s) => t + s.total, 0)), sellers })
  }
  return { quarters, total: round2(quarters.reduce((t, q) => t + q.total, 0)) }
}
export type QuarterlyReport = Awaited<ReturnType<typeof getQuarterlyReport>>
