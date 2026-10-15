// =============================================================================
// Assinatura eletrônica — estado do envelope na ficha (PURO, testável).
// Fica em FinanceProposal.originMeta.assinatura (JSON): sem coluna nova.
// Guarda só o necessário para a tela, o portal e o webhook — nada de token,
// PDF ou link temporário do arquivo assinado.
// =============================================================================

import type { Envelope, EnvelopeStatus, SignerInput, SignerStatus } from './types'

export interface SignatureSignerState {
  ref: string | null
  name: string
  role: string | null
  status: SignerStatus
  signUrl: string | null
  signedAt: string | null
}

export interface SignatureState {
  provider: string
  providerName: string
  environment: 'HOMOLOGACAO' | 'PRODUCAO'
  envelopeId: string
  status: EnvelopeStatus
  /** Documento da ficha (FinanceProposalDocument) que foi para assinatura. */
  documentId: string | null
  fileName: string
  signers: SignatureSignerState[]
  sentAt: string
  updatedAt: string
  reason: string | null
}

export const ENVELOPE_STATUS_LABEL: Record<EnvelopeStatus, string> = {
  ENVIADO: 'Aguardando assinatura', PARCIAL: 'Assinado em parte', ASSINADO: 'Assinado por todos',
  RECUSADO: 'Recusado pelo signatário', CANCELADO: 'Cancelado', EXPIRADO: 'Prazo encerrado',
}
export const SIGNER_STATUS_LABEL: Record<SignerStatus, string> = { PENDENTE: 'Não abriu', ABRIU: 'Abriu o link', ASSINOU: 'Assinou', RECUSOU: 'Recusou' }

const ENVELOPE_STATUSES = Object.keys(ENVELOPE_STATUS_LABEL) as EnvelopeStatus[]
const SIGNER_STATUSES = Object.keys(SIGNER_STATUS_LABEL) as SignerStatus[]
const OPEN: EnvelopeStatus[] = ['ENVIADO', 'PARCIAL']
export const isEnvelopeOpen = (s: EnvelopeStatus) => OPEN.includes(s)
export const isEnvelopeFinal = (s: EnvelopeStatus) => !OPEN.includes(s)

const str = (v: unknown) => (typeof v === 'string' ? v : null)
const meta = (m: unknown): Record<string, unknown> => (m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : {})

/** Lê (e valida) o estado guardado na ficha. */
export function readSignatureState(originMeta: unknown): SignatureState | null {
  const a = meta(originMeta).assinatura
  if (!a || typeof a !== 'object') return null
  const o = a as Record<string, unknown>
  const status = str(o.status) as EnvelopeStatus | null
  if (!str(o.provider) || !str(o.envelopeId) || !status || !ENVELOPE_STATUSES.includes(status)) return null
  const signers = Array.isArray(o.signers) ? (o.signers as Record<string, unknown>[]).map((s) => ({
    ref: str(s.ref), name: str(s.name) ?? '', role: str(s.role),
    status: SIGNER_STATUSES.includes(s.status as SignerStatus) ? (s.status as SignerStatus) : 'PENDENTE',
    signUrl: str(s.signUrl) && /^https:\/\//.test(String(s.signUrl)) ? String(s.signUrl) : null,
    signedAt: str(s.signedAt),
  })) : []
  return {
    provider: String(o.provider), providerName: str(o.providerName) ?? String(o.provider),
    environment: o.environment === 'PRODUCAO' ? 'PRODUCAO' : 'HOMOLOGACAO',
    envelopeId: String(o.envelopeId), status, documentId: str(o.documentId), fileName: str(o.fileName) ?? 'contrato.pdf',
    signers, sentAt: str(o.sentAt) ?? '', updatedAt: str(o.updatedAt) ?? '', reason: str(o.reason),
  }
}

/** Novo originMeta com o estado (preserva o resto: origem, UTM, formalização do banco…). */
export function withSignatureState(originMeta: unknown, state: SignatureState): Record<string, unknown> {
  return { ...meta(originMeta), assinatura: { ...state } }
}

/** Estado inicial a partir do envelope recém-criado. */
export function initialSignatureState(
  env: Envelope,
  info: { provider: string; providerName: string; environment: 'HOMOLOGACAO' | 'PRODUCAO'; documentId: string | null; fileName: string; signers: SignerInput[] },
  now = new Date(),
): SignatureState {
  const at = now.toISOString()
  return {
    provider: info.provider, providerName: info.providerName, environment: info.environment, envelopeId: env.envelopeId,
    status: env.status, documentId: info.documentId, fileName: info.fileName,
    signers: info.signers.map((s, i) => {
      const got = env.signers.find((x) => x.ref === s.ref) ?? env.signers[i]
      return { ref: s.ref, name: s.name, role: s.role ?? null, status: got?.status ?? 'PENDENTE', signUrl: got?.signUrl ?? null, signedAt: got?.signedAt ?? null }
    }),
    sentAt: at, updatedAt: at, reason: env.reason,
  }
}

