// =============================================================================
// F&I — LGPD: regras PURAS (sem Prisma) dos pedidos do titular e da retenção.
// =============================================================================

/** Quem atende pedido do titular (exportar / anonimizar). */
export const LGPD_MANAGER_ROLES = ['MASTER', 'ADM', 'GERENTE_GERAL', 'GERENTE_ADMINISTRATIVO'] as const
export const canHandleTitularRequest = (role: string | null | undefined) => !!role && (LGPD_MANAGER_ROLES as readonly string[]).includes(role)

export type AnonymizeReason = 'PEDIDO_TITULAR' | 'PRAZO_LEGAL'
export const ANONYMIZED_NAME = 'Titular anonimizado'

/** Ficha encerrada para fins de LGPD: recusada/vencida/cancelada ou paga pelo banco. */
export function proposalClosed(p: { status: string; fundingStatus?: string | null }): boolean {
  return ['RECUSADA', 'EXPIRADA', 'CANCELADA'].includes(p.status) || p.fundingStatus === 'PAGO'
}

export interface LgpdPolicy {
  /** Dias sem movimento (com todas as fichas encerradas) até anonimizar sozinho. 0 = desligado. */
  anonymizeAfterDays: number
  /** Dias até apagar o conteúdo bruto dos webhooks dos bancos. */
  webhookPayloadRetentionDays: number
}
/** Padrões: 5 anos (prazo de guarda de operações de crédito/defesa em processo) e 90 dias de webhook. */
export const DEFAULT_LGPD_POLICY: LgpdPolicy = { anonymizeAfterDays: 5 * 365, webhookPayloadRetentionDays: 90 }

export function lgpdPolicyFrom(value: unknown): LgpdPolicy {
  const v = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  const int = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.trunc(x) : null)
  const anon = int(v.anonymizeAfterDays)
  const hook = int(v.webhookPayloadRetentionDays)
  return {
    // Nunca menos de 1 ano (evita apagar operação recente por configuração errada); 0 desliga.
    anonymizeAfterDays: anon === 0 ? 0 : anon != null ? Math.max(365, anon) : DEFAULT_LGPD_POLICY.anonymizeAfterDays,
    webhookPayloadRetentionDays: hook != null ? Math.max(7, hook) : DEFAULT_LGPD_POLICY.webhookPayloadRetentionDays,
  }
}

/** Campos da ficha cadastral que identificam o titular e somem na anonimização. */
export const PERSONAL_SCALAR_FIELDS = [
  'dataNascimento', 'cpf', 'rg', 'nomeMae', 'nomePai', 'email', 'celular', 'telefoneFixo',
  'cep', 'logradouro', 'bairro', 'cidade', 'numero', 'complemento',
  'cargo', 'renda', 'numeroBeneficio',
  'empresaNome', 'empresaCnpj', 'empresaTelefone', 'empresaCep', 'empresaLogradouro', 'empresaBairro', 'empresaCidade', 'empresaEstado', 'empresaNumero', 'empresaComplemento',
  'personId', 'customerId', 'estadoCivil', 'nacionalidade', 'naturalidade', 'rgOrgao', 'cnh', 'profissao', 'tipoResidencia', 'tempoResidenciaMeses', 'tempoEmpregoMeses',
  'cnpj', 'nomeFantasia', 'atividade', 'faturamentoMensal', 'dataFundacao', 'representanteNome', 'representanteCpf',
  'sexo', 'rgUf', 'rgDataEmissao', 'naturalidadeUf', 'escolaridade', 'pep', 'dependentes',
  'conjugeNome', 'conjugeCpf', 'conjugeDataNascimento', 'conjugeOcupacao', 'conjugeRenda', 'conjugeCelular',
  'valorAluguel', 'dataAdmissao', 'comprovanteRenda', 'participacaoEmpresa', 'inscricaoEstadual', 'naturezaJuridica', 'capitalSocial', 'faturamentoAnual', 'numeroFuncionarios',
  'notes', 'cpfHash', 'cnpjHash', 'rendaEnc', 'dataNascimentoEnc',
] as const
export const PERSONAL_JSON_FIELDS = ['outrasRendas', 'referencias', 'socios', 'patrimonio', 'referenciasBancarias', 'referenciasComerciais'] as const

/** O que fica: tipo (PF/PJ), ocupação e UF — sem identificar ninguém, para estatística. */
export function anonymizedScalars(personType: string): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(PERSONAL_SCALAR_FIELDS.map((k) => [k, null]))
  out.nomeCompleto = ANONYMIZED_NAME
  out.razaoSocial = personType === 'PJ' ? ANONYMIZED_NAME : null
  return out
}

/** Conteúdo que substitui o payload bruto de um webhook apagado pela retenção. */
export const PURGED_PAYLOAD = { removido: 'retencao-lgpd' } as const
