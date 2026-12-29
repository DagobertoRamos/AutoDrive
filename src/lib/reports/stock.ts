// =============================================================================
// Relatório de estoque — carga. Uma visão por vez (a tela pede só a da aba):
//   estoque     posição de hoje (Estoque atual, Parados e Margem)
//   giro        vendidos do período (mesmas vendas do dashboard) × estoque
//   preparacao  serviços em aberto hoje + concluídos no período
//   avaliacoes  avaliações feitas no período
// Custo e margem só saem do servidor com `canCost` (mesma regra do dashboard).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { spDayEnd, spDayStart } from '@/lib/dashboard/tz'
import { OPEN_SERVICE_STATUSES, OUT_OF_STOCK_STATUSES, PREP_STOCK_STATUSES } from '@/lib/dashboard/sources'
import { SERVICE_TYPE_LABELS } from '@/lib/evaluation/catalog'
import { round2, sumMoney } from '@/lib/finance/money'
import { loadSales } from '@/lib/finance/sales-month'
import { effectivePrice } from '@/lib/site/listing-core'
import { effectiveOrigin } from '@/lib/stock/origin-core'
import { SERVICE_STATUS_LABEL, isOverdue, serviceCost, type ServiceStatus } from '@/lib/stock/prep-core'
import { compareSeries, daysIn, pct, previousDayRange, spDay, type DayRange } from './period-core'
import {
  EVAL_LABEL, INTENTION_LABEL, ORIGIN_SHORT, STOCK_STATUS_LABEL, agingBands, average, byModel, coverageDays, evalSituation, expectedMargin, modelKey, plateKey, stockDays, tally,
} from './stock-core'

export const STOCK_VIEWS = ['estoque', 'giro', 'preparacao', 'avaliacoes'] as const
export type StockView = (typeof STOCK_VIEWS)[number]
export interface StockFilters { unitId?: string | null; origin?: string | null; status?: string | null }
interface Params { tenantId: string; range: DayRange; canCost: boolean; filters?: StockFilters; now?: Date }

const num = (v: unknown) => (v == null ? null : Number(v))
const carName = (v: { brand?: string | null; model?: string | null; version?: string | null }) => [v.brand, v.model, v.version].filter(Boolean).join(' ') || 'Veículo'
const within = (r: DayRange) => ({ gte: spDayStart(r.from), lte: spDayEnd(r.to) })
const inStock = (tenantId: string): Prisma.VehicleWhereInput => ({ tenantId, active: true, stockStatus: { notIn: [...OUT_OF_STOCK_STATUSES] } })
const originOptions = Object.entries(ORIGIN_SHORT).map(([id, name]) => ({ id, name }))
const ORIGIN_FIELDS = { originType: true, partnerStoreId: true, stockType: true } as const

async function unitOptions(tenantId: string) {
  const units = await prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return { units, unitOf: (id: string | null) => (id ? units.find((u) => u.id === id)?.name ?? 'Unidade removida' : 'Sem unidade') }
}

