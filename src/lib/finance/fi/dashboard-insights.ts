// =============================================================================
// F&I — indicadores do painel: fichas por situação, últimas fichas, ranking de
// bancos, de retorno (só quem tem "Ver retorno"), de serviços/produtos, de
// vendedores e origem das fichas. Tudo agregado no servidor, no escopo do
// usuário (vendedor vê só as fichas dele).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { PROPOSAL_STATUS_META, type ProposalStatus } from './status-core'
import { displayStatus, FINALIZED_META, FINALIZED_STATUS } from './finalized-core'
import { finalizedWhere } from './finalized'

export type InsightPeriod = 'mes' | '30d' | '90d' | 'ano'

export function periodStart(p: InsightPeriod, now = new Date()): Date {
  if (p === 'mes') return new Date(now.getFullYear(), now.getMonth(), 1)
  if (p === 'ano') return new Date(now.getFullYear(), 0, 1)
  return new Date(now.getTime() - (p === '30d' ? 30 : 90) * 86_400_000)
}

const n = (v: unknown) => (v == null ? 0 : Number(v))
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d
const APPROVED = new Set(['APROVADA', 'PRE_APROVADA'])
const ORIGIN_LABEL: Record<string, string> = { INTERNO: 'Loja (interno)', SITE: 'Site', CRM: 'CRM', NEGOCIACAO: 'Negociação' }

