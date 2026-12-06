// =============================================================================
// Assinatura eletrônica — credencial DA LOJA (BYOC) + teste de conexão +
// cadastro do webhook no provedor. Segredos cifrados (AES-256-GCM) em
// FinanceCredential; a tela recebe só maskedHints. Uma credencial por ambiente.
// =============================================================================

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { decryptSecretsStrict, encryptSecrets, isCryptoConfigured, maskSecret, SecretsDecryptError } from '../../crypto'
import { currentFiEnvironment } from '../gateway/registry'
import { FiError } from '../orchestrator'
import { getSignatureProvider } from './registry'
import { providerKeyOfLabel, signatureLabel } from './resolve'
import { SIGNATURE_LABEL_PREFIX, signatureProviderInfo } from './specs'
import { SIGNATURE_WEBHOOK_HEADER, SignatureError, type SignatureEnvironment } from './types'
import { signatureWebhookFor } from './webhook'

interface User { id: string; name?: string | null; role: string }

export interface SignatureCredentialRow {
  id: string
  provider: string
  providerName: string
  environment: SignatureEnvironment
  /** É a credencial usada agora (ambiente atual do servidor). */
  current: boolean
  maskedHints: Record<string, string>
  updatedAt: string
  webhook: { url: string | null; key: string | null; missing: string | null; header: string; registeredAt: string | null }
}

const hintsOf = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, string>) : {})

function buildHints(providerKey: string, secrets: Record<string, string>, keep: Record<string, string> = {}) {
  const info = signatureProviderInfo(providerKey)
  const h: Record<string, string> = {}
  for (const f of info?.fields ?? []) {
    const v = secrets[f.key]
    if (v) h[f.key] = f.secret ? maskSecret(v) : v.slice(0, 60)
  }
  if (keep.webhookId) h.webhookId = keep.webhookId
  if (keep.webhookAt) h.webhookAt = keep.webhookAt
  return h
}

export async function listSignatureCredentials(tenantId: string, origin: string): Promise<SignatureCredentialRow[]> {
  const rows = await prisma.financeCredential.findMany({
    where: { tenantId, bankId: null, label: { startsWith: SIGNATURE_LABEL_PREFIX } },
    orderBy: { updatedAt: 'desc' }, select: { id: true, label: true, environment: true, maskedHints: true, updatedAt: true },
  })
  const env = currentFiEnvironment()
  const platformSecret = process.env.FINANCE_WEBHOOK_SECRET?.trim()
  return rows.map((r) => {
    const key = providerKeyOfLabel(r.label) ?? '?'
    const h = hintsOf(r.maskedHints)
    const { webhookId: _id, webhookAt, ...visible } = h
    return {
      id: r.id, provider: key, providerName: signatureProviderInfo(key)?.name ?? key, environment: r.environment, current: r.environment === env,
      maskedHints: visible, updatedAt: r.updatedAt.toISOString(),
      webhook: { ...signatureWebhookFor(origin, key, tenantId, platformSecret), header: SIGNATURE_WEBHOOK_HEADER, registeredAt: webhookAt ?? null },
    }
  })
}

export interface SaveSignatureInput { provider: string; environment: SignatureEnvironment; fields: Record<string, string | null | undefined> }

/** Cria ou atualiza a credencial do ambiente (em branco = mantém o segredo atual). */
export async function saveSignatureCredential(tenantId: string, input: SaveSignatureInput, user: User): Promise<{ id: string }> {
  if (!isCryptoConfigured()) throw new FiError('Criptografia não configurada (FINANCE_ENCRYPTION_KEY). Defina a chave no ambiente antes de salvar credenciais.', 503)
  const info = signatureProviderInfo(input.provider)
  if (!info) throw new FiError('Provedor de assinatura desconhecido.', 400)
  if (!info.integrated || !getSignatureProvider(info.key)) throw new FiError(`${info.name} ainda não está integrado.`, 409)
  if (input.environment !== 'HOMOLOGACAO' && input.environment !== 'PRODUCAO') throw new FiError('Ambiente inválido.', 400)
  const given: Record<string, string> = {}
  for (const f of info.fields) {
    const v = input.fields[f.key]
    if (typeof v === 'string' && v.trim()) given[f.key] = v.trim().slice(0, 2000)
  }
  const existing = await prisma.financeCredential.findFirst({ where: { tenantId, bankId: null, environment: input.environment, label: { startsWith: SIGNATURE_LABEL_PREFIX } } })
  const sameProvider = existing && providerKeyOfLabel(existing.label) === info.key
  let merged: Record<string, string> = given
  if (existing && sameProvider) {
    try { merged = { ...decryptSecretsStrict(existing.secretsEncrypted), ...given } } catch (e) {
      // Credencial ilegível: só aceita regravar com todos os campos obrigatórios.
      if (!(e instanceof SecretsDecryptError)) throw e
      merged = given
    }
  }
  const missing = info.fields.filter((f) => !f.optional && !merged[f.key])
  if (missing.length) throw new FiError(`Preencha: ${missing.map((f) => f.label).join(', ')}.`, 422)
  const keep = sameProvider ? hintsOf(existing?.maskedHints) : {}
  const data = { label: signatureLabel(info.key), environment: input.environment, secretsEncrypted: encryptSecrets(merged), maskedHints: buildHints(info.key, merged, keep) as never, updatedById: user.id }
  const row = existing
    ? await prisma.financeCredential.update({ where: { id: existing.id }, data })
    : await prisma.financeCredential.create({ data: { ...data, tenantId, bankId: null, createdById: user.id } })
  await createSafeAuditLog({ userId: user.id, tenantId, action: existing ? 'UPDATE' : 'CREATE', entity: 'FinanceCredential', entityId: row.id, userName: user.name ?? null, userRole: user.role, afterData: { assinatura: info.key, environment: input.environment } })
  return { id: row.id }
}

