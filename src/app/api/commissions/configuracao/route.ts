// =============================================================================
// API: /api/commissions/configuracao — tudo das comissões da loja num lugar só
//   GET  → regras de venda (% da comissão principal), trimestral, prévia do
//          pagamento (DSR, dia, feriados, salário/dependentes/VA-VR por
//          colaborador) e promoções.
//   PUT  { secao: 'regra' | 'trimestral' | 'folha' | 'colaborador' | 'promocoes', ... }
// Só gestão (commissions.rules). Mudanças que afetam valor recalculam as
// comissões PREVISTAS das fichas Unidas faturadas (pagas não mudam).
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { getServerAuthSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canAccessModule } from '@/lib/permissions'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { getFolhaConfig, saveFolhaConfig } from '@/lib/commission/folha-config'
import { getTrimestralConfig, saveTrimestralConfig } from '@/lib/commission/trimestral-service'
import { getPromocoes, savePromocoes } from '@/lib/commission/promocoes-service'
import { errosDaPromocao, janelaDasPromocoes, normalizePromocoes } from '@/lib/commission/promocoes'
import { recalcularFichasUnidas } from '@/lib/commission/promocoes-recalc'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function contexto() {
  const session = await getServerAuthSession()
  if (!session?.user) return { erro: NextResponse.json({ success: false, error: 'Não autenticado' }, { status: 401 }) }
  const user = session.user
  if (!canAccessModule(user.role, 'commissions.rules')) return { erro: NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 }) }
  const gate = await assertModuleEnabled(user, 'commissions'); if (gate) return { erro: gate }
  if (!user.tenantId) return { erro: NextResponse.json({ success: false, error: 'Escolha uma loja.' }, { status: 400 }) }
  return { user, tenantId: user.tenantId }
}

const ROLE_TXT: Record<string, string> = { VENDEDOR: 'Vendedor', VENDEDOR_LIDER: 'Vendedor Líder', GERENTE: 'Gerente', GERENTE_GERAL: 'Gerente geral' }