export async function getStockPosition({ tenantId, canCost, filters: f = {}, now = new Date() }: Params) {
  const [{ units, unitOf }, found, services] = await Promise.all([
    unitOptions(tenantId),
    prisma.vehicle.findMany({
      where: { ...inStock(tenantId), ...(f.unitId ? { unitId: f.unitId } : {}) },
      select: {
        id: true, plate: true, brand: true, model: true, version: true, year: true, modelYear: true, km: true, stockStatus: true, unitId: true, entryDate: true,
        salePrice: true, promoPrice: true, isPromo: true, promoStartsAt: true, promoEndsAt: true, fipeValue: true, purchasePrice: canCost, ...ORIGIN_FIELDS,
      },
    }),
    canCost
      ? prisma.vehicleService.findMany({ where: { tenantId, status: { notIn: ['NEGADO', 'CANCELADO'] }, vehicle: inStock(tenantId) }, select: { vehicleId: true, status: true, estimatedCost: true, actualCost: true } })
      : [],
  ])
  const prep = new Map<string, number>()
  for (const s of services) prep.set(s.vehicleId, round2((prep.get(s.vehicleId) ?? 0) + serviceCost({ status: s.status, estimatedCost: num(s.estimatedCost), actualCost: num(s.actualCost) })))

  const all = found.map((v) => {
    const listed = num(v.salePrice) ?? 0
    const now$ = effectivePrice({ salePrice: num(v.salePrice), promoPrice: num(v.promoPrice), isPromo: v.isPromo, promoStartsAt: v.promoStartsAt, promoEndsAt: v.promoEndsAt }, now).price ?? 0
    const purchase = num((v as { purchasePrice?: unknown }).purchasePrice)
    return {
      id: v.id, plate: v.plate, name: carName(v), year: v.modelYear ?? v.year, km: v.km, status: String(v.stockStatus), origin: effectiveOrigin(v) as string,
      unit: unitOf(v.unitId), entry: v.entryDate ? spDay(v.entryDate) : null, days: stockDays(v.entryDate, now),
      price: listed, current: now$, fipe: num(v.fipeValue) || null,
      purchase: canCost ? purchase : null, prep: canCost ? prep.get(v.id) ?? 0 : null, margin: canCost ? expectedMargin(now$, purchase, prep.get(v.id) ?? 0) : null,
    }
  })
  const rows = all.filter((r) => (!f.origin || r.origin === f.origin) && (!f.status || r.status === f.status))
  const withFipe = rows.filter((r) => r.fipe && r.current > 0)
  const priced = rows.filter((r) => r.margin)
  const revenue = sumMoney(priced.map((r) => r.current)), cost = sumMoney(priced.map((r) => r.margin!.cost)), margin = round2(revenue - cost)
  return {
    filters: { units, origins: originOptions, statuses: tally(all, (r) => r.status, (k) => STOCK_STATUS_LABEL[k] ?? k).map((x) => ({ id: x.key, name: x.label })) },
    totals: {
      cars: rows.length, value: sumMoney(rows.map((r) => r.price)), days: average(rows.map((r) => r.days)), noEntry: rows.filter((r) => r.days == null).length,
      noPrice: rows.filter((r) => r.current <= 0).length,
      fipePct: pct(sumMoney(withFipe.map((r) => r.current)), sumMoney(withFipe.map((r) => r.fipe))), withFipe: withFipe.length,
    },
    margin: canCost ? {
      cars: priced.length, revenue, cost, margin, marginPct: pct(margin, revenue), average: priced.length ? round2(margin / priced.length) : null,
      below: priced.filter((r) => r.margin!.margin < 0).length, noCost: rows.length - priced.length, stockCost: sumMoney(rows.map((r) => r.purchase)),
    } : null,
    bands: agingBands(rows),
    byStatus: tally(rows, (r) => r.status, (k) => STOCK_STATUS_LABEL[k] ?? k, (r) => r.price),
    byOrigin: tally(rows, (r) => r.origin, (k) => ORIGIN_SHORT[k] ?? k, (r) => r.price),
    rows,
  }
}
export type StockPosition = Awaited<ReturnType<typeof getStockPosition>>

