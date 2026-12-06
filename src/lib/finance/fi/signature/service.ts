// =============================================================================
// F&I — assinatura eletrônica do contrato DA LOJA na ficha.
//   • envio: o PDF do contrato (documento da ficha ou enviado agora) vai ao
//     provedor da loja com o comprador (e o co-comprador) como signatários;
//     o link do comprador aparece no portal do cliente; a formalização passa a
//     "Aguardando assinatura".
//   • atualização: webhook do provedor ou botão "Atualizar". A situação é SEMPRE
//     confirmada no provedor com a credencial da loja antes de aplicar — um
//     webhook forjado não marca contrato como assinado.
//   • assinado por todos → formalização ASSINADA (advancePostApproval, que
//     reflete na negociação e no CRM). Recusa/prazo → COM_PENDENCIA.
//   • tudo vai para o log técnico, a linha do tempo e a auditoria.
// Sem coluna nova: o estado fica em FinanceProposal.originMeta.assinatura.
// =============================================================================

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { effectiveMime } from '@/lib/storage/private-files'
import { addTimeline } from '../events'
import { attachDocumentFile, DocError, openDocumentFile } from '../documents'
import { advancePostApproval, FiError, loadFull, type Actor } from '../orchestrator'
import { resolveSignature, SIGNATURE_CONNECTION_LABEL, type ResolvedSignature } from './resolve'
import {
  ENVELOPE_STATUS_LABEL, formalizationTargetFor, initialSignatureState, isEnvelopeOpen, mergeEnvelope, readSignatureState,
  signersFromProposal, SIGNER_STATUS_LABEL, withSignatureState, type SignatureState,
} from './state-core'
import { SignatureError, type EnvelopeStatus } from './types'

export const SIGNATURE_TIMEOUT_MS = 30_000
/** Limite documentado pela ZapSign para o PDF (10 MB); vale como teto geral. */
export const SIGNATURE_MAX_PDF_BYTES = 10 * 1024 * 1024

type Tx = Prisma.TransactionClient
const lock = (tx: Tx, proposalId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fi:proposal:${proposalId}`}))`
/** Tempo máximo da chamada; estourar = "pode ter chegado" (conferir antes de reenviar). */
function withTimeout<T>(providerName: string, promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new SignatureError(`${providerName} não respondeu a tempo.`, 'TEMPO_ESGOTADO', 'TALVEZ')), ms) })
  return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer) })
}
const adapterKeyOf = (providerKey: string | null) => `assinatura:${providerKey ?? '?'}`

const signatureError = (e: unknown) => {
  if (!(e instanceof SignatureError)) return e
  const status = e.code === 'CREDENCIAL' || e.code === 'NAO_AUTORIZADO' ? 409 : e.code === 'DADOS_INVALIDOS' ? 422 : e.code === 'NAO_ENCONTRADO' ? 404 : 502
  const msg = e.delivered === 'TALVEZ' ? `${e.message} O pedido pode ter chegado ao provedor: confira na conta da loja antes de enviar de novo.` : e.message
  return new FiError(msg, status, `ASSINATURA_${e.code}`)
}

async function logCall(d: { tenantId: string; providerKey: string | null; action: string; ok: boolean; t0: number; correlationId: string; proposalId: string | null; error?: unknown }) {
  const ge = d.error instanceof SignatureError ? d.error : null
  await prisma.financeIntegrationLog.create({
    data: {
      tenantId: d.tenantId, adapterKey: adapterKeyOf(d.providerKey), action: d.action, status: d.ok ? 'OK' : 'ERRO', durationMs: Date.now() - d.t0,
      correlationId: d.correlationId, proposalId: d.proposalId, errorCode: d.ok ? null : (ge?.code ?? 'DESCONHECIDO'), message: d.ok ? null : (ge?.message ?? null)?.slice(0, 300) ?? null,
    },
  }).catch(() => undefined)
}

async function liveSignature(tenantId: string): Promise<ResolvedSignature & { provider: NonNullable<ResolvedSignature['provider']> }> {
  const r = await resolveSignature(tenantId)
  if (!r.live || !r.provider) throw new FiError(SIGNATURE_CONNECTION_LABEL[r.state], 409, 'SEM_ASSINATURA')
  return r as ResolvedSignature & { provider: NonNullable<ResolvedSignature['provider']> }
}

