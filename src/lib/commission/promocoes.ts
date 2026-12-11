// =============================================================================
// commission/promocoes.ts — PROMOÇÕES de comissão (puro, testável)
//
// Uma promoção vale para fichas FATURADAS entre `inicio` e `fim` (data do
// faturamento, dia de São Paulo) e só quando está LIGADA. Alcance:
//   TODAS     → toda ficha faturada no período
//   MARCADAS  → só as fichas marcadas à mão (ex.: carro TP / tempo de pátio,
//               que a Ficha Única não informa)
//   PLACAS    → só as placas da lista (ex.: a lista de TP que a Unidas manda)
//   CUPOM     → fichas cujo cupom de desconto começa com um dos prefixos
//               (ex.: SUPERTP → SUPERTP7KDEZ26) ou marcadas à mão
// Início/término em branco = sem limite daquele lado.
// Efeitos (em branco = não mexe):
//   comissaoPct → % da comissão principal do vendedor (ex.: 1,6 no lugar de 0,8)
//   itens       → valor promocional de cada item do trimestral (retorno R1–R5,
//                 SPF, seguro, DOC, garantia, laudo, troca)
// Promoção nunca reduz: vale o MAIOR entre o normal e as promoções que casam.
// =============================================================================

import type { TrimestralValores } from './trimestral'

export type AlcancePromocao = 'TODAS' | 'MARCADAS' | 'PLACAS' | 'CUPOM'

export interface ItensPromocao {
  retorno: [number | null, number | null, number | null, number | null, number | null]
  spf: number | null
  seguroAuto: number | null
  doc: number | null
  garantia: number | null
  laudo: number | null
  troca: number | null
  starglass: number | null
}

export interface Promocao {
  id: string
  nome: string
  ativo: boolean
  inicio: string | null // 'AAAA-MM-DD'
  fim: string | null    // 'AAAA-MM-DD' (inclusive)
  alcance: AlcancePromocao
  placas: string[]
  cupons: string[]          // prefixos do cupom (alcance CUPOM), ex.: ['SUPERTP']
  comissaoPct: number | null
  itens: ItensPromocao
  obs: string | null
}

export interface PromocoesConfig { promocoes: Promocao[] }

export const ITENS_PROMO_VAZIOS: ItensPromocao = {
  retorno: [null, null, null, null, null], spf: null, seguroAuto: null, doc: null, garantia: null, laudo: null, troca: null, starglass: null,
}

/** Promoção TP já cadastrada, DESLIGADA (aguardando confirmação). */
export const DEFAULT_PROMOCOES: PromocoesConfig = {
  promocoes: [{
    id: 'tp', nome: 'Carros TP (tempo de pátio) — comissão em dobro', ativo: false,
    inicio: null, fim: null, alcance: 'MARCADAS', placas: [], cupons: [], comissaoPct: 1.6,
    itens: { ...ITENS_PROMO_VAZIOS, retorno: [null, null, null, null, null] },
    obs: 'A confirmar com a Unidas. Marque as fichas de carro TP (ou cole a lista de placas).',
  }],
}

const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100
export const normCupom = (c: string | null | undefined) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const normPlaca = (p: string | null | undefined) => String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const DIA = /^\d{4}-\d{2}-\d{2}$/

function num(v: unknown, max: number): number | null {
  if (v == null || v === '') return null
  const x = Number(typeof v === 'string' ? v.replace(/\./g, '').replace(',', '.') : v)
  return Number.isFinite(x) && x >= 0 ? Math.min(max, r2(x)) : null
}

