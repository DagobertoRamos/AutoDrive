// =============================================================================
// "Atualizar status" da ficha — um botão só, na linguagem da loja.
//
//   EM ANÁLISE · APROVADO · REPROVADO · PRÉ-APROVADO · PENDENTE · FALHA · DADOS INCOMPLETOS ·
//   DADOS INVÁLIDOS · OUTROS
//
// Traduz para a máquina de estados das tentativas (banco):
//   EM ANÁLISE→EM_ANALISE · APROVADO→APROVADA · REPROVADO→RECUSADA · PRÉ-APROVADO→PRE_APROVADA ·
//   PENDENTE→PENDENTE · DADOS INCOMPLETOS/INVÁLIDOS→PENDENTE com os campos errados ·
//   FALHA→FALHA_ENVIO · OUTROS→só anotação.
// Sem análise aberta no banco (ex.: ficha enviada à mão no portal, ou a anterior
// falhou/foi recusada), registra uma análise manual nova e aplica o status nela.
// Cada atualização vai para a linha do tempo da ficha e para o lead no CRM.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { addTimeline, notifyWatchers, reflectOnCrm } from './events'
import { recordManualResponse, FiError, type Actor } from './orchestrator'
import { ATTEMPT_OPEN, deriveProposalStatus, type AttemptStatus } from './status-core'
import { ensureFandiBank } from './fandi-dispatch'
import { clearTrackerManual } from './tracker'
import { CAMPO_LABEL, STATUS_LOJA, STATUS_LOJA_LABEL, montarMotivo, type StatusLoja } from './status-update-core'

export { STATUS_LOJA, type StatusLoja }

const TO_ATTEMPT: Partial<Record<StatusLoja, AttemptStatus>> = {
  EM_ANALISE: 'EM_ANALISE', APROVADO: 'APROVADA', REPROVADO: 'RECUSADA', PRE_APROVADO: 'PRE_APROVADA', PENDENTE: 'PENDENTE',
  DADOS_INCOMPLETOS: 'PENDENTE', DADOS_INVALIDOS: 'PENDENTE',
}

export interface StatusUpdateInput {
  tenantId: string
  proposalId: string
  status: StatusLoja
  submissionId?: string | null
  campos?: string[]
  outroCampo?: string | null
  observacao?: string | null
  offer?: { approvedAmount?: number | null; installments?: number | null; installmentValue?: number | null; downPayment?: number | null } | null
  actor: Actor
}

export interface StatusUpdateResult { status: StatusLoja; submissionId: string | null; createdAttempt: boolean; proposalStatus: string | null }

