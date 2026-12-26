// =============================================================================
// Acompanhamento do FANDI — regras puras (sem banco), testáveis.
//
// O robô (extensão do PC da loja) lê o monitor do FANDI e manda, por ficha:
//   • a operação "líder" (a linha do monitor) e as coligadas (uma por banco que
//     a mesa automática tentou);
//   • a aprovação (visão geral da melhor aprovada), o histórico e as mensagens.
// Aqui isso vira UM status da análise no AutoDrive.
//
// Grupos do FANDI (MonitoracaoService/ObterSituacoesFichas360):
//   F = fila · A = em análise · R = recusada · AP = aprovada · FT = faturada/paga
//   (C = cancelada — não muda nada sozinho, só informa)
// =============================================================================

import type { AttemptStatus } from './status-core'

export type FandiGrupo = 'F' | 'A' | 'R' | 'AP' | 'FT' | 'C'
const GRUPOS: FandiGrupo[] = ['F', 'A', 'R', 'AP', 'FT', 'C']

export interface FandiOp {
  id: number
  banco?: string | null
  situacao?: string | null
  codigo?: number | null
  grupo?: string | null
  parcela?: number | null
  prazo?: number | null
  entrada?: number | null
  financiado?: number | null
  alteradoEm?: string | null // "2026-12-05 15:57:00" (hora de Brasília) ou ISO
}

export interface FandiAprovacao {
  id: number
  banco?: string | null
  parcela?: number | null
  prazo?: number | null
  taxa?: number | null
  entrada?: number | null
  financiado?: number | null
  validadeDias?: number | null
  contrato?: string | null
}

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().trim()

/** A operação "ORIGINAL" (condição pedida pela loja, banco "Empresa") não é resposta de banco. */
export const ehOriginal = (op: FandiOp) => /^ORIGINAL\b/.test(norm(op.situacao))

/** Grupo da operação: o que o robô mandou (tabela do FANDI) ou, sem ele, pelo nome da situação. */
/** Ficha parada no meio do cadastro no FANDI (não foi enviada a nenhum banco). */
export const ehRascunho = (op: FandiOp) => /RASCUNHO|CONDICOES|QUEST\.|MENU\.?SELL|SOLIC\. ?TAXA/.test(norm(op.situacao))

export function grupoDe(op: FandiOp): FandiGrupo | null {
  if (ehOriginal(op) || ehRascunho(op)) return null
  // O FANDI põe "APROV. NÃO PAGO" no grupo das faturadas: aprovada, mas o banco não pagou.
  if (/NAO (PAGO|FATURAD)/.test(norm(op.situacao))) return 'AP'
  const g = norm(op.grupo) as FandiGrupo
  if (GRUPOS.includes(g)) return g
  const s = norm(op.situacao)
  if (!s) return null
  if (/CANCEL/.test(s)) return 'C'
  if (/RECUS|NEGAD|REPROV/.test(s)) return 'R'
  if (/PAGO|FATURAD|DOC RECEBIDO|DOC FISICO/.test(s)) return 'FT'
  if (/APROV|CONTRATO|FORMALIZ|PAGAMENTO|CONFERENC|DOC ENVIADO|AUT\.? ?FATUR/.test(s)) return 'AP'
  if (/FILA|TAXA|INTEG/.test(s)) return 'F'
  return 'A'
}

/** "2026-12-05 15:57:00" (Brasília, sem fuso) ou "05/12/2026 15:57:00" → Date. */
export function dataFandi(s: string | null | undefined): Date | null {
  if (!s) return null
  const t = String(s).trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}-03:00`)
  m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}-03:00`)
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? null : d
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const banco = (op: FandiOp | FandiAprovacao | null | undefined) => (op?.banco && !/^EMPRESA$/i.test(op.banco) ? op.banco : null)

export interface FandiResumo {
  /** Status da análise no AutoDrive (null = não muda sozinho). */
  status: AttemptStatus | null
  faturada: boolean
  /** Melhor operação aprovada (menor parcela), quando houver. */
  melhor: FandiOp | null
  /** Frase curta para a linha do tempo/tela. */
  texto: string
  /** Momento da última mudança no FANDI (para não desfazer uma mudança manual mais nova). */
  alteradoEm: Date | null
  /** A ficha está só em rascunho no FANDI (não foi enviada). */
  rascunho?: boolean
}