export async function getStockTurnover({ tenantId, range, filters: f = {}, now = new Date() }: Params) {
  const before = previousDayRange(range)
  const { units, unitOf } = await unitOptions(tenantId)
  const read = async (r: DayRange) => {
    const { rows, facts } = await loadSales(tenantId, { start: spDayStart(r.from), end: spDayEnd(r.to) }, { tenantId })
    const fact = new Map(facts.map((x) => [x.dealId, x]))
    return rows.filter((x) => x.cars > 0).map((x) => ({ ...x, unitId: fact.get(x.dealId)?.unitId ?? null }))
  }
  const carWhere = (extra: Prisma.VehicleWhereInput): Prisma.VehicleWhereInput => ({ ...extra, tenantId, ...(f.unitId ? { unitId: f.unitId } : {}) })
  const [cur, prev, stock, entered, left] = await Promise.all([
    read(range), read(before),
    prisma.vehicle.findMany({ where: carWhere(inStock(tenantId)), select: { brand: true, model: true, ...ORIGIN_FIELDS } }),
    prisma.vehicle.findMany({ where: carWhere({ entryDate: within(range) }), select: ORIGIN_FIELDS }),
    prisma.vehicle.findMany({ where: carWhere({ exitDate: within(range), stockStatus: { not: 'VENDIDO' } }), select: { id: true, ...ORIGIN_FIELDS } }),
  ])
  // Carro da venda: vínculo com o cadastro; venda importada sem vínculo acha pela placa.
  const dealIds = [...cur, ...prev].map((x) => x.dealId)
  const sold = dealIds.length ? await prisma.dealVehicle.findMany({ where: { dealId: { in: dealIds }, role: 'VENDIDO' }, select: { dealId: true, vehicleId: true, plate: true, brand: true, model: true } }) : []
  const ids = sold.map((s) => s.vehicleId).filter((x): x is string => !!x)
  const plates = [...new Set(sold.filter((s) => !s.vehicleId).map((s) => plateKey(s.plate)).filter((p) => p.length === 7))].flatMap((p) => [p, `${p.slice(0, 3)}-${p.slice(3)}`])
  const cars = ids.length || plates.length
    ? await prisma.vehicle.findMany({ where: { tenantId, OR: [{ id: { in: ids } }, { plate: { in: plates } }] }, select: { id: true, plate: true, entryDate: true, ...ORIGIN_FIELDS } })
    : []
  const carById = new Map(cars.map((c) => [c.id, c])), carByPlate = new Map(cars.map((c) => [plateKey(c.plate), c]))
  const soldBy = new Map<string, (typeof sold)[number]>()
  for (const s of sold) if (!soldBy.has(s.dealId)) soldBy.set(s.dealId, s)
  const line = (x: (typeof cur)[number]) => {
    const s = soldBy.get(x.dealId), car = (s?.vehicleId ? carById.get(s.vehicleId) : undefined) ?? carByPlate.get(plateKey(s?.plate ?? x.plate))
    // Entrada depois da venda = carro que voltou ao estoque: o tempo daquela venda não é conhecido.
    const entry = car?.entryDate && spDay(car.entryDate) <= x.date ? spDay(car.entryDate) : null
    return {
      dealId: x.dealId, dealNumber: x.dealNumber, date: x.date, vehicle: x.vehicle, plate: x.plate, unitId: x.unitId, unit: unitOf(x.unitId),
      origin: (car ? effectiveOrigin(car) : x.external ? 'PARTNER' : 'OWN') as string, model: modelKey(s?.brand, s?.model),
      cars: x.cars, value: x.carValue, entry, days: entry ? daysIn({ from: entry, to: x.date }) : null,
    }
  }
  const keep = (r: ReturnType<typeof line>) => (!f.unitId || r.unitId === f.unitId) && (!f.origin || r.origin === f.origin)
  const byOrigin = (v: Parameters<typeof effectiveOrigin>[0]) => !f.origin || effectiveOrigin(v) === f.origin
  const rows = cur.map(line).filter(keep), old = prev.map(line).filter(keep), here = stock.filter(byOrigin)
  const count = (list: typeof rows) => list.reduce((a, r) => a + r.cars, 0)
  const modelsHere = new Map<string, number>()
  for (const v of here) { const k = modelKey(v.brand, v.model); modelsHere.set(k, (modelsHere.get(k) ?? 0) + 1) }
  const today = spDay(now), elapsed = daysIn({ from: range.from, to: range.to > today && range.from <= today ? today : range.to })
  const soldIds = new Set([...soldBy.values()].map((s) => s.vehicleId))
  return {
    range, before, filters: { units, origins: originOptions, statuses: [] },
    totals: {
      sold: count(rows), days: average(rows.map((r) => r.days)), noEntry: rows.filter((r) => r.days == null).length, value: sumMoney(rows.map((r) => r.value)),
      entered: entered.filter(byOrigin).length, left: left.filter((v) => byOrigin(v) && !soldIds.has(v.id)).length, inStock: here.length, coverage: coverageDays(here.length, count(rows), elapsed),
    },
    previous: { sold: count(old), days: average(old.map((r) => r.days)) },
    series: compareSeries(rows, old, range, before, (r) => r.date, (r) => r.cars),
    byModel: byModel(rows, modelsHere),
    rows,
  }
}
export type StockTurnover = Awaited<ReturnType<typeof getStockTurnover>>