/**
 * Junta a situação nova do provedor ao estado guardado. Situação final não
 * volta a "aberta" (evento atrasado não reabre envelope) e o link guardado é
 * mantido quando a consulta não o devolve.
 */
export function mergeEnvelope(state: SignatureState, env: Envelope, now = new Date()): { state: SignatureState; changed: boolean } {
  const status: EnvelopeStatus = isEnvelopeFinal(state.status) && isEnvelopeOpen(env.status) ? state.status : env.status
  const signers = state.signers.map((s, i) => {
    const got = env.signers.find((x) => s.ref && x.ref === s.ref) ?? (env.signers.length === state.signers.length ? env.signers[i] : undefined)
    if (!got) return s
    return { ...s, status: got.status, signUrl: got.signUrl ?? s.signUrl, signedAt: got.signedAt ?? s.signedAt }
  })
  const changed = status !== state.status || signers.some((s, i) => s.status !== state.signers[i].status)
  return { state: { ...state, status, signers, reason: env.reason ?? state.reason, updatedAt: changed ? now.toISOString() : state.updatedAt }, changed }
}

/** Link que vai para o portal do cliente: o do comprador, enquanto ele não assinou. */
export function customerSignUrl(state: SignatureState | null): string | null {
  if (!state || !isEnvelopeOpen(state.status)) return null
  const s = state.signers.find((x) => x.ref === 'cliente') ?? state.signers[0]
  return s && s.status !== 'ASSINOU' && s.status !== 'RECUSOU' ? s.signUrl : null
}

/**
 * Para onde a formalização vai com a situação do envelope (respeitando a
 * máquina de estados da ficha). null = não mexe.
 */
export function formalizationTargetFor(status: EnvelopeStatus, current: string): { to: string; note: string } | null {
  if (status === 'ASSINADO') {
    return ['EM_ANDAMENTO', 'AGUARDANDO_ASSINATURA', 'COM_PENDENCIA'].includes(current) ? { to: 'ASSINADA', note: 'Contrato assinado eletronicamente por todos.' } : null
  }
  if (status === 'RECUSADO' || status === 'EXPIRADO') {
    return current === 'AGUARDANDO_ASSINATURA' ? { to: 'COM_PENDENCIA', note: status === 'RECUSADO' ? 'O cliente recusou a assinatura eletrônica.' : 'O prazo da assinatura eletrônica acabou.' } : null
  }
  if (status === 'CANCELADO') {
    return current === 'AGUARDANDO_ASSINATURA' ? { to: 'EM_ANDAMENTO', note: 'Assinatura eletrônica cancelada.' } : null
  }
  return null
}

export interface SignerSource {
  personType?: string | null
  nomeCompleto?: string | null
  razaoSocial?: string | null
  representanteNome?: string | null
  representanteCpf?: string | null
  cpf?: string | null
  email?: string | null
  celular?: string | null
}

/** Signatários da ficha: comprador (e o co-comprador, quando houver). PJ assina pelo representante. */
export function signersFromProposal(main: SignerSource, co: SignerSource | null): { signers: SignerInput[]; problems: string[] } {
  const problems: string[] = []
  const one = (p: SignerSource, ref: string, roleLabel: string): SignerInput | null => {
    const pj = p.personType === 'PJ'
    const name = (pj ? p.representanteNome : p.nomeCompleto)?.trim() ?? ''
    const who = ref === 'cliente' ? 'do cliente' : 'do co-comprador'
    const before = problems.length
    if (name.split(/\s+/).filter(Boolean).length < 2) problems.push(pj ? `Informe o nome completo do representante ${who}.` : `Informe o nome completo ${who}.`)
    if (!p.email?.trim() && !(p.celular ?? '').replace(/\D/g, '')) problems.push(`Informe e-mail ou celular ${who} para a assinatura.`)
    if (problems.length > before) return null
    return {
      ref, name, email: p.email?.trim() || null, phone: (p.celular ?? '').replace(/\D/g, '') || null,
      cpf: ((pj ? p.representanteCpf : p.cpf) ?? '').replace(/\D/g, '') || null,
      role: pj ? `${roleLabel} (representante de ${p.razaoSocial ?? 'empresa'})` : roleLabel,
    }
  }
  const signers: SignerInput[] = []
  const a = one(main, 'cliente', 'Comprador')
  if (a) signers.push(a)
  if (co) { const b = one(co, 'cocomprador', 'Co-comprador'); if (b) signers.push(b) }
  return { signers, problems }
}
