// =============================================================================
// Vendas — monta o dashboard: cards do mês com meta, carros vendidos no
// período escolhido, comparativo e ranking. Uma leitura da loja por janela;
// o recorte (vendedor, unidade, loja) é feito em memória, sempre no servidor.
// =============================================================================

import type { Goal, UserRole } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { DashboardContext } from '@/lib/dashboard/context'
import { NO_MATCH } from '@/lib/dashboard/context'
import { getGoalPeriod } from '@/lib/goals/service'
import { applyRankingParticipationFilter, getRankingExcludedUnits } from '@/lib/ranking/participation'
import { loadSalesFacts } from './facts'
import { METRIC_GOAL, SALES_METRICS, sumFacts, type FactFilter, type SalesMetric, type SalesTotals } from './metrics-core'
import { buildComparison, carPeriodRange, CAR_PERIODS, monthRange, monthPace, spParts, type CarPeriod } from './periods-core'

export interface SalesDashboard {
  scope: { kind: 'SELF' | 'UNIT' | 'TENANT'; label: string; sellerId: string | null }
  sellers: { id: string; name: string }[]
  month: { label: string; prevLabel: string; values: SalesTotals; prevToDate: SalesTotals; prev: SalesTotals; goals: Partial<Record<SalesMetric, number>>; elapsed: number; projected: number; daysLeft: number }
  /** Meta de vendas da unidade ou da loja (só na visão do vendedor). */
  storeGoal: { label: string; value: number; target: number } | null
  cars: { period: CarPeriod; label: string; value: number }
  comparison: {
    key: string; label: string; granularity: 'day' | 'month' | 'year'; curLabel: string; prevLabel: string | null
    buckets: { label: string; prevLabel: string | null; future: boolean; cur: SalesTotals; prev: SalesTotals | null }[]
    cur: SalesTotals; prev: SalesTotals | null; prevToDate: SalesTotals | null
  }
  ranking: { label: string; prevLabel: string | null; rows: { pos: number; sellerId: string; name: string; isMe: boolean; vendas: number; carros: number; prev: number | null }[] } | null
}

export const SELLER_ROLES = new Set(['VENDEDOR', 'VENDEDOR_LIDER'])
const MANAGER_KINDS = new Set(['GERENTE', 'GERENTE_GERAL', 'ADMIN', 'MASTER'])
/** Dashboard de vendas: vendedor (só o dele) e gestão comercial. */
export const canSeeSales = (ctx: DashboardContext) => ctx.access.can('negotiations') && (SELLER_ROLES.has(ctx.user.role) || MANAGER_KINDS.has(ctx.profile.kind))

type SellerRow = { id: string; userId: string; name: string; unitId: string; role: UserRole | null; active: boolean }

/** Meta mensal ativa que já começou a valer. */
function started(g: Goal, now: Date) {
  return getGoalPeriod({ frequency: 'monthly', referenceDate: g.startDate }).startsAt <= now
}

