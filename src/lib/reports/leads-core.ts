// =============================================================================
// Relatório de leads — contas (PURO, testado).
//
// Os números do período são dos leads que ENTRARAM nele: recebidos, com contato,
// convertidos e perdidos falam sempre do mesmo grupo, então a conversão fecha.
//   • Com contato: teve atendimento registrado, já avançou de etapa ou nasceu de
//     um atendimento na loja.
//   • Tempo até o 1º contato: do cadastro ao primeiro atendimento registrado.
//     lastContactAt não serve (qualquer atualização grava). Atendimento anterior
//     ao cadastro (histórico importado) conta como contato, mas sem tempo.
//   • Fora do prazo: breachedAt, porque o status do SLA vira "cumprido" depois.
// "Atrasados" e "retornos vencidos" são a posição de AGORA, só de leads abertos.
// =============================================================================

import { OPEN_LEAD_STATUSES } from '@/lib/crm/settings-core'
import { pct } from './period-core'

export interface LeadFact {
  id: string
  number: number | null
  name: string | null
  status: string
  source: string
  sellerId: string | null
  unitId: string | null
  createdAt: Date
  firstContactAt: Date | null
  reason: string | null
  breached: boolean
  hasSla: boolean
}

const IN_PROGRESS = new Set(['WORKING', 'QUALIFIED', 'CONVERTED'])
const BORN_IN_SERVICE = new Set(['FILA_ATENDIMENTO', 'CLIENTE_NA_LOJA'])
export const isOpenLead = (status: string) => (OPEN_LEAD_STATUSES as readonly string[]).includes(status)
export const wasContacted = (l: Pick<LeadFact, 'status' | 'source' | 'firstContactAt'>) => !!l.firstContactAt || IN_PROGRESS.has(l.status) || BORN_IN_SERVICE.has(l.source)
/** Minutos até o 1º contato (null = sem contato ou histórico anterior ao cadastro). */
export function responseMinutes(l: Pick<LeadFact, 'createdAt' | 'firstContactAt'>): number | null {
  if (!l.firstContactAt) return null
  const m = (l.firstContactAt.getTime() - l.createdAt.getTime()) / 60_000
  return m >= 0 ? m : null
}

/** Registro que conta como atendimento ao cliente (nota e evento de sistema não contam). */
export function isContactInteraction(i: { type: string; channel: string | null; result: string | null; authorId: string }): boolean {
  if (i.authorId === 'system' || i.authorId === 'site' || i.channel === 'F&I') return false
  return i.type !== 'NOTE' || i.result === 'CONTACT_MADE' || i.result === 'WHATSAPP_ENVIADO'
}

export function median(list: number[]): number | null {
  if (!list.length) return null
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export interface LeadTotals {
  received: number; contacted: number; qualified: number; converted: number; lost: number; discarded: number; open: number
  contactRate: number | null; conversion: number | null; lossRate: number | null
  /** Mediana em minutos e quantos leads têm o tempo medido. */
  responseMin: number | null; responseCount: number
  late: number; withSla: number
}

export function leadTotals(list: LeadFact[]): LeadTotals {
  const n = (f: (l: LeadFact) => boolean) => list.filter(f).length
  const times = list.map(responseMinutes).filter((x): x is number => x != null)
  const contacted = n(wasContacted), converted = n((l) => l.status === 'CONVERTED'), lost = n((l) => l.status === 'LOST')
  return {
    received: list.length, contacted, converted, lost,
    qualified: n((l) => l.status === 'QUALIFIED' || l.status === 'CONVERTED'),
    discarded: n((l) => l.status === 'DISCARDED'), open: n((l) => isOpenLead(l.status)),
    contactRate: pct(contacted, list.length), conversion: pct(converted, list.length), lossRate: pct(lost, list.length),
    responseMin: median(times), responseCount: times.length,
    late: n((l) => l.breached), withSla: n((l) => l.hasSla),
  }
}

export interface LeadGroup extends LeadTotals { key: string; label: string }
export function groupLeads(list: LeadFact[], keyOf: (l: LeadFact) => string | null, labelOf: (key: string) => string, none: string): LeadGroup[] {
  const map = new Map<string, LeadFact[]>()
  for (const l of list) { const k = keyOf(l) ?? ''; const g = map.get(k); if (g) g.push(l); else map.set(k, [l]) }
  return [...map].map(([key, g]) => ({ key, label: key ? labelOf(key) : none, ...leadTotals(g) }))
    .sort((a, b) => b.received - a.received || a.label.localeCompare(b.label, 'pt-BR'))
}

export const RESPONSE_BANDS = [
  { key: '5', label: 'Até 5 minutos', max: 5 }, { key: '30', label: '5 a 30 minutos', max: 30 }, { key: '60', label: '30 minutos a 1 hora', max: 60 },
  { key: '1440', label: '1 a 24 horas', max: 1440 }, { key: 'mais', label: 'Mais de 24 horas', max: Infinity },
] as const
/** Distribuição do tempo de resposta; as linhas somam o total recebido. */
export function responseBands(list: LeadFact[]): { key: string; label: string; count: number }[] {
  const out = RESPONSE_BANDS.map((b) => ({ key: b.key as string, label: b.label as string, count: 0 }))
  let unknown = 0, none = 0
  for (const l of list) {
    const m = responseMinutes(l)
    if (m != null) out[RESPONSE_BANDS.findIndex((b) => m <= b.max)].count++
    else if (wasContacted(l)) unknown++
    else none++
  }
  return [...out, { key: 'sem-hora', label: 'Atendido, sem horário registrado', count: unknown }, { key: 'sem-contato', label: 'Ainda sem contato', count: none }]
}

const LEGACY_REASONS: Record<string, string> = { NO_INTEREST: 'Sem interesse', LOST: 'Motivo não informado', NO_ANSWER: 'Sem resposta' }
/** "Preço | Concorrente: X | observação" → "Preço". */
export function reasonLabel(raw: string | null | undefined): string {
  const first = String(raw ?? '').split('|')[0].trim()
  return first ? LEGACY_REASONS[first] ?? first : 'Motivo não informado'
}

export function lossReasons(list: LeadFact[]): { label: string; lost: number; discarded: number; total: number; share: number | null }[] {
  const closed = list.filter((l) => l.status === 'LOST' || l.status === 'DISCARDED')
  const map = new Map<string, { lost: number; discarded: number }>()
  for (const l of closed) {
    const k = reasonLabel(l.reason), r = map.get(k) ?? { lost: 0, discarded: 0 }
    if (l.status === 'LOST') r.lost++; else r.discarded++
    map.set(k, r)
  }
  return [...map].map(([label, r]) => ({ label, ...r, total: r.lost + r.discarded, share: pct(r.lost + r.discarded, closed.length) }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'pt-BR'))
}
