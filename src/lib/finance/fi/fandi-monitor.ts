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
import { addTimeline, notifyWatchers, reflectOnCrm } from './events'
import { applyDecision } from './orchestrator'
import { ATTEMPT_OPEN, deriveProposalStatus, type AttemptStatus } from './status-core'
import { ensureFandiBank, FANDI_BANK_CODE } from './fandi-dispatch'
import { dataFandi, inclusaoFandi, mensagemRuido, mudancasBancos, operacaoAnteriorAFicha, placaNorm, resumirFandi, type FandiAprovacao, type FandiOp } from './fandi-monitor-core'
import { importarFichaFandi, NOVA_PREFIXO, type FandiNova } from './fandi-importar'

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
  /** Falha de envio já conferida: a ficha está só em rascunho no FANDI (não procura mais). */
  falhaConferida?: boolean
  rascunho?: boolean
}

export const monitorOf = (terms: unknown): FandiMonitor => ((terms as { fandiMonitor?: FandiMonitor } | null)?.fandiMonitor ?? {})

const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

export interface AcompanharItem {
  tentativa: string; codigo: string | null; operacaoId: number | null; cpf: string | null; placa: string | null
  desde: string; assinatura: string | null; detalheEm: string | null
}

/** Prefixo do "item" de uma ficha do AutoDrive sem análise FANDI aberta (enviada à mão pelo painel do FANDI). */
export const FICHA_PREFIXO = 'ficha:'
const RODANDO_ROBO = ['AGUARDANDO', 'EXECUTANDO']
/** Falha de envio é conferida no monitor por até 3 dias. */
const FALHA_CONFERIR_DIAS = 3

/**
 * O que o robô deve procurar no monitor do FANDI (últimos 45 dias):
 *  1. análises FANDI abertas (disparadas pelo AutoDrive/robô ou já ligadas a uma operação);
 *  2. fichas do AutoDrive SEM análise FANDI aberta (ex.: preenchidas pelo painel do FANDI e
 *     enviadas à mão) — se o robô achar uma ficha só para o CPF, a análise é criada e ligada.
 */
