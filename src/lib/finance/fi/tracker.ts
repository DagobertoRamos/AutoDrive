// =============================================================================
// F&I — acompanhamento em 5 etapas: mudar etapa (arrastar na ficha) e avisar
// o cliente por e-mail, pelo e-mail que a loja configurou na Central de
// Comunicação (EmailConfig da loja → global; finalidade TRANSACTIONAL).
// O e-mail leva um link seguro do portal (/minha-ficha); o link anterior do
// cliente continua valendo. Nunca lança por causa de e-mail.
// =============================================================================

import { randomBytes } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendMail } from '@/lib/mailer'
import { loadSiteConfig } from '@/lib/site/config'
import { whatsappLink } from '@/lib/site/config-core'
import { addTimeline } from './events'
import { FiError, hashPortalToken, type Actor } from './orchestrator'
import {
  autoStage, buildTrackerEmail, effectiveStage, EMAIL_RE, isClosed, readTracker, refusedIndex, stageIndex,
  TRACKER_LABEL, TRACKER_REFUSED_TEXT, TRACKER_STAGES, type TrackerHistoryItem, type TrackerStage, type TrackerState,
} from './tracker-core'

type ProposalRow = {
  id: string; tenantId: string | null; code: string | null; vehicle: string | null; status: string
  formalizationStatus: string; fundingStatus: string; selectedSubmissionId: string | null
  originMeta: Prisma.JsonValue; portalTokenHash: string | null; portalTokenExpiresAt: Date | null; updatedAt: Date
  proponent: { email: string | null; nomeCompleto: string; razaoSocial: string | null; personType: string }
}

const SELECT = {
  id: true, tenantId: true, code: true, vehicle: true, status: true, formalizationStatus: true, fundingStatus: true,
  selectedSubmissionId: true, originMeta: true, portalTokenHash: true, portalTokenExpiresAt: true, updatedAt: true,
  proponent: { select: { email: true, nomeCompleto: true, razaoSocial: true, personType: true } },
} as const

const metaOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {}) as Record<string, unknown>
const json = (v: unknown) => v as Prisma.InputJsonValue

export interface TrackerView {
  stage: TrackerStage
  auto: TrackerStage
  manual: boolean
  closed: boolean
  customerEmail: string | null
  notified: TrackerStage | null
  /** Ficha recusada: a linha mostra "Recusada" em `refusedIndex`. */
  refused: boolean
  refusedIndex: number | null
  /** Quando o cliente foi perguntado por outra pessoa para financiar (null = ainda não). */
  refusedNotifiedAt: string | null
  history: TrackerHistoryItem[]
}

export function trackerViewOf(p: Pick<ProposalRow, 'status' | 'formalizationStatus' | 'fundingStatus' | 'selectedSubmissionId' | 'originMeta'> & { proponent: { email: string | null } }): TrackerView {
  const t = readTracker(p.originMeta)
  const auto = autoStage(p)
  const closed = isClosed(p.status)
  // Ficha encerrada (recusada, cancelada, vencida) mostra só a situação real dela:
  // uma etapa marcada à mão antes não pode dizer "aprovado" numa ficha recusada.
  const stage = closed ? auto : effectiveStage(auto, t)
  const email = p.proponent.email?.trim() ?? ''
  const refused = p.status === 'RECUSADA'
  return {
    stage, auto, manual: stage !== auto, closed, customerEmail: EMAIL_RE.test(email) ? email : null, notified: t.notified,
    refused, refusedIndex: refused ? refusedIndex(stage) : null, refusedNotifiedAt: t.refusedAt, history: t.history.slice(-15).reverse(),
  }
}

/** Novo link seguro do portal para o e-mail, mantendo o link que o cliente já tem. */
function newPortalLink(p: ProposalRow, meta: Record<string, unknown>): { token: string; data: Prisma.FinanceProposalUpdateInput } {
  const token = randomBytes(24).toString('base64url')
  const prev = Array.isArray(meta.portalTokenHashes) ? (meta.portalTokenHashes as string[]) : []
  const stillValid = p.portalTokenHash && p.portalTokenExpiresAt && p.portalTokenExpiresAt > new Date()
  if (stillValid && !prev.includes(p.portalTokenHash!)) meta.portalTokenHashes = [...prev, p.portalTokenHash!].slice(-5)
  const in30 = new Date(Date.now() + 30 * 86_400_000)
  const expiresAt = p.portalTokenExpiresAt && p.portalTokenExpiresAt > in30 ? p.portalTokenExpiresAt : in30
  return { token, data: { portalTokenHash: hashPortalToken(token), portalTokenExpiresAt: expiresAt } }
}

