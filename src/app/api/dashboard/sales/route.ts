// GET /api/dashboard/sales?comparar=mes|2m…12m|ano|2a…5a&carros=12m|ano|6m|3m&vendedor=<id>
// Dashboard de vendas no escopo do colaborador (vendedor = só o dele; loja sempre da sessão).
import { NextResponse } from 'next/server'
import { getSessionUser, unauthorizedResponse, forbiddenResponse } from '@/lib/auth-guards'
import { resolveDashboardContext } from '@/lib/dashboard/context'
import { canManageGoalsFor } from '@/lib/goals/service'
import { buildSalesDashboard, canSeeSales } from '@/lib/sales/dashboard'
import { getSalesPrefs } from '@/lib/sales/prefs'
import { isCarPeriod, isComparison } from '@/lib/sales/periods-core'

export async function GET(req: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!user.tenantId) return forbiddenResponse('Selecione uma loja.')
  try {
    const sp = new URL(req.url).searchParams
    const [{ ctx }, prefs, canManageGoals] = await Promise.all([resolveDashboardContext(user), getSalesPrefs(user.tenantId, user.id), canManageGoalsFor(user)])
    if (!canSeeSales(ctx)) return forbiddenResponse('Sem acesso ao dashboard de vendas.')
    const comparar = sp.get('comparar'), carros = sp.get('carros')
    const data = await buildSalesDashboard(ctx, {
      comparar: isComparison(comparar) ? comparar : prefs.comparar,
      carros: isCarPeriod(carros) ? carros : prefs.carros,
      sellerId: sp.get('vendedor'),
    })
    return NextResponse.json({ success: true, data: { ...data, prefs, canManageGoals } })
  } catch (err) {
    console.error('[dashboard/sales]', err)
    return NextResponse.json({ success: false, error: 'Não foi possível carregar as vendas.' }, { status: 500 })
  }
}
