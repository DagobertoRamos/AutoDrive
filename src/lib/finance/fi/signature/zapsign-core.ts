// =============================================================================
// ZapSign — montadores e tradutores PUROS (sem rede), testáveis isoladamente.
// Fonte: docs.zapsign.com.br (API v1), lida em 15/10/2026:
//   • Criar documento: POST /api/v1/docs/ (base64_pdf + signers[]); a resposta
//     traz o token do documento e o sign_url de cada signatário.
//   • Detalhar: GET /api/v1/docs/{token}/ — documento pending|signed (recusado
//     aparece como refused/recusado/rejected); signatário new|link-opened|signed.
//   • Webhook: JSON com event_type (doc_signed, doc_refused, doc_deleted,
//     doc_expired, …). A ZapSign não assina o corpo: a autenticação é um
//     cabeçalho próprio cadastrado no webhook da conta.
// =============================================================================

import { createHash } from 'node:crypto'
import type { Envelope, EnvelopeInput, EnvelopeSigner, EnvelopeStatus, SignatureWebhookEvent, SignerStatus } from './types'

export const ZAPSIGN_SANDBOX_URL = 'https://sandbox.api.zapsign.com.br'
export const ZAPSIGN_PRODUCTION_URL = 'https://api.zapsign.com.br'

/** Modos de autenticação documentados (sem custo extra, exceto WhatsApp). */
export const ZAPSIGN_AUTH_MODES = ['assinaturaTela', 'tokenEmail', 'assinaturaTela-tokenEmail', 'tokenSms', 'assinaturaTela-tokenSms', 'tokenWhatsapp', 'assinaturaTela-tokenWhatsapp'] as const

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
const str = (v: unknown) => (typeof v === 'string' ? v : null)
const https = (v: unknown) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : null)

/** Celular brasileiro → { country, number } no formato da ZapSign (DDD + número). */
export function zapsignPhone(phone: string | null | undefined): { phone_country: string; phone_number: string } | null {
  let d = digits(phone)
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2)
  return d.length === 10 || d.length === 11 ? { phone_country: '55', phone_number: d } : null
}

