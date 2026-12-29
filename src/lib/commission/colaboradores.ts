// =============================================================================
// commission/colaboradores.ts — quem recebe na loja e quanto.
//   listarColaboradores → lista da gestão: nome, cargo, situação e o valor do
//                         próximo pagamento (dia 30) — desligado: o último pago.
//   historicoColaborador → extrato por mês + pagamentos feitos de UM colaborador.
// Fonte: comissões (CommissionCalculation) + folha (lançamentos do Financeiro
// com employeeUserId: salário, benefícios, adiantamentos).
// =============================================================================

import { prisma } from '@/lib/prisma'
import type { Alvo } from './alvo'
import { getFolhaConfig } from './folha-config'
import { calcularPrevia, filtroDoAlvo, periodoDoProximoPagamento } from './previa-service'
import { getTrimestralConfig } from './trimestral-service'
import { extratoBancario } from './extrato-bancario'

const num = (v: unknown): number => {
  if (v == null) return 0
  if (typeof (v as { toNumber?: () => number }).toNumber === 'function') return (v as { toNumber: () => number }).toNumber()
  return Number(v) || 0
}
const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100
/** Dia (AAAA-MM-DD) no horário de São Paulo. */
const diaSP = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10)
const detalhes = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

export interface Pagamento { data: string; comissoes: number; folha: number; total: number; itens: Array<{ rotulo: string; valor: number }> }
export interface ColaboradorLinha {
  earner: string; userId: string | null; nome: string; cargo: string | null
  desligado: boolean
  aPagar: { valor: number; pagamentoEm: string; period: string } | null
  ultimoPago: Pagamento | null
  /** fichas ainda não faturadas: comissão + agregados que renderiam */
  provisao: { total: number; fichas: number }
}

const DESLIGADO = new Set(['INATIVO'])

type UserRef = {
  id: string; name: string; status: string
  position: { name: string } | null
  seller: { id: string; fullName: string; active: boolean; position: { name: string } | null } | null
  manager: { id: string; fullName: string; position: { name: string } | null } | null
}
const SELECT_USER = {
  id: true, name: true, status: true, position: { select: { name: true } },
  seller: { select: { id: true, fullName: true, active: true, position: { select: { name: true } } } },
  manager: { select: { id: true, fullName: true, position: { select: { name: true } } } },
} as const

function alvoDe(u: UserRef): Alvo {
  return { userId: u.id, sellerId: u.seller?.id ?? null, managerId: u.manager?.id ?? null, nome: u.seller?.fullName || u.manager?.fullName || u.name }
}
function earnerDe(u: UserRef) { return u.seller ? `s:${u.seller.id}` : u.manager ? `m:${u.manager.id}` : `u:${u.id}` }

