// =============================================================================
// Relatório de estoque — contas (PURO, testado). Mesmas faixas e situações do
// dashboard e da central "Precisa da sua atenção" (src/lib/dashboard/sources).
// =============================================================================

import { round2, sumMoney } from '@/lib/finance/money'
import { pct } from './period-core'

const DAY = 86_400_000

export const STOCK_STATUS_LABEL: Record<string, string> = {
  DISPONIVEL: 'Disponível', RESERVADO: 'Reservado', EM_NEGOCIACAO: 'Em negociação', EM_PROMOCAO: 'Em promoção', EM_ATACADO: 'Atacado',
  EM_SERVICO: 'Em serviço', BLOQUEADO: 'Bloqueado', PENDENTE_DOCUMENTACAO: 'Pendente de documentação', PENDENTE_AVALIACAO: 'Pendente de avaliação',
  PENDENTE_PREPARACAO: 'Pendente de preparação', EM_PRECIFICACAO: 'Em precificação', COMPRADO: 'Comprado', VENDIDO: 'Vendido', CANCELADO: 'Cancelado', DEVOLVIDO: 'Devolvido',
}
export const ORIGIN_SHORT: Record<string, string> = { OWN: 'Próprio', PARTNER: 'Loja parceira', PRIVATE: 'Particular' }

/** Dias de estoque contando o de hoje; por isso "mais de 90" bate com o corte do dashboard. */
export const stockDays = (entry: Date | null, at: Date): number | null => (entry ? Math.max(0, Math.ceil((at.getTime() - entry.getTime()) / DAY)) : null)

export const BANDS = [
  { key: 'ate30', label: 'Até 30 dias', max: 30 }, { key: 'de31a60', label: '31 a 60 dias', max: 60 },
  { key: 'de61a90', label: '61 a 90 dias', max: 90 }, { key: 'acima90', label: 'Mais de 90 dias', max: Infinity },
] as const
/** Sem data de entrada conta como recém-chegado, igual ao dashboard. */
export const bandOf = (days: number | null) => BANDS.find((b) => (days ?? 0) <= b.max)!.key

export interface StockCar { days: number | null; price: number }
export const agingBands = (cars: StockCar[]) => BANDS.map(({ key, label }) => {
  const list = cars.filter((c) => bandOf(c.days) === key)
  return { key, label, count: list.length, value: sumMoney(list.map((c) => c.price)) }
})

export const average = (list: (number | null)[]): number | null => {
  const known = list.filter((x): x is number => x != null)
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null
}

/** Agrupa e soma; do maior para o menor. */
export function tally<T>(rows: T[], keyOf: (r: T) => string, labelOf: (k: string) => string, valueOf: (r: T) => number = () => 0) {
  const map = new Map<string, T[]>()
  for (const r of rows) { const k = keyOf(r), list = map.get(k); if (list) list.push(r); else map.set(k, [r]) }
  return [...map].map(([key, list]) => ({ key, label: labelOf(key), count: list.length, value: sumMoney(list.map(valueOf)) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
}

/** Margem prevista: preço de hoje − (compra ou repasse + preparação). Sem compra informada não há margem. */
export function expectedMargin(price: number, purchase: number | null, prep: number) {
  if (!purchase || purchase <= 0 || price <= 0) return null
  const cost = round2(purchase + prep), margin = round2(price - cost)
  return { cost, margin, marginPct: pct(margin, price) }
}

/** No ritmo do período, em quantos dias o estoque atual seria vendido. */
export const coverageDays = (inStock: number, sold: number, days: number): number | null => (sold > 0 && days > 0 ? Math.round((inStock * days) / sold) : null)

/** Vendidos por modelo: tempo médio e quantos ainda há em estoque. */
export function byModel(sold: { model: string; cars: number; days: number | null; value: number }[], inStock: Map<string, number>) {
  const map = new Map<string, typeof sold>()
  for (const s of sold) map.set(s.model, [...(map.get(s.model) ?? []), s])
  return [...map].map(([model, list]) => {
    const cars = list.reduce((a, r) => a + r.cars, 0), value = sumMoney(list.map((r) => r.value))
    return { key: model, label: model, cars, days: average(list.map((r) => r.days)), ticket: cars ? round2(value / cars) : 0, inStock: inStock.get(model) ?? 0 }
  }).sort((a, b) => b.cars - a.cars || a.label.localeCompare(b.label, 'pt-BR'))
}
// Nomes que só fazem sentido com a palavra seguinte (GRAND SIENA, RANGE ROVER…).
const TWO_WORDS = new Set(['GRAND', 'GRAN', 'RANGE', 'SANTA', 'NEW', 'NOVO', 'NOVA', 'SERIE', 'SÉRIE', 'CLASSE', 'LAND'])
const TWO_WORD_BRANDS = new Set(['ROYAL', 'LAND', 'ALFA', 'ASTON', 'CAOA'])
/** Nomes de marca da FIPE para os do dia a dia. */
const BRANDS: Record<string, string> = { 'GM - CHEVROLET': 'CHEVROLET', 'VW - VOLKSWAGEN': 'VOLKSWAGEN', 'CAOA CHERY/CHERY': 'CAOA CHERY', 'MERCEDES BENZ': 'MERCEDES-BENZ' }
/** Marca + nome do modelo, sem versão, motor e ano: os importados trazem tudo junto no campo modelo. */
export function modelKey(brand: string | null | undefined, model: string | null | undefined): string {
  const words = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().split(/\s+/).filter(Boolean)
  let b = words(brand), m = words(model)
  // Venda importada: a marca vem na frente do modelo.
  if (!b.length && m.length > 1) { const n = TWO_WORD_BRANDS.has(m[0]) ? 2 : 1; b = m.slice(0, n); m = m.slice(n) }
  if (b.length && b.every((w, i) => m[i] === w)) m = m.slice(b.length)
  const name = b.join(' ')
  return [BRANDS[name] ?? name, ...m.slice(0, TWO_WORDS.has(m[0]) ? 2 : 1)].filter(Boolean).join(' ') || 'SEM MODELO'
}
export const plateKey = (p: string | null | undefined) => (p ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase()

export type EvalSituation = 'APROVADA' | 'RECUSADA' | 'CANCELADA' | 'PENDENTE'
export const EVAL_LABEL: Record<EvalSituation, string> = { APROVADA: 'Aprovada', RECUSADA: 'Recusada', CANCELADA: 'Cancelada', PENDENTE: 'Em andamento' }
export const INTENTION_LABEL: Record<string, string> = { COMPRA: 'Compra', TROCA: 'Troca', CONSIGNACAO: 'Consignação', APENAS_AVALIACAO: 'Só avaliação' }
export function evalSituation(e: { result: string; status: string | null; cancelledAt: Date | null }): EvalSituation {
  if (e.cancelledAt || e.status === 'CANCELADA') return 'CANCELADA'
  if (e.result === 'APROVADO' || e.status === 'APPROVED' || e.status === 'LIBERADA') return 'APROVADA'
  if (e.result === 'RECUSADO' || e.status === 'REJECTED') return 'RECUSADA'
  return 'PENDENTE'
}
