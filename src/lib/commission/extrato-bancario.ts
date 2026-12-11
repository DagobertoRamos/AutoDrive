// =============================================================================
// commission/extrato-bancario.ts — extrato do colaborador no formato de extrato
// bancário: cada lançamento com data, hora, descrição e saldo acumulado.
//   + Comissão        (ficha Unidas: na data/hora do FATURAMENTO)
//   + Agregados       (itens do trimestral da ficha faturada; pagos no trimestral)
//   − Estorno         (comissão cancelada depois de lançada)
//   − Pagamento       (comissões marcadas como pagas)
// Provisão: fichas ainda NÃO faturadas — o que renderia se faturassem hoje. Não
// entra no saldo; vira lançamento só quando a NF do veículo é autorizada.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { generateCommissionsForDeal } from '@/lib/commission-generator'
import { faturamentoDaFicha, statusDaSituacao, type FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'
import type { Alvo } from './alvo'
import { commissionReferenceDate } from './status'
import { filtroDoAlvo } from './previa-service'
import { aplicarManual, itensAutoDaFicha, trimestreDaData, valorDosItens } from './trimestral'
import { getManuais, getTrimestralConfig } from './trimestral-service'
import { promocoesQueValem, valoresComPromocao } from './promocoes'
import { contextoDaFicha, getMarcas, getPromocoes } from './promocoes-service'

const num = (v: unknown): number => {
  if (v == null) return 0
  if (typeof (v as { toNumber?: () => number }).toNumber === 'function') return (v as { toNumber: () => number }).toNumber()
  return Number(v) || 0
}
const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const detalhes = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const fichaDe = (h: unknown): FichaVenda | null => (h as { unidas?: { ficha?: FichaVenda } } | null)?.unidas?.ficha ?? null

export type TipoLancamento = 'COMISSAO' | 'AGREGADOS' | 'ESTORNO' | 'PAGAMENTO'
export interface LancamentoExtrato {
  id: string; em: string; tipo: TipoLancamento
  descricao: string; detalhe: string | null
  valor: number; saldo: number
  period: string | null; status: string | null; dealId: string | null
  /** agregados: dia em que o trimestral é pago */
  pagamentoEm?: string | null
}
/** Conta aberta da provisão (mesmos dados que geram os totais da linha). */
export interface ProvisaoDetalhe {
  cliente: string | null; modelo: string | null; placa: string | null; cupom: string | null
  comissoes: { base: number; pct: number | null; valor: number; regra: string | null }[]
  agregados: { rotulo: string; qtd: number; unitario: number; valor: number; manual: boolean }[]
  promocoes: string[]
  /** quando seria pago se faturasse hoje */
  trimestralEm: string | null
}
export interface ProvisaoItem {
  dealId: string; codigo: string | null; em: string | null; situacao: string | null
  descricao: string; detalhe: string | null
  comissao: number; agregados: number; total: number
  abertura: ProvisaoDetalhe
}

function rotuloFicha(f: FichaVenda | null, cliente: string | null) {
  const carro = [f?.veiculo?.modelo, f?.veiculo?.placa ? `(${f.veiculo.placa})` : null].filter(Boolean).join(' ')
  return [cliente ?? f?.cliente?.nome ?? null, carro || null].filter(Boolean).join(' · ') || null
}

export async function extratoBancario(tenantId: string, alvo: Alvo) {
  const or = filtroDoAlvo(alvo)
  const coms = or.length ? await prisma.commissionCalculation.findMany({
    where: { tenantId, OR: or as never },
    select: { id: true, period: true, ruleType: true, description: true, baseValue: true, rateApplied: true, commissionValue: true, status: true, paidAt: true, createdAt: true, updatedAt: true, notes: true, ruleDetails: true },
  }) : []

  // Negociações por trás das comissões + todas as fichas Unidas do vendedor
  // (agregados e provisão).
  const dealIds = [...new Set(coms.map((c) => detalhes(c.ruleDetails).dealId).filter((x): x is string => typeof x === 'string'))]
  const deals = await prisma.deal.findMany({
    where: { tenantId, OR: [{ id: { in: dealIds } }, ...(alvo.sellerId ? [{ sellerId: alvo.sellerId, source: 'UNIDAS' }] : [])] },
    select: { id: true, dealNumber: true, source: true, status: true, sellerId: true, sourceSectionHashes: true, approvedAt: true, releasedAt: true, finalizedAt: true, saleDate: true, createdAt: true, customer: { select: { name: true } } },
  })
  const dealMap = new Map(deals.map((d) => [d.id, d]))

  const lanc: Omit<LancamentoExtrato, 'saldo'>[] = []

  // ── Comissões (e estornos) ─────────────────────────────────────────────────
  for (const c of coms) {
    const rd = detalhes(c.ruleDetails)
    const d = typeof rd.dealId === 'string' ? dealMap.get(rd.dealId) : undefined
    const f = d?.source === 'UNIDAS' ? fichaDe(d.sourceSectionHashes) : null
    const fat = f ? faturamentoDaFicha(f) : null
    // ficha que (ainda/novamente) não está faturada fica só na provisão
    if (fat && !fat.faturada && c.status !== 'CANCELADO' && c.status !== 'PAGO') continue
    const em = fat?.em ?? (d ? commissionReferenceDate(d, c.createdAt) : c.createdAt)
    const pct = c.rateApplied != null ? `${num(c.rateApplied).toLocaleString('pt-BR')}%` : null
    const promo = detalhes(rd.promocao)
    let descricao = c.description
    let detalhe: string | null = null
    if (f) {
      descricao = `Comissão de venda${pct ? ` ${pct}` : ''} · Ficha ${f.codigo ?? d?.dealNumber ?? ''}`.trim()
      detalhe = [rotuloFicha(f, d?.customer?.name ?? null), fat?.nf ? `NF ${fat.nf}` : null, `base ${brl(num(c.baseValue))}`, promo.nome ? `promoção ${String(promo.nome)}` : null].filter(Boolean).join(' · ')
    } else if (d) {
      detalhe = [d.dealNumber ? `Negociação ${d.dealNumber}` : null, d.customer?.name ?? null, `base ${brl(num(c.baseValue))}`].filter(Boolean).join(' · ')
    }
    lanc.push({ id: c.id, em: em.toISOString(), tipo: 'COMISSAO', descricao, detalhe, valor: r2(num(c.commissionValue)), period: c.period, status: c.status === 'CANCELADO' ? 'PREVISTO' : c.status, dealId: d?.id ?? null })
    if (c.status === 'CANCELADO') {
      lanc.push({ id: `${c.id}:estorno`, em: (c.updatedAt > em ? c.updatedAt : em).toISOString(), tipo: 'ESTORNO', descricao: `Estorno · ${descricao}`, detalhe: c.notes ?? detalhe, valor: -r2(num(c.commissionValue)), period: c.period, status: 'CANCELADO', dealId: d?.id ?? null })
    }
  }

  // ── Pagamentos (comissões pagas, agrupadas pelo momento da baixa) ──────────
  const pagos = new Map<string, { em: Date; valor: number; qtd: number; periodos: Set<string> }>()
  for (const c of coms) {
    if (c.status !== 'PAGO' || !c.paidAt) continue
    const k = c.paidAt.toISOString()
    const p = pagos.get(k) ?? { em: c.paidAt, valor: 0, qtd: 0, periodos: new Set<string>() }
    p.valor = r2(p.valor + num(c.commissionValue)); p.qtd++; p.periodos.add(c.period)
    pagos.set(k, p)
  }
  for (const [k, p] of pagos) {
    const per = [...p.periodos].sort().map((x) => x.split('-').reverse().join('/')).join(', ')
    lanc.push({ id: `pag:${k}`, em: p.em.toISOString(), tipo: 'PAGAMENTO', descricao: 'Pagamento de comissões', detalhe: `${p.qtd} comissão(ões) · mês trabalhado ${per}`, valor: -p.valor, period: null, status: 'PAGO', dealId: null })
  }

  // ── Agregados (trimestral) e provisão — só vendedor com fichas Unidas ──────
  const provisao: ProvisaoItem[] = []
  const fichasUnidas = deals.filter((d) => d.source === 'UNIDAS' && alvo.sellerId && d.sellerId === alvo.sellerId)
  if (fichasUnidas.length) {
    const [tcfg, manuais, promos, marcas] = await Promise.all([getTrimestralConfig(tenantId), getManuais(tenantId), getPromocoes(tenantId), getMarcas(tenantId)])
    for (const d of fichasUnidas) {
      const f = fichaDe(d.sourceSectionHashes)
      const situ = statusDaSituacao(f?.situacao)
      if (situ === 'CANCELADA' || situ === 'DESAPROVADA' || d.status === 'CANCELADA') continue
      const fat = faturamentoDaFicha(f)
      const ctx = contextoDaFicha(f, d.id, marcas)
      if (!fat.faturada) ctx.faturadaEm = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
      const valem = promocoesQueValem(promos, ctx)
      const { valores } = valoresComPromocao(tcfg.valores, valem)
      const ag = tcfg.ativo ? valorDosItens(aplicarManual(itensAutoDaFicha(f), manuais[d.id] ?? null), valores) : { linhas: [], total: 0 }
      const itensTxt = ag.linhas.map((l) => `${l.rotulo}${l.qtd > 1 ? ` ×${l.qtd}` : ''} ${brl(l.valor)}`).join(' + ')

      if (fat.faturada && fat.em) {
        if (ag.total > 0) {
          const tri = trimestreDaData(fat.em, tcfg.diaPagamento)
          lanc.push({
            id: `ag:${d.id}`, em: fat.em.toISOString(), tipo: 'AGREGADOS',
            descricao: `Agregados do trimestral · Ficha ${f?.codigo ?? d.dealNumber ?? ''}`.trim(),
            detalhe: [rotuloFicha(f, d.customer?.name ?? null), itensTxt].filter(Boolean).join(' · '),
            valor: r2(ag.total), period: null, status: null, dealId: d.id, pagamentoEm: tri.pagamentoEm,
          })
        }
        continue
      }
      // Não faturada → provisão (o que a ficha renderia se faturasse hoje)
      const sim = await generateCommissionsForDeal({ dealId: d.id, tenantId, triggeredBy: 'provisao', provisao: true }).catch(() => null)
      const minhas = (sim?.items ?? []).filter((it) => it.matched && it.employeeKind === 'SELLER' && it.employeeId === alvo.sellerId)
      const comissao = r2(minhas.reduce((s, it) => s + (it.matched?.commissionValue ?? 0), 0))
      const emissao = f?.emissao ? new Date(`${f.emissao}T12:00:00-03:00`) : d.createdAt
      provisao.push({
        dealId: d.id, codigo: f?.codigo ?? d.dealNumber ?? null, em: emissao.toISOString(), situacao: f?.situacao ?? null,
        descricao: `Ficha ${f?.codigo ?? d.dealNumber ?? ''} · aguardando faturamento`.trim(),
        detalhe: [rotuloFicha(f, d.customer?.name ?? null), itensTxt ? `agregados: ${itensTxt}` : null].filter(Boolean).join(' · '),
        comissao, agregados: r2(ag.total), total: r2(comissao + ag.total),
        abertura: {
          cliente: d.customer?.name ?? f?.cliente?.nome ?? null,
          modelo: f?.veiculo?.modelo ?? null, placa: f?.veiculo?.placa ?? null, cupom: f?.cupom?.codigo ?? null,
          comissoes: minhas.map((it) => ({
            base: num(it.baseValue), pct: it.matched?.rateApplied != null ? num(it.matched.rateApplied) : null,
            valor: r2(num(it.matched?.commissionValue)), regra: it.matched?.ruleName ?? null,
          })),
          agregados: ag.linhas.map((l) => ({ rotulo: l.rotulo, qtd: l.qtd, unitario: l.unitario, valor: l.valor, manual: l.item in (manuais[d.id] ?? {}) })),
          promocoes: valem.map((x) => x.nome),
          trimestralEm: ag.total > 0 ? trimestreDaData(new Date(), tcfg.diaPagamento).pagamentoEm : null,
        },
      })
    }
  }

  // Ordem cronológica para o saldo; a tela mostra do mais novo para o mais antigo.
  const ordem: Record<TipoLancamento, number> = { COMISSAO: 0, AGREGADOS: 1, ESTORNO: 2, PAGAMENTO: 3 }
  lanc.sort((a, b) => (a.em === b.em ? ordem[a.tipo] - ordem[b.tipo] : a.em < b.em ? -1 : 1))
  let saldo = 0
  const lancamentos: LancamentoExtrato[] = lanc.map((l) => { saldo = r2(saldo + l.valor); return { ...l, saldo } })
  lancamentos.reverse()
  provisao.sort((a, b) => ((a.em ?? '') < (b.em ?? '') ? 1 : -1))

  const soma = (t: TipoLancamento) => r2(lancamentos.filter((l) => l.tipo === t).reduce((s, l) => s + l.valor, 0))
  return {
    lancamentos,
    totais: { comissoes: soma('COMISSAO'), agregados: soma('AGREGADOS'), estornos: soma('ESTORNO'), pagamentos: soma('PAGAMENTO'), saldo },
    provisao: { itens: provisao, total: r2(provisao.reduce((s, p) => s + p.total, 0)), comissao: r2(provisao.reduce((s, p) => s + p.comissao, 0)), agregados: r2(provisao.reduce((s, p) => s + p.agregados, 0)) },
  }
}