/** Pagamentos feitos (comissões pagas + folha paga), agrupados por dia, mais recente primeiro. */
async function pagamentosFeitos(tenantId: string, alvos: Alvo[]): Promise<Map<string, Pagamento[]>> {
  const out = new Map<string, Pagamento[]>()
  if (!alvos.length) return out
  const or = alvos.flatMap((a) => filtroDoAlvo(a))
  const [coms, folha] = await Promise.all([
    prisma.commissionCalculation.findMany({
      where: { tenantId, status: 'PAGO', paidAt: { not: null }, OR: or as never },
      select: { id: true, sellerId: true, managerId: true, ruleDetails: true, paidAt: true, commissionValue: true, description: true },
    }),
    prisma.financialEntry.findMany({
      where: { tenantId, status: 'PAGO', paidDate: { not: null }, commissionCalculationId: null, employeeUserId: { in: alvos.map((a) => a.userId).filter(Boolean) as string[] } },
      select: { employeeUserId: true, paidDate: true, amount: true, description: true },
    }),
  ])
  // Baixa pela folha com retenções: o que saiu do caixa é menor que a comissão cheia.
  const baixas = coms.length ? await prisma.financialEntry.findMany({
    where: { tenantId, status: 'PAGO', chargedAmount: { not: null }, commissionCalculationId: { in: coms.map((c) => c.id) } },
    select: { commissionCalculationId: true, amount: true },
  }) : []
  const pagoDe = new Map(baixas.map((b) => [b.commissionCalculationId!, num(b.amount)]))
  const dono = (c: { sellerId: string | null; managerId: string | null; ruleDetails: unknown }) => alvos.find((a) =>
    (c.sellerId && a.sellerId === c.sellerId) || (!c.sellerId && c.managerId && a.managerId === c.managerId) ||
    (!c.sellerId && !c.managerId && detalhes(c.ruleDetails).employeeUserId === a.userId))
  const porDono = new Map<string, Map<string, Pagamento>>()
  const add = (userId: string, data: string, tipo: 'comissoes' | 'folha', valor: number, rotulo: string) => {
    const m = porDono.get(userId) ?? new Map<string, Pagamento>()
    const p = m.get(data) ?? { data, comissoes: 0, folha: 0, total: 0, itens: [] }
    p[tipo] = r2(p[tipo] + valor); p.total = r2(p.comissoes + p.folha)
    const it = p.itens.find((i) => i.rotulo === rotulo)
    if (it) it.valor = r2(it.valor + valor); else p.itens.push({ rotulo, valor: r2(valor) })
    m.set(data, p); porDono.set(userId, m)
  }
  for (const c of coms) { const a = dono(c); if (a?.userId) add(a.userId, diaSP(c.paidAt!), 'comissoes', pagoDe.get(c.id) ?? num(c.commissionValue), 'Comissões') }
  for (const e of folha) add(e.employeeUserId!, diaSP(e.paidDate!), 'folha', num(e.amount), e.description || 'Folha')
  for (const [uid, m] of porDono) out.set(uid, [...m.values()].sort((a, b) => (a.data < b.data ? 1 : -1)))
  return out
}

export async function listarColaboradores(tenantId: string): Promise<{ colaboradores: ColaboradorLinha[]; total: number; provisao: number; pagamentoEm: string | null; period: string }> {
  const [cfg, tcfg] = await Promise.all([getFolhaConfig(tenantId), getTrimestralConfig(tenantId)])
  const period = periodoDoProximoPagamento(cfg.diaPagamento)

  // Quem recebe: vendedor/gerente cadastrado, com salário na prévia, com folha no
  // Financeiro ou com comissão gravada (inclusive desligados com histórico).
  const [users, comDonos, folhaDonos] = await Promise.all([
    prisma.user.findMany({ where: { tenantId, status: { not: 'PENDENTE' } }, select: SELECT_USER, orderBy: { name: 'asc' } }),
    prisma.commissionCalculation.findMany({ where: { tenantId }, distinct: ['sellerId', 'managerId'], select: { sellerId: true, managerId: true } }),
    prisma.financialEntry.findMany({ where: { tenantId, employeeUserId: { not: null } }, distinct: ['employeeUserId'], select: { employeeUserId: true } }),
  ])
  const comSeller = new Set(comDonos.map((c) => c.sellerId).filter(Boolean))
  const comManager = new Set(comDonos.map((c) => c.managerId).filter(Boolean))
  const comFolha = new Set(folhaDonos.map((f) => f.employeeUserId))
  const recebem = (users as UserRef[]).filter((u) => {
    const temHistorico = (u.seller && comSeller.has(u.seller.id)) || (u.manager && comManager.has(u.manager.id)) || comFolha.has(u.id) || !!cfg.colaboradores[u.id]
    if (DESLIGADO.has(u.status)) return !!temHistorico
    return !!(u.seller || u.manager || temHistorico)
  })

  const alvos = recebem.map(alvoDe)
  const pagos = await pagamentosFeitos(tenantId, alvos)
  const linhas: ColaboradorLinha[] = []
  for (const u of recebem) {
    const alvo = alvoDe(u)
    const desligado = DESLIGADO.has(u.status) || (!!u.seller && !u.seller.active && !u.manager)
    let aPagar: ColaboradorLinha['aPagar'] = null
    if (!desligado) {
      const p = await calcularPrevia(tenantId, alvo, period, { cfg, tcfg }).catch(() => null)
      if (p) aPagar = { valor: p.previa.aReceber, pagamentoEm: p.previa.pagamentoEm, period }
    }
    let provisao = { total: 0, fichas: 0 }
    if (!desligado && alvo.sellerId) {
      const ex = await extratoBancario(tenantId, alvo).catch(() => null)
      if (ex) provisao = { total: ex.provisao.total, fichas: ex.provisao.itens.length }
    }
    linhas.push({
      earner: earnerDe(u), userId: u.id, nome: alvo.nome, provisao,
      cargo: u.seller?.position?.name ?? u.manager?.position?.name ?? u.position?.name ?? null,
      desligado, aPagar, ultimoPago: pagos.get(u.id)?.[0] ?? null,
    })
  }
  linhas.sort((a, b) => Number(a.desligado) - Number(b.desligado) || a.nome.localeCompare(b.nome))
  return {
    colaboradores: linhas,
    total: r2(linhas.reduce((s, l) => s + (l.aPagar?.valor ?? 0), 0)),
    provisao: r2(linhas.reduce((s, l) => s + l.provisao.total, 0)),
    pagamentoEm: linhas.find((l) => l.aPagar)?.aPagar?.pagamentoEm ?? null,
    period,
  }
}