function appOrigin(): string {
  return (process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://www.appautodrive.com.br').replace(/\/+$/, '')
}

async function storeBranding(tenantId: string, whatsappText?: string) {
  const [tenant, site] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    loadSiteConfig(tenantId).catch(() => null),
  ])
  return {
    storeName: site?.identity.name || tenant?.name || 'Loja', brandColor: site?.identity.primaryColor || '#0f766e',
    whatsappUrl: site ? whatsappLink(site, whatsappText) || null : null,
  }
}

async function deliver(tenantId: string, to: string, mail: { subject: string; html: string; text: string }): Promise<{ ok: boolean; error?: string }> {
  const r = await sendMail({ to, subject: mail.subject, html: mail.html, text: mail.text }, { tenantId, purpose: 'TRANSACTIONAL' })
  return r.success ? { ok: true } : { ok: false, error: r.errorMessage ?? 'Falha no envio.' }
}

async function sendStageEmail(p: ProposalRow, stage: TrackerStage, portalToken: string | null, refused = false): Promise<{ ok: boolean; error?: string }> {
  const to = p.proponent.email?.trim() ?? ''
  if (!EMAIL_RE.test(to)) return { ok: false, error: 'O cliente não tem e-mail válido na ficha.' }
  if (!p.tenantId) return { ok: false, error: 'Ficha sem loja.' }
  try {
    const name = (p.proponent.personType === 'PJ' ? p.proponent.razaoSocial : p.proponent.nomeCompleto) ?? ''
    const mail = buildTrackerEmail({
      ...(await storeBranding(p.tenantId, refused ? `${TRACKER_REFUSED_TEXT.whatsapp}${p.code ? ` (ficha ${p.code})` : ''}` : undefined)),
      firstName: name.trim().split(/\s+/)[0] ?? '', code: p.code, vehicle: p.vehicle, stage, refused,
      portalUrl: portalToken ? `${appOrigin()}/minha-ficha/${portalToken}` : null,
    })
    return await deliver(p.tenantId, to, mail)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Exemplo do aviso (tela de configurações): mesmo visual, dados fictícios, para quem está testando. */
export async function sendTrackerSample(tenantId: string, to: string, firstName: string): Promise<{ ok: boolean; error?: string }> {
  if (!EMAIL_RE.test(to)) return { ok: false, error: 'Seu usuário não tem e-mail válido.' }
  try {
    const mail = buildTrackerEmail({ ...(await storeBranding(tenantId)), firstName, code: 'FI-EXEMPLO', vehicle: 'Veículo de exemplo', stage: 'APROVACAO', portalUrl: null })
    return await deliver(tenantId, to, { ...mail, subject: `[Exemplo] ${mail.subject}` })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Equipe muda a etapa (arrastando). Opcional: avisa o cliente por e-mail. */
export async function moveTrackerStage(proposalId: string, stage: TrackerStage, actor: Actor, notify: boolean): Promise<TrackerView & { email: { sent: boolean; error?: string } | null }> {
  const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, select: SELECT }) as ProposalRow
  if (p.status === 'CANCELADA') throw new FiError('Ficha cancelada: o acompanhamento não muda mais.', 409)
  const t = readTracker(p.originMeta)
  const auto = autoStage(p)
  const before = effectiveStage(auto, t)
  if (before === stage && !notify) return { ...trackerViewOf(p), email: null }

  const meta = metaOf(p.originMeta)
  let portal: ReturnType<typeof newPortalLink> | null = null
  let email: { sent: boolean; error?: string } | null = null
  if (notify) {
    portal = newPortalLink(p, meta)
    const r = await sendStageEmail(p, stage, portal.token)
    email = { sent: r.ok, ...(r.error ? { error: r.error } : {}) }
    if (!r.ok) portal = null // link novo só vale se o e-mail saiu
  }
  const item: TrackerHistoryItem = { stage, at: new Date().toISOString(), by: actor.name ?? null, manual: true, emailed: notify ? !!email?.sent : null, ...(email?.error ? { emailError: email.error.slice(0, 160) } : {}) }
  const next: TrackerState = {
    manual: stage === auto ? null : stage, autoAt: stage === auto ? null : auto,
    // A equipe decidiu avisar ou não nesta etapa: o automático não reenvia por ela.
    notified: stage,
    refusedAt: t.refusedAt,
    history: [...t.history, item].slice(-30),
  }
  meta.acompanhamento = next
  await prisma.financeProposal.update({ where: { id: proposalId }, data: { originMeta: json(meta), ...(portal?.data ?? {}) } })
  await addTimeline(prisma, {
    tenantId: p.tenantId, proposalId, type: 'NOTE', source: 'MANUAL', actorId: actor.id,
    message: `Acompanhamento: ${TRACKER_LABEL[before]} → ${TRACKER_LABEL[stage]}${notify ? (email?.sent ? ' · cliente avisado por e-mail' : ` · e-mail não enviado (${email?.error ?? 'erro'})`) : ''}.`,
  }).catch(() => {})
  return { ...trackerViewOf({ ...p, originMeta: meta as Prisma.JsonValue }), email }
}

/**
 * A equipe acabou de dar o status real da ficha (Atualizar status): a etapa
 * marcada à mão antes deixa de valer e o acompanhamento segue esse status.
 */
export async function clearTrackerManual(proposalId: string): Promise<void> {
  const p = await prisma.financeProposal.findUnique({ where: { id: proposalId }, select: { originMeta: true } })
  if (!p) return
  const t = readTracker(p.originMeta)
  if (!t.manual) return
  const meta = metaOf(p.originMeta)
  meta.acompanhamento = { ...t, manual: null, autoAt: null }
  await prisma.financeProposal.update({ where: { id: proposalId }, data: { originMeta: json(meta) } }).catch(() => {})
}

/**
 * Aviso automático: quando a etapa que vale AVANÇA sem a equipe mexer (banco
 * aprovou, contrato saiu…), manda o e-mail uma vez. A primeira leitura de uma
 * ficha antiga só marca a etapa atual, sem e-mail (não dispara em massa).
 */
export async function notifyTrackerIfAdvanced(
  proposalId: string,
  /** Situação antes da mudança que acabou de acontecer (base quando a ficha ainda não tem marca). */
  prev?: { status?: string; formalizationStatus?: string; fundingStatus?: string } | null,
): Promise<'SENT' | 'BASELINE' | 'NONE' | 'FAILED'> {
  const p = await prisma.financeProposal.findUnique({ where: { id: proposalId }, select: SELECT }) as ProposalRow | null
  if (!p) return 'NONE'
  // Acabou de ser RECUSADA (todos os bancos recusaram): pergunta ao cliente se
  // tem outra pessoa para financiar. Só na mudança real (prev), nunca em massa.
  if (p.status === 'RECUSADA') {
    if (!prev?.status || prev.status === 'RECUSADA') return 'NONE'
    const t = readTracker(p.originMeta)
    if (t.refusedAt && Date.now() - Date.parse(t.refusedAt) < 86_400_000) return 'NONE'
    if (!(await autoEmailEnabled(p.tenantId))) return 'NONE'
    if (!EMAIL_RE.test(p.proponent.email?.trim() ?? '')) return 'NONE'
    const r = await sendRefusedEmail(p, null)
    return r.ok ? 'SENT' : r.skipped ? 'NONE' : 'FAILED'
  }
  if (isClosed(p.status)) return 'NONE'
  const read = readTracker(p.originMeta)
  const stage = effectiveStage(autoStage(p), read)
  const meta = metaOf(p.originMeta)
  // Sem marca ainda, mas sabemos de onde veio: a etapa anterior vira a base.
  const t: TrackerState = !read.notified && prev
    ? { ...read, notified: effectiveStage(autoStage({ ...p, ...prev }), read) }
    : read
  if (!t.notified) {
    meta.acompanhamento = { ...t, notified: stage }
    await prisma.financeProposal.update({ where: { id: p.id }, data: { originMeta: json(meta) } }).catch(() => {})
    return 'BASELINE'
  }
  if (stageIndex(stage) <= stageIndex(t.notified)) return 'NONE'
  if (!(await autoEmailEnabled(p.tenantId))) return 'NONE'
  if (!EMAIL_RE.test(p.proponent.email?.trim() ?? '')) {
    meta.acompanhamento = { ...t, notified: stage }
    await prisma.financeProposal.update({ where: { id: p.id }, data: { originMeta: json(meta) } }).catch(() => {})
    return 'NONE'
  }
  // Marca antes de enviar: duas leituras simultâneas não mandam dois e-mails.
  const claimed = await prisma.financeProposal.updateMany({
    where: { id: p.id, updatedAt: p.updatedAt },
    data: { originMeta: json({ ...meta, acompanhamento: { ...t, notified: stage } }) },
  })
  if (!claimed.count) return 'NONE'
  const portal = newPortalLink(p, meta)
  const r = await sendStageEmail(p, stage, portal.token)
  const item: TrackerHistoryItem = { stage, at: new Date().toISOString(), by: null, manual: false, emailed: r.ok, ...(r.error ? { emailError: r.error.slice(0, 160) } : {}) }
  meta.acompanhamento = { ...t, notified: stage, history: [...t.history, item].slice(-30) }
  await prisma.financeProposal.update({ where: { id: p.id }, data: { originMeta: json(meta), ...(r.ok ? portal.data : {}) } }).catch(() => {})
  await addTimeline(prisma, {
    tenantId: p.tenantId, proposalId: p.id, type: 'NOTE', source: 'SISTEMA',
    message: r.ok ? `Cliente avisado por e-mail: ${TRACKER_LABEL[stage]}.` : `Aviso por e-mail (${TRACKER_LABEL[stage]}) não enviado: ${r.error ?? 'erro'}.`,
  }).catch(() => {})
  return r.ok ? 'SENT' : 'FAILED'
}

/**
 * E-mail de ficha recusada: linha com "Recusada" e a pergunta se o cliente tem
 * outra pessoa para financiar (link do portal abre o formulário de indicação).
 * Marca antes de enviar: duas leituras simultâneas não mandam dois e-mails.
 */
async function sendRefusedEmail(p: ProposalRow, actor: Actor | null): Promise<{ ok: boolean; error?: string; skipped?: boolean }> {
  const meta = metaOf(p.originMeta)
  const t = readTracker(p.originMeta)
  const at = new Date().toISOString()
  const claimed = await prisma.financeProposal.updateMany({
    where: { id: p.id, updatedAt: p.updatedAt },
    data: { originMeta: json({ ...meta, acompanhamento: { ...t, refusedAt: at } }) },
  })
  if (!claimed.count) return { ok: false, skipped: true, error: 'A ficha acabou de mudar. Tente de novo.' }
  const stage = autoStage(p)
  const portal = newPortalLink(p, meta)
  const r = await sendStageEmail(p, stage, portal.token, true)
  const item: TrackerHistoryItem = { stage, at, by: actor?.name ?? null, manual: !!actor, emailed: r.ok, refused: true, ...(r.error ? { emailError: r.error.slice(0, 160) } : {}) }
  // Se o e-mail não saiu, a marca volta: a equipe pode mandar de novo pela ficha.
  meta.acompanhamento = { ...t, refusedAt: r.ok ? at : t.refusedAt, history: [...t.history, item].slice(-30) }
  await prisma.financeProposal.update({ where: { id: p.id }, data: { originMeta: json(meta), ...(r.ok ? portal.data : {}) } }).catch(() => {})
  await addTimeline(prisma, {
    tenantId: p.tenantId, proposalId: p.id, type: 'NOTE', source: actor ? 'MANUAL' : 'SISTEMA', actorId: actor?.id ?? null,
    message: r.ok
      ? 'Ficha recusada: cliente avisado por e-mail e perguntado se tem outra pessoa que possa financiar.'
      : `Aviso de ficha recusada por e-mail não enviado: ${r.error ?? 'erro'}.`,
  }).catch(() => {})
  return r
}

/** Equipe pede pela ficha: manda (de novo) ao cliente o aviso de recusa com a pergunta por outra pessoa. */
export async function sendRefusedNotice(proposalId: string, actor: Actor): Promise<TrackerView & { email: { sent: boolean; error?: string } }> {
  const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, select: SELECT }) as ProposalRow
  if (p.status !== 'RECUSADA') throw new FiError('Só dá para mandar este aviso com a ficha recusada.', 409)
  if (!EMAIL_RE.test(p.proponent.email?.trim() ?? '')) throw new FiError('O cliente não tem e-mail na ficha — cadastre na aba Cadastro.', 422)
  const r = await sendRefusedEmail(p, actor)
  const fresh = await prisma.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, select: SELECT }) as ProposalRow
  return { ...trackerViewOf(fresh), email: { sent: r.ok, ...(r.error ? { error: r.error } : {}) } }
}

