// =============================================================================
// API: /api/commissions/folha-previa — prévia do pagamento das comissões
// GET  ?period=AAAA-MM&earner=s:<sellerId>|m:<managerId>|u:<userId>
//      Comissões do mês trabalhado (faturamento) → pagas no dia 30 do mês
//      seguinte: salário fixo + comissões + DSR − INSS − IRRF. Sem `earner` = o
//      próprio usuário. Ver outro colaborador: só quem vê o extrato da loja toda.
// PUT  salário fixo / dependentes (o próprio colaborador ou a gestão) e, só a
//      gestão (commissions.rules): DSR ligado, dia do pagamento, feriados locais.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { contextoComissao, ehProprio } from '@/lib/commission/alvo'
import { getFolhaConfig, saveFolhaConfig } from '@/lib/commission/folha-config'
import { dataPagamento, previaPagamento, resumoDoMes, vaVrDoMes } from '@/lib/commission/folha-previa'
import { trimestrePagoNoMes, trimestrePorChave } from '@/lib/commission/trimestral'
import { getTrimestralConfig, montarTrimestral } from '@/lib/commission/trimestral-service'

const num = (v: unknown): number => {
  if (v == null) return 0
  if (typeof (v as { toNumber?: () => number }).toNumber === 'function') return (v as { toNumber: () => number }).toNumber()
  return Number(v) || 0
}

