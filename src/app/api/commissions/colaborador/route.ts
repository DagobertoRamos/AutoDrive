// =============================================================================
// API: /api/commissions/colaborador?earner=… — ficha de pagamentos de UM
// colaborador: a pagar no próximo dia 30, extrato por mês e pagamentos feitos.
// Sem earner = o próprio; outro colaborador só para quem vê a loja toda.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { contextoComissao, ehProprio } from '@/lib/commission/alvo'
import { historicoColaborador } from '@/lib/commission/colaboradores'

export async function GET(req: NextRequest) {
  try {
    const ctx = await contextoComissao(new URL(req.url).searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    const data = await historicoColaborador(ctx.tenantId, ctx.alvo)
    return NextResponse.json({ success: true, data: { ...data, proprio: ehProprio(ctx.alvo, ctx.user.id) } })
  } catch (err) {
    console.error('[colaborador GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