export async function getStockPreparation({ tenantId, range, canCost, filters: f = {}, now = new Date() }: Params) {
  const before = previousDayRange(range)
  const vehicle: Prisma.VehicleWhereInput = f.unitId ? { unitId: f.unitId } : {}
  const [{ units }, found, cars] = await Promise.all([
    unitOptions(tenantId),
    prisma.vehicleService.findMany({
      where: { tenantId, vehicle, OR: [{ status: { in: [...OPEN_SERVICE_STATUSES] } }, { status: 'CONCLUIDO', OR: [{ finishedAt: within(range) }, { finishedAt: within(before) }] }] },
      select: {
        id: true, description: true, serviceType: true, status: true, estimatedCost: true, actualCost: true, sentAt: true, dueAt: true, finishedAt: true, createdAt: true,
        supplier: { select: { name: true } }, vehicle: { select: { id: true, plate: true, brand: true, model: true, ...ORIGIN_FIELDS } },
      },
    }),
    prisma.vehicle.findMany({ where: { ...inStock(tenantId), ...vehicle, stockStatus: { in: [...PREP_STOCK_STATUSES] } }, select: ORIGIN_FIELDS }),
  ])
  const byOrigin = (v: Parameters<typeof effectiveOrigin>[0]) => !f.origin || effectiveOrigin(v) === f.origin
  const all = found.filter((s) => byOrigin(s.vehicle)).map((s) => {
    const like = { status: s.status, estimatedCost: num(s.estimatedCost), actualCost: num(s.actualCost), dueAt: s.dueAt }
    return {
      id: s.id, vehicleId: s.vehicle.id, car: carName({ brand: s.vehicle.brand, model: s.vehicle.model }), plate: s.vehicle.plate, description: s.description,
      type: s.serviceType, typeLabel: SERVICE_TYPE_LABELS[s.serviceType] ?? s.serviceType, status: s.status, statusLabel: SERVICE_STATUS_LABEL[s.status as ServiceStatus] ?? s.status,
      supplier: s.supplier?.name ?? null, due: s.dueAt ? spDay(s.dueAt) : null, finished: s.finishedAt ? spDay(s.finishedAt) : null, late: isOverdue(like, now),
      days: s.finishedAt ? stockDays(s.sentAt ?? s.createdAt, s.finishedAt) : stockDays(s.sentAt ?? s.createdAt, now),
      estimated: canCost ? like.estimatedCost : null, cost: canCost ? serviceCost(like) : null,
    }
  })
  const closed = (r: DayRange) => all.filter((s) => s.status === 'CONCLUIDO' && s.finished && s.finished >= r.from && s.finished <= r.to)
  const open = all.filter((s) => s.status !== 'CONCLUIDO'), done = closed(range), old = closed(before), rows = [...open, ...done]
  const spend = (list: typeof all) => (canCost ? sumMoney(list.map((s) => s.cost)) : null)
  const group = (keyOf: (s: (typeof all)[number]) => string) => tally(rows, keyOf, (k) => k, (s) => s.cost ?? 0).map((g) => {
    const list = rows.filter((s) => keyOf(s) === g.key), fin = list.filter((s) => s.status === 'CONCLUIDO')
    return { key: g.key, label: g.label, open: list.length - fin.length, done: fin.length, late: list.filter((s) => s.late).length, days: average(fin.map((s) => s.days)), cost: canCost ? sumMoney(fin.map((s) => s.cost)) : null }
  })
  return {
    range, before, canCost, filters: { units, origins: originOptions, statuses: [] },
    totals: { cars: cars.filter(byOrigin).length, open: open.length, late: open.filter((s) => s.late).length, done: done.length, days: average(done.map((s) => s.days)), openCost: spend(open), doneCost: spend(done) },
    previous: { done: old.length, days: average(old.map((s) => s.days)), doneCost: spend(old) },
    byType: group((s) => s.typeLabel), bySupplier: group((s) => s.supplier ?? 'Sem fornecedor'),
    rows,
  }
}
export type StockPreparation = Awaited<ReturnType<typeof getStockPreparation>>

