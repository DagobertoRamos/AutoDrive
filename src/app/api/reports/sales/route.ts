// =============================================================================
// GET /api/reports/sales?from&to&unitId&sellerId — vendas do período por
// vendedor e unidade, com comparação e a lista das negociações.
// =============================================================================

import { NextResponse } from 'next/server'
import { handlePrismaError } from '@/lib/prisma-errors'
import { reportGuard } from '@/lib/reports/guard'
import { parseRange, spDay } from '@/lib/reports/period-core'
import { getSalesReport } from '@/lib/reports/sales'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const g = await reportGuard(req, 'negotiations')
  if (g.error) return g.error
  try {
    const sp = new URL(req.url).searchParams
    const data = await getSalesReport({
      user: g.user, tenantId: g.tenantId, range: parseRange(sp.get('from'), sp.get('to'), spDay(new Date())),
      filters: { unitId: sp.get('unitId'), sellerId: sp.get('sellerId') },
    })
    return NextResponse.json({ success: true, data: { ...data, store: g.store } })
  } catch (err) {
    return handlePrismaError(err)
  }
}
