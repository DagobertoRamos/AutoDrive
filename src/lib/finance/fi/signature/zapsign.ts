// =============================================================================
// Conector ZapSign (API v1) — conta DA LOJA (token estático da conta).
//   Auth: Authorization: Bearer <api_token>  (docs: Autenticação › Token estático)
//   Hosts: sandbox.api.zapsign.com.br (homologação) / api.zapsign.com.br.
// Nada aqui é logado: token, PDF e dados do signatário ficam só em memória.
// =============================================================================

import { timingSafeEqual } from 'node:crypto'
import { SIGNATURE_WEBHOOK_HEADER, SignatureError, type Envelope, type EnvelopeInput, type SignatureContext, type SignatureProvider } from './types'
import {
  buildZapsignCreateBody, parseZapsignDoc, parseZapsignWebhook, zapsignErrorMessage, ZAPSIGN_PRODUCTION_URL, ZAPSIGN_SANDBOX_URL,
} from './zapsign-core'

const TIMEOUT_MS = 25_000
// O cancelamento exige User-Agent (docs: Cancel document); mandamos em todas.
const USER_AGENT = 'AutoDrive-FI/1.0'

type FetchLike = (url: string, init: RequestInit) => Promise<Response>
let fetchImpl: FetchLike = (url, init) => fetch(url, init)
/** Só para testes: troca o transporte. */
export function __setZapsignFetchForTests(f: FetchLike | null) { fetchImpl = f ?? ((url, init) => fetch(url, init)) }

export function zapsignBaseUrl(ctx: SignatureContext): string {
  return ctx.environment === 'PRODUCAO' ? ZAPSIGN_PRODUCTION_URL : ZAPSIGN_SANDBOX_URL
}

interface HttpResult { status: number; body: unknown }

async function call(ctx: SignatureContext, method: 'GET' | 'POST', path: string, body: unknown, creates: boolean): Promise<HttpResult> {
  const token = ctx.credentials.apiToken?.trim()
  if (!token) throw new SignatureError('Falta o token da API da ZapSign na credencial da loja.', 'CREDENCIAL')
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetchImpl(`${zapsignBaseUrl(ctx)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': USER_AGENT, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: ac.signal, cache: 'no-store',
    })
  } catch (e) {
    const timeout = ac.signal.aborted || (e instanceof Error && e.name === 'AbortError')
    throw new SignatureError(timeout ? 'A ZapSign não respondeu a tempo.' : 'Não foi possível falar com a ZapSign agora.', timeout ? 'TEMPO_ESGOTADO' : 'INDISPONIVEL', creates ? 'TALVEZ' : 'NAO')
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text().catch(() => '')
  let parsed: unknown = text
  try { parsed = text ? JSON.parse(text) : null } catch { /* texto puro */ }
  if (res.status >= 200 && res.status < 300) return { status: res.status, body: parsed }
  const msg = zapsignErrorMessage(parsed)
  if (res.status === 401 || res.status === 403) {
    // 403 também é "documento já assinado/cancelado" no cancelamento (códigos documentados).
    if (msg && /already|not_allowed|refuse/i.test(msg)) throw new SignatureError(`A ZapSign recusou: ${msg}`, 'DADOS_INVALIDOS')
    throw new SignatureError('A ZapSign recusou o token da loja. Confira o token e o ambiente (homologação usa o token do sandbox).', 'NAO_AUTORIZADO')
  }
  if (res.status === 404) throw new SignatureError('Documento não encontrado na ZapSign.', 'NAO_ENCONTRADO')
  if (res.status === 429) throw new SignatureError('Limite de chamadas da ZapSign atingido. Tente em 1 minuto.', 'LIMITE')
  if (res.status >= 500) throw new SignatureError('A ZapSign está instável agora. Tente de novo em instantes.', 'INDISPONIVEL', creates ? 'TALVEZ' : 'NAO')
  throw new SignatureError(msg ? `A ZapSign recusou: ${msg}` : 'A ZapSign recusou os dados enviados.', 'DADOS_INVALIDOS')
}

function envelopeOrThrow(body: unknown): Envelope {
  const env = parseZapsignDoc(body)
  if (!env) throw new SignatureError('Resposta da ZapSign sem o documento.', 'RESPOSTA_INVALIDA', 'TALVEZ')
  return env
}

export class ZapsignProvider implements SignatureProvider {
  readonly key = 'zapsign'
  readonly name = 'ZapSign'
  readonly capabilities = { signerLinks: true, cancel: true, registerWebhook: true }
  readonly requiredCredentials = ['apiToken']

  async createEnvelope(input: EnvelopeInput, ctx: SignatureContext): Promise<Envelope> {
    const r = await call(ctx, 'POST', '/api/v1/docs/', buildZapsignCreateBody(input, { authMode: ctx.credentials.authMode }), true)
    return envelopeOrThrow(r.body)
  }

  async getEnvelope(envelopeId: string, ctx: SignatureContext): Promise<Envelope> {
    const r = await call(ctx, 'GET', `/api/v1/docs/${encodeURIComponent(envelopeId)}/`, undefined, false)
    return envelopeOrThrow(r.body)
  }

  async cancelEnvelope(envelopeId: string, reason: string, ctx: SignatureContext): Promise<void> {
    await call(ctx, 'POST', '/api/v1/refuse/', { doc_token: envelopeId, rejected_reason: reason.slice(0, 300) || 'Cancelado pela loja.', notify_signer: true }, false)
  }

  async testConnection(ctx: SignatureContext): Promise<void> {
    await call(ctx, 'GET', '/api/v1/docs/?page=1', undefined, false)
  }

  async registerWebhook(url: string, auth: { header: string; value: string }, ctx: SignatureContext): Promise<string> {
    // "" = todos os eventos de documento (criado, assinado, recusado, excluído).
    const r = await call(ctx, 'POST', '/api/v1/user/company/webhook/', { url, type: '' }, true)
    const id = (r.body as Record<string, unknown> | null)?.id
    if (id === undefined || id === null || id === '') throw new SignatureError('A ZapSign não devolveu o id do webhook.', 'RESPOSTA_INVALIDA', 'TALVEZ')
    await call(ctx, 'POST', '/api/v1/user/company/webhook/header/', { id, headers: [{ name: auth.header, value: auth.value }] }, true)
    return String(id)
  }

  verifyWebhook(_raw: string, headers: Record<string, string>, tenantKey: string): boolean {
    const got = headers[SIGNATURE_WEBHOOK_HEADER] ?? ''
    if (!got || !tenantKey) return false
    const a = Buffer.from(got, 'utf8'); const b = Buffer.from(tenantKey, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  }

  parseWebhook(payload: unknown, rawBody: string) { return parseZapsignWebhook(payload, rawBody) }
}
