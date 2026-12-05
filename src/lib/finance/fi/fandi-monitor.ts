// =============================================================================
// Acompanhamento do FANDI pelo robô (extensão do PC da loja).
//
//   GET  /api/integrations/fandi/acompanhar → listarAcompanhamento: análises FANDI
//        enviadas e ainda abertas (CPF, placa, código da operação, assinatura).
//   POST /api/integrations/fandi/acompanhar → aplicarAcompanhamento: o que o robô
//        leu no monitor do FANDI (líder, coligadas, aprovação, histórico, mensagens).
//
// O código da operação no FANDI fica em FinanceProposalSubmission.externalId; o
// resto mora no JSON da tentativa (terms.fandiMonitor) — sem migration.
// O robô só LÊ o FANDI. O status muda pela mesma regra dos bancos (applyDecision),
// e uma mudança manual mais nova que a última mudança no FANDI não é desfeita.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { addTimeline } from './events'
import { applyDecision } from './orchestrator'
import { ATTEMPT_OPEN, type AttemptStatus } from './status-core'
import { mensagemRuido, placaNorm, resumirFandi, type FandiAprovacao, type FandiOp } from './fandi-monitor-core'

export const ACOMPANHAR_DIAS = 45
const MAX_COLIGADAS = 20, MAX_HISTORICO = 60, MAX_MENSAGENS = 40, MAX_IDS_VISTOS = 300

export interface FandiHist { em?: string | null; situacao?: string | null; etapa?: string | null; usuario?: string | null }
export interface FandiMsg { id: number; em?: string | null; de?: string | null; texto?: string | null }

export interface FandiMonitor {
  operacaoId?: number | null
  vinculo?: 'CODIGO' | 'CPF' | 'MANUAL' | null
  assinatura?: string | null
  lidoEm?: string | null
  detalheEm?: string | null
  situacao?: string | null
  banco?: string | null
  statusFandi?: AttemptStatus | null
  texto?: string | null
  faturada?: boolean
  lider?: FandiOp | null
  coligadas?: FandiOp[]
  aprovacao?: FandiAprovacao | null
  historico?: FandiHist[]
  mensagens?: FandiMsg[]
  msgVistas?: number[]
  aplicadoEm?: string | null
  aviso?: string | null
  candidatos?: number[]
  naoAchouEm?: string | null
}

export const monitorOf = (terms: unknown): FandiMonitor => ((terms as { fandiMonitor?: FandiMonitor } | null)?.fandiMonitor ?? {})

const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

export interface AcompanharItem {
  tentativa: string; codigo: string | null; operacaoId: number | null; cpf: string | null; placa: string | null
  desde: string; assinatura: string | null; detalheEm: string | null
}

/** Análises FANDI que o robô deve acompanhar (enviadas, ainda abertas, dos últimos 45 dias). */
export async function listarAcompanhamento(tenantId: string): Promise<AcompanharItem[]> {
  const desde = new Date(Date.now() - ACOMPANHAR_DIAS * 864e5)
  const rows = await prisma.financeProposalSubmission.findMany({
    where: {
      tenantId, active: true, status: { in: ATTEMPT_OPEN.filter((s) => s !== 'ENVIANDO' && s !== 'VERIFICANDO') }, submittedAt: { gte: desde },
      requestPayload: { path: ['canal'], equals: 'FANDI' },
      OR: [{ externalId: { not: null } }, { terms: { path: ['fandi', 'enviado'], equals: true } }],
    },
    orderBy: { submittedAt: 'desc' }, take: 200,
    select: { id: true, externalId: true, submittedAt: true, terms: true, proposal: { select: { code: true, vehicleId: true, proponent: { select: { personType: true, cpf: true, cnpj: true } } } } },
  })
  const vIds = [...new Set(rows.map((r) => r.proposal.vehicleId).filter(Boolean) as string[])]
  const placas = new Map((vIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vIds } }, select: { id: true, plate: true } }) : []).map((v) => [v.id, v.plate]))
  return rows.map((r) => {
    const m = monitorOf(r.terms)
    const pp = r.proposal.proponent
    const doc = digits(pp.personType === 'PJ' ? (pp.cnpj ?? pp.cpf) : pp.cpf)
    const op = Number(r.externalId)
    return {
      tentativa: r.id, codigo: r.proposal.code ?? null, operacaoId: Number.isFinite(op) && op > 0 ? op : null,
      cpf: doc || null, placa: placaNorm(r.proposal.vehicleId ? placas.get(r.proposal.vehicleId) : null) || null,
      desde: r.submittedAt.toISOString(), assinatura: m.assinatura ?? null, detalheEm: m.detalheEm ?? null,
    }
  })
}

export interface FandiFicha {
  assinatura: string
  lider: FandiOp
  coligadas?: FandiOp[]
  aprovacao?: FandiAprovacao | null
  historico?: FandiHist[] | null
  mensagens?: FandiMsg[] | null
  /** false = o robô leu só a linha do monitor (nada mudou desde a última leitura completa). */
  detalhe?: boolean
}
export interface FandiResultado {
  tentativa: string
  operacaoId?: number | null
  vinculo?: 'CODIGO' | 'CPF' | null
  ambiguos?: number[] | null
  naoAchou?: boolean
  ficha?: FandiFicha | null
}

