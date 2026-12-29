// =============================================================================
// GET /api/reports/stock?view&from&to&unitId&origin&status — relatório de
// estoque (posição, giro, preparação e avaliações). Abre para quem tem
// "Relatórios"; custo e margem só com a permissão de ver custos ou lucro.
// =============================================================================

import { NextResponse } from 'next/server'
import { forbiddenResponse } from '@/lib/auth-guards'
import { financeCan } from '@/lib/finance/access'
import { handlePrismaError } from '@/lib/prisma-errors'
import { reportGuard } from '@/lib/reports/guard'
import { parseRange, spDay } from '@/lib/reports/period-core'
import { STOCK_VIEWS, getStockEvaluations, getStockPosition, getStockPreparation, getStockTurnover, type StockView } from '@/lib/reports/stock'
import { assertModuleEnabled, canAccessModuleForUser } from '@/lib/tenant-modules'

export const dynamic = 'force-dynamic'

const LOAD = { estoque: getStockPosition, giro: getStockTurnover, preparacao: getStockPreparation, avaliacoes: getStockEvaluations }

export async function GET(req: Request) {
  const g = await reportGuard(req, 'logs')
  if (g.error) return g.error
  if (!await canAccessModuleForUser(g.user, 'stock.view')) return forbiddenResponse('Sem acesso ao estoque.')
  const gate = await assertModuleEnabled(g.user, 'stock.view')
  if (gate) return gate
  try {
    const sp = new URL(req.url).searchParams
    const asked = sp.get('view') as StockView
    const view = STOCK_VIEWS.includes(asked) ? asked : 'estoque'
    const canCost = await canAccessModuleForUser(g.user, 'ops.costs.view') || await financeCan(g.user, 'finance.profit').catch(() => false)
    const data = await LOAD[view]({
      tenantId: g.tenantId, canCost, range: parseRange(sp.get('from'), sp.get('to'), spDay(new Date())),
      filters: { unitId: sp.get('unitId'), origin: sp.get('origin'), status: sp.get('status') },
    })
    return NextResponse.json({ success: true, data: { ...data, view, canCost, store: g.store } })
  } catch (err) {
    return handlePrismaError(err)
  }
}