async function toBuffer(body: ReadableStream<Uint8Array> | Buffer): Promise<Buffer> {
  return Buffer.isBuffer(body) ? body : Buffer.from(await new Response(body).arrayBuffer())
}

const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString('latin1') === '%PDF-'

/** Visão do envio para a tela (sem token nem arquivo). */
export interface SignatureView {
  provider: string
  providerName: string
  status: EnvelopeStatus
  statusLabel: string
  open: boolean
  fileName: string
  documentId: string | null
  sentAt: string
  updatedAt: string
  reason: string | null
  signers: { name: string; role: string | null; status: string; statusLabel: string; signedAt: string | null; signUrl: string | null }[]
}

export function signatureViewOf(state: SignatureState | null, opts: { withLinks: boolean }): SignatureView | null {
  if (!state) return null
  return {
    provider: state.provider, providerName: state.providerName, status: state.status, statusLabel: ENVELOPE_STATUS_LABEL[state.status],
    open: isEnvelopeOpen(state.status), fileName: state.fileName, documentId: state.documentId, sentAt: state.sentAt, updatedAt: state.updatedAt, reason: state.reason,
    signers: state.signers.map((s) => ({ name: s.name, role: s.role, status: s.status, statusLabel: SIGNER_STATUS_LABEL[s.status], signedAt: s.signedAt, signUrl: opts.withLinks ? s.signUrl : null })),
  }
}

export interface SendContractInput {
  /** Documento da ficha (PDF já anexado) — ou `file` para enviar um PDF agora. */
  documentId?: string | null
  file?: File | null
  /** O provedor avisa o cliente por e-mail/WhatsApp (além do link no portal). */
  notifyEmail?: boolean
  notifyWhatsapp?: boolean
}