// Liga/desliga do aviso automático por loja (padrão: ligado) — Configurações › F&I › Avisos ao cliente.
const SETTING_KEY = 'acompanhamento'
export async function autoEmailEnabled(tenantId: string | null): Promise<boolean> {
  if (!tenantId) return false
  const row = await prisma.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: SETTING_KEY } } }).catch(() => null)
  const v = row?.value as { autoEmail?: boolean } | null | undefined
  return v?.autoEmail !== false
}

/** Rotina: fichas mexidas nos últimos 2 dias que avançaram de etapa. */
export async function runTrackerNotices(now = new Date()): Promise<number> {
  const rows = await prisma.financeProposal.findMany({
    where: { updatedAt: { gte: new Date(now.getTime() - 2 * 86_400_000) }, status: { notIn: ['CANCELADA', 'RECUSADA', 'EXPIRADA', 'SIMULACAO', 'PREENCHENDO'] } },
    select: { id: true }, take: 300, orderBy: { updatedAt: 'desc' },
  })
  let sent = 0
  for (const r of rows) {
    try { if ((await notifyTrackerIfAdvanced(r.id)) === 'SENT') sent++ } catch (e) { console.error('[fi/tracker]', r.id, e instanceof Error ? e.message : e) }
  }
  return sent
}

export { TRACKER_STAGES }
