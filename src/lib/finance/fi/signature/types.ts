// =============================================================================
// F&I — assinatura eletrônica do contrato DA LOJA (BYOC): cada loja usa a
// própria conta no provedor (ZapSign, Clicksign, D4Sign, Autentique, DocuSign).
// Contrato único: o fluxo da ficha não conhece o provedor.
//
// Vocabulário: "envelope" = o pedido de assinatura no provedor (na ZapSign é o
// documento; na Clicksign é o envelope com documentos, signatários e requisitos).
// =============================================================================

export type SignatureEnvironment = 'HOMOLOGACAO' | 'PRODUCAO'

/** Situação do envelope no AutoDrive (o conector traduz a do provedor). */
export type EnvelopeStatus = 'ENVIADO' | 'PARCIAL' | 'ASSINADO' | 'RECUSADO' | 'CANCELADO' | 'EXPIRADO'
export type SignerStatus = 'PENDENTE' | 'ABRIU' | 'ASSINOU' | 'RECUSOU'

export interface SignatureContext {
  tenantId: string
  environment: SignatureEnvironment
  /** Credenciais DA LOJA, decifradas só para esta chamada. Nunca logar. */
  credentials: Record<string, string>
  correlationId: string
}

export interface SignerInput {
  /** Referência nossa (ex.: "cliente", "loja"); volta no envelope para achar o link certo. */
  ref: string
  name: string
  email?: string | null
  /** Só dígitos, com DDD (ex.: 11999990000). */
  phone?: string | null
  /** Só dígitos. */
  cpf?: string | null
  /** O que aparece no relatório de assinaturas (ex.: "Comprador"). */
  role?: string | null
}

export interface EnvelopeInput {
  /** Título visto pelo signatário. */
  name: string
  /** Id nosso (ficha) — volta no webhook e na consulta. */
  externalId: string
  document: { fileName: string; base64: string }
  signers: SignerInput[]
  /** Quem avisa o signatário: o provedor (e-mail/WhatsApp) ou só o link do portal. */
  notify: { email: boolean; whatsapp: boolean }
  /** Nome da loja nas mensagens do provedor. */
  brandName?: string | null
  deadline?: Date | null
}

export interface EnvelopeSigner {
  ref: string | null
  name: string
  providerId: string
  status: SignerStatus
  /** Link de assinatura do signatário, quando o provedor devolve. */
  signUrl: string | null
  signedAt: string | null
}

export interface Envelope {
  envelopeId: string
  status: EnvelopeStatus
  signers: EnvelopeSigner[]
  /** Link (temporário) do arquivo assinado, quando pronto. Não guardar: o provedor expira. */
  signedFileUrl: string | null
  /** Motivo de recusa/cancelamento informado pelo provedor. */
  reason: string | null
}

/** Evento de webhook já autenticado e traduzido. */
export interface SignatureWebhookEvent {
  /** Id do evento (ou hash do corpo quando o provedor não manda). */
  eventId: string
  envelopeId: string | null
  externalId: string | null
  /** Tipo do provedor, só para a linha do tempo e o log. */
  type: string
  /** Situação que o payload declara. O serviço confirma no provedor antes de aplicar. */
  status: EnvelopeStatus | null
}

export interface SignatureCapabilities {
  /** Devolve o link do signatário (vai ao portal do cliente). */
  signerLinks: boolean
  cancel: boolean
  /** O provedor permite cadastrar o webhook pela API. */
  registerWebhook: boolean
}

export interface SignatureProvider {
  readonly key: string
  readonly name: string
  readonly capabilities: SignatureCapabilities
  /** Campos obrigatórios da credencial (o restante é opcional). */
  readonly requiredCredentials: string[]
  /** Cria o envelope com documento + signatários e já o deixa pronto para assinar. */
  createEnvelope(input: EnvelopeInput, ctx: SignatureContext): Promise<Envelope>
  getEnvelope(envelopeId: string, ctx: SignatureContext): Promise<Envelope>
  cancelEnvelope(envelopeId: string, reason: string, ctx: SignatureContext): Promise<void>
  testConnection(ctx: SignatureContext): Promise<void>
  /** Cadastra o webhook da loja no provedor. Devolve o id do webhook no provedor. */
  registerWebhook(url: string, auth: { header: string; value: string }, ctx: SignatureContext): Promise<string>
  /** Confere a autenticidade do webhook (HMAC do provedor ou cabeçalho com a chave da loja). */
  verifyWebhook(rawBody: string, headers: Record<string, string>, tenantKey: string): boolean
  parseWebhook(payload: unknown, rawBody: string): SignatureWebhookEvent[]
}

export type SignatureErrorCode = 'CREDENCIAL' | 'NAO_AUTORIZADO' | 'DADOS_INVALIDOS' | 'NAO_ENCONTRADO' | 'INDISPONIVEL' | 'TEMPO_ESGOTADO' | 'LIMITE' | 'NAO_SUPORTADO' | 'NAO_INTEGRADO' | 'RESPOSTA_INVALIDA'

export class SignatureError extends Error {
  constructor(
    message: string,
    readonly code: SignatureErrorCode,
    /** O pedido pode ter chegado ao provedor? 'TALVEZ' = conferir antes de reenviar. */
    readonly delivered: 'NAO' | 'TALVEZ' = 'NAO',
  ) { super(message); this.name = 'SignatureError' }
}

/** Cabeçalho que a loja cadastra no webhook do provedor (quando ele não assina com HMAC). */
export const SIGNATURE_WEBHOOK_HEADER = 'x-autodrive-key'
