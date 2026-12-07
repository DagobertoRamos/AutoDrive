// GET /api/financing/overview/insights?period=mes|30d|90d|ano — indicadores e rankings do painel F&I.
import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { buildInsights, type InsightPeriod } from '@/lib/finance/fi/dashboard-insights'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { fiAuth, fiErrorResponse, proposalScope } from '@/lib/finance/fi/route'

const PERIODS: InsightPeriod[] = ['mes', '30d', '90d', 'ano']

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  try {
    const raw = new URL(req.url).searchParams.get('period') as InsightPeriod | null
    const period = raw && PERIODS.includes(raw) ? raw : 'mes'
    const [scope, seeReturn] = await Promise.all([proposalScope(auth.user), isFiAllowed(auth.tenantId, 'verRetorno', auth.user.role)])
    const data = await buildInsights(auth.tenantId, scope as Prisma.FinanceProposalWhereInput, { period, seeReturn })
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
