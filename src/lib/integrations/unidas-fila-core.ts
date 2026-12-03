// =============================================================================
// AutoDrive → Ficha Única (Unidas): o que o vendedor faz no AutoDrive num lead
// de origem UNIDAS vira uma "ação" numa fila; a extensão, na rodada de 5 min,
// abre o lead na Ficha Única e executa salvando:
//   1. 👍/👎 no agendamento pendente (contato SIM/NAO)
//   2. novo agendamento (Ligação ou Visita, data e hora, descrição)
//   3. ou só um comentário (anotação sem contato)
//   4. lead marcado como perdido no AutoDrive: 👎 no pendente e "Resultado da
//      Negociação" → Motivo + "Enviar para fila de Resgate" (finaliza lá)
// Regras puras, sem banco.
// =============================================================================

export type Forma = 'LIGACAO' | 'VISITA'

export interface UnidasAcao {
  id: string
  criadoEm: string
  origem: 'INTERACAO' | 'TAREFA' | 'VISITA' | 'ENCERRAMENTO'
  /** Resolve o agendamento pendente na Unidas: SIM = 👍, NAO = 👎. */
  contato: 'SIM' | 'NAO' | null
  agendar: { forma: Forma; quando: string; descricao: string } | null
  comentario: string | null
  /** Finaliza o lead na Ficha Única (fila de Resgate) com o motivo da Unidas. */
  finalizar?: { motivo: string; texto: string } | null
  tentativas: number
  ultimoErro: string | null
}

const CONTATO_SIM = new Set(['CALL', 'WHATSAPP', 'VISIT', 'PROPOSAL', 'FINANCING', 'NEGOTIATION', 'ATTENDANCE', 'RETURN'])
const ROTULO: Record<string, string> = {
  CALL: 'Ligação', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', NOTE: 'Anotação', VISIT: 'Visita', PROPOSAL: 'Proposta',
  FINANCING: 'Financiamento', NEGOTIATION: 'Negociação', ATTENDANCE: 'Atendimento', RETURN: 'Retorno', NO_CONTACT: 'Sem contato', OTHER: 'Contato',
}

const limpa = (s: string | null | undefined, max = 480) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Amanhã às 23:00 (São Paulo) — regra do vendedor para o próximo contato. */
export function amanha23h(now: Date): Date {
  const sp = new Date(now.getTime() - 3 * 3600_000)
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + 1, 23 + 3, 0))
}

/** Data no futuro (com 10 min de folga); senão cai na regra amanhã 23:00. */
export function quandoValido(d: Date | null | undefined, now: Date): Date {
  return d && !Number.isNaN(d.getTime()) && d.getTime() > now.getTime() + 10 * 60_000 ? d : amanha23h(now)
}

const novoId = (now: Date) => `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 7)}`

function acao(now: Date, p: Omit<UnidasAcao, 'id' | 'criadoEm' | 'tentativas' | 'ultimoErro'>): UnidasAcao {
  return { id: novoId(now), criadoEm: now.toISOString(), tentativas: 0, ultimoErro: null, ...p }
}

/** Interação registrada no AutoDrive (ligação, WhatsApp, visita, anotação...). */
export function acaoDeInteracao(i: { type: string; summary?: string | null; nextAction?: string | null; nextActionAt?: Date | null }, now: Date): UnidasAcao | null {
  const tipo = String(i.type || 'NOTE').toUpperCase()
  const texto = limpa(i.summary)
  const contato = tipo === 'NO_CONTACT' ? 'NAO' : CONTATO_SIM.has(tipo) ? 'SIM' : null
  if (!contato) {
    // anotação/e-mail/outro sem contato: vira só comentário
    if (!texto && !i.nextActionAt) return null
    if (!i.nextActionAt) return acao(now, { origem: 'INTERACAO', contato: null, agendar: null, comentario: `${ROTULO[tipo] ?? 'Anotação'}: ${texto}` })
  }
  const forma: Forma = /visita/i.test(i.nextAction ?? '') ? 'VISITA' : 'LIGACAO'
  const descricao = limpa([ROTULO[tipo] ? `${ROTULO[tipo]}.` : '', texto, i.nextAction ? `Próximo: ${limpa(i.nextAction, 120)}.` : ''].filter(Boolean).join(' ')) || 'Retornar contato com o cliente.'
  return acao(now, {
    origem: 'INTERACAO', contato, comentario: null,
    agendar: { forma, quando: quandoValido(i.nextActionAt ?? null, now).toISOString(), descricao },
  })
}

/** Tarefa com data criada no AutoDrive (ex.: ligar amanhã às 15h). */
export function acaoDeTarefa(t: { type?: string | null; title: string; notes?: string | null; dueAt?: Date | null }, contatoRecente: 'SIM' | 'NAO' | null, now: Date): UnidasAcao | null {
  if (!t.dueAt || Number.isNaN(t.dueAt.getTime())) return null
  const forma: Forma = String(t.type).toUpperCase() === 'VISIT' || /visita/i.test(t.title) ? 'VISITA' : 'LIGACAO'
  return acao(now, {
    origem: 'TAREFA', comentario: null,
    contato: contatoRecente ?? (forma === 'VISITA' ? 'SIM' : 'NAO'),
    agendar: { forma, quando: quandoValido(t.dueAt, now).toISOString(), descricao: limpa([t.title, t.notes].filter(Boolean).join('. ')) },
  })
}

