// =============================================================================
// Resolve a assinatura eletrônica DA LOJA: provedor + credencial decifrada só
// agora (nunca logada) no ambiente atual. Uma loja nunca usa a conta de outra.
// A credencial fica em FinanceCredential sem banco (bankId nulo), com label
// "assinatura:<provedor>" — sem tabela nem coluna nova.
// =============================================================================

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { decryptSecretsStrict, isCryptoConfigured } from '../../crypto'
import { currentFiEnvironment } from '../gateway/registry'
import { getSignatureProvider } from './registry'
import { SIGNATURE_LABEL_PREFIX } from './specs'
import type { SignatureContext, SignatureProvider } from './types'

export type SignatureConnection = 'CONECTADO' | 'NAO_CONFIGURADO' | 'CONFIGURACAO_INCOMPLETA' | 'CREDENCIAL_ILEGIVEL' | 'NAO_INTEGRADO'

export const SIGNATURE_CONNECTION_LABEL: Record<SignatureConnection, string> = {
  CONECTADO: 'Conectado',
  NAO_CONFIGURADO: 'Assinatura eletrônica não configurada. Cadastre a conta da loja em Configurações › F&I › Credenciais.',
  CONFIGURACAO_INCOMPLETA: 'A credencial de assinatura está incompleta. Confira o token em Configurações › F&I › Credenciais.',
  CREDENCIAL_ILEGIVEL: 'Não foi possível ler a credencial de assinatura (chave de criptografia do servidor mudou). Cadastre o token de novo.',
  NAO_INTEGRADO: 'Este provedor de assinatura ainda não está integrado.',
}

export interface ResolvedSignature {
  state: SignatureConnection
  live: boolean
  providerKey: string | null
  provider: SignatureProvider | null
  ctx: SignatureContext
  credentialId: string | null
}

export const signatureLabel = (providerKey: string) => `${SIGNATURE_LABEL_PREFIX}${providerKey}`
export const providerKeyOfLabel = (label: string | null | undefined) => (label?.startsWith(SIGNATURE_LABEL_PREFIX) ? label.slice(SIGNATURE_LABEL_PREFIX.length) : null)

/** Credencial de assinatura da loja no ambiente atual (a mais recente). */
export function findSignatureCredential(tenantId: string, environment = currentFiEnvironment()) {
  return prisma.financeCredential.findFirst({
    where: { tenantId, bankId: null, environment, label: { startsWith: SIGNATURE_LABEL_PREFIX } },
    orderBy: { updatedAt: 'desc' },
  })
}

export async function resolveSignature(tenantId: string, correlationId: string = randomUUID()): Promise<ResolvedSignature> {
  const environment = currentFiEnvironment()
  const cred = await findSignatureCredential(tenantId, environment)
  const providerKey = providerKeyOfLabel(cred?.label)
  const provider = getSignatureProvider(providerKey)
  let credentials: Record<string, string> = {}
  let state: SignatureConnection = 'CONECTADO'
  if (!cred) state = 'NAO_CONFIGURADO'
  else if (!provider) state = 'NAO_INTEGRADO'
  else if (!isCryptoConfigured()) state = 'CREDENCIAL_ILEGIVEL'
  else {
    try { credentials = decryptSecretsStrict(cred.secretsEncrypted) } catch { state = 'CREDENCIAL_ILEGIVEL' }
    if (state === 'CONECTADO' && !provider.requiredCredentials.every((k) => credentials[k]?.trim())) state = 'CONFIGURACAO_INCOMPLETA'
  }
  return {
    state, live: state === 'CONECTADO', providerKey, provider,
    ctx: { tenantId, environment, credentials, correlationId }, credentialId: cred?.id ?? null,
  }
}
