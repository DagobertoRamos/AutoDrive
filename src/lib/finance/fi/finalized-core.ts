// =============================================================================
// F&I — situação que a ficha MOSTRA (puro, serve no cliente e no servidor).
// Ficha finalizada = chegou na etapa "Finalizado" do acompanhamento: o banco
// pagou OU a equipe marcou a etapa. A coluna `status` continua sendo a situação
// de crédito (APROVADA…); "Finalizada" vale por cima dela em toda tela.
// =============================================================================

import { PROPOSAL_STATUS_META, type ProposalStatus, type StatusMeta } from './status-core'
import { autoStage, effectiveStage, isClosed, readTracker } from './tracker-core'

export const FINALIZED_STATUS = 'FINALIZADA'
export const FINALIZED_META: StatusMeta = { label: 'Finalizada', tone: 'success', icon: 'check-double' }

export interface FinalizedSource { status: string; formalizationStatus: string; fundingStatus: string; originMeta: unknown }

/** Mesma regra da linha de acompanhamento. Cancelada, recusada e expirada nunca viram finalizada. */
export function isFinalized(p: FinalizedSource): boolean {
  return !isClosed(p.status) && effectiveStage(autoStage(p), readTracker(p.originMeta)) === 'FINALIZADO'
}

/** Situação para mostrar: `status` é a chave (FINALIZADA ou a situação da ficha). */
export function displayStatus(p: FinalizedSource): { status: string; meta: StatusMeta } {
  if (isFinalized(p)) return { status: FINALIZED_STATUS, meta: FINALIZED_META }
  return { status: p.status, meta: PROPOSAL_STATUS_META[p.status as ProposalStatus] ?? { label: p.status, tone: 'neutral', icon: 'circle' } }
}

/** Rótulos por chave, com "Finalizada", para telas que recebem só a chave. */
export const DISPLAY_STATUS_LABEL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(PROPOSAL_STATUS_META).map(([k, m]) => [k, m.label])),
  [FINALIZED_STATUS]: FINALIZED_META.label,
}
