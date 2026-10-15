// =============================================================================
// Provedores de assinatura eletrônica. Só entra como "integrado" o conector
// feito a partir da documentação oficial; os demais aparecem como "em breve"
// (a loja vê a opção, mas nada é simulado).
// Arquivo usado no servidor; a tela importa só SIGNATURE_PROVIDER_INFO.
// =============================================================================

import type { SignatureProvider } from './types'
import { ZapsignProvider } from './zapsign'
export { SIGNATURE_PROVIDER_INFO, signatureProviderInfo, SIGNATURE_LABEL_PREFIX, isSignatureCredentialLabel } from './specs'

const PROVIDERS = new Map<string, SignatureProvider>([['zapsign', new ZapsignProvider()]])

export function getSignatureProvider(key: string | null | undefined): SignatureProvider | null {
  return (key && PROVIDERS.get(key)) || null
}

/** Só para testes. */
export function __setSignatureProviderForTests(p: SignatureProvider) { PROVIDERS.set(p.key, p) }
export function __resetSignatureProvidersForTests() { PROVIDERS.clear(); PROVIDERS.set('zapsign', new ZapsignProvider()) }