function periodoValido(p: string | null): p is string { return !!p && /^\d{4}-(0[1-9]|1[0-2])$/.test(p) }

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await contextoComissao(searchParams.get('earner'))
    if ('erro' in ctx) return ctx.erro
    const { user, tenantId, alvo, podeConfigurar } = ctx

    let period = searchParams.get('period')
    if (!periodoValido(period)) {
      // padrão: mês passado (é o que cai no próximo dia 30)
      const sp = new Date(Date.now() - 3 * 3600_000)
      const a = sp.getUTCFullYear(), m = sp.getUTCMonth() // 0-based = mês anterior em 1-based
      period = m === 0 ? `${a - 1}-12` : `${a}-${String(m).padStart(2, '0')}`
    }

    const or: Array<Record<string, unknown>> = []
    if (alvo.sellerId) or.push({ sellerId: alvo.sellerId })
    if (alvo.managerId) or.push({ managerId: alvo.managerId })
    if (alvo.userId) or.push({ ruleDetails: { path: ['employeeUserId'], equals: alvo.userId } })
    const rows = or.length ? await prisma.commissionCalculation.findMany({
      where: { tenantId, period, status: { not: 'CANCELADO' }, OR: or as never },
      select: { commissionValue: true },
    }) : []
    const comissoes = rows.reduce((s, r) => s + num(r.commissionValue), 0)

    const cfg = await getFolhaConfig(tenantId)
    const colab = (alvo.userId && cfg.colaboradores[alvo.userId]) || { salarioFixo: 0, dependentes: 0, vaVrDia: 0, diasTrabalhados: {} as Record<string, number> }
    // Trimestral pago neste mesmo dia (jan/abr/jul/out) entra no bruto.
    const outros: Array<{ rotulo: string; valor: number }> = []
    const tcfg = await getTrimestralConfig(tenantId)
    const triPago = trimestrePagoNoMes(dataPagamento(period, cfg.diaPagamento).slice(0, 7), tcfg.diaPagamento)
    if (triPago && alvo.sellerId && tcfg.ativo) {
      const t = await montarTrimestral(tenantId, alvo.sellerId, triPago.key, tcfg).catch(() => null)
      if (t && t.total > 0) outros.push({ rotulo: `Trimestral ${triPago.label}`, valor: t.total })
    }
    const base = {
      period, comissoes, salarioFixo: colab.salarioFixo, dependentes: colab.dependentes,
      feriadosExtras: cfg.feriadosExtras, dsrAtivo: cfg.dsrAtivo, diaPagamento: cfg.diaPagamento,
    }
    const previa = previaPagamento({ ...base, outros })

    // Mês TRABALHADO: agregados das fichas faturadas no mês (vão para o
    // trimestral) + VA/VR por dia trabalhado (fora do holerite).
    const [pa, pm] = period.split('-').map(Number)
    const triDoMes = trimestrePorChave(`${pa}-T${Math.floor((pm - 1) / 3) + 1}`, tcfg.diaPagamento)!
    let agregados = { total: 0, fichas: 0, porItem: {} as Record<string, { qtd: number; valor: number }> }
    if (alvo.sellerId && tcfg.ativo) {
      const t = await montarTrimestral(tenantId, alvo.sellerId, triDoMes.key, tcfg).catch(() => null)
      const doMes = (t?.fichas ?? []).filter((f) => f.faturadaEm?.startsWith(period!))
      const porItem: Record<string, { qtd: number; valor: number }> = {}
      for (const f of doMes) for (const l of f.linhas) {
        porItem[l.item] = { qtd: (porItem[l.item]?.qtd ?? 0) + l.qtd, valor: Math.round(((porItem[l.item]?.valor ?? 0) + l.valor) * 100) / 100 }
      }
      agregados = { total: Math.round(doMes.reduce((s, f) => s + f.total, 0) * 100) / 100, fichas: doMes.length, porItem }
    }
    const vaVr = vaVrDoMes(colab.vaVrDia, period, cfg.feriadosExtras, colab.diasTrabalhados[period] ?? null)
    const liquidoSemTrimestral = outros.length ? previaPagamento(base).liquido : previa.liquido
    const mes = {
      agregados: { ...agregados, trimestre: triDoMes.label, pagamentoEm: triDoMes.pagamentoEm },
      vaVr,
      resumo: resumoDoMes(liquidoSemTrimestral, agregados.total, vaVr.valor),
    }

    return NextResponse.json({
      success: true,
      data: {
        previa,
        mes,
        lancamentos: rows.length,
        colaborador: { nome: alvo.nome, ...colab, configurado: !!(alvo.userId && cfg.colaboradores[alvo.userId]) },
        loja: { dsrAtivo: cfg.dsrAtivo, diaPagamento: cfg.diaPagamento, feriadosExtras: cfg.feriadosExtras },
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
    const mexeColab = 'salarioFixo' in body || 'dependentes' in body || 'vaVrDia' in body || 'diasTrabalhados' in body
    const mexeLoja = 'feriadosExtras' in body || 'dsrAtivo' in body || 'diaPagamento' in body

    if (mexeColab) {
      if (!alvo.userId || !(ehProprio(alvo, user.id) || podeConfigurar)) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 })
      const atual = cfg.colaboradores[alvo.userId] ?? { salarioFixo: 0, dependentes: 0, vaVrDia: 0, diasTrabalhados: {} }
      // diasTrabalhados: { period: 'AAAA-MM', dias: number | null } — null volta ao padrão (dias úteis)
      const dias = { ...atual.diasTrabalhados }
      const dt = body.diasTrabalhados as { period?: unknown; dias?: unknown } | undefined
      if (dt && typeof dt.period === 'string' && /^\d{4}-\d{2}$/.test(dt.period)) {
        if (dt.dias == null || dt.dias === '') delete dias[dt.period]
        else dias[dt.period] = Number(dt.dias) || 0
      }
      cfg.colaboradores[alvo.userId] = {
        salarioFixo: 'salarioFixo' in body ? Number(body.salarioFixo) || 0 : atual.salarioFixo,
        dependentes: 'dependentes' in body ? Number(body.dependentes) || 0 : atual.dependentes,
        vaVrDia: 'vaVrDia' in body ? Number(body.vaVrDia) || 0 : atual.vaVrDia,
        diasTrabalhados: dias,
      }
    }
    if (mexeLoja) {
      if (!podeConfigurar) return NextResponse.json({ success: false, error: 'Só a gestão altera feriados, DSR e dia do pagamento.' }, { status: 403 })
      if ('feriadosExtras' in body) cfg.feriadosExtras = Array.isArray(body.feriadosExtras) ? body.feriadosExtras.map(String) : String(body.feriadosExtras ?? '').split(/[\s,;]+/)
      if ('dsrAtivo' in body) cfg.dsrAtivo = body.dsrAtivo !== false
      if ('diaPagamento' in body) cfg.diaPagamento = Number(body.diaPagamento) || 30
    }
    const salvo = await saveFolhaConfig(tenantId, cfg)
    return NextResponse.json({ success: true, data: { loja: { dsrAtivo: salvo.dsrAtivo, diaPagamento: salvo.diaPagamento, feriadosExtras: salvo.feriadosExtras } } })
  } catch (err) {
    console.error('[folha-previa PUT]', err)
    return NextResponse.json({ success: false, error: 'Erro interno' }, { status: 500 })
  }
}