/** Envia o contrato da loja para assinatura eletrônica do cliente. */
export async function sendContractForSignature(proposalId: string, input: SendContractInput, actor: Actor): Promise<SignatureView> {
  const p = await loadFull(proposalId)
  if (p.status === 'CANCELADA') throw new FiError('Ficha cancelada.', 409)
  if (p.status !== 'APROVADA' || !p.selectedSubmissionId) throw new FiError('A assinatura do contrato vem depois de escolher a proposta aprovada.', 409, 'SEM_PROPOSTA')
  const current = readSignatureState(p.originMeta)
  if (current && isEnvelopeOpen(current.status)) throw new FiError('Já existe um contrato aguardando assinatura. Cancele o envio atual antes de mandar outro.', 409, 'ASSINATURA_ABERTA')
  const sig = await liveSignature(p.tenantId)

  const { signers, problems } = signersFromProposal(p.proponent, p.coProponent)
  if (problems.length) throw new FiError(problems.join(' '), 422, 'SIGNATARIO_INCOMPLETO')

  // ── O PDF do contrato ──────────────────────────────────────────────────────
  let bytes: Buffer
  let fileName: string
  let documentId: string | null
  if (input.file) {
    if (effectiveMime(input.file.type, input.file.name) !== 'application/pdf') throw new FiError('Envie o contrato em PDF.', 422, 'CONTRATO_PDF')
    if (input.file.size > SIGNATURE_MAX_PDF_BYTES) throw new FiError('O PDF do contrato passa de 10 MB.', 422, 'CONTRATO_PDF')
    bytes = Buffer.from(await input.file.arrayBuffer())
    if (!isPdf(bytes)) throw new FiError('O arquivo enviado não é um PDF válido.', 422, 'CONTRATO_PDF')
    const doc = await prisma.financeProposalDocument.create({ data: { tenantId: p.tenantId, proposalId: p.id, proponentId: p.proponentId, type: 'CONTRATO', required: false, createdById: actor.id } })
    try { await attachDocumentFile(doc.id, input.file, 'INTERNO', actor.id) } catch (e) {
      await prisma.financeProposalDocument.delete({ where: { id: doc.id } }).catch(() => undefined)
      throw e instanceof DocError ? new FiError(e.message, e.status) : e
    }
    fileName = input.file.name || 'contrato.pdf'
    documentId = doc.id
  } else if (input.documentId) {
    const doc = await prisma.financeProposalDocument.findFirst({ where: { id: input.documentId, proposalId: p.id, tenantId: p.tenantId } })
    if (!doc) throw new FiError('Documento não encontrado nesta ficha.', 404)
    const f = await openDocumentFile(doc)
    if (!f) throw new FiError('Este documento está sem arquivo. Anexe o PDF do contrato.', 422, 'CONTRATO_PDF')
    bytes = await toBuffer(f.body)
    if (!isPdf(bytes)) throw new FiError('O documento escolhido não é PDF. Escolha o contrato em PDF.', 422, 'CONTRATO_PDF')
    if (bytes.length > SIGNATURE_MAX_PDF_BYTES) throw new FiError('O PDF do contrato passa de 10 MB.', 422, 'CONTRATO_PDF')
    fileName = doc.fileName ?? 'contrato.pdf'
    documentId = doc.id
  } else {
    throw new FiError('Escolha o contrato (PDF) que vai para assinatura.', 422, 'CONTRATO_PDF')
  }

  // Dois cliques / duas abas: só um envio passa (revisão da ficha como trava otimista).
  const claim = await prisma.financeProposal.updateMany({ where: { id: p.id, revision: p.revision }, data: { revision: { increment: 1 } } })
  if (claim.count === 0) throw new FiError('A ficha foi alterada por outra pessoa agora. Atualize a página e tente de novo.', 409, 'REVISAO')

  const tenant = await prisma.tenant.findUnique({ where: { id: p.tenantId }, select: { name: true } })
  const t0 = Date.now()
  let env
  try {
    env = await withTimeout(sig.provider.name, sig.provider.createEnvelope({
      name: `Contrato de financiamento${p.code ? ` ${p.code}` : ''}${p.vehicle ? ` — ${p.vehicle}` : ''}`.slice(0, 200),
      externalId: p.id,
      document: { fileName, base64: bytes.toString('base64') },
      signers,
      notify: { email: input.notifyEmail !== false, whatsapp: input.notifyWhatsapp === true },
      brandName: tenant?.name ?? null,
    }, sig.ctx), SIGNATURE_TIMEOUT_MS)
  } catch (e) {
    await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_ENVIO', ok: false, t0, correlationId: sig.ctx.correlationId, proposalId: p.id, error: e })
    await addTimeline(prisma, { tenantId: p.tenantId, proposalId: p.id, type: 'FORMALIZATION', source: 'SISTEMA', actorId: actor.id, message: `Falha ao enviar o contrato para assinatura (${sig.provider.name}).` })
    throw signatureError(e)
  }
  await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_ENVIO', ok: true, t0, correlationId: sig.ctx.correlationId, proposalId: p.id })

  const state = initialSignatureState(env, { provider: sig.provider.key, providerName: sig.provider.name, environment: sig.ctx.environment, documentId, fileName, signers })
  await prisma.$transaction(async (tx) => {
    await lock(tx, p.id)
    const fresh = await tx.financeProposal.findUniqueOrThrow({ where: { id: p.id }, select: { originMeta: true } })
    await tx.financeProposal.update({ where: { id: p.id }, data: { originMeta: withSignatureState(fresh.originMeta, state) as Prisma.InputJsonValue } })
    await addTimeline(tx, {
      tenantId: p.tenantId, proposalId: p.id, type: 'FORMALIZATION', status: 'ENVIADO', source: 'API', actorId: actor.id,
      message: `Contrato enviado para assinatura eletrônica (${sig.provider.name}): ${signers.map((s) => s.name.split(' ')[0]).join(' e ')}. O link também aparece no portal do cliente.`,
      data: { provider: sig.provider.key, envelopeId: env.envelopeId, documentId },
    })
  })
  await createSafeAuditLog({ userId: actor.id, tenantId: p.tenantId, action: 'FI_ASSINATURA_ENVIADA', entity: 'FinanceProposal', entityId: p.id, userName: actor.name ?? null, userRole: actor.role, afterData: { provider: sig.provider.key, envelopeId: env.envelopeId, signers: signers.length } })
  if (['NAO_INICIADA', 'EM_ANDAMENTO', 'AGUARDANDO_DOCUMENTOS', 'COM_PENDENCIA'].includes(p.formalizationStatus)) {
    await advancePostApproval(p.id, 'formalization', { to: 'AGUARDANDO_ASSINATURA', note: `Contrato na ${sig.provider.name}.` }, actor).catch((e) => console.error('[fi/assinatura] etapa', e instanceof Error ? e.message : e))
  }
  return signatureViewOf(state, { withLinks: true })!
}

