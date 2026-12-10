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
import { getServerAuthSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canAccessModule } from '@/lib/permissions'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { getFolhaConfig, saveFolhaConfig } from '@/lib/commission/folha-config'
import { previaPagamento } from '@/lib/commission/folha-previa'

const VE_TODOS = new Set(['MASTER', 'ADM', 'GERENTE_GERAL', 'FINANCEIRO'])
const num = (v: unknown): number => {
  if (v == null) return 0
  if (typeof (v as { toNumber?: () => number }).toNumber === 'function') return (v as { toNumber: () => number }).toNumber()
  return Number(v) || 0
}

type Alvo = { userId: string | null; sellerId: string | null; managerId: string | null; nome: string }

async function resolverAlvo(tenantId: string, earner: string | null, me: { id: string; name?: string | null }): Promise<Alvo | null> {
  if (!earner || earner === `u:${me.id}`) {
    const u = await prisma.user.findUnique({ where: { id: me.id }, select: { name: true, seller: { select: { id: true } }, manager: { select: { id: true } } } })
    return { userId: me.id, sellerId: u?.seller?.id ?? null, managerId: u?.manager?.id ?? null, nome: u?.name ?? me.name ?? '' }
  }
  const [tipo, id] = [earner.slice(0, 2), earner.slice(2)]
  if (!id) return null
  if (tipo === 's:') {
    const s = await prisma.seller.findFirst({ where: { id, unit: { tenantId } }, select: { id: true, userId: true, fullName: true } })
    return s ? { userId: s.userId, sellerId: s.id, managerId: null, nome: s.fullName } : null
  }
  if (tipo === 'm:') {
    const m = await prisma.manager.findFirst({ where: { id, unit: { tenantId } }, select: { id: true, userId: true, fullName: true } })
    return m ? { userId: m.userId, sellerId: null, managerId: m.id, nome: m.fullName } : null
  }
  if (tipo === 'u:') {
    const u = await prisma.user.findFirst({ where: { id, tenantId }, select: { id: true, name: true, seller: { select: { id: true } }, manager: { select: { id: true } } } })
    return u ? { userId: u.id, sellerId: u.seller?.id ?? null, managerId: u.manager?.id ?? null, nome: u.name } : null
  }
  return null
}

function ehProprio(alvo: Alvo, meId: string) { return alvo.userId === meId }

async function contexto(req: NextRequest, earner: string | null) {
  const session = await getServerAuthSession()
  if (!session?.user) return { erro: NextResponse.json({ success: false, error: 'Não autenticado' }, { status: 401 }) }
  const user = session.user
  if (!canAccessModule(user.role, 'commissions')) return { erro: NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 }) }
  const gate = await assertModuleEnabled(user, 'commissions'); if (gate) return { erro: gate }
  const tenantId = user.tenantId
  if (!tenantId) return { erro: NextResponse.json({ success: false, error: 'Escolha uma loja para ver a prévia.' }, { status: 400 }) }
  const alvo = await resolverAlvo(tenantId, earner, user)
  if (!alvo) return { erro: NextResponse.json({ success: false, error: 'Colaborador não encontrado.' }, { status: 404 }) }
  if (!ehProprio(alvo, user.id) && !VE_TODOS.has(user.role)) return { erro: NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 }) }
  const podeConfigurar = canAccessModule(user.role, 'commissions.rules')
  return { user, tenantId, alvo, podeConfigurar }
}

function periodoValido(p: string | null): p is string { return !!p && /^\d{4}-(0[1-9]|1[0-2])$/.test(p) }

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await contexto(req, searchParams.get('earner'))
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
    const previa = previaPagamento({
      period, comissoes, salarioFixo: colab.salarioFixo, dependentes: colab.dependentes,
      feriadosExtras: cfg.feriadosExtras, dsrAtivo: cfg.dsrAtivo, diaPagamento: cfg.diaPagamento,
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
    const ctx = await contexto(req, typeof body.earner === 'string' ? body.earner : null)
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
