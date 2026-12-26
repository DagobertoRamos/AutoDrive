// =============================================================================
// Vendas — leitura única das negociações que contam (loja inteira, uma janela).
// Dashboard, metas e ranking pedem a mesma janela várias vezes: o resultado
// fica 30 s em memória e cada um filtra vendedor/unidade sem nova consulta.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { commissionEligibleDealWindowWhere, commissionReferenceDate } from '@/lib/commission/status'
import { getManuais } from '@/lib/commission/trimestral-service'
import { dealTotals, type SalesFact } from './metrics-core'

const TTL = 30_000
const cache = new Map<string, { at: number; data: Promise<SalesFact[]> }>()

export function loadSalesFacts(tenantId: string | null, w: { start: Date; end: Date }): Promise<SalesFact[]> {
  const key = `${tenantId ?? '*'}|${w.start.getTime()}|${w.end.getTime()}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.data
  const data = read(tenantId, w)
  data.catch(() => cache.delete(key))
  for (const [k, v] of cache) if (Date.now() - v.at >= TTL) cache.delete(k)
  cache.set(key, { at: Date.now(), data })
  return data
}

/** Campos da negociação que definem as quantidades (dashboard, metas e financeiro leem os mesmos). */
export const FACT_DEAL_SELECT = {
  id: true, type: true, source: true, sellerId: true, unitId: true,
  approvedAt: true, releasedAt: true, finalizedAt: true, saleDate: true, createdAt: true,
  documentationFee: true, documentationPaidBy: true, warrantyPaidBy: true,
  vehicles: { select: { role: true } },
  services: { select: { name: true, kind: true, notes: true } },
  warrantySales: { where: { status: 'ATIVA' }, select: { id: true } },
  payments: { where: { type: 'FINANCIAMENTO' }, select: { addOns: true } },
  financeProposals: {
    where: { status: { notIn: ['CANCELADA', 'RECUSADA', 'EXPIRADA'] } },
    select: { productSales: { select: { description: true, product: { select: { name: true, kind: true } } } } },
  },
} satisfies Prisma.DealSelect

type FactDeal = Prisma.DealGetPayload<{ select: typeof FACT_DEAL_SELECT }>
type Manuais = Awaited<ReturnType<typeof getManuais>>

/** Quantidades de cada produto da negociação. */
export const factTotals = (d: Omit<FactDeal, 'sellerId' | 'unitId'>, manuais: Manuais) => dealTotals({
  type: d.type, documentationFee: d.documentationFee, documentationPaidBy: d.documentationPaidBy, warrantyPaidBy: d.warrantyPaidBy,
  vehicles: d.vehicles, services: d.services, warrantySales: d.warrantySales.length, addOns: d.payments.map((p) => p.addOns),
  fiProducts: d.financeProposals.flatMap((p) => p.productSales.map((x) => ({ name: x.product?.name ?? x.description, kind: x.product?.kind }))),
}, d.source === 'UNIDAS' ? manuais[d.id] : null)

async function read(tenantId: string | null, w: { start: Date; end: Date }): Promise<SalesFact[]> {
  const [deals, manuais] = await Promise.all([
    prisma.deal.findMany({
      where: { ...(tenantId ? { tenantId } : {}), ...(commissionEligibleDealWindowWhere(w) as Prisma.DealWhereInput) },
      select: FACT_DEAL_SELECT,
    }),
    tenantId ? getManuais(tenantId).catch(() => ({})) : Promise.resolve({}),
  ])
  return deals.map((d) => ({ date: commissionReferenceDate(d), sellerId: d.sellerId, unitId: d.unitId, n: factTotals(d, manuais as Manuais) }))
}