export async function listarAcompanhamento(tenantId: string): Promise<AcompanharItem[]> {
  const desde = new Date(Date.now() - ACOMPANHAR_DIAS * 864e5)
  const abertos = ATTEMPT_OPEN.filter((s) => s !== 'ENVIANDO' && s !== 'VERIFICANDO')
  const bank = await prisma.financeBank.findFirst({ where: { tenantId, code: FANDI_BANK_CODE }, select: { id: true } })
  const rows = await prisma.financeProposalSubmission.findMany({
    where: {
      tenantId, active: true, status: { in: [...abertos, 'FALHA_ENVIO'] }, submittedAt: { gte: desde },
      OR: [{ requestPayload: { path: ['canal'], equals: 'FANDI' } }, ...(bank ? [{ bankId: bank.id }] : [])],
    },
    orderBy: { submittedAt: 'desc' }, take: 200,
    select: { id: true, proposalId: true, status: true, externalId: true, submittedAt: true, terms: true, requestPayload: true, proposal: { select: { code: true, vehicleId: true, createdAt: true, proponent: { select: { personType: true, cpf: true, cnpj: true } } } } },
  })
  // Na fila do robô e ainda não enviada: não há o que procurar no FANDI.
  // "Não foi possível enviar" dos últimos dias: confere se a ficha entrou no FANDI mesmo assim.
  const falhaDesde = Date.now() - FALHA_CONFERIR_DIAS * 864e5
  const subs = rows.filter((r) => !RODANDO_ROBO.includes(String((r.terms as { robo?: { estado?: string } } | null)?.robo?.estado ?? ''))
    && (r.status !== 'FALHA_ENVIO' || (r.submittedAt.getTime() >= falhaDesde && (r.requestPayload as { canal?: string } | null)?.canal === 'FANDI' && !monitorOf(r.terms).falhaConferida)))
  // Com análise FANDI aberta (ou falha ainda sendo conferida): não vira item de "ficha".
  const comAnalise = new Set(rows.filter((r) => r.status !== 'FALHA_ENVIO' || subs.includes(r)).map((r) => r.proposalId))
  // Já ligadas a uma operação do FANDI (mesmo encerradas, ex.: recusada): não procura de novo.
  if (bank) for (const x of await prisma.financeProposalSubmission.findMany({ where: { tenantId, bankId: bank.id, externalId: { not: null }, submittedAt: { gte: desde } }, select: { proposalId: true } })) comAnalise.add(x.proposalId)
  const fichas = await prisma.financeProposal.findMany({
    where: { tenantId, createdAt: { gte: desde }, status: { notIn: ['CANCELADA', 'EXPIRADA', 'RECUSADA'] }, selectedSubmissionId: null, id: { notIn: [...comAnalise] } },
    orderBy: { createdAt: 'desc' }, take: 150,
    select: { id: true, code: true, createdAt: true, vehicleId: true, proponent: { select: { personType: true, cpf: true, cnpj: true } } },
  })
  const vIds = [...new Set([...subs.map((r) => r.proposal.vehicleId), ...fichas.map((f) => f.vehicleId)].filter(Boolean) as string[])]
  const placas = new Map((vIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vIds } }, select: { id: true, plate: true } }) : []).map((v) => [v.id, v.plate]))
  const docDe = (pp: { personType: string; cpf: string | null; cnpj: string | null }) => digits(pp.personType === 'PJ' ? (pp.cnpj ?? pp.cpf) : pp.cpf) || null
  const placaDe = (vehicleId: string | null) => placaNorm(vehicleId ? placas.get(vehicleId) : null) || null
  const itens: AcompanharItem[] = subs.map((r) => {
    const m = monitorOf(r.terms)
    const op = Number(r.externalId)
    return {
      tentativa: r.id, codigo: r.proposal.code ?? null, operacaoId: Number.isFinite(op) && op > 0 ? op : null,
      cpf: docDe(r.proposal.proponent), placa: placaDe(r.proposal.vehicleId),
      // Análise registrada à mão (Atualizar status) pode ser posterior à ficha no FANDI: procura desde a criação da ficha.
      desde: ((r.requestPayload as { canal?: string } | null)?.canal === 'FANDI' ? r.submittedAt : r.proposal.createdAt).toISOString(),
      assinatura: m.assinatura ?? null, detalheEm: m.detalheEm ?? null,
    }
  })
  for (const f of fichas) {
    const cpf = docDe(f.proponent)
    if (!cpf) continue
    itens.push({ tentativa: `${FICHA_PREFIXO}${f.id}`, codigo: f.code ?? null, operacaoId: null, cpf, placa: placaDe(f.vehicleId), desde: f.createdAt.toISOString(), assinatura: null, detalheEm: null })
  }
  return itens
}

