// =============================================================================
// GET /api/finance/center/sales-month?month=YYYY-MM — Vendas do mês:
// quantidade e valor dos carros, produtos, financiamentos, o que entrou e saiu
// do caixa e a conferência de cada venda com os lançamentos.
// =============================================================================

import { NextResponse } from 'next/server'
import { handlePrismaError } from '@/lib/prisma-errors'
import { financeGuard, hasFinanceAccess } from '@/lib/finance/access'
import { ensureFinanceSetup } from '@/lib/finance/setup'
import { isMonthKey, monthKeySP } from '@/lib/finance/reports-core'
import { getSalesMonth } from '@/lib/finance/sales-month'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const g = await financeGuard('finance', req)
  if (g.error) return g.error
  try {
    await ensureFinanceSetup(g.tenantId)
    const q = new URL(req.url).searchParams.get('month')
    const month = isMonthKey(q) ? q : monthKeySP(new Date())
    const canSeePayroll = await hasFinanceAccess({ ...g.user, tenantId: g.tenantId }, 'finance.payroll')
    return NextResponse.json({ success: true, data: await getSalesMonth({ tenantId: g.tenantId, month, canSeePayroll }) })
  } catch (err) {
    return handlePrismaError(err)
  }
}