export async function atualizarStatusFicha(input: StatusUpdateInput): Promise<StatusUpdateResult> {
  const p = await prisma.financeProposal.findFirst({ where: { id: input.proposalId, tenantId: input.tenantId }, select: { id: true, status: true, code: true } })
  if (!p) throw new FiError('Ficha não encontrada.', 404)
  if (p.status === 'CANCELADA') throw new FiError('Ficha cancelada. Abra uma nova ficha.', 409)

  const campos = (input.campos ?? []).filter((k) => typeof k === 'string').slice(0, 30)
  if ((input.status === 'DADOS_INCOMPLETOS' || input.status === 'DADOS_INVALIDOS') && !campos.length && !input.outroCampo?.trim()) {
    throw new FiError('Marque qual dado está faltando ou errado.', 422)
  }
  if (input.status === 'OUTROS' && !input.observacao?.trim()) throw new FiError('Escreva o que aconteceu em "Observação".', 422)
  const motivo = montarMotivo(input.status, campos, input.outroCampo, input.observacao)
  const rotulo = STATUS_LOJA_LABEL[input.status]

  // ── OUTROS: só anotação ─────────────────────────────────────────────────────
  if (input.status === 'OUTROS') {
    await prisma.$transaction(async (tx) => {
      await addTimeline(tx, { tenantId: input.tenantId, proposalId: p.id, submissionId: input.submissionId ?? null, type: 'NOTE', source: 'MANUAL', actorId: input.actor.id, message: `Atualização: ${motivo}` })
    })
    await reflectOnCrm(p.id, 'FI_ATUALIZACAO', motivo)
    await audit(input, null)
    return { status: input.status, submissionId: input.submissionId ?? null, createdAttempt: false, proposalStatus: p.status }
  }

  // ── Análise alvo: a escolhida, senão a mais recente ainda aberta ────────────
  let sub = input.submissionId
    ? await prisma.financeProposalSubmission.findFirst({ where: { id: input.submissionId, proposalId: p.id }, select: { id: true, status: true, bankId: true, active: true } })
    : await prisma.financeProposalSubmission.findFirst({ where: { proposalId: p.id, active: true, status: { in: ATTEMPT_OPEN } }, orderBy: { submittedAt: 'desc' }, select: { id: true, status: true, bankId: true, active: true } })
  if (input.submissionId && !sub) throw new FiError('Análise não encontrada nesta ficha.', 404)

  // ── FALHA: marca a análise aberta como falha de envio ───────────────────────
  if (input.status === 'FALHA') {
    if (!sub || !ATTEMPT_OPEN.includes(sub.status as AttemptStatus)) {
      await prisma.$transaction(async (tx) => {
        await addTimeline(tx, { tenantId: input.tenantId, proposalId: p.id, type: 'NOTE', status: 'FALHA_ENVIO', source: 'MANUAL', actorId: input.actor.id, message: `Falha: ${motivo || 'sem detalhes'}` })
      })
    } else {
      const target = sub
      await prisma.$transaction(async (tx) => {
        await tx.financeProposalSubmission.update({ where: { id: target.id }, data: { status: 'FALHA_ENVIO', errorMessage: (motivo || 'Falha informada pela loja.').slice(0, 300), statusReason: motivo || null, respondedAt: new Date() } })
        await addTimeline(tx, { tenantId: input.tenantId, proposalId: p.id, submissionId: target.id, type: 'STATUS_CHANGE', status: 'FALHA_ENVIO', source: 'MANUAL', actorId: input.actor.id, message: `Falha no envio. ${motivo}`.trim() })
        const all = await tx.financeProposalSubmission.findMany({ where: { proposalId: p.id }, select: { status: true, active: true } })
        await tx.financeProposal.update({ where: { id: p.id }, data: { status: deriveProposalStatus(p.status, all), revision: { increment: 1 } } })
      })
    }
    await reflectOnCrm(p.id, 'FALHA_ENVIO', motivo || null)
    await notifyWatchers(p.id, 'Falha na ficha', `${p.code ? `Ficha ${p.code}: ` : ''}${motivo || 'a loja marcou falha no envio.'}`)
    await audit(input, sub?.id ?? null)
    const after = await prisma.financeProposal.findUnique({ where: { id: p.id }, select: { status: true } })
    return { status: input.status, submissionId: sub?.id ?? null, createdAttempt: false, proposalStatus: after?.status ?? null }
  }

  // ── Decisões do banco ───────────────────────────────────────────────────────
  const to = TO_ATTEMPT[input.status]!
  let created = false
  if (!sub || !ATTEMPT_OPEN.includes(sub.status as AttemptStatus)) {
    sub = await registrarAnaliseManual(input.tenantId, p.id, sub?.bankId ?? null, input.actor)
    created = true
  }
  const pendingItems = (input.status === 'DADOS_INCOMPLETOS' || input.status === 'DADOS_INVALIDOS')
    ? [...campos.map((k) => ({ key: k, label: CAMPO_LABEL.get(k) ?? k, kind: 'CAMPO' as const })), ...(input.outroCampo?.trim() ? [{ key: 'outro', label: input.outroCampo.trim().slice(0, 120), kind: 'CAMPO' as const }] : [])]
    : undefined
  const o = input.offer
  const offer = o && (o.approvedAmount || o.installments || o.installmentValue || o.downPayment)
    ? { approvedAmount: o.approvedAmount ?? null, installments: o.installments ?? null, installmentValue: o.installmentValue ?? null, downPayment: o.downPayment ?? null }
    : undefined
  const reason = input.status === 'DADOS_INCOMPLETOS' || input.status === 'DADOS_INVALIDOS' ? `${rotulo}. ${motivo}`.trim() : (motivo || null)
  const r = await recordManualResponse(sub.id, { status: to, reason, offer, pendingItems }, input.actor)
  if (!r.applied && r.reason && r.reason !== 'Sem mudança.') throw new FiError(r.reason, 409)
  if (pendingItems?.length) await reflectOnCrm(p.id, 'DADOS_CORRIGIR', reason)
  await clearTrackerManual(p.id)
  const after = await prisma.financeProposal.findUnique({ where: { id: p.id }, select: { status: true } })
  await audit(input, sub.id)
  return { status: input.status, submissionId: sub.id, createdAttempt: created, proposalStatus: after?.status ?? null }
}

/** Análise registrada à mão (ficha já enviada pelo portal do banco/FANDI). */
async function registrarAnaliseManual(tenantId: string, proposalId: string, bankId: string | null, actor: Actor) {
  const bank = bankId
    ? await prisma.financeBank.findFirst({ where: { id: bankId }, select: { id: true, name: true } })
    : await ensureFandiBank(tenantId)
  if (!bank) throw new FiError('Banco não encontrado.', 404)
  return prisma.$transaction(async (tx) => {
    const last = await tx.financeProposalSubmission.findFirst({ where: { proposalId, bankId: bank.id }, orderBy: { attemptVersion: 'desc' }, select: { attemptVersion: true } })
    await tx.financeProposalSubmission.updateMany({ where: { proposalId, bankId: bank.id, active: true }, data: { active: false } })
    const s = await tx.financeProposalSubmission.create({
      data: {
        tenantId, proposalId, bankId: bank.id, status: 'ENVIADA', mode: 'MANUAL', attemptVersion: (last?.attemptVersion ?? 0) + 1,
        requestPayload: { mode: 'MANUAL', origem: 'ATUALIZAR_STATUS' } as Prisma.InputJsonValue, submittedById: actor.id,
      },
      select: { id: true, status: true, bankId: true, active: true },
    })
    await addTimeline(tx, { tenantId, proposalId, submissionId: s.id, type: 'STATUS_CHANGE', status: 'ENVIADA', source: 'MANUAL', actorId: actor.id, message: `Análise no ${bank.name} registrada pela loja (versão ${(last?.attemptVersion ?? 0) + 1}).` })
    return s
  })
}

async function audit(input: StatusUpdateInput, submissionId: string | null) {
  await createSafeAuditLog({ userId: input.actor.id, tenantId: input.tenantId, action: `FI_STATUS_${input.status}`, entity: 'FinanceProposal', entityId: input.proposalId, userName: input.actor.name ?? null, userRole: input.actor.role, afterData: { status: input.status, submissionId, campos: input.campos ?? [], observacao: input.observacao ?? null } }).catch(() => {})
}
