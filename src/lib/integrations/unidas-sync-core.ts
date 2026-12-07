// =============================================================================
// Importação automática da Ficha Única (Unidas) — regras puras de status.
//
// A extensão, a cada 10 min (7h–21h), importa os leads e manda um sinal de vida:
//   OK         leu e importou
//   DESLOGADO  a Ficha Única pediu login (Microsoft) — só o vendedor resolve
//   ERRO       outra falha (página não carregou, tabela mudou...)
// O watchdog (cron) marca PARADO quando os sinais somem: PC/Chrome desligado.
//
// Aqui só se decide o próximo estado e SE avisa o vendedor — sem banco.
// =============================================================================

export type SyncEstado = 'OK' | 'DESLOGADO' | 'ERRO' | 'PARADO'
export type Aviso = 'DESLOGADO' | 'RECONECTADO' | 'ERRO' | 'PARADO'

export interface SyncState {
  estado: SyncEstado
  ultimoSinal: string | null // ISO
  ultimoOk: string | null
  mensagem: string | null
  errosSeguidos: number
  avisadoEm: string | null // último aviso do problema atual
  ultimaImportacao: { created: number; updated: number; at: string } | null
}

export const EMPTY_STATE: SyncState = {
  estado: 'OK', ultimoSinal: null, ultimoOk: null, mensagem: null, errosSeguidos: 0, avisadoEm: null, ultimaImportacao: null,
}

export function parseState(raw: unknown): SyncState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STATE }
  const r = raw as Record<string, unknown>
  const estado = ['OK', 'DESLOGADO', 'ERRO', 'PARADO'].includes(String(r.estado)) ? (r.estado as SyncEstado) : 'OK'
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const imp = r.ultimaImportacao && typeof r.ultimaImportacao === 'object' ? r.ultimaImportacao as SyncState['ultimaImportacao'] : null
  return {
    estado, ultimoSinal: s(r.ultimoSinal), ultimoOk: s(r.ultimoOk), mensagem: s(r.mensagem),
    errosSeguidos: Number(r.errosSeguidos) || 0, avisadoEm: s(r.avisadoEm), ultimaImportacao: imp,
  }
}

/** Reaviso enquanto o problema continuar (não lota o sino). */
export const REAVISO_MS = 2 * 3600_000
/** Erros seguidos antes de avisar (3 × 10 min = 30 min). */
export const ERROS_PARA_AVISAR = 3
/** Sem sinal por mais que isso = PARADO (rodada a cada 10 min + folga de uma rodada longa). */
export const SEM_SINAL_MS = 30 * 60_000

const passou = (iso: string | null, now: Date, ms: number) => !iso || now.getTime() - new Date(iso).getTime() >= ms

export interface SinalExtensao {
  estado: 'OK' | 'DESLOGADO' | 'ERRO'
  mensagem?: string | null
  created?: number
  updated?: number
}

/** Sinal da extensão → próximo estado + aviso (se houver). */
export function aplicarSinal(prev: SyncState, sinal: SinalExtensao, now: Date): { next: SyncState; aviso: Aviso | null } {
  const at = now.toISOString()
  const base: SyncState = { ...prev, ultimoSinal: at, mensagem: sinal.mensagem?.slice(0, 300) ?? null }

  if (sinal.estado === 'OK') {
    const vinhaComProblema = prev.estado !== 'OK' && !!prev.avisadoEm
    const imp = (sinal.created ?? 0) + (sinal.updated ?? 0) > 0 || sinal.created !== undefined
      ? { created: sinal.created ?? 0, updated: sinal.updated ?? 0, at }
      : prev.ultimaImportacao
    return {
      next: { ...base, estado: 'OK', ultimoOk: at, errosSeguidos: 0, avisadoEm: null, ultimaImportacao: imp },
      aviso: vinhaComProblema ? 'RECONECTADO' : null,
    }
  }

  if (sinal.estado === 'DESLOGADO') {
    const novo = prev.estado !== 'DESLOGADO'
    const avisar = novo || passou(prev.avisadoEm, now, REAVISO_MS)
    return {
      next: { ...base, estado: 'DESLOGADO', errosSeguidos: 0, avisadoEm: avisar ? at : prev.avisadoEm },
      aviso: avisar ? 'DESLOGADO' : null,
    }
  }

  // ERRO
  const erros = (prev.estado === 'ERRO' ? prev.errosSeguidos : 0) + 1
  const avisar = erros >= ERROS_PARA_AVISAR && (prev.estado !== 'ERRO' || !prev.avisadoEm || passou(prev.avisadoEm, now, REAVISO_MS))
  return {
    next: { ...base, estado: 'ERRO', errosSeguidos: erros, avisadoEm: avisar ? at : (prev.estado === 'ERRO' ? prev.avisadoEm : null) },
    aviso: avisar ? 'ERRO' : null,
  }
}

/** Horário de atendimento da loja (SP): seg–sex 9h–18h30, sáb 9h–18h. */
export function emExpediente(now: Date): boolean {
  const sp = new Date(now.getTime() - 3 * 3600_000)
  const dow = sp.getUTCDay()
  const min = sp.getUTCHours() * 60 + sp.getUTCMinutes()
  if (dow === 0) return false
  const fim = dow === 6 ? 18 * 60 : 18 * 60 + 30
  return min >= 9 * 60 && min < fim
}

/** Watchdog: sinais sumiram em horário de expediente → PARADO (avisa uma vez). */
export function verificarSilencio(prev: SyncState, now: Date): { next: SyncState; aviso: Aviso | null } | null {
  if (!prev.ultimoSinal) return null // nunca ligou a importação automática
  if (!emExpediente(now)) return null
  if (!passou(prev.ultimoSinal, now, SEM_SINAL_MS)) return null
  if (prev.estado === 'PARADO') {
    if (!passou(prev.avisadoEm, now, REAVISO_MS)) return null
    return { next: { ...prev, avisadoEm: now.toISOString() }, aviso: 'PARADO' }
  }
  if (prev.estado === 'DESLOGADO') return null // já avisado como deslogado
  return { next: { ...prev, estado: 'PARADO', avisadoEm: now.toISOString() }, aviso: 'PARADO' }
}

export const TEXTO_AVISO: Record<Aviso, { title: string; message: string; type: 'ERRO_INTEGRACAO' | 'SISTEMA' }> = {
  DESLOGADO: {
    title: 'Ficha Única desconectada',
    message: 'A Ficha Única da Unidas pediu login de novo. Entre no Chrome do seu PC para os leads voltarem a chegar no AutoDrive.',
    type: 'ERRO_INTEGRACAO',
  },
  PARADO: {
    title: 'Importação de leads da Unidas parada',
    message: 'Faz mais de 20 minutos que o PC não envia os leads da Ficha Única. Confira se o computador e o Chrome estão ligados.',
    type: 'ERRO_INTEGRACAO',
  },
  ERRO: {
    title: 'Erro ao ler a Ficha Única',
    message: 'A importação automática dos leads da Unidas está falhando há 15 minutos. Abra a Ficha Única no PC para conferir.',
    type: 'ERRO_INTEGRACAO',
  },
  RECONECTADO: {
    title: 'Ficha Única reconectada',
    message: 'A importação automática dos leads da Unidas voltou a funcionar.',
    type: 'SISTEMA',
  },
}