/**
 * Consulta o provedor e aplica a situação (botão "Atualizar" e webhook).
 * `hint` = o que o webhook declarou; só vale para prazo encerrado, que a
 * consulta da ZapSign não expõe. Assinatura SEMPRE vem da consulta.
 */
export async function refreshSignature(proposalId: string, actor: Actor, source: 'MANUAL' | 'WEBHOOK', hint: EnvelopeStatus | null = null): Promise<{ view: SignatureView; changed: boolean }> {
  const p = await loadFull(proposalId)
  const state = readSignatureState(p.originMeta)
  if (!state) throw new FiError('Esta ficha não tem contrato em assinatura eletrônica.', 404, 'SEM_ENVELOPE')
  const sig = await liveSignature(p.tenantId)
  if (sig.provider.key !== state.provider) throw new FiError(`O contrato foi enviado pela ${state.providerName}, mas a loja agora usa ${sig.provider.name}. Consulte na conta antiga.`, 409, 'PROVEDOR_TROCADO')

  const t0 = Date.now()
  let env
  try {
    env = await withTimeout(sig.provider.name, sig.provider.getEnvelope(state.envelopeId, sig.ctx), SIGNATURE_TIMEOUT_MS)
  } catch (e) {
    await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_CONSULTA', ok: false, t0, correlationId: sig.ctx.correlationId, proposalId: p.id, error: e })
    throw signatureError(e)
  }
  await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_CONSULTA', ok: true, t0, correlationId: sig.ctx.correlationId, proposalId: p.id })
  if (env.envelopeId !== state.envelopeId) throw new FiError('O provedor devolveu outro documento.', 502)
  if (hint === 'EXPIRADO' && isEnvelopeOpen(env.status)) env = { ...env, status: 'EXPIRADO' as const }

  const result = await prisma.$transaction(async (tx) => {
    await lock(tx, p.id)
    const fresh = await tx.financeProposal.findUniqueOrThrow({ where: { id: p.id }, select: { originMeta: true, formalizationStatus: true } })
    const cur = readSignatureState(fresh.originMeta)
    if (!cur || cur.envelopeId !== state.envelopeId) return { changed: false, state: cur ?? state, before: state, formalization: fresh.formalizationStatus }
    const merged = mergeEnvelope(cur, env)
    if (!merged.changed) return { changed: false, state: cur, before: cur, formalization: fresh.formalizationStatus }
    await tx.financeProposal.update({ where: { id: p.id }, data: { originMeta: withSignatureState(fresh.originMeta, merged.state) as Prisma.InputJsonValue } })
    const signed = merged.state.signers.filter((s, i) => s.status === 'ASSINOU' && cur.signers[i]?.status !== 'ASSINOU').map((s) => s.name.split(' ')[0])
    const msg = [
      signed.length ? `${signed.join(' e ')} assinou${signed.length > 1 ? 'ram' : ''} o contrato.` : null,
      merged.state.status !== cur.status ? `Assinatura eletrônica: ${ENVELOPE_STATUS_LABEL[merged.state.status]}.` : null,
      merged.state.status === 'RECUSADO' && merged.state.reason ? `Motivo: ${merged.state.reason.slice(0, 160)}` : null,
    ].filter(Boolean).join(' ')
    if (msg) {
      await addTimeline(tx, { tenantId: p.tenantId, proposalId: p.id, type: 'FORMALIZATION', status: merged.state.status, source: source === 'WEBHOOK' ? 'WEBHOOK' : 'API', actorId: source === 'WEBHOOK' ? null : actor.id, message: `${msg} (${state.providerName})` })
    }
    return { changed: true, state: merged.state, before: cur, formalization: fresh.formalizationStatus }
  })

  if (result.changed && result.state.status !== result.before.status) {
    await createSafeAuditLog({ userId: actor.id, tenantId: p.tenantId, action: `FI_ASSINATURA_${result.state.status}`, entity: 'FinanceProposal', entityId: p.id, userName: actor.name ?? null, userRole: actor.role, afterData: { provider: state.provider, envelopeId: state.envelopeId, source } })
    const target = formalizationTargetFor(result.state.status, result.formalization)
    if (target) {
      await advancePostApproval(p.id, 'formalization', { to: target.to, note: target.note }, actor)
        .catch((e) => console.error('[fi/assinatura] formalização', e instanceof Error ? e.message : e))
    }
  }
  return { view: signatureViewOf(result.state, { withLinks: true })!, changed: result.changed }
}

