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
import { dataPagamento, previaPagamento } from '@/lib/commission/folha-previa'
import { trimestrePagoNoMes } from '@/lib/commission/trimestral'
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
    const colab = (alvo.userId && cfg.colaboradores[alvo.userId]) || { salarioFixo: 0, dependentes: 0 }
    // Trimestral pago neste mesmo dia (jan/abr/jul/out) entra no bruto.
    const outros: Array<{ rotulo: string; valor: number }> = []
    const tcfg = await getTrimestralConfig(tenantId)
    const triPago = trimestrePagoNoMes(dataPagamento(period, cfg.diaPagamento).slice(0, 7), tcfg.diaPagamento)
    if (triPago && alvo.sellerId && tcfg.ativo) {
      const t = await montarTrimestral(tenantId, alvo.sellerId, triPago.key, tcfg).catch(() => null)
      if (t && t.total > 0) outros.push({ rotulo: `Trimestral ${triPago.label}`, valor: t.total })
    }
    const previa = previaPagamento({
      period, comissoes, salarioFixo: colab.salarioFixo, dependentes: colab.dependentes,
      feriadosExtras: cfg.feriadosExtras, dsrAtivo: cfg.dsrAtivo, diaPagamento: cfg.diaPagamento, outros,
    })

    return NextResponse.json({
      success: true,
      data: {
        previa,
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
    const mexeColab = 'salarioFixo' in body || 'dependentes' in body
    const mexeLoja = 'feriadosExtras' in body || 'dsrAtivo' in body || 'diaPagamento' in body

    if (mexeColab) {
      if (!alvo.userId || !(ehProprio(alvo, user.id) || podeConfigurar)) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 })
      const atual = cfg.colaboradores[alvo.userId] ?? { salarioFixo: 0, dependentes: 0 }
      cfg.colaboradores[alvo.userId] = {
        salarioFixo: 'salarioFixo' in body ? Number(body.salarioFixo) || 0 : atual.salarioFixo,
        dependentes: 'dependentes' in body ? Number(body.dependentes) || 0 : atual.dependentes,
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