/** Visita agendada no AutoDrive. */
export function acaoDeVisita(v: { scheduledAt: Date; objective?: string | null; notes?: string | null; vehicleRef?: string | null }, now: Date): UnidasAcao {
  const descricao = limpa(['Visita agendada', v.vehicleRef ? `para ver ${v.vehicleRef}` : '', v.objective ? `– ${v.objective}` : '', v.notes ?? ''].filter(Boolean).join(' ')) + '.'
  return acao(now, { origem: 'VISITA', contato: 'SIM', comentario: null, agendar: { forma: 'VISITA', quando: quandoValido(v.scheduledAt, now).toISOString(), descricao } })
}

// ── Lead perdido no AutoDrive → motivo da Ficha Única ───────────────────────
// Motivos da Unidas ("Resultado da Negociação"), de-para aprovado pelo Beto.
export const MOTIVOS_UNIDAS = [
  'Condição de pagamento não atende', 'Estoque não atende', 'Cliente parou de responder', 'Vou fazer contato futuro',
  'Inatividade do vendedor', 'Anúncio Falso', 'Sem sucesso no contato após 3 dias', 'Telefone não existe',
] as const
const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function motivoUnidas(outcome: string, reason: string | null | undefined): string {
  if (String(outcome).toUpperCase() === 'RECYCLED') return 'Vou fazer contato futuro'
  const r = sem(String(reason ?? ''))
  if (/preco|avaliacao|troca|financiamento|entrada|pagamento/.test(r)) return 'Condição de pagamento não atende'
  if (/vendido|indisponivel|estoque/.test(r)) return 'Estoque não atende'
  if (/numero invalido|telefone|nao existe/.test(r)) return 'Telefone não existe'
  if (/teste|spam|falso/.test(r)) return 'Anúncio Falso'
  if (/compra futura|futur|aguardando/.test(r)) return 'Vou fazer contato futuro'
  return 'Cliente parou de responder'
}

/** Lead perdido/desqualificado/reciclado no AutoDrive: 👎 no pendente e finaliza na Ficha Única. */
export function acaoDeEncerramento(e: { outcome: string; reason?: string | null; note?: string | null }, now: Date): UnidasAcao | null {
  const outcome = String(e.outcome || '').toUpperCase()
  if (!['LOST', 'DISCARDED', 'RECYCLED'].includes(outcome)) return null
  const motivo = motivoUnidas(outcome, e.reason)
  // a Unidas exige um texto no envio para a fila de Resgate (não citar o sistema)
  let texto = limpa([e.reason ? `Motivo: ${limpa(e.reason, 120)}.` : '', limpa(e.note, 300)].filter(Boolean).join(' '), 450)
  if (texto.length < 30) texto = `${texto ? texto + ' ' : ''}Lead encerrado pelo consultor: ${motivo.toLowerCase()}.`.trim()
  return acao(now, { origem: 'ENCERRAMENTO', contato: 'NAO', agendar: null, comentario: null, finalizar: { motivo, texto } })
}

/** Contato recente pelo tipo da última interação (para decidir 👍/👎 numa tarefa). */
export function contatoDoTipo(tipo: string | null | undefined): 'SIM' | 'NAO' | null {
  const t = String(tipo ?? '').toUpperCase()
  return t === 'NO_CONTACT' ? 'NAO' : CONTATO_SIM.has(t) ? 'SIM' : null
}

export const MAX_TENTATIVAS = 5

export function parseFila(raw: unknown): UnidasAcao[] {
  return Array.isArray(raw) ? (raw.filter((a) => a && typeof a === 'object' && typeof (a as UnidasAcao).id === 'string') as UnidasAcao[]) : []
}

/** Resultado da execução: sucesso tira da fila; erro conta tentativa e desiste no limite. */
export function aplicarResultado(fila: UnidasAcao[], acaoId: string, ok: boolean, erro: string | null): { fila: UnidasAcao[]; desistiu: UnidasAcao | null } {
  const a = fila.find((x) => x.id === acaoId)
  if (!a) return { fila, desistiu: null }
  if (ok) return { fila: fila.filter((x) => x.id !== acaoId), desistiu: null }
  const t = a.tentativas + 1
  if (t >= MAX_TENTATIVAS) return { fila: fila.filter((x) => x.id !== acaoId), desistiu: { ...a, tentativas: t, ultimoErro: erro } }
  return { fila: fila.map((x) => (x.id === acaoId ? { ...x, tentativas: t, ultimoErro: limpa(erro, 200) || null } : x)), desistiu: null }
}
