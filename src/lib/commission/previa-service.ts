// =============================================================================
// commission/previa-service.ts — monta a prévia do pagamento de UM colaborador
// num mês trabalhado (comissões do faturamento → pagas no dia 30 do mês
// seguinte: salário + comissões + DSR − INSS − IRRF, trimestral do dia e o
// resumo do mês). Usado pela prévia (Meu Extrato) e pela lista de colaboradores.
// =============================================================================

import { prisma } from '@/lib/prisma'
import type { Alvo } from './alvo'
import { descontosDoMes } from './descontos-folha'
import { colaboradorVazio, getFolhaConfig, type FolhaConfig } from './folha-config'
import { dataPagamento, previaPagamento, resumoDoMes, vaVrDoMes } from './folha-previa'
import { trimestrePagoNoMes, trimestrePorChave } from './trimestral'
import { getTrimestralConfig, montarTrimestral, type TrimestralConfig } from './trimestral-service'

const num = (v: unknown): number => {
  if (v == null) return 0
  if (typeof (v as { toNumber?: () => number }).toNumber === 'function') return (v as { toNumber: () => number }).toNumber()
  return Number(v) || 0
}

export function periodoValido(p: string | null | undefined): p is string { return !!p && /^\d{4}-(0[1-9]|1[0-2])$/.test(p) }

/** Mês trabalhado que cai no PRÓXIMO pagamento (dia `diaPagamento`, horário de SP). */
export function periodoDoProximoPagamento(diaPagamento = 30, agora = new Date()): string {
  const sp = new Date(agora.getTime() - 3 * 3600_000)
  const a = sp.getUTCFullYear(), m = sp.getUTCMonth() + 1, d = sp.getUTCDate()
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  // até o dia do pagamento deste mês → paga o mês passado; depois → paga este mês
  const pagaEsteMes = d <= Math.min(diaPagamento, ultimo)
  const [pa, pm] = pagaEsteMes ? (m === 1 ? [a - 1, 12] : [a, m - 1]) : [a, m]
  return `${pa}-${String(pm).padStart(2, '0')}`
}

/** Filtro das comissões do colaborador (vendedor, gerente ou usuário-ganhador). */
export function filtroDoAlvo(alvo: Pick<Alvo, 'sellerId' | 'managerId' | 'userId'>): Array<Record<string, unknown>> {
  const or: Array<Record<string, unknown>> = []
  if (alvo.sellerId) or.push({ sellerId: alvo.sellerId })
  if (alvo.managerId) or.push({ managerId: alvo.managerId })
  if (alvo.userId) or.push({ ruleDetails: { path: ['employeeUserId'], equals: alvo.userId } })
  return or
}

export async function calcularPrevia(tenantId: string, alvo: Alvo, period: string, opts?: { cfg?: FolhaConfig; tcfg?: TrimestralConfig }) {
  const or = filtroDoAlvo(alvo)
  const rows = or.length ? await prisma.commissionCalculation.findMany({
    where: { tenantId, period, status: { not: 'CANCELADO' }, OR: or as never },
    select: { commissionValue: true },
  }) : []
  const comissoes = rows.reduce((s, r) => s + num(r.commissionValue), 0)

  const cfg = opts?.cfg ?? await getFolhaConfig(tenantId)
  const colab = (alvo.userId && cfg.colaboradores[alvo.userId]) || colaboradorVazio()
  // Trimestral pago neste mesmo dia (jan/abr/jul/out) entra no bruto.
  const outros: Array<{ rotulo: string; valor: number }> = []
  const tcfg = opts?.tcfg ?? await getTrimestralConfig(tenantId)
  const mesPagamento = dataPagamento(period, cfg.diaPagamento).slice(0, 7)
  const triPago = trimestrePagoNoMes(mesPagamento, tcfg.diaPagamento)
  if (triPago && alvo.sellerId && tcfg.ativo) {
    const t = await montarTrimestral(tenantId, alvo.sellerId, triPago.key, tcfg).catch(() => null)
    if (t && t.total > 0) outros.push({ rotulo: `Trimestral ${triPago.label}`, valor: t.total })
  }
  const base = {
    period, comissoes, salarioFixo: colab.salarioFixo, dependentes: colab.dependentes,
    feriadosExtras: cfg.feriadosExtras, dsrAtivo: cfg.dsrAtivo, dsrBase: cfg.dsrBase, diaPagamento: cfg.diaPagamento,
  }
  const previa = previaPagamento({ ...base, outros, horasExtras: colab.horasExtras[mesPagamento] ?? 0, descontos: descontosDoMes(colab.descontos, mesPagamento) })

  // Mês TRABALHADO: agregados das fichas faturadas no mês (vão para o
  // trimestral) + VA/VR por dia trabalhado (fora do holerite).
  const [pa, pm] = period.split('-').map(Number)
  const triDoMes = trimestrePorChave(`${pa}-T${Math.floor((pm - 1) / 3) + 1}`, tcfg.diaPagamento)!
  let agregados = { total: 0, fichas: 0, porItem: {} as Record<string, { qtd: number; valor: number }> }
  if (alvo.sellerId && tcfg.ativo) {
    const t = await montarTrimestral(tenantId, alvo.sellerId, triDoMes.key, tcfg).catch(() => null)
    const doMes = (t?.fichas ?? []).filter((f) => f.faturadaEm?.startsWith(period))
    const porItem: Record<string, { qtd: number; valor: number }> = {}
    for (const f of doMes) for (const l of f.linhas) {
      porItem[l.item] = { qtd: (porItem[l.item]?.qtd ?? 0) + l.qtd, valor: Math.round(((porItem[l.item]?.valor ?? 0) + l.valor) * 100) / 100 }
    }
    agregados = { total: Math.round(doMes.reduce((s, f) => s + f.total, 0) * 100) / 100, fichas: doMes.length, porItem }
  }
  const vaVr = vaVrDoMes(colab.vaVrDia, period, cfg.feriadosExtras, colab.diasTrabalhados[period] ?? null)
  // horas extras são do mês do holerite: ficam fora do rendimento do mês trabalhado
  const liquidoSemTrimestral = outros.length || previa.horasExtras ? previaPagamento(base).liquido : previa.liquido
  const mes = {
    agregados: { ...agregados, trimestre: triDoMes.label, pagamentoEm: triDoMes.pagamentoEm },
    vaVr,
    resumo: resumoDoMes(liquidoSemTrimestral, agregados.total, vaVr.valor),
  }
  return { previa, mes, lancamentos: rows.length, colab, cfg, configurado: !!(alvo.userId && cfg.colaboradores[alvo.userId]) }
}
