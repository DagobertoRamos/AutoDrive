// =============================================================================
// API: /api/commissions/colaborador/extrato?earner=… — extrato no formato
// bancário (data, hora, descrição, valor, saldo) + provisão das fichas ainda
// não faturadas. Sem earner = o próprio; outro só para quem vê a loja toda.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { contextoComissao } from '@/lib/commission/alvo'
import { extratoBancario } from '@/lib/commission/extrato-bancario'

export async function GET(req: NextRequest) {
  try {
    const ctx = await contextoComissao(new URL(req.url).searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    return NextResponse.json({ success: true, data: await extratoBancario(ctx.tenantId, ctx.alvo) })
  } catch (err) {
    console.error('[colaborador/extrato GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
