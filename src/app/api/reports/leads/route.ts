// =============================================================================
// GET /api/reports/leads?from&to&unitId&sellerId&source — relatório de leads:
// volume, funil, origem, vendedor, unidade, tempo de resposta, atrasos e perdas.
// =============================================================================

import { NextResponse } from 'next/server'
import { forbiddenResponse } from '@/lib/auth-guards'
import { handlePrismaError } from '@/lib/prisma-errors'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { reportGuard } from '@/lib/reports/guard'
import { parseRange, spDay } from '@/lib/reports/period-core'
import { getLeadsReport } from '@/lib/reports/leads'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const g = await reportGuard(req, 'crm.reports.view')
  if (g.error) return g.error
  { const gate = await assertModuleEnabled(g.user, 'crm'); if (gate) return gate }
  try {
    const sp = new URL(req.url).searchParams
    const data = await getLeadsReport({
      user: g.user, tenantId: g.tenantId, range: parseRange(sp.get('from'), sp.get('to'), spDay(new Date())),
      filters: { unitId: sp.get('unitId'), sellerId: sp.get('sellerId'), source: sp.get('source') },
    })
    if (!data) return forbiddenResponse('Sem acesso aos leads do CRM.')
    return NextResponse.json({ success: true, data: { ...data, store: g.store } })
  } catch (err) {
    return handlePrismaError(err)
  }
}
