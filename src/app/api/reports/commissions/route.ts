// =============================================================================
// GET /api/reports/commissions?from&to (AAAA-MM)&unitId&earner&type&status
// Relatório de comissões. view=trimestral devolve os agregados por trimestre.
// =============================================================================

import { NextResponse } from 'next/server'
import { handlePrismaError } from '@/lib/prisma-errors'
import { isMonthKey, monthKeySP, resolveRange } from '@/lib/finance/reports-core'
import { reportGuard } from '@/lib/reports/guard'
import { getCommissionsReport, getQuarterlyReport } from '@/lib/reports/commissions'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const g = await reportGuard(req, 'commissions')
  if (g.error) return g.error
  try {
    const sp = new URL(req.url).searchParams
    const now = new Date()
    const from = isMonthKey(sp.get('from')) ? sp.get('from') : monthKeySP(now)
    const r = resolveRange(from, sp.get('to'), now)
    const range = { from: r.from, to: r.to }
    const base = { user: g.user, tenantId: g.tenantId, range }
    const data = sp.get('view') === 'trimestral'
      ? { range, ...await getQuarterlyReport({ ...base, unitId: sp.get('unitId') }) }
      : await getCommissionsReport({ ...base, filters: { unitId: sp.get('unitId'), earner: sp.get('earner'), type: sp.get('type'), status: sp.get('status') } })
    return NextResponse.json({ success: true, data: { ...data, store: g.store } })
  } catch (err) {
    return handlePrismaError(err)
  }
}