const STATUS_RANK: Record<string, number> = { PREVISTO: 0, AJUSTADO: 1, APROVADO: 1, PAGO: 2 }

export async function historicoColaborador(tenantId: string, alvo: Alvo) {
  const u = alvo.userId ? await prisma.user.findFirst({ where: { id: alvo.userId, tenantId }, select: SELECT_USER }) as UserRef | null : null
  const desligado = !!u && (DESLIGADO.has(u.status) || (!!u.seller && !u.seller.active && !u.manager))
  const or = filtroDoAlvo(alvo)
  const rows = or.length ? await prisma.commissionCalculation.findMany({
    where: { tenantId, status: { not: 'CANCELADO' }, OR: or as never },
    select: { period: true, commissionValue: true, status: true, paidAt: true },
  }) : []
  const porMes = new Map<string, { period: string; total: number; lancamentos: number; status: string; pagoEm: string | null }>()
  for (const r of rows) {
    const g = porMes.get(r.period) ?? { period: r.period, total: 0, lancamentos: 0, status: r.status, pagoEm: null }
    g.total = r2(g.total + num(r.commissionValue)); g.lancamentos++
    if ((STATUS_RANK[r.status] ?? 0) < (STATUS_RANK[g.status] ?? 0)) g.status = r.status
    if (r.paidAt) { const d = diaSP(r.paidAt); if (!g.pagoEm || d > g.pagoEm) g.pagoEm = d }
    porMes.set(r.period, g)
  }
  const pagamentos = alvo.userId ? (await pagamentosFeitos(tenantId, [alvo])).get(alvo.userId) ?? [] : []
  let aPagar: ColaboradorLinha['aPagar'] = null
  if (!desligado) {
    const cfg = await getFolhaConfig(tenantId)
    const period = periodoDoProximoPagamento(cfg.diaPagamento)
    const p = await calcularPrevia(tenantId, alvo, period, { cfg }).catch(() => null)
    if (p) aPagar = { valor: p.previa.aReceber, pagamentoEm: p.previa.pagamentoEm, period }
  }
  return {
    colaborador: {
      earner: u ? earnerDe(u) : alvo.sellerId ? `s:${alvo.sellerId}` : alvo.managerId ? `m:${alvo.managerId}` : `u:${alvo.userId}`,
      nome: alvo.nome, cargo: u?.seller?.position?.name ?? u?.manager?.position?.name ?? u?.position?.name ?? null,
      desligado, temVendedor: !!alvo.sellerId,
    },
    aPagar,
    ultimoPago: pagamentos[0] ?? null,
    meses: [...porMes.values()].sort((a, b) => (a.period < b.period ? 1 : -1)),
    pagamentos,
  }
}