export async function buildSalesDashboard(ctx: DashboardContext, opts: { comparar: string; carros: CarPeriod; sellerId?: string | null }, now = new Date()): Promise<SalesDashboard> {
  const tenantId = ctx.tenantId!
  // Vendedor de pré-vendas (SDR) tem painel de unidade, mas venda é sempre só a dele.
  const self = ctx.profile.scope === 'SELF' || SELLER_ROLES.has(ctx.user.role)
  const unitScoped = !self && ctx.profile.scope === 'UNIT'
  const { y, m } = spParts(now)
  const cur = monthRange(y, m)
  const cmp = buildComparison(opts.comparar, now)
  const prevMonth = buildComparison('mes', now)
  const carRange = carPeriodRange(opts.carros, now)

  const start = new Date(Math.min(prevMonth.prev!.start.getTime(), carRange.start.getTime(), cmp.cur.start.getTime(), cmp.prev?.start.getTime() ?? Infinity))
  const [facts, sellersRaw, goals, excludedUnits] = await Promise.all([
    loadSalesFacts(tenantId, { start, end: cur.end }),
    prisma.seller.findMany({ where: { unit: { tenantId } }, select: { id: true, userId: true, fullName: true, shortName: true, unitId: true, active: true, user: { select: { role: true } } } }),
    prisma.goal.findMany({ where: { tenantId, period: 'MONTHLY', status: 'ATIVA', active: true }, orderBy: { createdAt: 'desc' } }),
    getRankingExcludedUnits(tenantId),
  ])
  const sellers: SellerRow[] = sellersRaw.map((s) => ({ id: s.id, userId: s.userId, name: s.shortName || s.fullName, unitId: s.unitId, role: s.user?.role ?? null, active: s.active }))

  // ── Recorte: vendedor só vê o dele; gerente, a unidade; ADM, a loja. ────────
  const unitId = unitScoped ? ctx.unitId ?? NO_MATCH : null
  const team = sellers.filter((s) => !unitId || s.unitId === unitId)
  const picked = self ? null : team.find((s) => s.id === opts.sellerId) ?? null
  const sellerId = self ? ctx.sellerId ?? NO_MATCH : picked?.id ?? null
  const filter: FactFilter = { sellerId, unitId }
  const sum = (r: { start: Date; end: Date }) => sumFacts(facts, r, filter)

  // ── Metas do mês: individual → cargo (vendedor); unidade ou loja (gestão). ──
  const active = goals.filter((g) => started(g, now))
  const who = self ? sellers.find((s) => s.id === ctx.sellerId) ?? { userId: ctx.user.id, role: ctx.user.role as UserRole } : picked
  const targetOf = (type: Goal['type']): number | null => {
    const of = active.filter((g) => g.type === type)
    const g = who
      ? of.find((x) => x.scope === 'USER' && x.userId === who.userId) ?? of.find((x) => x.scope === 'ROLE' && x.targetRole === who.role)
      : unitScoped ? of.find((x) => x.scope === 'UNIT' && x.unitId === unitId) : of.find((x) => x.scope === 'TENANT')
    const v = g ? Number(g.targetValue) : 0
    return v > 0 ? v : null
  }
  const monthGoals: Partial<Record<SalesMetric, number>> = {}
  for (const metric of SALES_METRICS) {
    const type = METRIC_GOAL[metric]
    const t = type ? targetOf(type) : null
    if (t != null) monthGoals[metric] = t
  }

  let storeGoal: SalesDashboard['storeGoal'] = null
  if (self) {
    const sales = active.filter((g) => g.type === 'SALES_EXCHANGE')
    const unit = sales.find((g) => g.scope === 'UNIT' && g.unitId === ctx.unitId)
    const store = unit ?? sales.find((g) => g.scope === 'TENANT')
    if (store && Number(store.targetValue) > 0) {
      storeGoal = { label: unit ? 'Meta da unidade' : 'Meta da loja', target: Number(store.targetValue), value: sumFacts(facts, cur, unit ? { unitId: ctx.unitId } : {}).vendas }
    }
  }

  const values = sum(cur)
  const pace = monthPace(values.vendas, now)

  // ── Ranking do período comparado, respeitando quem participa. ───────────────
  let ranking: SalesDashboard['ranking'] = null
  if (ctx.profile.canSeeRanking) {
    const pool = team.filter((s) => s.active && (unitId ? true : !excludedUnits.includes(s.unitId)))
    const allowed = await applyRankingParticipationFilter(pool, { tenantId, unitId, rankingType: 'SALES' })
    const byUnits: FactFilter = { unitId, excludeUnitIds: excludedUnits }
    const rows = allowed
      .map((s) => {
        const n = sumFacts(facts, cmp.cur, { ...byUnits, sellerId: s.id })
        return { sellerId: s.id, name: s.name, isMe: s.userId === ctx.user.id, vendas: n.vendas, carros: n.carros, prev: cmp.prevToDate ? sumFacts(facts, cmp.prevToDate, { ...byUnits, sellerId: s.id }).vendas : null }
      })
      .sort((a, b) => b.vendas - a.vendas || b.carros - a.carros || a.name.localeCompare(b.name, 'pt-BR'))
    // Empate em vendas e carros divide a mesma posição.
    let pos = 0
    ranking = {
      label: cmp.curLabel, prevLabel: cmp.prevLabel,
      rows: rows.map((r, i) => {
        const p = rows[i - 1]
        if (!p || p.vendas !== r.vendas || p.carros !== r.carros) pos = i + 1
        return { pos, ...r }
      }),
    }
  }

  return {
    scope: { kind: self ? 'SELF' : unitScoped ? 'UNIT' : 'TENANT', label: picked ? picked.name : ctx.profile.scopeLabel, sellerId: picked?.id ?? null },
    sellers: self ? [] : team.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    month: { label: prevMonth.curLabel, prevLabel: prevMonth.prevLabel!, values, prevToDate: sum(prevMonth.prevToDate!), prev: sum(prevMonth.prev!), goals: monthGoals, ...pace },
    storeGoal,
    cars: { period: opts.carros, label: CAR_PERIODS.find((c) => c.key === opts.carros)!.label, value: sum(carRange).carros },
    comparison: {
      key: cmp.key, label: cmp.label, granularity: cmp.granularity, curLabel: cmp.curLabel, prevLabel: cmp.prevLabel,
      buckets: cmp.buckets.map((b) => ({ label: b.label, prevLabel: b.prevLabel, future: b.future, cur: sum(b.cur), prev: b.prev ? sum(b.prev) : null })),
      cur: sum(cmp.cur), prev: cmp.prev ? sum(cmp.prev) : null, prevToDate: cmp.prevToDate ? sum(cmp.prevToDate) : null,
    },
    ranking,
  }
}