async function salvarMonitor(id: string, patch: (m: FandiMonitor) => FandiMonitor, extra: Prisma.FinanceProposalSubmissionUpdateInput = {}) {
  const cur = await prisma.financeProposalSubmission.findUniqueOrThrow({ where: { id }, select: { terms: true } })
  const terms = { ...((cur.terms as Record<string, unknown>) ?? {}), fandiMonitor: patch(monitorOf(cur.terms)) }
  await prisma.financeProposalSubmission.update({ where: { id }, data: { terms: terms as unknown as Prisma.InputJsonValue, lastCheckedAt: new Date(), ...extra } })
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Aplica o que o robô leu no FANDI. Devolve quantas análises mudaram de status. */
export async function aplicarAcompanhamento(tenantId: string, resultados: FandiResultado[]): Promise<{ lidas: number; atualizadas: number; avisos: number }> {
  let atualizadas = 0, avisos = 0, lidas = 0
  for (const res of resultados.slice(0, 200)) {
    const sub = await prisma.financeProposalSubmission.findFirst({
      where: { id: res.tentativa, tenantId, requestPayload: { path: ['canal'], equals: 'FANDI' } },
      select: { id: true, proposalId: true, status: true, active: true, externalId: true, respondedAt: true, terms: true },
    })
    if (!sub) continue
    lidas++
    const agora = new Date().toISOString()

    // ── Mais de uma ficha do FANDI parecida: não chuta ─────────────────────────
    if (res.ambiguos?.length && !sub.externalId) {
      const ids = res.ambiguos.slice(0, 8)
      const m0 = monitorOf(sub.terms)
      if ((m0.candidatos ?? []).join(',') !== ids.join(',')) {
        await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'SISTEMA', message: `Robô FANDI: achei ${ids.length} fichas no FANDI para este cliente (${ids.join(', ')}). Informe o código certo em "Acompanhamento FANDI".` })
      }
      await salvarMonitor(sub.id, (m) => ({ ...m, aviso: `Achei ${ids.length} fichas no FANDI para este cliente. Informe qual é a certa.`, candidatos: ids, lidoEm: agora }))
      avisos++
      continue
    }
    if (res.naoAchou && !res.ficha) {
      if (!sub.externalId) await salvarMonitor(sub.id, (m) => ({ ...m, naoAchouEm: agora, lidoEm: agora, aviso: m.aviso && m.candidatos?.length ? m.aviso : 'Ainda não achei esta ficha no monitor do FANDI.' }))
      else await salvarMonitor(sub.id, (m) => ({ ...m, lidoEm: agora, aviso: `A operação ${sub.externalId} não apareceu no monitor do FANDI dos últimos ${ACOMPANHAR_DIAS} dias.` }))
      continue
    }
    if (!res.ficha) continue

    // ── Liga a análise à operação do FANDI (uma vez) ───────────────────────────
    const op = res.operacaoId ?? res.ficha.lider.id
    let externalId = sub.externalId
    if (!externalId && op) {
      const outra = await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(op), id: { not: sub.id }, requestPayload: { path: ['canal'], equals: 'FANDI' } }, select: { id: true } })
      if (outra) {
        await salvarMonitor(sub.id, (m) => ({ ...m, aviso: `A operação ${op} do FANDI já está ligada a outra análise. Informe o código certo.`, lidoEm: agora }))
        avisos++
        continue
      }
      externalId = String(op)
      await prisma.financeProposalSubmission.update({ where: { id: sub.id }, data: { externalId } })
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'SISTEMA', message: `Ficha ligada à operação ${op} do FANDI${res.vinculo === 'CPF' ? ' (achada pelo CPF do cliente)' : ''}. O robô acompanha a resposta sozinho.` })
    }

    const f = res.ficha
    const anterior = monitorOf(sub.terms)
    const coligadas = (f.coligadas ?? []).slice(0, MAX_COLIGADAS)
    const resumo = resumirFandi(f.lider, coligadas)
    const detalhe = f.detalhe !== false

    // ── Mensagens novas do banco/mesa viram notas na linha do tempo ────────────
    const vistas = new Set(anterior.msgVistas ?? [])
    const novas = detalhe ? (f.mensagens ?? []).filter((x) => x && typeof x.id === 'number' && !vistas.has(x.id)) : []
    const relevantes = novas.filter((x) => !mensagemRuido(x.texto)).sort((a, b) => a.id - b.id)
    for (const msg of relevantes.slice(-5)) {
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'NOTE', source: 'API', message: `FANDI — ${msg.de || 'mensagem'}: ${String(msg.texto ?? '').slice(0, 400)}` })
    }
    if (relevantes.length > 5) await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'NOTE', source: 'API', message: `FANDI: mais ${relevantes.length - 5} mensagem(ns) — veja em "Acompanhamento FANDI".` })

    // ── Status ──────────────────────────────────────────────────────────────────
    let aplicadoEm = anterior.aplicadoEm ?? null
    const alvo = resumo.status
    if (alvo && alvo !== sub.status && sub.active && ATTEMPT_OPEN.includes(sub.status as AttemptStatus)) {
      // Mudança manual mais nova que a última mudança no FANDI: fica a da loja.
      const manualMaisNova = !!sub.respondedAt && !!resumo.alteradoEm && sub.respondedAt > resumo.alteradoEm
        && (!aplicadoEm || sub.respondedAt.getTime() > new Date(aplicadoEm).getTime() + 5000)
      const regressao = alvo === 'ENVIADA' // "na fila" nunca desfaz um "em análise"
      if (!manualMaisNova && !regressao) {
        const ap = f.aprovacao && resumo.melhor && f.aprovacao.id === resumo.melhor.id ? f.aprovacao : null
        const m = resumo.melhor
        const offer = alvo === 'APROVADA' ? {
          approvedAmount: ap?.financiado ?? m?.financiado ?? null,
          downPayment: ap?.entrada ?? m?.entrada ?? null,
          installments: ap?.prazo ?? m?.prazo ?? null,
          installmentValue: ap?.parcela ?? m?.parcela ?? null,
          rateMonthly: ap?.taxa ?? null,
          expiresAt: ap?.validadeDias ? new Date(Date.now() + ap.validadeDias * 864e5).toISOString() : null,
        } : undefined
        const motivo = alvo === 'RECUSADA'
          ? [resumo.texto, relevantes.length ? relevantes[relevantes.length - 1].texto : null].filter(Boolean).join(' — ').slice(0, 400)
          : resumo.texto
        const r = await applyDecision(sub.id, { status: alvo, reason: motivo, externalId, offer }, { source: 'API', message: `Robô FANDI: ${resumo.texto}.` }).catch((e) => ({ applied: false, status: sub.status, reason: String(e) }))
        if (r.applied) { atualizadas++; aplicadoEm = new Date().toISOString() }
      }
    }
    if (resumo.faturada && !anterior.faturada) {
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'FUNDING', source: 'API', message: `FANDI: ${resumo.texto}.` })
    }

    const aprov = f.aprovacao ?? null
    await salvarMonitor(sub.id, (m) => ({
      ...m,
      operacaoId: Number(externalId) || op,
      vinculo: m.vinculo ?? (res.vinculo ?? 'CODIGO'),
      assinatura: f.assinatura,
      lidoEm: agora,
      ...(detalhe ? { detalheEm: agora } : {}),
      situacao: f.lider.situacao ?? null,
      banco: f.lider.banco ?? null,
      statusFandi: resumo.status,
      texto: resumo.texto + (aprov?.parcela && aprov.prazo && resumo.status === 'APROVADA' && !resumo.texto.includes('x de') ? ` — ${aprov.prazo}x de ${brl(aprov.parcela)}` : ''),
      faturada: resumo.faturada || !!m.faturada,
      lider: f.lider,
      coligadas: detalhe ? coligadas : (m.coligadas ?? coligadas),
      aprovacao: detalhe ? aprov : (m.aprovacao ?? null),
      historico: detalhe ? (f.historico ?? []).slice(-MAX_HISTORICO) : (m.historico ?? []),
      mensagens: detalhe ? (f.mensagens ?? []).slice(-MAX_MENSAGENS) : (m.mensagens ?? []),
      msgVistas: detalhe ? [...new Set([...(m.msgVistas ?? []), ...(f.mensagens ?? []).map((x) => x.id)])].slice(-MAX_IDS_VISTOS) : (m.msgVistas ?? []),
      aplicadoEm,
      aviso: null, candidatos: [], naoAchouEm: null,
    }))
  }
  return { lidas, atualizadas, avisos }
}

/** A loja informa o código da operação do FANDI à mão (ficha ambígua ou enviada pelo portal). */
export async function vincularOperacao(tenantId: string, proposalId: string, submissionId: string, operacaoId: number, actorId: string | null) {
  const sub = await prisma.financeProposalSubmission.findFirst({ where: { id: submissionId, proposalId, tenantId }, select: { id: true } })
  if (!sub) return { ok: false as const, error: 'Análise não encontrada nesta ficha.' }
  const outra = await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(operacaoId), id: { not: sub.id }, requestPayload: { path: ['canal'], equals: 'FANDI' } }, select: { proposalId: true } })
  if (outra) return { ok: false as const, error: `A operação ${operacaoId} já está ligada a outra análise.` }
  await prisma.financeProposalSubmission.update({ where: { id: sub.id }, data: { externalId: String(operacaoId) } })
  await salvarMonitor(sub.id, (m) => ({ ...m, operacaoId, vinculo: 'MANUAL', assinatura: null, detalheEm: null, aviso: null, candidatos: [] }))
  await addTimeline(prisma, { tenantId, proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'MANUAL', actorId, message: `Ficha ligada à operação ${operacaoId} do FANDI pela loja. O robô passa a acompanhar.` })
  return { ok: true as const }
}
