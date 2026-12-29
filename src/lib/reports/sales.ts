// =============================================================================
// Relatório de vendas — carga. Mesmas vendas, datas e valores do dashboard e de
// "Vendas do mês". Sem custo nem margem: o vendedor também abre este relatório.
// Recorte: buildNegotiationAccessWhere (vendedor = dele, gerente = unidade).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionUser } from '@/lib/auth-guards'
import { buildNegotiationAccessWhere } from '@/lib/negotiation-access'
import { spDayEnd, spDayStart } from '@/lib/dashboard/tz'
import { loadSales } from '@/lib/finance/sales-month'
import { compareSeries, previousDayRange, type DayRange } from './period-core'
import { groupSales, salesSummary, type SaleRow } from './sales-core'

const uniq = (list: (string | null)[]) => [...new Set(list.filter((x): x is string => !!x))]

export async function getSalesReport(p: { user: SessionUser; tenantId: string; range: DayRange; filters?: { unitId?: string | null; sellerId?: string | null } }) {
  const { tenantId, range } = p
  const before = previousDayRange(range)
  const scope: Prisma.DealWhereInput = await buildNegotiationAccessWhere(p.user, { tenantId })
  const read = async (r: DayRange) => {
    const { rows, facts } = await loadSales(tenantId, { start: spDayStart(r.from), end: spDayEnd(r.to) }, scope)
    const by = new Map(facts.map((f) => [f.dealId, f]))
    return rows.map((x) => { const { sellerId, unitId, n } = by.get(x.dealId)!; return { sellerId, unitId, n, dealId: x.dealId, date: x.date, carValue: x.carValue, total: x.total, row: x } })
  }
  const [all, old, units] = await Promise.all([read(range), read(before), prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true } })])
  const sellers = await prisma.seller.findMany({ where: { id: { in: uniq([...all, ...old].map((r) => r.sellerId)) } }, select: { id: true, fullName: true, shortName: true } })
  const sellerName = new Map(sellers.map((s) => [s.id, s.shortName || s.fullName])), unitName = new Map(units.map((u) => [u.id, u.name]))
  const sellerOf = (id: string) => sellerName.get(id) ?? 'Vendedor removido', unitOf = (id: string) => unitName.get(id) ?? 'Unidade removida'
  const options = (ids: string[], name: (id: string) => string) => ids.map((id) => ({ id, name: name(id) })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

  const f = p.filters ?? {}
  const keep = (r: SaleRow) => (!f.unitId || r.unitId === f.unitId) && (!f.sellerId || r.sellerId === f.sellerId)
  const cur = all.filter(keep), prev = old.filter(keep)
  return {
    range, before,
    filters: { units: options(uniq(all.map((r) => r.unitId)), unitOf), sellers: options(uniq(all.map((r) => r.sellerId)), sellerOf) },
    totals: salesSummary(cur), previous: salesSummary(prev),
    series: compareSeries<SaleRow>(cur, prev, range, before, (r) => r.date, (r) => r.n.carros),
    bySeller: groupSales(cur, (r) => r.sellerId, sellerOf, 'Sem vendedor'),
    byUnit: groupSales(cur, (r) => r.unitId, unitOf, 'Sem unidade'),
    rows: cur.map((r) => ({
      dealId: r.dealId, dealNumber: r.row.dealNumber, date: r.date, customer: r.row.customer, vehicle: r.row.vehicle, plate: r.row.plate,
      seller: r.sellerId ? sellerOf(r.sellerId) : 'Sem vendedor', unit: r.unitId ? unitOf(r.unitId) : 'Sem unidade', external: r.row.external,
      cars: r.n.carros, trades: r.n.trocas, docs: r.n.docs, warranties: r.n.garantias, insurance: r.n.spf + r.n.seguroAuto, value: r.carValue, total: r.total,
    })),
  }
}
export type SalesReport = Awaited<ReturnType<typeof getSalesReport>>
