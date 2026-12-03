// =============================================================================
// "Colocar leads em dia" — regras puras (sem banco).
//
// A extensão pega os leads ATRASADOS da Ficha Única, resolve a ação pendente
// (👎 Insucesso) e agenda uma Ligação para o dia seguinte às 20:00 com a
// descrição "Lead em tratamento, nova tentativa realizada". Cada lead tirado
// do atraso assim entra numa lista de ACOMPANHAMENTO (metadata.unidasEmDia):
// para a Unidas ele está em dia, mas o vendedor ainda precisa falar com o
// cliente. Quando ele marca "Feito" (extensão ou AutoDrive), sai da lista.
// =============================================================================

export const DESCRICAO_EM_DIA = 'Lead em tratamento, nova tentativa realizada'
export const HORA_EM_DIA = 20

export type EmDiaStatus = 'PENDENTE' | 'RESOLVIDO'
export interface EmDia {
  status: EmDiaStatus
  desde: string // quando o sistema tirou do atraso
  agendadoPara: string | null // ligação agendada na Ficha Única
  vezes: number // quantas vezes o sistema já tirou este lead do atraso
  resolvidoEm?: string | null
  resolvidoPor?: string | null
  observacao?: string | null
}

const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' && !(v instanceof Date)) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function parseEmDia(v: unknown): EmDia | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (o.status !== 'PENDENTE' && o.status !== 'RESOLVIDO') return null
  const desde = iso(o.desde)
  if (!desde) return null
  return {
    status: o.status,
    desde,
    agendadoPara: iso(o.agendadoPara),
    vezes: typeof o.vezes === 'number' && o.vezes > 0 ? Math.floor(o.vezes) : 1,
    resolvidoEm: iso(o.resolvidoEm),
    resolvidoPor: typeof o.resolvidoPor === 'string' ? o.resolvidoPor : null,
    observacao: typeof o.observacao === 'string' ? o.observacao : null,
  }
}

/** Lead tirado do atraso agora: entra (ou volta) para o acompanhamento. */
export function marcarEmDia(atual: unknown, agendadoPara: unknown, now = new Date()): EmDia {
  const antes = parseEmDia(atual)
  // já estava no acompanhamento: só atualiza o agendamento (não conta de novo)
  if (antes?.status === 'PENDENTE') return { ...antes, agendadoPara: iso(agendadoPara) ?? antes.agendadoPara }
  return {
    status: 'PENDENTE',
    desde: now.toISOString(),
    agendadoPara: iso(agendadoPara),
    vezes: (antes?.vezes ?? 0) + 1,
    resolvidoEm: null,
    resolvidoPor: null,
    observacao: null,
  }
}

/** Vendedor falou com o cliente: sai do acompanhamento. Null se não estava na lista. */
export function resolverEmDia(atual: unknown, por: string | null, observacao: string | null, now = new Date()): EmDia | null {
  const antes = parseEmDia(atual)
  if (!antes || antes.status !== 'PENDENTE') return null
  return { ...antes, status: 'RESOLVIDO', resolvidoEm: now.toISOString(), resolvidoPor: por, observacao: observacao?.trim().slice(0, 500) || null }
}

/** Dia seguinte, 20:00 no relógio de quem chama (a extensão roda no PC, em SP). */
export function amanhaAs20(now = new Date()): Date {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(HORA_EM_DIA, 0, 0, 0)
  return d
}
