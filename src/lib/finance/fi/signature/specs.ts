// =============================================================================
// Assinatura eletrônica — catálogo de provedores e campos da credencial (BYOC).
// Arquivo PURO: usado pela tela (Configurações › F&I) e pela validação no
// servidor. Os valores vão cifrados para FinanceCredential.secretsEncrypted,
// numa linha sem banco (bankId nulo) marcada por label "assinatura:<provedor>".
// =============================================================================

import type { CredentialFieldSpec } from '../gateway/credential-specs'

export interface SignatureProviderInfo {
  key: string
  name: string
  /** Conector feito e testado pela documentação oficial. */
  integrated: boolean
  intro: string
  fields: CredentialFieldSpec[]
  /** Documentação oficial (só quando conferida). */
  docsUrl?: string
}

export const SIGNATURE_PROVIDER_INFO: SignatureProviderInfo[] = [
  {
    key: 'zapsign', name: 'ZapSign', integrated: true, docsUrl: 'https://docs.zapsign.com.br',
    intro: 'Use a conta da própria loja na ZapSign. Em homologação, crie a conta em sandbox.app.zapsign.com.br e use o token do sandbox; em produção, a loja precisa do plano de API da ZapSign.',
    fields: [
      { key: 'apiToken', label: 'Token da API', secret: true, help: 'ZapSign › Configurações › Integrações › API ZapSign. Homologação e produção têm tokens diferentes.' },
      { key: 'authMode', label: 'Autenticação do cliente', optional: true, help: 'Em branco: assinatura na tela + código por e-mail (ou SMS, sem e-mail). Valores da ZapSign: assinaturaTela, assinaturaTela-tokenEmail, assinaturaTela-tokenSms, assinaturaTela-tokenWhatsapp (WhatsApp consome créditos).' },
    ],
  },
  { key: 'clicksign', name: 'Clicksign', integrated: false, docsUrl: 'https://developers.clicksign.com', intro: 'Em breve.', fields: [] },
  { key: 'd4sign', name: 'D4Sign', integrated: false, intro: 'Em breve.', fields: [] },
  { key: 'autentique', name: 'Autentique', integrated: false, intro: 'Em breve.', fields: [] },
  { key: 'docusign', name: 'DocuSign', integrated: false, intro: 'Em breve.', fields: [] },
]

export const signatureProviderInfo = (key: string | null | undefined) => SIGNATURE_PROVIDER_INFO.find((p) => p.key === key) ?? null

/** Marca da credencial de assinatura em FinanceCredential.label (linha sem bankId). */
export const SIGNATURE_LABEL_PREFIX = 'assinatura:'
export const isSignatureCredentialLabel = (label: string | null | undefined) => !!label?.startsWith(SIGNATURE_LABEL_PREFIX)