export async function getStockEvaluations({ tenantId, range, filters: f = {} }: Params) {
  const before = previousDayRange(range)
  const load = (r: DayRange) => prisma.vehicleEvaluation.findMany({
    where: { tenantId, createdAt: within(r), ...(f.unitId ? { unitId: f.unitId } : {}) },
    select: {
      id: true, plate: true, brand: true, model: true, modelYear: true, manufactureYear: true, ownerName: true, result: true, status: true, cancelledAt: true, intention: true, vehicleId: true,
      fipeValue: true, evaluatedValue: true, totalExpenses: true, createdAt: true, evaluatedById: true, evaluatedBy: { select: { name: true } },
    },
  })
  const [{ units }, cur, prev] = await Promise.all([unitOptions(tenantId), load(range), load(before)])
  const line = (e: (typeof cur)[number]) => {
    const fipe = num(e.fipeValue) || null, value = num(e.evaluatedValue) || null
    return {
      id: e.id, date: spDay(e.createdAt), car: carName(e), year: e.modelYear ?? e.manufactureYear, plate: e.plate, owner: e.ownerName, evaluator: e.evaluatedBy?.name ?? 'Sem avaliador',
      intention: String(e.intention), intentionLabel: INTENTION_LABEL[e.intention] ?? String(e.intention), situation: evalSituation(e), situationLabel: EVAL_LABEL[evalSituation(e)],
      stocked: !!e.vehicleId, fipe, value, fipePct: fipe && value ? pct(value, fipe) : null, repairs: num(e.totalExpenses) || null,
    }
  }
  const sum = (list: ReturnType<typeof line>[]) => {
    const both = list.filter((r) => r.fipe && r.value), approved = list.filter((r) => r.situation === 'APROVADA').length, stocked = list.filter((r) => r.stocked).length
    return {
      count: list.length, approved, approvedPct: pct(approved, list.length), stocked, stockedPct: pct(stocked, list.length), pending: list.filter((r) => r.situation === 'PENDENTE').length,
      value: sumMoney(list.map((r) => r.value)), fipePct: pct(sumMoney(both.map((r) => r.value)), sumMoney(both.map((r) => r.fipe))),
    }
  }
  const rows = cur.map(line), old = prev.map(line)
  return {
    range, before, filters: { units, origins: [], statuses: [] }, totals: sum(rows), previous: sum(old),
    series: compareSeries(rows, old, range, before, (r) => r.date),
    bySituation: tally(rows, (r) => r.situation, (k) => EVAL_LABEL[k as keyof typeof EVAL_LABEL]), byIntention: tally(rows, (r) => r.intentionLabel, (k) => k),
    byEvaluator: tally(rows, (r) => r.evaluator, (k) => k).map((g) => ({ key: g.key, label: g.label, ...sum(rows.filter((r) => r.evaluator === g.key)) })),
    rows,
  }
}
export type StockEvaluations = Awaited<ReturnType<typeof getStockEvaluations>>
