// =============================================================================
// Etapas do acompanhamento por WhatsApp (leads da Unidas) — regras puras.
//
//   1ª mensagem (primeiro contato) → 2ª … 6ª → última (7ª) → encerrar
//
// A etapa só avança quando uma MENSAGEM é registrada (clique em "Enviar no
// WhatsApp" ou "Mandei a Nª mensagem"). Ligação sem resposta, lead tirado do
// atraso ("colocar em dia") e releitura da ficha NÃO avançam.
//
// Quando o cliente conversa, a sequência sai do "sem resposta" e segue a
// conversa (qualificação, visita, proposta...). Se ele parar de responder, volta
// da próxima mensagem que ainda não foi enviada — nunca para a 1ª.
// =============================================================================

import {
  type ContactResult, type NextStep, TEMPLATE_ALIASES,
  intoBusinessHours, nextStep, templateDaTentativa,
} from '@/lib/integrations/unidas-crm-core'

export const TOTAL_ETAPAS = 7
const NORMAL = Array.from({ length: TOTAL_ETAPAS }, (_, i) => templateDaTentativa(i + 1))
// carro já vendido: não dá para seguir oferecendo a mesma unidade
const VENDIDO = ['carro-vendido', 'tentativa-6', 'ultima-tentativa']
const ENTRE_REENVIOS_MS = 12 * 3600_000

/** Modelo do momento da conversa, conforme o último resultado registrado. */
const DA_CONVERSA: Record<string, { templateId: string; titulo: string }> = {
  CONVERSOU: { templateId: 'qualificacao', titulo: 'Em conversa: qualificar' },
  PEDIU_DEPOIS: { templateId: 'retomar-combinado', titulo: 'Retomar no dia combinado' },
  VISITA_AGENDADA: { templateId: 'lembrete-visita', titulo: 'Visita marcada: lembrar o cliente' },
  PROPOSTA_ENVIADA: { templateId: 'negociacao', titulo: 'Proposta enviada: cobrar retorno' },
}

const DEPOIS_DA_VISITA: Record<string, { templateId: string; titulo: string }> = {
  'confirmar-visita': DA_CONVERSA.VISITA_AGENDADA,
  'lembrete-visita': { templateId: 'pos-visita', titulo: 'Depois da visita: saber o que faltou' },
}

export interface MensagemEnviada { templateId: string; em: string }

export interface Etapa {
  /** Nº da mensagem na sequência (1 a total); null na conversa e no encerramento. */
  numero: number | null
  total: number
  templateId: string | null
  titulo: string
  /** Todas as mensagens foram enviadas sem retorno: hora de encerrar. */
  encerrar: boolean
  /** Quantas mensagens da sequência já foram enviadas. */
  enviadas: number
}

export function parseEnviadas(v: unknown): MensagemEnviada[] | null {
  if (!Array.isArray(v)) return null
  return v.flatMap((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : null
    return o && typeof o.templateId === 'string' && typeof o.em === 'string' ? [{ templateId: TEMPLATE_ALIASES[o.templateId] ?? o.templateId, em: o.em }] : []
  })
}

/** Posição na sequência normal (1 a 7) da mensagem mais avançada já enviada. */
function maisAvancada(ids: string[]): number {
  return ids.reduce((n, id) => Math.max(n, NORMAL.indexOf(id) + 1), 0)
}

/**
 * Leads atendidos antes deste controle: descobre as mensagens já enviadas pelo
 * histórico. Conta só mensagem registrada — "Lead em tratamento, nova tentativa
 * realizada" (o sistema colocando em dia) e ligação não contam.
 */
export function inferirEnviadas(historico: { result?: string | null; summary?: string | null; occurredAt: Date }[]): MensagemEnviada[] {
  let registradas = 0, maior = 0
  let ultima: Date | null = null
  for (const i of historico) {
    const m = /Mandei mensagem no WhatsApp[^()]{0,120}\((?:(\d)ª|(última)) tentativa\)/i.exec(i.summary ?? '')
    if (i.result !== 'WHATSAPP_ENVIADO' && !m) continue
    if (i.result === 'WHATSAPP_ENVIADO') registradas++
    if (m) maior = Math.max(maior, m[2] ? TOTAL_ETAPAS : Number(m[1]))
    if (!ultima || i.occurredAt > ultima) ultima = i.occurredAt
  }
  const n = Math.min(TOTAL_ETAPAS, Math.max(registradas, maior))
  return ultima ? NORMAL.slice(0, n).map((templateId) => ({ templateId, em: ultima!.toISOString() })) : []
}

