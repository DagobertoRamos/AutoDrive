// GET /api/financing/overview — Visão geral do F&I (números + "Precisa da sua atenção").
import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { buildDashboard } from '@/lib/finance/fi/dashboard'
import { listFandiAnalyses } from '@/lib/finance/fi/fandi-dispatch'
import { fiAuth, fiErrorResponse, proposalScope } from '@/lib/finance/fi/route'

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  try {
    const scope = (await proposalScope(auth.user)) as Prisma.FinanceProposalWhereInput
    const [data, fandi] = await Promise.all([buildDashboard(auth.tenantId, scope), listFandiAnalyses(auth.tenantId, scope).catch(() => [])])
    return NextResponse.json({ success: true, data: { ...data, fandi } })
  } catch (err) { return fiErrorResponse(err) }
}