/** Ficha do AutoDrive achada no monitor do FANDI: cria a análise FANDI (manual) já ligada à operação. */
async function criarAnaliseDoMonitor(tenantId: string, proposalId: string, operacaoId: number, inclusao: Date | null): Promise<string | null> {
  const p = await prisma.financeProposal.findFirst({ where: { id: proposalId, tenantId, status: { notIn: ['CANCELADA', 'EXPIRADA'] } }, select: { id: true, status: true, createdAt: true } })
  if (!p) return null
  if (operacaoAnteriorAFicha(inclusao, p.createdAt)) return null // operação de outra ficha do cliente
  const usada = await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(operacaoId) }, select: { id: true } })
  if (usada) return null
  const bank = await ensureFandiBank(tenantId)
  return prisma.$transaction(async (tx) => {
    const aberta = await tx.financeProposalSubmission.findFirst({ where: { proposalId, bankId: bank.id, active: true, status: { in: ATTEMPT_OPEN } }, select: { id: true } })
    if (aberta) return null // alguém abriu uma análise nesse meio-tempo
    const last = await tx.financeProposalSubmission.findFirst({ where: { proposalId, bankId: bank.id }, orderBy: { attemptVersion: 'desc' }, select: { attemptVersion: true } })
    await tx.financeProposalSubmission.updateMany({ where: { proposalId, bankId: bank.id, active: true }, data: { active: false } })
    const s = await tx.financeProposalSubmission.create({
      data: {
        tenantId, proposalId, bankId: bank.id, status: 'ENVIADA', mode: 'MANUAL', attemptVersion: (last?.attemptVersion ?? 0) + 1, externalId: String(operacaoId),
        ...(inclusao ? { submittedAt: inclusao } : {}),
        requestPayload: { mode: 'MANUAL', canal: 'FANDI', origem: 'MONITOR_FANDI' } as Prisma.InputJsonValue,
        terms: { fandi: { enviado: true, origem: 'monitor', em: new Date().toISOString() } } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    await addTimeline(tx, { tenantId, proposalId, submissionId: s.id, type: 'STATUS_CHANGE', status: 'ENVIADA', source: 'SISTEMA', message: `Robô FANDI: achei esta ficha no monitor do FANDI (operação ${operacaoId}, pelo CPF do cliente). Daqui em diante a resposta é atualizada sozinha.` })
    const all = await tx.financeProposalSubmission.findMany({ where: { proposalId }, select: { status: true, active: true } })
    await tx.financeProposal.update({ where: { id: proposalId }, data: { status: deriveProposalStatus(p.status, all), revision: { increment: 1 } } })
    return s.id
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
  /** Ficha digitada à mão no FANDI que o AutoDrive não conhece (tentativa = "nova:<operação>"). */
  nova?: FandiNova | null
}

async function salvarMonitor(id: string, patch: (m: FandiMonitor) => FandiMonitor, extra: Prisma.FinanceProposalSubmissionUpdateInput = {}) {
  const cur = await prisma.financeProposalSubmission.findUniqueOrThrow({ where: { id }, select: { terms: true } })
  const terms = { ...((cur.terms as Record<string, unknown>) ?? {}), fandiMonitor: patch(monitorOf(cur.terms)) }
  await prisma.financeProposalSubmission.update({ where: { id }, data: { terms: terms as unknown as Prisma.InputJsonValue, lastCheckedAt: new Date(), ...extra } })
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Linha "lida e nada mudou" não é regravada a cada leitura (o robô lê a cada 1 min). */
const REGRAVAR_LIDO_MS = 3 * 60_000
const lidoRecente = (m: FandiMonitor) => !!m.lidoEm && Date.now() - Date.parse(m.lidoEm) < REGRAVAR_LIDO_MS

type TipoAviso = 'INFO' | 'RESPOSTA' | 'ERRO_ENVIO'
/** Título e tipo do aviso quando o status da análise muda pelo FANDI. */
const AVISO_STATUS: Partial<Record<AttemptStatus, { titulo: string; tipo: TipoAviso }>> = {
  ENVIADA: { titulo: 'Ficha na fila do FANDI', tipo: 'INFO' },
  EM_ANALISE: { titulo: 'Ficha em análise nos bancos', tipo: 'INFO' },
  PENDENTE: { titulo: 'Pendência no FANDI', tipo: 'ERRO_ENVIO' },
  PRE_APROVADA: { titulo: 'Crédito pré-aprovado no FANDI', tipo: 'RESPOSTA' },
  APROVADA: { titulo: 'Crédito aprovado no FANDI', tipo: 'RESPOSTA' },
  RECUSADA: { titulo: 'Crédito recusado no FANDI', tipo: 'ERRO_ENVIO' },
}

/** Junta tudo o que mudou numa ficha nesta leitura num aviso só (o de maior peso dá o título). */
class AvisoFicha {
  private titulo: string | null = null
  private tipo: TipoAviso = 'INFO'
  private peso = -1
  private linhas: string[] = []
  constructor(private proposalId: string, private rotulo: string) {}
  marcar(titulo: string, tipo: TipoAviso, peso: number, ...linhas: (string | null | undefined)[]) {
    if (peso > this.peso) { this.titulo = titulo; this.tipo = tipo; this.peso = peso }
    for (const l of linhas) if (l && !this.linhas.includes(l)) this.linhas.push(l)
  }
  async enviar() {
    if (!this.titulo) return
    await notifyWatchers(this.proposalId, `${this.titulo} — ${this.rotulo}`.slice(0, 140), (this.linhas.join(' · ') || this.titulo).slice(0, 480), this.tipo)
  }
}
const rotuloFicha = (p: { code: string | null; proponent: { personType: string; nomeCompleto: string | null; razaoSocial: string | null } | null }) => {
  const nome = p.proponent ? (p.proponent.personType === 'PJ' ? (p.proponent.razaoSocial ?? p.proponent.nomeCompleto) : p.proponent.nomeCompleto) : null
  const curto = nome ? (p.proponent?.personType === 'PJ' ? nome : nome.trim().split(/\s+/)[0]) : null
  return [p.code ? `ficha ${p.code}` : 'ficha', curto].filter(Boolean).join(' · ')
}

/** Aplica o que o robô leu no FANDI. Devolve quantas análises mudaram de status. */
export async function aplicarAcompanhamento(tenantId: string, resultados: FandiResultado[]): Promise<{ lidas: number; atualizadas: number; avisos: number; importadas: number; ligadas: number }> {
  let atualizadas = 0, avisos = 0, lidas = 0, importadas = 0, ligadas = 0
  for (const res0 of resultados.slice(0, 400)) {
    let res = res0
    // Ficha digitada à mão no FANDI: vira ficha no AutoDrive (ou entra na ficha aberta do cliente).
    if (res.tentativa.startsWith(NOVA_PREFIXO)) {
      if (!res.ficha || !res.nova) continue
      const r = await importarFichaFandi(tenantId, res.nova, res.ficha).catch((e) => { console.error('[fandi/importar]', res.nova?.operacaoId, e instanceof Error ? e.message : e); return null })
      if (!r?.submissionId) continue
      if (r.criouFicha) importadas++; else ligadas++
      res = { ...res, tentativa: r.submissionId, operacaoId: res.nova.operacaoId, vinculo: 'CODIGO' }
    }
    // Ficha sem análise FANDI: só vira análise quando o robô achou UMA ficha no FANDI para o CPF.
    if (res.tentativa.startsWith(FICHA_PREFIXO)) {
      const op = res.ficha ? (res.operacaoId ?? res.ficha.lider.id) : null
      if (!op || !res.ficha) continue
      if (!resumirFandi(res.ficha.lider, res.ficha.coligadas ?? []).status) continue // rascunho/cancelada no FANDI: não é análise
      const inclusao = inclusaoFandi(res.ficha)
      const novo = await criarAnaliseDoMonitor(tenantId, res.tentativa.slice(FICHA_PREFIXO.length), op, inclusao)
      if (!novo) continue
      res = { ...res, tentativa: novo, operacaoId: op, vinculo: 'CPF' }
    }
    const sub = await prisma.financeProposalSubmission.findFirst({
      where: { id: res.tentativa, tenantId },
      select: { id: true, proposalId: true, status: true, active: true, externalId: true, respondedAt: true, terms: true, proposal: { select: { createdAt: true, code: true, proponent: { select: { personType: true, nomeCompleto: true, razaoSocial: true } } } } },
    })
    if (!sub) continue
    const aviso = new AvisoFicha(sub.proposalId, rotuloFicha(sub.proposal))
    const eraFalha = sub.status === 'FALHA_ENVIO'
    lidas++
    const agora = new Date().toISOString()

    // ── Mais de uma ficha do FANDI parecida: não chuta ─────────────────────────
    if (eraFalha && !res.ficha) { await salvarMonitor(sub.id, (m) => ({ ...m, lidoEm: agora })); continue } // não achou: segue como falha
    if (res.ambiguos?.length && !sub.externalId) {
      const ids = res.ambiguos.slice(0, 8)
      const m0 = monitorOf(sub.terms)
      if ((m0.candidatos ?? []).join(',') !== ids.join(',')) {
        await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'SISTEMA', message: `Robô FANDI: achei ${ids.length} fichas no FANDI para este cliente (${ids.join(', ')}). Informe o código certo em "Acompanhamento FANDI".` })
        aviso.marcar('Confira a ficha no FANDI', 'ERRO_ENVIO', 1, `Achei ${ids.length} fichas no FANDI para este cliente — informe qual é a certa em "Acompanhamento FANDI".`)
        await aviso.enviar()
      }
      await salvarMonitor(sub.id, (m) => ({ ...m, aviso: `Achei ${ids.length} fichas no FANDI para este cliente. Informe qual é a certa.`, candidatos: ids, lidoEm: agora }))
      avisos++
      continue
    }
    if (res.naoAchou && !res.ficha) {
      const m0 = monitorOf(sub.terms)
      if (lidoRecente(m0) && (sub.externalId ? !!m0.aviso : !!m0.naoAchouEm)) continue // já registrado, nada mudou
      if (!sub.externalId) await salvarMonitor(sub.id, (m) => ({ ...m, naoAchouEm: agora, lidoEm: agora, aviso: m.aviso && m.candidatos?.length ? m.aviso : 'Ainda não achei esta ficha no monitor do FANDI.' }))
      else await salvarMonitor(sub.id, (m) => ({ ...m, lidoEm: agora, aviso: `A operação ${sub.externalId} não apareceu no monitor do FANDI dos últimos ${ACOMPANHAR_DIAS} dias.` }))
      continue
    }
    if (!res.ficha) continue

    // ── Liga a análise à operação do FANDI (uma vez) ───────────────────────────
    const op = res.operacaoId ?? res.ficha.lider.id
    let externalId = sub.externalId
    if (!externalId && op) {
      // Já é de outra análise (de qualquer ficha, inclusive registrada à mão): não puxa.
      const outra = await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(op), id: { not: sub.id } }, select: { id: true } })
      if (outra) {
        if (eraFalha) { await salvarMonitor(sub.id, (m) => ({ ...m, lidoEm: agora })); continue } // segue como falha
        await salvarMonitor(sub.id, (m) => ({ ...m, aviso: `A operação ${op} do FANDI já está ligada a outra análise. Informe o código certo.`, lidoEm: agora }))
        avisos++
        continue
      }
      // Achada pelo CPF, mas entrou no FANDI antes desta ficha existir: é de outra ficha do cliente.
      if (res.vinculo !== 'CODIGO' && operacaoAnteriorAFicha(inclusaoFandi(res.ficha), sub.proposal.createdAt)) {
        if (eraFalha) { await salvarMonitor(sub.id, (m) => ({ ...m, lidoEm: agora })); continue }
        await salvarMonitor(sub.id, (m) => ({ ...m, aviso: `A operação ${op} do FANDI é de antes desta ficha (de outra ficha do cliente). Informe o código certo, se for esta.`, lidoEm: agora }))
        avisos++
        continue
      }
      externalId = String(op)
      await prisma.financeProposalSubmission.update({ where: { id: sub.id }, data: { externalId } })
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'SISTEMA', message: `Ficha ligada à operação ${op} do FANDI${res.vinculo === 'CPF' ? ' (achada pelo CPF do cliente)' : ''}. O robô acompanha a resposta sozinho.` })
    }

    const f = res.ficha
    const anterior = monitorOf(sub.terms)
    const detalhe = f.detalhe !== false
    // Leitura rápida (só a linha do monitor): os bancos são os da última leitura completa. Sem isso o
    // status/texto era calculado só com a linha líder e alternava a cada ciclo (aviso de "cancelada" repetido).
    const coligadas = (detalhe ? (f.coligadas ?? []) : (anterior.coligadas ?? []).filter((c) => c.id !== f.lider.id)).slice(0, MAX_COLIGADAS)
    const resumo = resumirFandi(f.lider, coligadas)

    // ── "Não foi possível enviar", mas a ficha está no FANDI ────────────────────
    if (eraFalha) {
      if (resumo.rascunho || !resumo.status) {
        // Parou no meio do cadastro: continua como falha, com o motivo certo, e não confere mais.
        await salvarMonitor(sub.id, (m) => ({ ...m, operacaoId: op, falhaConferida: true, rascunho: !!resumo.rascunho, lidoEm: agora, texto: resumo.texto, lider: f.lider }))
        await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'SYSTEM', source: 'SISTEMA', message: `Robô FANDI conferiu o monitor: ${resumo.texto}` })
        aviso.marcar(resumo.rascunho ? 'Ficha parada em rascunho no FANDI' : 'Ficha não foi enviada no FANDI', 'ERRO_ENVIO', 4, resumo.texto)
        await aviso.enviar()
        continue
      }
      await prisma.$transaction(async (tx) => {
        const cur = await tx.financeProposalSubmission.findUniqueOrThrow({ where: { id: sub.id }, select: { terms: true } })
        const t = { ...((cur.terms as Record<string, unknown>) ?? {}) } as Record<string, unknown>
        t.fandi = { ...((t.fandi as Record<string, unknown>) ?? {}), enviado: true, conferidoNoMonitor: true, em: agora }
        const robo = t.robo as Record<string, unknown> | undefined
        if (robo && typeof robo === 'object') t.robo = { ...robo, estado: 'CONCLUIDA', fimEm: agora }
        await tx.financeProposalSubmission.update({ where: { id: sub.id }, data: { status: 'ENVIADA', errorMessage: null, statusReason: null, externalId: externalId ?? String(op), terms: t as unknown as Prisma.InputJsonValue } })
        await addTimeline(tx, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'STATUS_CHANGE', status: 'ENVIADA', source: 'SISTEMA', message: `Robô FANDI conferiu o monitor: a ficha ENTROU no FANDI (operação ${externalId ?? op}) apesar do aviso de falha. A análise volta a valer.` })
        const prop = await tx.financeProposal.findUniqueOrThrow({ where: { id: sub.proposalId }, select: { status: true } })
        const all = await tx.financeProposalSubmission.findMany({ where: { proposalId: sub.proposalId }, select: { status: true, active: true } })
        await tx.financeProposal.update({ where: { id: sub.proposalId }, data: { status: deriveProposalStatus(prop.status, all), revision: { increment: 1 } } })
      })
      await reflectOnCrm(sub.proposalId, 'ANALISE_FANDI', `operação ${externalId ?? op}`).catch(() => {})
      sub.status = 'ENVIADA'
      sub.respondedAt = null
      atualizadas++
      aviso.marcar('Ficha entrou no FANDI', 'INFO', 2, `Apesar do aviso de falha, a ficha está no FANDI (operação ${externalId ?? op}).`)
    }

    // ── Mensagens novas do banco/mesa viram notas na linha do tempo ────────────
    const vistas = new Set(anterior.msgVistas ?? [])
    const novas = detalhe ? (f.mensagens ?? []).filter((x) => x && typeof x.id === 'number' && !vistas.has(x.id)) : []
    const relevantes = novas.filter((x) => !mensagemRuido(x.texto)).sort((a, b) => a.id - b.id)
    for (const msg of relevantes.slice(-5)) {
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'NOTE', source: 'API', message: `FANDI — ${msg.de || 'mensagem'}: ${String(msg.texto ?? '').slice(0, 400)}` })
    }
    for (const msg of relevantes.slice(-2)) aviso.marcar('Nova mensagem no FANDI', 'INFO', 1, `Mensagem${msg.de ? ` de ${msg.de}` : ''}: ${String(msg.texto ?? '').slice(0, 160)}`)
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
        const r = await applyDecision(sub.id, { status: alvo, reason: motivo, externalId, offer }, { source: 'API', message: `Robô FANDI: ${resumo.texto}.`, silent: true }).catch((e) => ({ applied: false, status: sub.status, reason: String(e) }))
        if (r.applied) {
          atualizadas++; aplicadoEm = new Date().toISOString()
          const a = AVISO_STATUS[alvo]
          if (a) aviso.marcar(a.titulo, a.tipo, 5, resumo.texto, alvo === 'RECUSADA' ? 'Pergunte ao cliente se tem outra pessoa que possa financiar.' : null)
        }
      }
    }
    if (resumo.faturada && !anterior.faturada) {
      await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'FUNDING', source: 'API', message: `FANDI: ${resumo.texto}.` })
      aviso.marcar('Financiamento pago/faturado no FANDI', 'RESPOSTA', 6, resumo.texto)
    }
    // Cancelada no FANDI: o status não muda sozinho (pode ter sido substituída), mas a loja fica sabendo.
    if (!resumo.status && /^Cancelada/.test(resumo.texto) && anterior.texto !== resumo.texto) aviso.marcar('Ficha cancelada no FANDI', 'ERRO_ENVIO', 4, resumo.texto)
    // Banco a banco (só a partir da 2ª leitura completa, para não despejar o histórico de uma ficha antiga).
    if (detalhe && anterior.detalheEm) {
      const antes = [...(anterior.lider ? [anterior.lider] : []), ...(anterior.coligadas ?? [])]
      const bancos = mudancasBancos(antes, [f.lider, ...coligadas])
      if (bancos.length) aviso.marcar('Resposta de banco no FANDI', bancos.some((b) => / recusou| cancelou|pendência/.test(b)) && !bancos.some((b) => / aprovou| pagou/.test(b)) ? 'ERRO_ENVIO' : 'RESPOSTA', 3, ...bancos.slice(0, 6))
    }
    await aviso.enviar()

    // Nada mudou desde uma leitura recente: não regrava (o robô lê a cada 1 min).
    if (!detalhe && !eraFalha && f.assinatura === anterior.assinatura && aplicadoEm === (anterior.aplicadoEm ?? null)
      && resumo.status === (anterior.statusFandi ?? null) && !anterior.aviso && !anterior.naoAchouEm && !(anterior.candidatos?.length) && lidoRecente(anterior)) continue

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
  return { lidas, atualizadas, avisos, importadas, ligadas }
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
