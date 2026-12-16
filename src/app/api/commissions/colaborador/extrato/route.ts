// =============================================================================
// API: /api/commissions/colaborador/extrato?earner=… — extrato no formato
// bancário (data, hora, descrição, valor, saldo) + provisão das fichas ainda
// não faturadas. Sem earner = o próprio; outro só para quem vê a loja toda.
// Também manda as promoções marcáveis (ex.: Super TP) e as marcas de cada ficha
// da provisão, para marcar à mão quando o cupom não entrou automático
// (grava pelo PUT /api/commissions/trimestral { dealId, promos }).
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { contextoComissao, ehProprio, VE_TODOS } from '@/lib/commission/alvo'
import { extratoBancario } from '@/lib/commission/extrato-bancario'
import { getMarcas, getPromocoes } from '@/lib/commission/promocoes-service'

export async function GET(req: NextRequest) {
  try {
    const ctx = await contextoComissao(new URL(req.url).searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx
    const [dados, promos, marcas] = await Promise.all([extratoBancario(tenantId, alvo), getPromocoes(tenantId), getMarcas(tenantId)])
    const provisao = { ...dados.provisao, itens: dados.provisao.itens.map((i) => ({ ...i, marcadas: marcas[i.dealId] ?? [] })) }
    return NextResponse.json({
      success: true,
      data: {
        ...dados,
        provisao,
        promocoesMarcaveis: promos.promocoes
          .filter((p) => p.alcance === 'MARCADAS' || p.alcance === 'CUPOM')
          .map((p) => ({ id: p.id, nome: p.nome, ativo: p.ativo })),
        podeMarcar: !!alvo.sellerId && (ehProprio(alvo, user.id) || podeConfigurar || VE_TODOS.has(user.role)),
      },
    })
  } catch (err) {
    console.error('[colaborador/extrato GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