async function ownCredential(tenantId: string, id: string) {
  const cred = await prisma.financeCredential.findFirst({ where: { id, tenantId, bankId: null, label: { startsWith: SIGNATURE_LABEL_PREFIX } } })
  if (!cred) throw new FiError('Credencial de assinatura não encontrada.', 404)
  return cred
}

export async function deleteSignatureCredential(tenantId: string, id: string, user: User) {
  const cred = await ownCredential(tenantId, id)
  await prisma.financeCredential.delete({ where: { id: cred.id } })
  await createSafeAuditLog({ userId: user.id, tenantId, action: 'DELETE', entity: 'FinanceCredential', entityId: id, userName: user.name ?? null, userRole: user.role, afterData: { assinatura: providerKeyOfLabel(cred.label) } })
}

async function contextOf(tenantId: string, id: string) {
  const cred = await ownCredential(tenantId, id)
  const key = providerKeyOfLabel(cred.label)
  const provider = getSignatureProvider(key)
  if (!provider) throw new FiError('Este provedor de assinatura ainda não está integrado.', 409)
  if (!isCryptoConfigured()) throw new FiError('Criptografia não configurada no servidor.', 503)
  let credentials: Record<string, string>
  try { credentials = decryptSecretsStrict(cred.secretsEncrypted) } catch (e) {
    if (e instanceof SecretsDecryptError) throw new FiError(e.message, 409)
    throw e
  }
  return { cred, provider, ctx: { tenantId, environment: cred.environment, credentials, correlationId: randomUUID() } }
}

/** "Testar conexão" de verdade: chama o provedor com o token da loja. */
export async function testSignatureCredential(tenantId: string, id: string, user: User): Promise<{ ok: boolean; message: string }> {
  const { provider, ctx } = await contextOf(tenantId, id)
  const t0 = Date.now()
  let ok = false
  let message = `${provider.name}: conexão funcionando.`
  let code: string | null = null
  try { await provider.testConnection(ctx); ok = true } catch (e) {
    code = e instanceof SignatureError ? e.code : 'DESCONHECIDO'
    message = e instanceof SignatureError ? e.message : `${provider.name} não respondeu ao teste.`
  }
  await prisma.financeIntegrationLog.create({ data: { tenantId, adapterKey: `assinatura:${provider.key}`, action: 'TESTAR_CONEXAO', status: ok ? 'OK' : 'ERRO', durationMs: Date.now() - t0, correlationId: ctx.correlationId, errorCode: code, message: ok ? null : message.slice(0, 300) } })
  await createSafeAuditLog({ userId: user.id, tenantId, action: 'TEST_CONNECTION', entity: 'FinanceCredential', entityId: id, userName: user.name ?? null, userRole: user.role, afterData: { ok, assinatura: provider.key } })
  return { ok, message }
}

/** Cadastra no provedor o webhook DESTA loja (URL + cabeçalho com a chave da loja). */
export async function registerSignatureWebhook(tenantId: string, id: string, origin: string, user: User): Promise<{ registeredAt: string }> {
  const { cred, provider, ctx } = await contextOf(tenantId, id)
  if (!provider.capabilities.registerWebhook) throw new FiError(`${provider.name} não permite cadastrar webhook pela API. Cadastre na conta da loja.`, 409)
  const hook = signatureWebhookFor(origin, provider.key, tenantId, process.env.FINANCE_WEBHOOK_SECRET?.trim())
  if (!hook.url || !hook.key) throw new FiError(hook.missing ?? 'Receptor de webhooks desligado.', 503)
  if (!/^https:\/\//.test(hook.url)) throw new FiError('O webhook precisa de endereço https (configure NEXTAUTH_URL com o domínio público).', 422)
  const hints = hintsOf(cred.maskedHints)
  if (hints.webhookId) throw new FiError(`O webhook já foi cadastrado na ${provider.name} em ${new Date(hints.webhookAt ?? Date.now()).toLocaleDateString('pt-BR')}. Para refazer, apague o webhook antigo na conta da loja, exclua esta credencial e cadastre de novo.`, 409, 'WEBHOOK_EXISTE')
  const t0 = Date.now()
  let webhookId: string
  try { webhookId = await provider.registerWebhook(hook.url, { header: SIGNATURE_WEBHOOK_HEADER, value: hook.key }, ctx) } catch (e) {
    await prisma.financeIntegrationLog.create({ data: { tenantId, adapterKey: `assinatura:${provider.key}`, action: 'ASSINATURA_WEBHOOK', status: 'ERRO', durationMs: Date.now() - t0, correlationId: ctx.correlationId, errorCode: e instanceof SignatureError ? e.code : 'DESCONHECIDO', message: e instanceof Error ? e.message.slice(0, 300) : null } })
    throw e instanceof SignatureError ? new FiError(e.message, e.code === 'NAO_AUTORIZADO' ? 409 : 502) : e
  }
  const at = new Date().toISOString()
  await prisma.financeCredential.update({ where: { id: cred.id }, data: { maskedHints: { ...hints, webhookId, webhookAt: at } as never } })
  await prisma.financeIntegrationLog.create({ data: { tenantId, adapterKey: `assinatura:${provider.key}`, action: 'ASSINATURA_WEBHOOK', status: 'OK', durationMs: Date.now() - t0, correlationId: ctx.correlationId } })
  await createSafeAuditLog({ userId: user.id, tenantId, action: 'FI_ASSINATURA_WEBHOOK', entity: 'FinanceCredential', entityId: cred.id, userName: user.name ?? null, userRole: user.role })
  return { registeredAt: at }
}
