// =============================================================================
// Próximo contato automático (PURO, sem banco).
//
// Toda atualização do lead tira ele do atraso: retornos vencidos são baixados.
//   • Lead aberto: precisa ter um próximo contato. Se ninguém marcou data nova,
//     fica marcado para 24 h depois da atualização.
//   • Sucesso, insucesso/perdido e desqualificado: não marca nada.
// Data marcada por uma pessoa (tarefa ou visita futura) sempre manda.
// =============================================================================
import { OPEN_LEAD_STATUSES } from './settings-core'

export const AUTO_FOLLOW_UP_HOURS = 24
export const AUTO_FOLLOW_UP_TITLE = 'Novo contato com o cliente'
/** Identifica o retorno criado pelo sistema (vai em notes). */
export const AUTO_FOLLOW_UP_NOTE = 'Marcado automaticamente para 24 h depois da última atualização.'
export const CLOSED_LEAD_STATUSES = ['CONVERTED', 'LOST', 'DISCARDED'] as const

export interface PendingTask { id: string; dueAt: Date | null; notes: string | null }
export interface FollowUpPlan {
  /** Retornos vencidos: baixados. */
  done: string[]
  /** Retornos automáticos que perderam o sentido. */
  cancel: string[]
  /** Retorno automático existente que passa para a nova data. */
  move: string | null
  /** Data do próximo contato automático (null = não marcar). */
  dueAt: Date | null
}

export function planFollowUp(p: { status: string; tasks: PendingTask[]; hasFutureVisit: boolean; now: Date }): FollowUpPlan {
  const now = p.now.getTime()
  const dated = p.tasks.filter((t): t is PendingTask & { dueAt: Date } => !!t.dueAt)
  const done = dated.filter((t) => t.dueAt.getTime() <= now).map((t) => t.id)
  const future = dated.filter((t) => t.dueAt.getTime() > now)
  const auto = future.filter((t) => t.notes === AUTO_FOLLOW_UP_NOTE).map((t) => t.id)
  const scheduled = p.hasFutureVisit || future.length > auto.length
  const open = (OPEN_LEAD_STATUSES as readonly string[]).includes(p.status)
  if (!open || scheduled) return { done, cancel: auto, move: null, dueAt: null }
  return { done, cancel: auto.slice(1), move: auto[0] ?? null, dueAt: new Date(now + AUTO_FOLLOW_UP_HOURS * 3_600_000) }
}