async function montar(tenantId: string) {
  const [regras, trimestral, folha, promocoes, sellers] = await Promise.all([
    prisma.commissionRule.findMany({
      where: { tenantId, ruleType: 'VENDA' },
      select: { id: true, name: true, role: true, percentage: true, fixedValue: true, commissionType: true, active: true, priority: true, sellerId: true, positionId: true, position: { select: { name: true } } },
      orderBy: [{ active: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
    }),
    getTrimestralConfig(tenantId),
    getFolhaConfig(tenantId),
    getPromocoes(tenantId),
    prisma.seller.findMany({ where: { unit: { tenantId } }, select: { id: true, fullName: true, userId: true }, orderBy: { fullName: 'asc' } }),
  ])
  return {
    regras: regras.map((r) => ({
      id: r.id, nome: r.name, ativo: r.active, prioridade: r.priority, tipo: r.commissionType,
      percentual: r.percentage != null ? Number(r.percentage) : null,
      fixo: r.fixedValue != null ? Number(r.fixedValue) : null,
      para: r.sellerId ? 'Vendedor específico' : r.position?.name ?? (r.role ? ROLE_TXT[r.role] ?? r.role : 'Todos'),
    })),
    trimestral,
    folha: { dsrAtivo: folha.dsrAtivo, dsrBase: folha.dsrBase, diaPagamento: folha.diaPagamento, feriadosExtras: folha.feriadosExtras },
    colaboradores: sellers.filter((s) => s.userId).map((s) => {
      const c = folha.colaboradores[s.userId!]
      return { userId: s.userId!, nome: s.fullName, salarioFixo: c?.salarioFixo ?? 0, dependentes: c?.dependentes ?? 0, vaVrDia: c?.vaVrDia ?? 0 }
    }),
    promocoes: promocoes.promocoes,
  }
}

export async function GET() {
  const c = await contexto(); if ('erro' in c) return c.erro
  return NextResponse.json({ success: true, data: await montar(c.tenantId) })
}

export async function PUT(req: NextRequest) {
  const c = await contexto(); if ('erro' in c) return c.erro
  const { tenantId, user } = c
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  let recalculadas = 0

  switch (body.secao) {
    case 'regra': {
      const id = String(body.id ?? '')
      const regra = await prisma.commissionRule.findFirst({ where: { id, tenantId, ruleType: 'VENDA' }, select: { id: true, commissionType: true } })
      if (!regra) return NextResponse.json({ success: false, error: 'Regra não encontrada.' }, { status: 404 })
      const data: { percentage?: number; active?: boolean } = {}
      if ('percentual' in body) {
        const pct = Number(String(body.percentual).replace(',', '.'))
        if (regra.commissionType !== 'PERCENTUAL') return NextResponse.json({ success: false, error: 'Essa regra não é percentual — edite em Regras.' }, { status: 400 })
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) return NextResponse.json({ success: false, error: 'Percentual inválido.' }, { status: 400 })
        data.percentage = Math.round(pct * 10000) / 10000
      }
      if ('ativo' in body) data.active = body.ativo === true
      await prisma.commissionRule.update({ where: { id }, data })
      recalculadas = await recalcularFichasUnidas(tenantId, user.id)
      break
    }
    case 'trimestral':
      await saveTrimestralConfig(tenantId, body.config)
      break
    case 'folha': {
      const cfg = await getFolhaConfig(tenantId)
      if ('dsrAtivo' in body) cfg.dsrAtivo = body.dsrAtivo !== false
      if ('dsrBase' in body) cfg.dsrBase = body.dsrBase === 'TRABALHADO' ? 'TRABALHADO' : 'PAGAMENTO'
      if ('diaPagamento' in body) cfg.diaPagamento = Number(body.diaPagamento) || 30
      if (Array.isArray(body.feriadosExtras)) cfg.feriadosExtras = body.feriadosExtras.map(String)
      await saveFolhaConfig(tenantId, cfg)
      break
    }
    case 'colaborador': {
      const userId = String(body.userId ?? '')
      const ok = await prisma.user.findFirst({ where: { id: userId, tenantId }, select: { id: true } })
      if (!ok) return NextResponse.json({ success: false, error: 'Colaborador não encontrado.' }, { status: 404 })
      const cfg = await getFolhaConfig(tenantId)
      const atual = cfg.colaboradores[userId] ?? { salarioFixo: 0, dependentes: 0, vaVrDia: 0, diasTrabalhados: {} }
      cfg.colaboradores[userId] = {
        ...atual,
        salarioFixo: 'salarioFixo' in body ? Number(body.salarioFixo) || 0 : atual.salarioFixo,
        dependentes: 'dependentes' in body ? Number(body.dependentes) || 0 : atual.dependentes,
        vaVrDia: 'vaVrDia' in body ? Number(body.vaVrDia) || 0 : atual.vaVrDia,
      }
      await saveFolhaConfig(tenantId, cfg)
      break
    }
    case 'promocoes': {
      const antes = await getPromocoes(tenantId)
      const nova = normalizePromocoes({ promocoes: Array.isArray(body.promocoes) ? body.promocoes : [] })
      const erros = nova.promocoes.flatMap(errosDaPromocao)
      if (erros.length) return NextResponse.json({ success: false, error: erros.join(' ') }, { status: 400 })
      await savePromocoes(tenantId, nova)
      const janela = janelaDasPromocoes(antes, nova)
      if (janela && JSON.stringify(antes) !== JSON.stringify(nova)) recalculadas = await recalcularFichasUnidas(tenantId, user.id, { janela })
      break
    }
    default:
      return NextResponse.json({ success: false, error: 'Seção inválida.' }, { status: 400 })
  }

  return NextResponse.json({ success: true, data: { ...(await montar(tenantId)), recalculadas } })
}
