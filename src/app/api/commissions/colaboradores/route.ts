// =============================================================================
// API: /api/commissions/colaboradores — lista da gestão (quem vê a loja toda):
// colaborador, cargo, situação e valor do próximo pagamento (dia 30) — ou, para
// o desligado, o último pago. Clicar abre /comissoes/colaborador?earner=…
// =============================================================================

import { NextResponse } from 'next/server'
import { contextoComissao, VE_TODOS } from '@/lib/commission/alvo'
import { listarColaboradores } from '@/lib/commission/colaboradores'

export async function GET() {
  try {
    const ctx = await contextoComissao(null)
    if ('erro' in ctx) return ctx.erro
    if (!VE_TODOS.has(ctx.user.role)) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 })
    const data = await listarColaboradores(ctx.tenantId)
    return NextResponse.json({ success: true, data: { ...data, meuUserId: ctx.user.id } })
  } catch (err) {
    console.error('[colaboradores GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
