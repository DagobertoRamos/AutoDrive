// =============================================================================
// RBAC para o módulo Avaliação de Veículos.
// Centraliza regras de visualização, edição, reavaliação, finalização e reabertura.
// =============================================================================

const MANAGER_PLUS = new Set(['MASTER', 'ADM', 'GERENTE_GERAL', 'GERENTE'])
const ADM_PLUS     = new Set(['MASTER', 'ADM'])
const EDITABLE_STATUS = new Set(['DRAFT', 'IN_PROGRESS', 'PENDING_REVIEW', 'REOPENED', 'AGUARDANDO_APROVACAO'])

export interface EvaluationContext {
  status:           string
  tenantId?:        string | null
  unitId?:          string | null
  evaluatorId?:     string | null
}

export interface SessionUser {
  id:        string
  role:      string
  tenantId?: string | null
  unitId?:   string | null
}

/** O usuário pode visualizar a avaliação? Considera tenant isolation. */
export function canViewEvaluation(user: SessionUser, e: EvaluationContext): boolean {
  if (user.role === 'MASTER') return true
  if (e.tenantId && user.tenantId && e.tenantId !== user.tenantId) return false
  // VENDEDOR pode visualizar (a negociação dele pode estar vinculada)
  return true
}

/** O usuário pode editar campos comuns da avaliação? */
export function canEditEvaluation(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  if (!EDITABLE_STATUS.has(e.status)) {
    // Finalizada/aprovada/rejeitada/liberada/cancelada: só ADM+ pode editar
    return ADM_PLUS.has(user.role)
  }
  // Quando aguardando aprovação, somente gerência+ pode editar (precificar).
  if (e.status === 'AGUARDANDO_APROVACAO') {
    return MANAGER_PLUS.has(user.role)
  }
  // Em estados editáveis: gerência sempre pode; avaliador (dono) também.
  if (MANAGER_PLUS.has(user.role)) return true
  if (e.evaluatorId && e.evaluatorId === user.id) return true
  // VENDEDOR não edita; pode apenas solicitar reavaliação.
  return false
}

/** O usuário pode reavaliar um item (adicionar/editar serviço)? */
export function canRevaluateItem(user: SessionUser, e: EvaluationContext): boolean {
  return canEditEvaluation(user, e)
}

/** O usuário pode adicionar anexo? */
export function canUploadAttachment(user: SessionUser, e: EvaluationContext): boolean {
  return canEditEvaluation(user, e)
}

/** O usuário pode remover anexo? Removeção exige gerência+. */
export function canDeleteAttachment(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  return MANAGER_PLUS.has(user.role)
}

/** O usuário pode remover serviço? */
export function canDeleteService(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  // Em rascunho: o próprio avaliador pode remover.
  if (EDITABLE_STATUS.has(e.status) && e.evaluatorId === user.id) return true
  return MANAGER_PLUS.has(user.role)
}

/** O usuário pode finalizar a avaliação? */
export function canFinishEvaluation(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  if (!EDITABLE_STATUS.has(e.status)) return false
  if (MANAGER_PLUS.has(user.role)) return true
  // Avaliador pode finalizar a própria avaliação.
  return e.evaluatorId === user.id
}

/** O usuário pode reabrir avaliação finalizada/aprovada/rejeitada? */
export function canReopenEvaluation(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  // Reabertura é ação sensível: somente gerência+.
  return MANAGER_PLUS.has(user.role)
}

/** O usuário pode aprovar/rejeitar serviços? */
export function canApproveServices(user: SessionUser): boolean {
  return MANAGER_PLUS.has(user.role)
}

/** O usuário pode cancelar a avaliação? (gerente+) */
export function canCancelEvaluation(user: SessionUser): boolean {
  return MANAGER_PLUS.has(user.role)
}

/** O usuário pode submeter a avaliação para aprovação? (qualquer com edit) */
// Só se envia para aprovação o que ainda não passou por ela. Liberada/aprovada
// em diante precisa ser reaberta antes — senão um clique numa tela desatualizada
// derruba a liberação (status volta a AGUARDANDO_APROVACAO).
const SUBMITTABLE_STATUS = new Set(['DRAFT', 'IN_PROGRESS', 'REOPENED', 'AGUARDANDO_APROVACAO', 'PENDING_REVIEW'])

export function canSubmitForApproval(user: SessionUser, e: EvaluationContext): boolean {
  if (!SUBMITTABLE_STATUS.has(String(e.status ?? '').toUpperCase())) return false
  return canEditEvaluation(user, e) || isOwnerWhilePending(user, e)
}

/**
 * Avaliador dono da avaliação que já está aguardando aprovação: não precifica
 * nem mexe nos itens, mas pode completar as observações finais e reenviar
 * (ex.: vendedor líder que avaliou e voltou à tela de Resultado).
 */
export function isOwnerWhilePending(user: SessionUser, e: EvaluationContext): boolean {
  if (!canViewEvaluation(user, e)) return false
  return String(e.status ?? '').toUpperCase() === 'AGUARDANDO_APROVACAO'
    && !!e.evaluatorId && e.evaluatorId === user.id
}

/** Campos que o dono pode alterar enquanto aguarda aprovação. */
export const OWNER_PENDING_FIELDS = ['evaluationNotes', 'pendencyNotes'] as const

/** Pode editar campos de precificação (FIPE/desejado/mínimo/avaliado/sugerido)? */
export function canEditPricing(user: SessionUser): boolean {
  return MANAGER_PLUS.has(user.role)
}

/**
 * Pode ler campos sensíveis de precificação?
 * Gerência+ sempre. VENDEDOR vê apenas após resultado liberado
 * (`result` !== 'PENDENTE' OU `status` ∈ {APPROVED, REJECTED, FINALIZED, LIBERADA}).
 */
export function canViewPricing(
  user: SessionUser,
  e: EvaluationContext & { releasedAt?: Date | string | null; result?: string | null },
): boolean {
  if (MANAGER_PLUS.has(user.role)) return true
  if (!canViewEvaluation(user, e)) return false
  if (e.releasedAt) return true
  if (e.result && e.result !== 'PENDENTE') return true
  const releasedStatuses = new Set(['APPROVED', 'REJECTED', 'FINALIZED', 'LIBERADA', 'APROVADA', 'RECUSADA'])
  return releasedStatuses.has(e.status)
}

// Valores que só a gerência vê antes da liberação. A FIPE NÃO entra: é
// referência pública e quem avalia precisa dela (o cliente pergunta).
export const PRICING_FIELDS = [
  'evaluatedValue', 'desiredValue', 'minimumValue', 'suggestedSalePrice',
] as const
export type PricingField = typeof PRICING_FIELDS[number]