export function normalizePromocao(raw: unknown, i = 0): Promocao {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const it = (o.itens && typeof o.itens === 'object' ? o.itens : {}) as Record<string, unknown>
  const ret = Array.isArray(it.retorno) ? it.retorno : []
  const alcance = (['TODAS', 'MARCADAS', 'PLACAS', 'CUPOM'] as const).includes(o.alcance as AlcancePromocao) ? (o.alcance as AlcancePromocao) : 'MARCADAS'
  const placasRaw = Array.isArray(o.placas) ? o.placas : typeof o.placas === 'string' ? o.placas.split(/[\s,;]+/) : []
  const cuponsRaw = Array.isArray(o.cupons) ? o.cupons : typeof o.cupons === 'string' ? o.cupons.split(/[\s,;]+/) : []
  const id = String(o.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `p${i + 1}`
  return {
    id,
    nome: String(o.nome ?? '').trim().slice(0, 120) || 'Promoção',
    ativo: o.ativo === true,
    inicio: typeof o.inicio === 'string' && DIA.test(o.inicio) ? o.inicio : null,
    fim: typeof o.fim === 'string' && DIA.test(o.fim) ? o.fim : null,
    alcance,
    placas: [...new Set(placasRaw.map((p) => normPlaca(String(p))).filter((p) => p.length >= 6))],
    cupons: [...new Set(cuponsRaw.map((c) => normCupom(String(c))).filter((c) => c.length >= 3))].slice(0, 20),
    comissaoPct: num(o.comissaoPct, 100),
    itens: {
      retorno: [0, 1, 2, 3, 4].map((k) => num(ret[k], 1e5)) as ItensPromocao['retorno'],
      spf: num(it.spf, 1e5), seguroAuto: num(it.seguroAuto, 1e5), doc: num(it.doc, 1e5),
      garantia: num(it.garantia, 1e5), laudo: num(it.laudo, 1e5), troca: num(it.troca, 1e5), starglass: num(it.starglass, 1e5),
    },
    obs: o.obs ? String(o.obs).trim().slice(0, 500) || null : null,
  }
}

export function normalizePromocoes(raw: unknown): PromocoesConfig {
  if (raw == null) return structuredClone(DEFAULT_PROMOCOES)
  const o = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const lista = Array.isArray(o.promocoes) ? o.promocoes : []
  const out: Promocao[] = []
  const ids = new Set<string>()
  lista.slice(0, 50).forEach((p, i) => {
    const n = normalizePromocao(p, i)
    while (ids.has(n.id)) n.id = `${n.id}-${i + 1}`
    ids.add(n.id)
    out.push(n)
  })
  return { promocoes: out }
}

/** Erros que impedem salvar (promoção ligada precisa de período válido). */
export function errosDaPromocao(p: Promocao): string[] {
  const e: string[] = []
  if (p.inicio && p.fim && p.fim < p.inicio) e.push(`"${p.nome}": o término é antes do início.`)
  if (p.ativo && p.alcance === 'PLACAS' && p.placas.length === 0) e.push(`"${p.nome}": cole as placas da promoção.`)
  if (p.ativo && p.alcance === 'CUPOM' && p.cupons.length === 0) e.push(`"${p.nome}": informe o começo do cupom (ex.: SUPERTP).`)
  const temItem = p.itens.retorno.some((v) => v != null) || (['spf', 'seguroAuto', 'doc', 'garantia', 'laudo', 'troca', 'starglass'] as const).some((k) => p.itens[k] != null)
  if (p.ativo && p.comissaoPct == null && !temItem) e.push(`"${p.nome}": defina a % da comissão ou o valor de algum item.`)
  return e
}

// ── Casamento ────────────────────────────────────────────────────────────────

export interface ContextoPromocao {
  faturadaEm: string | null // 'AAAA-MM-DD'
  placa: string | null
  cupom?: string | null     // cupom de desconto da ficha
  marcadas: string[]        // ids das promoções marcadas nesta ficha
}

export function promocaoVale(p: Promocao, ctx: ContextoPromocao): boolean {
  if (!p.ativo || !ctx.faturadaEm) return false
  if ((p.inicio && ctx.faturadaEm < p.inicio) || (p.fim && ctx.faturadaEm > p.fim)) return false
  if (p.alcance === 'TODAS') return true
  if (p.alcance === 'MARCADAS') return ctx.marcadas.includes(p.id)
  if (p.alcance === 'CUPOM') {
    const c = normCupom(ctx.cupom)
    return ctx.marcadas.includes(p.id) || (!!c && p.cupons.some((pre) => c.startsWith(pre)))
  }
  return !!ctx.placa && p.placas.includes(normPlaca(ctx.placa))
}

export function promocoesQueValem(cfg: PromocoesConfig | null | undefined, ctx: ContextoPromocao): Promocao[] {
  return (cfg?.promocoes ?? []).filter((p) => promocaoVale(p, ctx))
}

/** % promocional da comissão principal, se maior que a normal. */
export function comissaoPromocional(promos: Promocao[], pctNormal: number | null): { pct: number; promo: Promocao } | null {
  let best: { pct: number; promo: Promocao } | null = null
  for (const p of promos) {
    if (p.comissaoPct == null) continue
    if (pctNormal != null && p.comissaoPct <= pctNormal) continue
    if (!best || p.comissaoPct > best.pct) best = { pct: p.comissaoPct, promo: p }
  }
  return best
}

/** Tabela do trimestral com os valores promocionais (o maior vence). */
export function valoresComPromocao(base: TrimestralValores, promos: Promocao[]): { valores: TrimestralValores; aplicadas: string[] } {
  const v: TrimestralValores = { ...base, retorno: [...base.retorno] as TrimestralValores['retorno'] }
  const aplicadas = new Set<string>()
  for (const p of promos) {
    p.itens.retorno.forEach((x, i) => { if (x != null && x > v.retorno[i]) { v.retorno[i] = x; aplicadas.add(p.nome) } })
    for (const k of ['spf', 'seguroAuto', 'doc', 'garantia', 'laudo', 'troca', 'starglass'] as const) {
      const x = p.itens[k]
      if (x != null && x > v[k]) { v[k] = x; aplicadas.add(p.nome) }
    }
  }
  return { valores: v, aplicadas: [...aplicadas] }
}

/** Menor início e maior fim entre as promoções (para recalcular o que mudou). */
export function janelaDasPromocoes(...cfgs: Array<PromocoesConfig | null | undefined>): { de: string; ate: string } | null {
  let de: string | null = null, ate: string | null = null
  for (const c of cfgs) for (const p of c?.promocoes ?? []) {
    const i = p.inicio ?? '0000-01-01', f = p.fim ?? '9999-12-31' // em branco = sem limite
    if (!de || i < de) de = i
    if (!ate || f > ate) ate = f
  }
  return de && ate ? { de, ate } : null
}
