// =============================================================================
// commission/trimestral.ts — Comissão TRIMESTRAL dos agregados (puro, testável)
//
// Conta por TRIMESTRE do faturamento da ficha (jan–mar, abr–jun, jul–set,
// out–dez) e paga no dia 30 do mês seguinte ao fechamento (abr, jul, out, jan).
// Itens por ficha (valores editáveis na tabela da loja):
//   Retorno R1..R5 · SPF (seguro prestamista) · Seguro do carro · DOC
//   (despachante) · Garantia estendida · Laudo de entrada · Carro na troca
//   (trade-in) · Starglass.
// O que a Ficha Única mostra vem sozinho (troca, DOC, garantia, SPF e o retorno
// quando a ficha traz "Taxa de Retorno"); o resto é marcado à mão. A marcação
// manual sempre vence a automática.
// =============================================================================

import type { FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100

// ── Tabela de valores ────────────────────────────────────────────────────────

export interface TrimestralValores {
  retorno: [number, number, number, number, number] // R1..R5
  spf: number
  seguroAuto: number
  doc: number
  garantia: number
  laudo: number
  troca: number
  starglass: number
}

export const DEFAULT_TRIMESTRAL_VALORES: TrimestralValores = {
  retorno: [100, 200, 300, 400, 500],
  spf: 20,
  seguroAuto: 40,
  doc: 60,
  garantia: 60,
  laudo: 20,
  troca: 100,
  starglass: 10,
}

// ── Itens de uma ficha ───────────────────────────────────────────────────────

export interface ItensTrimestral {
  retorno: number | null // 1..5 (R1..R5) ou null
  spf: number            // quantidade de seguros prestamista fechados
  seguroAuto: number     // seguros do carro fechados
  doc: number            // 0/1: despachante vendido
  garantia: number       // 0/1: garantia estendida vendida
  laudo: number          // laudos cautelares (carro da troca)
  troca: number          // carros na troca
  starglass: number      // Starglass vendido
}
export type ManualTrimestral = Partial<ItensTrimestral>

export const ITENS_VAZIOS: ItensTrimestral = { retorno: null, spf: 0, seguroAuto: 0, doc: 0, garantia: 0, laudo: 0, troca: 0, starglass: 0 }

/** "R3", "r 3", "Retorno 3" → 3. */
export function nivelRetorno(txt: string | null | undefined): number | null {
  const m = String(txt ?? '').match(/(?:^|[^a-z0-9])r(?:etorno)?\s*([1-5])\b/i) ?? String(txt ?? '').match(/^\s*([1-5])\s*$/)
  return m ? Number(m[1]) : null
}

/** O que a Ficha Única já mostra. */
export function itensAutoDaFicha(f: Pick<FichaVenda, 'produtos' | 'parcelas'> | null | undefined): ItensTrimestral {
  if (!f) return { ...ITENS_VAZIOS }
  const produto = (re: RegExp) => (f.produtos ?? []).find((p) => re.test(fold(p.nome)) && p.incluso)
  const doc = produto(/despachante/)
  const gar = produto(/garantia/)
  const star = produto(/star\s*glass/)
  const fins = (f.parcelas ?? []).filter((p) => p.tipo === 'FINANCIAMENTO' && (p.valor ?? 0) > 0)
  const niveis = fins.map((p) => nivelRetorno(p.taxaRetorno)).filter((n): n is number => n != null)
  return {
    retorno: niveis.length ? Math.max(...niveis) : null,
    spf: fins.filter((p) => (p.prestamista ?? 0) > 0).length,
    seguroAuto: 0,
    doc: doc && !doc.gratuito ? 1 : 0,
    garantia: gar && !gar.gratuito ? 1 : 0,
    laudo: 0,
    troca: (f.parcelas ?? []).filter((p) => p.tipo === 'TROCA').length,
    starglass: star && !star.gratuito ? 1 : 0,
  }
}

export function aplicarManual(auto: ItensTrimestral, manual: ManualTrimestral | null | undefined): ItensTrimestral {
  const out = { ...auto }
  if (!manual) return out
  for (const k of Object.keys(ITENS_VAZIOS) as Array<keyof ItensTrimestral>) {
    if (!(k in manual)) continue
    const v = manual[k]
    if (k === 'retorno') out.retorno = v == null ? null : Math.min(5, Math.max(1, Math.round(Number(v)))) || null
    else out[k] = Math.max(0, Math.round(Number(v) || 0)) as never
  }
  return out
}

export interface LinhaTrimestral { item: keyof ItensTrimestral; rotulo: string; qtd: number; unitario: number; valor: number }

export const ROTULOS: Record<keyof ItensTrimestral, string> = {
  retorno: 'Retorno', spf: 'SPF (prestamista)', seguroAuto: 'Seguro do carro', doc: 'DOC (despachante)',
  garantia: 'Garantia estendida', laudo: 'Laudo de entrada', troca: 'Carro na troca (trade-in)', starglass: 'Starglass',
}

export function valorDosItens(it: ItensTrimestral, v: TrimestralValores): { linhas: LinhaTrimestral[]; total: number } {
  const linhas: LinhaTrimestral[] = []
  if (it.retorno) {
    const unit = v.retorno[it.retorno - 1] ?? 0
    linhas.push({ item: 'retorno', rotulo: `Retorno R${it.retorno}`, qtd: 1, unitario: unit, valor: unit })
  }
  for (const k of ['spf', 'seguroAuto', 'doc', 'garantia', 'laudo', 'troca', 'starglass'] as const) {
    if (it[k] > 0) linhas.push({ item: k, rotulo: ROTULOS[k], qtd: it[k], unitario: v[k], valor: r2(it[k] * v[k]) })
  }
  return { linhas, total: r2(linhas.reduce((s, l) => s + l.valor, 0)) }
}

// ── Trimestres ───────────────────────────────────────────────────────────────

export interface Trimestre {
  key: string        // '2026-T4'
  ano: number
  tri: 1 | 2 | 3 | 4
  label: string      // '4º tri/2026 (out–dez)'
  meses: string[]    // ['2026-10','2026-11','2026-12']
  pagamentoEm: string // '2027-01-30'
}

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export function trimestrePorChave(key: string, diaPagamento = 30): Trimestre | null {
  const m = key.match(/^(\d{4})-T([1-4])$/)
  if (!m) return null
  const ano = Number(m[1]), tri = Number(m[2]) as 1 | 2 | 3 | 4
  const m0 = (tri - 1) * 3 // mês inicial 0-based
  const meses = [0, 1, 2].map((i) => `${ano}-${String(m0 + i + 1).padStart(2, '0')}`)
  const pa = tri === 4 ? ano + 1 : ano
  const pm = tri === 4 ? 1 : m0 + 4 // mês seguinte ao fim (1-based)
  const ultimo = new Date(Date.UTC(pa, pm, 0)).getUTCDate()
  const dia = Math.min(Math.max(1, diaPagamento), ultimo)
  return {
    key, ano, tri,
    label: `${tri}º tri/${ano} (${MESES_CURTOS[m0]}–${MESES_CURTOS[m0 + 2]})`,
    meses,
    pagamentoEm: `${pa}-${String(pm).padStart(2, '0')}-${String(dia).padStart(2, '0')}`,
  }
}

/** Trimestre de uma data, no fuso de São Paulo. */
export function trimestreDaData(d: Date, diaPagamento = 30): Trimestre {
  const sp = new Date(d.getTime() - 3 * 3600_000)
  const ano = sp.getUTCFullYear(), tri = Math.floor(sp.getUTCMonth() / 3) + 1
  return trimestrePorChave(`${ano}-T${tri}`, diaPagamento)!
}

/** Trimestre pago no mês 'AAAA-MM' (ex.: '2027-01' → '2026-T4'), ou null. */
export function trimestrePagoNoMes(mes: string, diaPagamento = 30): Trimestre | null {
  const [a, m] = mes.split('-').map(Number)
  if (![1, 4, 7, 10].includes(m)) return null
  return m === 1 ? trimestrePorChave(`${a - 1}-T4`, diaPagamento) : trimestrePorChave(`${a}-T${(m - 1) / 3}`, diaPagamento)
}