/** Cancela o envio em aberto no provedor (ex.: contrato errado). */
export async function cancelSignature(proposalId: string, reason: string, actor: Actor): Promise<SignatureView> {
  const p = await loadFull(proposalId)
  const state = readSignatureState(p.originMeta)
  if (!state || !isEnvelopeOpen(state.status)) throw new FiError('Não há contrato aguardando assinatura nesta ficha.', 409, 'SEM_ENVELOPE')
  const why = reason.trim().slice(0, 300)
  if (why.length < 3) throw new FiError('Informe o motivo do cancelamento.', 422)
  const sig = await liveSignature(p.tenantId)
  if (sig.provider.key !== state.provider) throw new FiError(`O contrato foi enviado pela ${state.providerName}. Cancele na conta da loja nesse provedor.`, 409, 'PROVEDOR_TROCADO')
  if (!sig.provider.capabilities.cancel) throw new FiError(`${sig.provider.name} não permite cancelar pela integração. Cancele na conta da loja.`, 409)

  const t0 = Date.now()
  try {
    await withTimeout(sig.provider.name, sig.provider.cancelEnvelope(state.envelopeId, why, sig.ctx), SIGNATURE_TIMEOUT_MS)
  } catch (e) {
    await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_CANCELAMENTO', ok: false, t0, correlationId: sig.ctx.correlationId, proposalId: p.id, error: e })
    throw signatureError(e)
  }
  await logCall({ tenantId: p.tenantId, providerKey: sig.providerKey, action: 'ASSINATURA_CANCELAMENTO', ok: true, t0, correlationId: sig.ctx.correlationId, proposalId: p.id })

  const next = await prisma.$transaction(async (tx) => {
    await lock(tx, p.id)
    const fresh = await tx.financeProposal.findUniqueOrThrow({ where: { id: p.id }, select: { originMeta: true, formalizationStatus: true } })
    const cur = readSignatureState(fresh.originMeta) ?? state
    const s: SignatureState = { ...cur, status: 'CANCELADO', reason: why, updatedAt: new Date().toISOString() }
    await tx.financeProposal.update({ where: { id: p.id }, data: { originMeta: withSignatureState(fresh.originMeta, s) as Prisma.InputJsonValue } })
    await addTimeline(tx, { tenantId: p.tenantId, proposalId: p.id, type: 'FORMALIZATION', status: 'CANCELADO', source: 'API', actorId: actor.id, message: `Assinatura eletrônica cancelada (${state.providerName}). Motivo: ${why}` })
    return { s, formalization: fresh.formalizationStatus }
  })
  await createSafeAuditLog({ userId: actor.id, tenantId: p.tenantId, action: 'FI_ASSINATURA_CANCELADA', entity: 'FinanceProposal', entityId: p.id, userName: actor.name ?? null, userRole: actor.role, afterData: { provider: state.provider, envelopeId: state.envelopeId } })
  const target = formalizationTargetFor('CANCELADO', next.formalization)
  if (target) await advancePostApproval(p.id, 'formalization', { to: target.to, note: target.note }, actor).catch(() => undefined)
  return signatureViewOf(next.s, { withLinks: true })!
}