/** Etapa em que o lead está agora = a próxima mensagem a enviar. */
export function etapaAtual(a: { enviadas: MensagemEnviada[]; vendido?: boolean; ultimoResultado?: string | null }): Etapa {
  const ids = a.enviadas.map((e) => e.templateId)
  const conversa = a.ultimoResultado ? DA_CONVERSA[a.ultimoResultado] : undefined
  if (conversa) return { numero: null, total: TOTAL_ETAPAS, ...conversa, encerrar: false, enviadas: maisAvancada(ids) }
  // visita: confirmou → lembrar no dia → falar depois da visita
  const daVisita = DEPOIS_DA_VISITA[ids[ids.length - 1] ?? '']
  if (daVisita) return { numero: null, total: TOTAL_ETAPAS, ...daVisita, encerrar: false, enviadas: maisAvancada(ids) }

  if (a.vendido) {
    const feitas = VENDIDO.filter((id) => ids.includes(id)).length
    const templateId = VENDIDO.find((id) => !ids.includes(id)) ?? null
    if (!templateId || ids.includes('ultima-tentativa')) return fim(VENDIDO.length, feitas)
    return { numero: feitas + 1, total: VENDIDO.length, templateId, titulo: `${feitas + 1}ª de ${VENDIDO.length}: carro já vendido`, encerrar: false, enviadas: feitas }
  }

  // já houve mensagem ou conversa fora da sequência: o primeiro contato já foi feito
  const n = Math.max(maisAvancada(ids), ids.length ? 1 : 0)
  if (n >= TOTAL_ETAPAS) return fim(TOTAL_ETAPAS, TOTAL_ETAPAS)
  const numero = n + 1
  return {
    numero, total: TOTAL_ETAPAS, templateId: templateDaTentativa(numero), encerrar: false, enviadas: n,
    titulo: numero === 1 ? `1ª de ${TOTAL_ETAPAS}: primeiro contato` : numero === TOTAL_ETAPAS ? 'Última mensagem antes de encerrar' : `${numero}ª de ${TOTAL_ETAPAS}`,
  }
}
function fim(total: number, enviadas: number): Etapa {
  return { numero: null, total, templateId: null, titulo: 'Encerrar: todas as mensagens enviadas sem retorno', encerrar: true, enviadas }
}

/** Modelo que o clique representa: a tentativa marcada manda sobre o modelo da sequência. */
export function modeloEnviado(templateId: string | null | undefined, tentativa: number | null | undefined): string {
  const id = templateId ? TEMPLATE_ALIASES[templateId] ?? templateId : null
  if (tentativa && (!id || NORMAL.includes(id))) return templateDaTentativa(tentativa)
  return id ?? NORMAL[0]
}

/** O mesmo modelo registrado de novo em menos de 12 h: clique repetido, não é outra etapa. */
export function ehRepetida(enviadas: MensagemEnviada[], templateId: string, now: Date): boolean {
  return enviadas.some((e) => e.templateId === templateId && now.getTime() - new Date(e.em).getTime() < ENTRE_REENVIOS_MS)
}

/** Depois de enviar uma mensagem: quando e qual é a próxima (ou o encerramento). */
export function passoDepoisDaMensagem(enviadas: MensagemEnviada[], vendido: boolean, now: Date, pendenteEm: Date | null = null): NextStep {
  const e = etapaAtual({ enviadas, vendido })
  // depois da última mensagem o cliente ainda tem 2 dias para responder
  if (e.encerrar) return { ...nextStep('PEDIU_DEPOIS', 0, now)!, title: 'Encerrar atendimento (sem retorno das mensagens)', type: 'FOLLOW_UP', templateId: null }
  if (e.numero === null) {
    // visita confirmada: o lembrete continua no horário que já estava marcado
    const marcado = e.templateId === 'lembrete-visita' && pendenteEm && pendenteEm > now ? pendenteEm : null
    return { dueAt: marcado ?? nextStep('CONVERSOU', 0, now)!.dueAt, title: e.titulo, type: 'WHATSAPP', templateId: e.templateId }
  }
  const base = nextStep('WHATSAPP_ENVIADO', vendido ? 2 : e.enviadas - 1, now)!
  return vendido ? { ...base, title: `Mensagem ${e.titulo}`, templateId: e.templateId } : base
}

/**
 * Ligação sem resposta: não avança a etapa. Mantém o próximo passo que já estava
 * marcado para o futuro; senão a mensagem da etapa atual fica para daqui a 2 h.
 */
export function passoDepoisDaLigacao(etapa: Etapa, pendenteEm: Date | null, now: Date): NextStep {
  const dueAt = pendenteEm && pendenteEm.getTime() > now.getTime() ? pendenteEm : intoBusinessHours(new Date(now.getTime() + 2 * 3600_000))
  return { dueAt, title: etapa.encerrar ? 'Encerrar atendimento (sem retorno das mensagens)' : `Mensagem ${etapa.titulo}`, type: etapa.encerrar ? 'FOLLOW_UP' : 'WHATSAPP', templateId: etapa.templateId }
}

export const ehLigacao = (r: ContactResult) => r === 'LIGACAO_SEM_RESPOSTA' || r === 'LIGACAO_MAL_SUCEDIDA'
