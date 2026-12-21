// =============================================================================
// "Lead em dia" + ordem do Kanban e da lista (PURO, sem banco).
//
// Quem ainda precisa de atenção fica em cima; o lead que o vendedor atualizou
// desce, e o atualizado por último fica por último. Encerrados vão no fim.
//
// Conta como atualização: contato registrado, mudança de etapa, tarefa agendada
// e atendimento lançado na Ficha Única. NÃO conta: sincronização automática,
// cliente que voltou a pedir e lead que acabou de ser transferido.
// O selo vence: sem nova atualização no prazo do SLA (padrão 48 h) ou com
// tarefa atrasada, o lead volta para cima.
// =============================================================================
import { OPEN_LEAD_STATUSES } from './settings-core'

export interface UpToDateLead {
  status: string
  createdAt: Date
  lastContactAt: Date | null
  metadata: unknown
  /** Último atendimento lançado na Ficha Única (histórico importado). */
  externalContactAt?: Date | null
  /** Tarefa pendente mais próxima. */
  nextTaskDueAt?: Date | null
}
export interface UpToDateVerdict { upToDate: boolean; updatedAt: Date | null }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const ms = (v: unknown): number => {
  const t = v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isNaN(t) ? 0 : t
}
const isOpen = (status: string) => (OPEN_LEAD_STATUSES as readonly string[]).includes(status)

export function leadUpToDate(lead: UpToDateLead, noContactHours: number, now: Date): UpToDateVerdict {
  const m = obj(lead.metadata)
  // A importação do AutoConf grava "último contato" sozinha: não é atendimento.
  const imported = ms(m.importedAt)
  const contact = ms(lead.lastContactAt)
  const byPerson = Math.max(imported && Math.abs(contact - imported) < 60_000 ? 0 : contact, ms(m.lastUpdateAt))
  // Tirado do atraso pela extensão: o vendedor ainda precisa falar com o cliente.
  const em = obj(m.unidasEmDia)
  const followUp = em.status === 'PENDENTE'
  const touch = Math.max(byPerson, followUp ? 0 : ms(lead.externalContactAt))
  // Fatos que pedem um novo atendimento DEPOIS deles.
  const pendingSince = Math.max(ms(m.lastReturnAt), ms(m.handoffAt), followUp ? ms(em.desde) : 0)
  const taskLate = !!lead.nextTaskDueAt && lead.nextTaskDueAt.getTime() < now.getTime()
  const upToDate = isOpen(lead.status) && touch > 0 && touch > pendingSince && !taskLate
    && now.getTime() - touch <= noContactHours * 3_600_000
  return { upToDate, updatedAt: touch ? new Date(touch) : null }
}

export interface LeadOrder { status: string; createdAt: Date; priority: number; verdict: UpToDateVerdict }

/** Pendentes (prioridade, mais novo primeiro) → em dia (atualizado por último no fim) → encerrados. */
export function compareLeads(a: LeadOrder, b: LeadOrder): number {
  const group = (l: LeadOrder) => (!isOpen(l.status) ? 2 : l.verdict.upToDate ? 1 : 0)
  const ga = group(a), gb = group(b)
  if (ga !== gb) return ga - gb
  if (ga === 1) return (a.verdict.updatedAt?.getTime() ?? 0) - (b.verdict.updatedAt?.getTime() ?? 0)
  if (ga === 0 && a.priority !== b.priority) return a.priority - b.priority
  return b.createdAt.getTime() - a.createdAt.getTime()
}