/** Autenticação padrão: assinatura na tela + código pelo canal que o cliente tem. */
export function defaultAuthMode(signer: { email?: string | null; phone?: string | null }, override?: string | null): string {
  if (override && (ZAPSIGN_AUTH_MODES as readonly string[]).includes(override)) return override
  if (signer.email?.trim()) return 'assinaturaTela-tokenEmail'
  if (zapsignPhone(signer.phone)) return 'assinaturaTela-tokenSms'
  return 'assinaturaTela'
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

/** Corpo do POST /api/v1/docs/. */
export function buildZapsignCreateBody(input: EnvelopeInput, opts: { authMode?: string | null } = {}) {
  const base64 = input.document.base64.replace(/^data:[^,]*,/, '')
  return {
    name: input.name.slice(0, 255),
    base64_pdf: base64,
    external_id: input.externalId,
    lang: 'pt-br',
    disable_signer_emails: !input.notify.email,
    ...(input.brandName ? { brand_name: input.brandName.slice(0, 100) } : {}),
    ...(input.deadline ? { date_limit_to_sign: ymd(input.deadline) } : {}),
    signers: input.signers.map((s) => {
      const phone = zapsignPhone(s.phone)
      const email = s.email?.trim() || null
      return {
        name: s.name.trim(),
        ...(email ? { email } : {}),
        ...(phone ?? {}),
        auth_mode: defaultAuthMode(s, opts.authMode),
        send_automatic_email: !!(input.notify.email && email),
        send_automatic_whatsapp: !!(input.notify.whatsapp && phone),
        lock_name: true,
        ...(email ? { lock_email: true } : {}),
        ...(phone ? { lock_phone: true } : {}),
        external_id: s.ref,
        ...(s.role ? { qualification: s.role.slice(0, 60) } : {}),
      }
    }),
  }
}

export function zapsignSignerStatus(raw: unknown): SignerStatus {
  const s = String(raw ?? '').toLowerCase()
  if (s === 'signed' || s === 'assinou') return 'ASSINOU'
  if (s === 'link-opened' || s === 'abriu' || s === 'abriu-link') return 'ABRIU'
  if (s === 'recusou' || s === 'refused') return 'RECUSOU'
  return 'PENDENTE'
}

/** Situação do documento (ZapSign) → situação do envelope (AutoDrive). */
export function zapsignEnvelopeStatus(doc: Record<string, unknown>, signers: { status: SignerStatus }[]): EnvelopeStatus {
  const s = String(doc.status ?? '').toLowerCase()
  if (s === 'signed') return 'ASSINADO'
  if (['refused', 'recusado', 'rejected', 'recusou'].includes(s)) return 'RECUSADO'
  if (doc.deleted === true) return 'CANCELADO'
  if (signers.some((x) => x.status === 'RECUSOU')) return 'RECUSADO'
  if (signers.some((x) => x.status === 'ASSINOU')) return 'PARCIAL'
  return 'ENVIADO'
}

/** Resposta de criar/detalhar → Envelope. */
export function parseZapsignDoc(body: unknown): Envelope | null {
  if (!body || typeof body !== 'object') return null
  const doc = body as Record<string, unknown>
  const token = str(doc.token)
  if (!token) return null
  const rawSigners = Array.isArray(doc.signers) ? (doc.signers as Record<string, unknown>[]) : []
  const signers: EnvelopeSigner[] = rawSigners.map((s) => ({
    ref: str(s.external_id) || null,
    name: str(s.name) ?? '',
    providerId: str(s.token) ?? '',
    status: zapsignSignerStatus(s.status),
    signUrl: https(s.sign_url),
    signedAt: str(s.signed_at),
  }))
  return {
    envelopeId: token,
    status: zapsignEnvelopeStatus(doc, signers),
    signers,
    signedFileUrl: https(doc.signed_file),
    reason: str(doc.rejected_reason),
  }
}

/** Mensagem de erro da ZapSign para o usuário (sem dados do cliente). */
export function zapsignErrorMessage(body: unknown): string | null {
  if (typeof body === 'string') return body.trim().slice(0, 240) || null
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  for (const k of ['message', 'detail', 'error', 'msg']) if (typeof b[k] === 'string' && (b[k] as string).trim()) return (b[k] as string).slice(0, 240)
  // Erros de validação por campo: { campo: ["mensagem"] }
  const parts: string[] = []
  for (const [k, v] of Object.entries(b)) {
    if (Array.isArray(v) && typeof v[0] === 'string') parts.push(`${k}: ${v[0]}`)
    if (parts.length >= 3) break
  }
  return parts.length ? parts.join(' · ').slice(0, 240) : null
}

const WEBHOOK_STATUS: Record<string, (doc: Record<string, unknown>) => EnvelopeStatus | null> = {
  doc_signed: (doc) => (String(doc.status ?? '').toLowerCase() === 'signed' ? 'ASSINADO' : 'PARCIAL'),
  doc_refused: () => 'RECUSADO',
  doc_deleted: () => 'CANCELADO',
  doc_expired: () => 'EXPIRADO',
}

/** Webhook da ZapSign → eventos. Sem id de evento no payload: usa o hash do corpo bruto. */
export function parseZapsignWebhook(payload: unknown, rawBody: string): SignatureWebhookEvent[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return []
  const doc = payload as Record<string, unknown>
  const token = str(doc.token)
  if (!token) return []
  // O exemplo oficial de doc_expired vem sem event_type.
  const type = str(doc.event_type) ?? 'doc_expired'
  const external = str(doc.external_id)
  return [{
    eventId: `sha256:${createHash('sha256').update(rawBody).digest('hex')}`,
    envelopeId: token,
    externalId: external && external !== 'None' ? external : null,
    type,
    status: WEBHOOK_STATUS[type]?.(doc) ?? null,
  }]
}