export async function buildInsights(tenantId: string, scope: Prisma.FinanceProposalWhereInput, opts: { period: InsightPeriod; seeReturn: boolean }) {
  const from = periodStart(opts.period)
  const scoped: Prisma.FinanceProposalWhereInput = { AND: [{ tenantId }, scope] }
  const inPeriod: Prisma.FinanceProposalWhereInput = { AND: [scoped, { createdAt: { gte: from } }] }

  const fin = await finalizedWhere({ tenantId })

  const [byStatus, finalized, byOrigin, latest, subs, products, sellersRaw, totals, funded] = await Promise.all([
    prisma.financeProposal.groupBy({ by: ['status'], where: { AND: [inPeriod, fin.not] }, _count: { _all: true } }),
    prisma.financeProposal.count({ where: { AND: [inPeriod, fin.is] } }),
    prisma.financeProposal.groupBy({ by: ['origin'], where: inPeriod, _count: { _all: true } }),
    prisma.financeProposal.findMany({
      where: scoped, orderBy: { updatedAt: 'desc' }, take: 10,
      select: {
        id: true, code: true, status: true, formalizationStatus: true, fundingStatus: true, originMeta: true, vehicle: true, vehicleValue: true, amountRequested: true, approvedValue: true, updatedAt: true, createdAt: true, origin: true,
        bank: { select: { name: true } }, proponent: { select: { nomeCompleto: true, razaoSocial: true, personType: true } },
        _count: { select: { submissions: true } },
      },
    }),
    prisma.financeProposalSubmission.findMany({
      where: { tenantId, submittedAt: { gte: from }, status: { notIn: ['SUBSTITUIDA', 'CANCELADA'] }, proposal: scope },
      select: { bankId: true, status: true, approvedAmount: true, returnPercent: true, submittedAt: true, respondedAt: true, proposalId: true },
    }),
    prisma.financeProductSale.findMany({
      where: { tenantId, createdAt: { gte: from }, proposal: { AND: [scoped] } },
      select: { description: true, value: true, product: { select: { name: true, kind: true } } },
    }),
    prisma.financeProposal.groupBy({ by: ['sellerId'], where: inPeriod, _count: { _all: true } }),
    prisma.financeProposal.aggregate({ where: inPeriod, _count: { _all: true }, _sum: { amountRequested: true } }),
    prisma.financeProposal.aggregate({ where: { AND: [scoped, { fundedAt: { gte: from } }] }, _count: { _all: true }, _sum: { fundedAmount: true } }),
  ])

  // ── Bancos ────────────────────────────────────────────────────────────────
  const bankIds = [...new Set(subs.map((s) => s.bankId).filter(Boolean))] as string[]
  const banks = bankIds.length ? await prisma.financeBank.findMany({ where: { id: { in: bankIds } }, select: { id: true, name: true } }) : []
  const bankName = new Map(banks.map((b) => [b.id, b.name]))
  const bankRanking = bankIds.map((id) => {
    const list = subs.filter((s) => s.bankId === id)
    const ok = list.filter((s) => APPROVED.has(s.status))
    const refused = list.filter((s) => s.status === 'RECUSADA').length
    const decided = ok.length + refused
    const resp = list.filter((s) => s.respondedAt).map((s) => (s.respondedAt!.getTime() - s.submittedAt.getTime()) / 60000)
    const rets = ok.filter((s) => s.returnPercent != null)
    const returnValue = rets.reduce((a, s) => a + n(s.approvedAmount) * n(s.returnPercent) / 100, 0)
    return {
      bankId: id, bankName: bankName.get(id) ?? 'Banco',
      sent: list.length, approved: ok.length, refused,
      approvalRate: decided ? round((ok.length / decided) * 100) : null,
      approvedVolume: ok.reduce((a, s) => a + n(s.approvedAmount), 0),
      avgResponseMinutes: resp.length ? Math.round(resp.reduce((a, b) => a + b, 0) / resp.length) : null,
      ...(opts.seeReturn ? {
        avgReturnPercent: rets.length ? round(rets.reduce((a, s) => a + n(s.returnPercent), 0) / rets.length, 2) : null,
        returnValue: round(returnValue, 2),
      } : {}),
    }
  })
  const banksByApproval = [...bankRanking].sort((a, b) => b.approved - a.approved || b.sent - a.sent)
  const returnRanking = opts.seeReturn
    ? [...bankRanking].filter((b) => (b.returnValue ?? 0) > 0 || b.avgReturnPercent != null).sort((a, b) => (b.returnValue ?? 0) - (a.returnValue ?? 0))
    : null

  // ── Serviços / produtos (seguro, garantia, proteção…) ──────────────────────
  const prodMap = new Map<string, { name: string; kind: string | null; count: number; total: number }>()
  for (const p of products) {
    const name = p.product?.name ?? p.description
    const cur = prodMap.get(name) ?? { name, kind: p.product?.kind ?? null, count: 0, total: 0 }
    cur.count += 1; cur.total += n(p.value)
    prodMap.set(name, cur)
  }
  const productRanking = [...prodMap.values()].sort((a, b) => b.total - a.total).map((p) => ({ ...p, total: round(p.total, 2) }))

  // ── Vendedores ────────────────────────────────────────────────────────────
  const sellerIds = sellersRaw.map((s) => s.sellerId).filter(Boolean) as string[]
  const [sellers, sellerApproved] = await Promise.all([
    sellerIds.length ? prisma.seller.findMany({ where: { id: { in: sellerIds } }, select: { id: true, fullName: true, shortName: true } }) : [],
    sellerIds.length ? prisma.financeProposal.groupBy({ by: ['sellerId'], where: { AND: [inPeriod, { OR: [{ status: { in: ['APROVADA', 'PRE_APROVADA'] } }, fin.is] }] }, _count: { _all: true } }) : [],
  ])
  const sName = new Map(sellers.map((s) => [s.id, s.shortName || s.fullName]))
  const sOk = new Map(sellerApproved.map((s) => [s.sellerId, s._count._all]))
  const sellerRanking = sellersRaw
    .filter((s) => s.sellerId)
    .map((s) => ({ sellerId: s.sellerId!, name: sName.get(s.sellerId!) ?? 'Vendedor', fichas: s._count._all, approved: sOk.get(s.sellerId) ?? 0 }))
    .sort((a, b) => b.approved - a.approved || b.fichas - a.fichas)

  const totalFichas = totals._count._all
  const approvedFichas = byStatus.filter((s) => s.status === 'APROVADA' || s.status === 'PRE_APROVADA').reduce((a, s) => a + s._count._all, finalized)
  const refusedFichas = byStatus.find((s) => s.status === 'RECUSADA')?._count._all ?? 0

  return {
    period: opts.period, from: from.toISOString(),
    kpis: {
      fichas: totalFichas,
      requested: n(totals._sum.amountRequested),
      approvalRate: approvedFichas + refusedFichas ? round((approvedFichas / (approvedFichas + refusedFichas)) * 100) : null,
      productsSold: products.length,
      productsTotal: round(products.reduce((a, p) => a + n(p.value), 0), 2),
      funded: { count: funded._count._all, amount: n(funded._sum.fundedAmount) },
      ...(opts.seeReturn ? { returnTotal: round(bankRanking.reduce((a, b) => a + (b.returnValue ?? 0), 0), 2) } : {}),
    },
    byStatus: [
      ...(finalized ? [{ status: FINALIZED_STATUS as string, label: FINALIZED_META.label, tone: FINALIZED_META.tone, count: finalized }] : []),
      ...byStatus.map((s) => ({ status: s.status as string, label: PROPOSAL_STATUS_META[s.status as ProposalStatus]?.label ?? s.status, tone: PROPOSAL_STATUS_META[s.status as ProposalStatus]?.tone ?? 'neutral', count: s._count._all })),
    ].sort((a, b) => b.count - a.count),
    byOrigin: byOrigin.map((o) => ({ origin: o.origin ?? 'INTERNO', label: ORIGIN_LABEL[o.origin ?? 'INTERNO'] ?? o.origin ?? 'Outro', count: o._count._all })).sort((a, b) => b.count - a.count),
    latest: latest.map((p) => ({
      id: p.id, code: p.code, status: p.status,
      statusLabel: displayStatus(p).meta.label, statusTone: displayStatus(p).meta.tone,
      customer: p.proponent.personType === 'PJ' ? (p.proponent.razaoSocial ?? p.proponent.nomeCompleto) : p.proponent.nomeCompleto,
      vehicle: p.vehicle, value: p.approvedValue != null ? n(p.approvedValue) : p.amountRequested != null ? n(p.amountRequested) : null,
      bankName: p.bank?.name ?? null, attempts: p._count.submissions, origin: p.origin, updatedAt: p.updatedAt.toISOString(),
    })),
    bankRanking: banksByApproval,
    returnRanking,
    productRanking,
    sellerRanking,
  }
}
