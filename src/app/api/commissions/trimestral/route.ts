// =============================================================================
// API: /api/commissions/trimestral — comissão trimestral dos agregados
// GET  ?tri=AAAA-Tn&earner=…  fichas faturadas no trimestre, itens (auto +
//      manual), total, data do pagamento e os 4 últimos trimestres.
// PUT  { dealId, manual }  marca itens à mão (o próprio vendedor ou a gestão)
//      { config }          tabela de valores (só a gestão: commissions.rules)
//      { dealId, promos }  marca a ficha nas promoções "fichas marcadas" (ex.: TP)
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { contextoComissao, ehProprio, VE_TODOS } from '@/lib/commission/alvo'
import { trimestreDaData, trimestrePorChave, ITENS_VAZIOS, type ManualTrimestral } from '@/lib/commission/trimestral'
import { getPromocoes, saveMarcas } from '@/lib/commission/promocoes-service'
import { recalcularFichasUnidas } from '@/lib/commission/promocoes-recalc'
import { getTrimestralConfig, montarTrimestral, saveManual, saveTrimestralConfig, getManuais } from '@/lib/commission/trimestral-service'

function anteriores(key: string, n: number): string[] {
  const t = trimestrePorChave(key)!
  const out: string[] = []
  let a = t.ano, q = t.tri as number
  for (let i = 0; i < n; i++) { out.push(`${a}-T${q}`); q--; if (q === 0) { q = 4; a-- } }
  return out
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await contextoComissao(searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx

    const cfg = await getTrimestralConfig(tenantId)
    const atual = trimestreDaData(new Date(), cfg.diaPagamento).key
    const tri = searchParams.get('tri')
    const key = tri && trimestrePorChave(tri) ? tri : atual

    const resultado = await montarTrimestral(tenantId, alvo.sellerId, key, cfg)
    const historico = await Promise.all(anteriores(atual, 4).map(async (k) => {
      const r = k === key ? resultado : await montarTrimestral(tenantId, alvo.sellerId, k, cfg)
      return { key: k, label: r.trimestre.label, pagamentoEm: r.trimestre.pagamentoEm, fichas: r.fichas.length, total: r.total, emAndamento: k === atual }
    }))

    // Gestão escolhe o vendedor; o vendedor vê só o próprio.
    const vendedores = VE_TODOS.has(user.role)
      ? (await prisma.seller.findMany({ where: { active: true, unit: { tenantId } }, select: { id: true, fullName: true }, orderBy: { fullName: 'asc' } }))
          .map((v) => ({ id: `s:${v.id}`, nome: v.fullName }))
      : []

    return NextResponse.json({
      success: true,
      data: {
        ...resultado,
        vendedores,
        atual,
        historico,
        colaborador: { nome: alvo.nome, temVendedor: !!alvo.sellerId },
        config: cfg,
        promocoesMarcaveis: (await getPromocoes(tenantId)).promocoes
          .filter((p) => p.alcance === 'MARCADAS' || p.alcance === 'CUPOM')
          .map((p) => ({ id: p.id, nome: p.nome, ativo: p.ativo, inicio: p.inicio, fim: p.fim })),
        podeMarcar: !!alvo.sellerId && (ehProprio(alvo, user.id) || podeConfigurar || VE_TODOS.has(user.role)),
        podeConfigurar,
      },
    })
  } catch (err) {
    console.error('[trimestral GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const ctx = await contextoComissao(typeof body.earner === 'string' ? body.earner : null)
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx

    if (body.config) {
      if (!podeConfigurar) return NextResponse.json({ success: false, error: 'Só a gestão altera a tabela do trimestral.' }, { status: 403 })
      const atual = await getTrimestralConfig(tenantId)
      const c = body.config as Record<string, unknown>
      const cfg = await saveTrimestralConfig(tenantId, { ...atual, ...c, valores: { ...atual.valores, ...((c.valores as object) ?? {}) } })
      return NextResponse.json({ success: true, data: { config: cfg } })
    }

    const dealId = typeof body.dealId === 'string' ? body.dealId : ''
    if (!dealId) return NextResponse.json({ success: false, error: 'Ficha não informada.' }, { status: 400 })
    const deal = await prisma.deal.findFirst({ where: { id: dealId, tenantId }, select: { id: true, sellerId: true } })
    if (!deal) return NextResponse.json({ success: false, error: 'Ficha não encontrada.' }, { status: 404 })
    const dono = !!alvo.sellerId && deal.sellerId === alvo.sellerId
    if (!dono || !(ehProprio(alvo, user.id) || podeConfigurar || VE_TODOS.has(user.role))) {
      return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 })
    }

    // Marcação de promoção (ex.: carro TP) → recalcula a comissão da ficha.
    if (Array.isArray(body.promos)) {
      const validas = new Set((await getPromocoes(tenantId)).promocoes.map((p) => p.id))
      await saveMarcas(tenantId, dealId, body.promos.map(String).filter((id) => validas.has(id)))
      await recalcularFichasUnidas(tenantId, user.id, { dealIds: [dealId] })
      return NextResponse.json({ success: true })
    }

    // manual: só as chaves enviadas; null em retorno = "sem retorno"; "auto" = volta ao automático
    const recebido = (body.manual && typeof body.manual === 'object' ? body.manual : {}) as Record<string, unknown>
    const atual = (await getManuais(tenantId))[dealId] ?? {}
    const novo: Record<string, unknown> = { ...atual }
    for (const k of Object.keys(ITENS_VAZIOS)) {
      if (!(k in recebido)) continue
      const v = recebido[k]
      if (v === 'auto') delete novo[k]
      else novo[k] = k === 'retorno' ? (v == null || v === '' ? null : Number(v)) : Math.max(0, Math.round(Number(v) || 0))
    }
    if ('obs' in recebido) novo.obs = String(recebido.obs ?? '').slice(0, 300) || null
    novo.por = user.name ?? user.id
    novo.em = new Date().toISOString()
    await saveManual(tenantId, dealId, novo as ManualTrimestral)
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[trimestral PUT]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