/** Junta líder + coligadas num status só. */
export function resumirFandi(lider: FandiOp, coligadas: FandiOp[] = []): FandiResumo {
  const vistos = new Set<number>()
  const ops = [lider, ...coligadas].filter((o) => o && typeof o.id === 'number' && !vistos.has(o.id) && (vistos.add(o.id), true))
  const comGrupo = ops.map((o) => ({ o, g: grupoDe(o) })).filter((x): x is { o: FandiOp; g: FandiGrupo } => !!x.g)
  const datas = ops.map((o) => dataFandi(o.alteradoEm)).filter((d): d is Date => !!d)
  const alteradoEm = datas.length ? new Date(Math.max(...datas.map((d) => d.getTime()))) : null
  const de = (gs: FandiGrupo[]) => comGrupo.filter((x) => gs.includes(x.g)).map((x) => x.o)

  const aprovadas = de(['AP', 'FT'])
  if (aprovadas.length) {
    const faturada = de(['FT']).length > 0
    const melhor = [...aprovadas].sort((a, b) => (a.parcela && a.parcela > 0 ? a.parcela : Infinity) - (b.parcela && b.parcela > 0 ? b.parcela : Infinity))[0]
    const cond = melhor.prazo && melhor.parcela ? ` — ${melhor.prazo}x de ${brl(melhor.parcela)}` : melhor.parcela ? ` — parcela ${brl(melhor.parcela)}` : ''
    return { status: 'APROVADA', faturada, melhor, alteradoEm, texto: `${faturada ? 'Paga/faturada' : 'Aprovada'}${banco(melhor) ? ` no ${banco(melhor)}` : ''}${cond}${melhor.situacao ? ` (${melhor.situacao})` : ''}` }
  }
  const andamento = de(['F', 'A'])
  if (andamento.length) {
    const lg = grupoDe(lider)
    if (lg === 'A' && /PENDENT/.test(norm(lider.situacao))) {
      return { status: 'PENDENTE', faturada: false, melhor: null, alteradoEm, texto: `Pendente${banco(lider) ? ` no ${banco(lider)}` : ''} — ${lider.situacao}` }
    }
    const soFila = andamento.every((o) => grupoDe(o) === 'F')
    const recusas = de(['R']).length
    const onde = andamento.map(banco).filter(Boolean).join(', ')
    return {
      status: soFila ? 'ENVIADA' : 'EM_ANALISE', faturada: false, melhor: null, alteradoEm,
      texto: `${soFila ? 'Na fila do FANDI' : 'Em análise'}${onde ? ` (${onde})` : ''}${recusas ? ` · ${recusas} banco(s) já recusaram` : ''}`,
    }
  }
  const recusadas = de(['R'])
  if (recusadas.length && recusadas.length === comGrupo.length) {
    const nomes = [...new Set(recusadas.map(banco).filter(Boolean))]
    return { status: 'RECUSADA', faturada: false, melhor: null, alteradoEm, texto: `Recusada${nomes.length ? ` em ${nomes.length} banco(s): ${nomes.join(', ')}` : ''}` }
  }
  if (!comGrupo.length && ehRascunho(lider)) return { status: null, faturada: false, melhor: null, alteradoEm, rascunho: true, texto: `Ficha em rascunho no FANDI (${lider.situacao}) — não foi enviada a nenhum banco. Termine o envio no FANDI ou dispare de novo.` }
  if (de(['C']).length) return { status: null, faturada: false, melhor: null, alteradoEm, texto: 'Cancelada no FANDI — confira se foi substituída por outra ficha.' }
  return { status: null, faturada: false, melhor: null, alteradoEm, texto: lider.situacao ? `FANDI: ${lider.situacao}` : 'Sem situação no FANDI' }
}

/** Mensagens que não interessam à loja (geradas pelo próprio FANDI ao espalhar a ficha). */
export const mensagemRuido = (texto: string | null | undefined) => /^opera[cç][aã]o gerada a partir da opera[cç][aã]o/i.test(String(texto ?? '').trim())

/** Placa sem traço/espaço, maiúscula. */
export const placaNorm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Folga entre digitar no FANDI e abrir a ficha no AutoDrive (a ficha pode nascer um pouco depois). */
export const FOLGA_INCLUSAO_MS = 30 * 60_000

/** Quando a operação entrou no FANDI (1º histórico; senão a alteração mais antiga). */
export function inclusaoFandi(f: { lider: FandiOp; coligadas?: FandiOp[] | null; historico?: { em?: string | null }[] | null }): Date | null {
  if (f.historico?.length) { const d = dataFandi(f.historico[0].em); if (d) return d }
  const datas = [f.lider, ...(f.coligadas ?? [])].map((o) => dataFandi(o.alteradoEm)).filter((d): d is Date => !!d)
  return datas.length ? new Date(Math.min(...datas.map((d) => d.getTime()))) : null
}

/**
 * Cada ficha tem a SUA operação no FANDI. Achada só pelo CPF, a operação não pode
 * ser de antes da ficha existir (era de outra ficha do mesmo cliente).
 */
export function operacaoAnteriorAFicha(inclusao: Date | null, fichaCriadaEm: Date): boolean {
  return !!inclusao && inclusao.getTime() < fichaCriadaEm.getTime() - FOLGA_INCLUSAO_MS
}

const VERBO: Record<FandiGrupo, string> = { F: 'entrou na fila', A: 'em análise', R: 'recusou', AP: 'aprovou', FT: 'pagou/faturou', C: 'cancelou' }

/**
 * O que mudou banco a banco entre duas leituras (para avisar a loja na hora).
 * Só conta o que interessa: aprovou, recusou, pagou, cancelou e pendência.
 * Banco novo (coligada criada pela mesa) só conta se já chegou com resposta.
 */
export function mudancasBancos(antes: FandiOp[] = [], agora: FandiOp[] = []): string[] {
  const ant = new Map(antes.filter((o) => o && typeof o.id === 'number').map((o) => [o.id, o]))
  const out: string[] = []
  for (const o of agora) {
    if (!o || typeof o.id !== 'number' || ehOriginal(o)) continue
    const g = grupoDe(o)
    if (!g) continue
    const a = ant.get(o.id)
    const ga = a ? grupoDe(a) : null
    const pend = g === 'A' && /PENDENT/.test(norm(o.situacao))
    const pendAntes = !!a && ga === 'A' && /PENDENT/.test(norm(a.situacao))
    if (g === ga && pend === pendAntes) continue
    if (!['R', 'AP', 'FT', 'C'].includes(g) && !pend) continue
    const nome = banco(o) ?? `operação ${o.id}`
    const cond = g === 'AP' && o.parcela ? ` — ${o.prazo ? `${o.prazo}x de ` : 'parcela '}${brl(o.parcela)}` : ''
    out.push(pend ? `${nome}: pendência (${o.situacao})` : `${nome} ${VERBO[g]}${cond}`)
  }
  return out
}
