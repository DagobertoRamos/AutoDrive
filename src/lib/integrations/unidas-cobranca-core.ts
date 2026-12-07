// =============================================================================
// Leads da Unidas — cobrança até atender (regras puras, sem banco).
// Chegou o lead → "atenda agora para não atrasar" (aviso de lead novo).
// Sem atendimento → avisa aos 10, 30, 45, 60 e 90 min e, depois, a cada 30 min
// até 8 h. Só no horário de trabalho (7h–21h, São Paulo).
// Atendido = saiu de NEW/ASSIGNED (etapa mudou na Ficha Única ou no AutoDrive)
// ou tem contato registrado (lastContactAt).
// =============================================================================

export const ESCADA_MIN: number[] = [10, 30, 45, 60, 90, ...Array.from({ length: 13 }, (_, i) => 120 + i * 30)] // até 480 min
export const COBRANCA_MAX_MIN = ESCADA_MIN[ESCADA_MIN.length - 1]
export const HORA_INICIO = 7
export const HORA_FIM = 21

export interface LeadCobranca { id: string; status: string; lastContactAt: Date | null; createdAt: Date }

export function atendido(l: Pick<LeadCobranca, 'status' | 'lastContactAt'>): boolean {
  return !!l.lastContactAt || !['NEW', 'ASSIGNED'].includes(l.status)
}

export function emHorarioDeTrabalho(now: Date): boolean {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(now))
  return h >= HORA_INICIO && h < HORA_FIM
}

/**
 * Próximo degrau a avisar. `enviados` = quantos degraus já foram avisados.
 * Se o cron atrasou e passaram vários degraus, avisa só o mais recente.
 */
export function degrauDevido(createdAt: Date, enviados: number, now: Date): { degrau: number; minutos: number } | null {
  const passou = (now.getTime() - createdAt.getTime()) / 60_000
  if (passou > COBRANCA_MAX_MIN + 30) return null
  let devido = -1
  for (let i = 0; i < ESCADA_MIN.length; i++) if (ESCADA_MIN[i] <= passou) devido = i
  if (devido < enviados) return null
  return { degrau: devido, minutos: ESCADA_MIN[devido] }
}

/** "10 minutos", "1 hora", "1 hora e meia", "2 horas", "2 horas e meia". */
export function textoTempo(min: number): string {
  if (min < 60) return `${min} minutos`
  const h = Math.floor(min / 60), meia = min % 60 >= 30
  return `${h} hora${h > 1 ? 's' : ''}${meia ? ' e meia' : ''}`
}

export function textoCobranca(nome: string, minutos: number, extra?: string | null): { title: string; message: string } {
  return {
    title: `Lead atrasado há ${textoTempo(minutos)}`,
    message: `${nome}${extra ? ` (${extra})` : ''} ainda não foi atendido. Atenda agora: o cliente está esperando há ${textoTempo(minutos)}.`,
  }
}

/** Estado por tenant: { <leadId>: degraus já avisados }. Some quem foi atendido ou passou do prazo. */
export function parseCobranca(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (Number.isInteger(v) && (v as number) > 0) out[k] = v as number
  return out
}
