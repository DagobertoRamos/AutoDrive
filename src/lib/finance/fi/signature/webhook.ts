// =============================================================================
// Webhook de assinatura eletrônica — POR LOJA (BYOC).
//   • URL: /api/webhook/signature/<provedor>?l=<loja>. Sem loja, não aceita.
//   • Autenticação: chave da loja derivada da chave da plataforma
//     (FINANCE_WEBHOOK_SECRET + loja + canal "assinatura-<provedor>"), conferida
//     pelo conector (cabeçalho próprio na ZapSign; HMAC onde o provedor assinar).
//   • Deduplicação: (provider, eventId) em FinanceWebhookEvent — evento aplicado
//     não muda nada de novo; o que falhou é reprocessado no reenvio.
//   • A situação é confirmada no provedor (refreshSignature) antes de aplicar.
// =============================================================================

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { tenantWebhookKey } from '../gateway/webhook-keys'
import { FiError } from '../orchestrator'
import { getSignatureProvider } from './registry'
import { refreshSignature } from './service'
import { readSignatureState } from './state-core'

const SYSTEM_ACTOR = { id: 'sistema', name: 'Assinatura eletrônica (webhook)', role: 'MASTER' }
export const signatureChannel = (providerKey: string) => `assinatura-${providerKey}`
const eventProvider = (providerKey: string) => `assinatura:${providerKey}`

export function signatureWebhookFor(origin: string, providerKey: string, tenantId: string, platformSecret: string | undefined) {
  if (!platformSecret || platformSecret.trim().length < 16) return { url: null, key: null, missing: 'Receptor de webhooks desligado: defina FINANCE_WEBHOOK_SECRET no ambiente.' }
  return {
    url: `${origin.replace(/\/+$/, '')}/api/webhook/signature/${encodeURIComponent(providerKey)}?l=${encodeURIComponent(tenantId)}`,
    key: tenantWebhookKey(platformSecret, tenantId, signatureChannel(providerKey)),
    missing: null,
  }
}

export interface SignatureWebhookResult { status: number; body: Record<string, unknown> }

export async function handleSignatureWebhook(providerKey: string, tenantScope: string | null, rawBody: string, headers: Record<string, string>, platformSecret: string | undefined): Promise<SignatureWebhookResult> {
  if (!platformSecret || platformSecret.trim().length < 16) return { status: 503, body: { success: false, error: 'Receptor desativado.' } }
  const provider = getSignatureProvider(providerKey)
  if (!provider) return { status: 404, body: { success: false, error: 'Canal desconhecido.' } }
  if (!tenantScope || !/^[a-z0-9_-]{8,40}$/i.test(tenantScope)) return { status: 400, body: { success: false, error: 'Loja inválida.' } }
  if (rawBody.length > 512_000) return { status: 413, body: { success: false, error: 'Payload grande demais.' } }
  const key = tenantWebhookKey(platformSecret, tenantScope, signatureChannel(provider.key))
  if (!provider.verifyWebhook(rawBody, headers, key)) return { status: 401, body: { success: false, error: 'Não autorizado.' } }

  let payload: unknown
  try { payload = JSON.parse(rawBody) } catch { return { status: 400, body: { success: false, error: 'Payload inválido.' } } }
  const events = provider.parseWebhook(payload, rawBody)
  const results: { eventId: string; processed: boolean; duplicate?: boolean; error?: string | null }[] = []

  for (const ev of events.slice(0, 20)) {
    // A ficha: pelo id nosso (external_id), conferindo o envelope; senão, pelo envelope.
    let proposalId: string | null = null
    if (ev.externalId) {
      const p = await prisma.financeProposal.findFirst({ where: { id: ev.externalId, tenantId: tenantScope }, select: { id: true, originMeta: true } })
      if (p && readSignatureState(p.originMeta)?.envelopeId === ev.envelopeId) proposalId = p.id
    }
    if (!proposalId && ev.envelopeId) {
      const found = await prisma.financeProposal.findMany({ where: { tenantId: tenantScope, originMeta: { path: ['assinatura', 'envelopeId'], equals: ev.envelopeId } }, select: { id: true }, take: 2 })
      if (found.length === 1) proposalId = found[0].id
    }

    let row: { id: string }
    try {
      row = await prisma.financeWebhookEvent.create({
        data: { provider: eventProvider(provider.key), eventId: ev.eventId, externalId: ev.envelopeId, tenantId: tenantScope, signatureValid: true, payload: { type: ev.type, envelopeId: ev.envelopeId, status: ev.status } as Prisma.InputJsonValue, processed: false },
        select: { id: true },
      })
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e
      const prev = await prisma.financeWebhookEvent.findUnique({ where: { provider_eventId: { provider: eventProvider(provider.key), eventId: ev.eventId } }, select: { id: true, processed: true, tenantId: true } })
      if (!prev || prev.processed || prev.tenantId !== tenantScope) { results.push({ eventId: ev.eventId, processed: false, duplicate: true }); continue }
      row = prev
    }

    let error: string | null = null
    if (!proposalId) error = 'Nenhuma ficha desta loja com este documento de assinatura.'
    else if (ev.status) {
      try {
        await refreshSignature(proposalId, SYSTEM_ACTOR, 'WEBHOOK', ev.status === 'EXPIRADO' ? 'EXPIRADO' : null)
      } catch (e) {
        error = e instanceof FiError ? e.message : 'Falha ao aplicar o evento.'
        if (!(e instanceof FiError)) console.error('[fi/assinatura/webhook]', e instanceof Error ? e.message : e)
      }
    }
    await prisma.financeWebhookEvent.update({ where: { id: row.id }, data: { processed: !error, processedAt: new Date(), error } })
    results.push({ eventId: ev.eventId, processed: !error, error })
  }
  // 200 sempre que autenticado (o provedor não entra em reenvio infinito); erros ficam nos logs.
  return { status: 200, body: { success: true, results } }
}
