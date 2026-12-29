// =============================================================================
// API: /api/commissions/folha-previa — prévia do pagamento das comissões
// GET  ?period=AAAA-MM&earner=s:<sellerId>|m:<managerId>|u:<userId>
//      Comissões do mês trabalhado (faturamento) → pagas no dia 30 do mês
//      seguinte: salário fixo + comissões + DSR − INSS − IRRF. Sem `earner` = o
//      próprio usuário. Ver outro colaborador: só quem vê o extrato da loja toda.
// PUT  salário fixo / dependentes / horas extras / descontos (o próprio colaborador ou a gestão) e, só a
//      gestão (commissions.rules): DSR ligado, dia do pagamento, feriados locais.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { contextoComissao, ehProprio } from '@/lib/commission/alvo'
import { errosDosDescontos, mesValido, normalizeDescontos } from '@/lib/commission/descontos-folha'
import { colaboradorVazio, getFolhaConfig, saveFolhaConfig } from '@/lib/commission/folha-config'
import { calcularPrevia, periodoDoProximoPagamento, periodoValido } from '@/lib/commission/previa-service'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await contextoComissao(searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx

    let period = searchParams.get('period')
    const cfg0 = await getFolhaConfig(tenantId)
    if (!periodoValido(period)) period = periodoDoProximoPagamento(cfg0.diaPagamento)
    const { previa, mes, lancamentos, colab, cfg, configurado } = await calcularPrevia(tenantId, alvo, period, { cfg: cfg0 })

    return NextResponse.json({
      success: true,
      data: {
        previa,
        mes,
        lancamentos,
        colaborador: { nome: alvo.nome, ...colab, configurado },
        loja: { dsrAtivo: cfg.dsrAtivo, dsrBase: cfg.dsrBase, diaPagamento: cfg.diaPagamento, feriadosExtras: cfg.feriadosExtras },
        podeEditarColaborador: !!alvo.userId && (ehProprio(alvo, user.id) || podeConfigurar),
        podeConfigurarLoja: podeConfigurar,
      },
    })
  } catch (err) {
    console.error('[folha-previa GET]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const ctx = await contextoComissao(typeof body.earner === 'string' ? body.earner : null)
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx

    const cfg = await getFolhaConfig(tenantId)
    const mexeColab = 'salarioFixo' in body || 'dependentes' in body || 'vaVrDia' in body || 'diasTrabalhados' in body || 'descontos' in body || 'horasExtras' in body
    const mexeLoja = 'feriadosExtras' in body || 'dsrAtivo' in body || 'dsrBase' in body || 'diaPagamento' in body

    if (mexeColab) {
      if (!alvo.userId || !(ehProprio(alvo, user.id) || podeConfigurar)) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 })
      const atual = cfg.colaboradores[alvo.userId] ?? colaboradorVazio()
      // diasTrabalhados: { period: 'AAAA-MM', dias: number | null } — null volta ao padrão (dias úteis)
      const dias = { ...atual.diasTrabalhados }
      const dt = body.diasTrabalhados as { period?: unknown; dias?: unknown } | undefined
      if (dt && typeof dt.period === 'string' && /^\d{4}-\d{2}$/.test(dt.period)) {
        if (dt.dias == null || dt.dias === '') delete dias[dt.period]
        else dias[dt.period] = Number(dt.dias) || 0
      }
      if ('descontos' in body) {
        const erros = errosDosDescontos(body.descontos)
        if (erros.length) return NextResponse.json({ success: false, error: erros.join(' ') }, { status: 400 })
      }
      // horasExtras: { mes: 'AAAA-MM' (do pagamento), valor } — zero apaga
      const horasExtras = { ...atual.horasExtras }
      if ('horasExtras' in body) {
        const he = (body.horasExtras ?? {}) as { mes?: unknown; valor?: unknown }
        const valor = Number(he.valor)
        if (!mesValido(he.mes) || !Number.isFinite(valor) || valor < 0) return NextResponse.json({ success: false, error: 'Horas extras: valor inválido.' }, { status: 400 })
        horasExtras[he.mes] = valor
      }
      cfg.colaboradores[alvo.userId] = {
        salarioFixo: 'salarioFixo' in body ? Number(body.salarioFixo) || 0 : atual.salarioFixo,
        dependentes: 'dependentes' in body ? Number(body.dependentes) || 0 : atual.dependentes,
        vaVrDia: 'vaVrDia' in body ? Number(body.vaVrDia) || 0 : atual.vaVrDia,
        diasTrabalhados: dias,
        horasExtras,
        descontos: 'descontos' in body ? normalizeDescontos(body.descontos) : atual.descontos,
      }
    }
    if (mexeLoja) {
      if (!podeConfigurar) return NextResponse.json({ success: false, error: 'Só a gestão altera feriados, DSR e dia do pagamento.' }, { status: 403 })
      if ('feriadosExtras' in body) cfg.feriadosExtras = Array.isArray(body.feriadosExtras) ? body.feriadosExtras.map(String) : String(body.feriadosExtras ?? '').split(/[\s,;]+/)
      if ('dsrAtivo' in body) cfg.dsrAtivo = body.dsrAtivo !== false
      if ('dsrBase' in body) cfg.dsrBase = body.dsrBase === 'TRABALHADO' ? 'TRABALHADO' : 'PAGAMENTO'
      if ('diaPagamento' in body) cfg.diaPagamento = Number(body.diaPagamento) || 30
    }
    const salvo = await saveFolhaConfig(tenantId, cfg)
    return NextResponse.json({ success: true, data: { loja: { dsrAtivo: salvo.dsrAtivo, dsrBase: salvo.dsrBase, diaPagamento: salvo.diaPagamento, feriadosExtras: salvo.feriadosExtras } } })
  } catch (err) {
    console.error('[folha-previa PUT]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
