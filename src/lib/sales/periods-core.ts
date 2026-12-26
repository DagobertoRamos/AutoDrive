// =============================================================================
// Vendas — períodos do dashboard (puro, testado). Calendário de São Paulo.
// Padrão: mês atual × mês anterior. Depois 2 a 12 meses × os mesmos meses
// anteriores, e por ano inteiro (este ano × passado, ou 2 a 5 anos lado a lado).
// =============================================================================

const SP = 3 * 3_600_000 // São Paulo = UTC−3 (sem horário de verão desde 2019)
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export const COMPARISONS = [
  { key: 'mes', label: 'Mês atual × mês anterior' },
  ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => ({ key: `${n}m`, label: `Últimos ${n} meses` })),
  { key: 'ano', label: 'Este ano × ano passado' },
  ...[2, 3, 4, 5].map((n) => ({ key: `${n}a`, label: `Últimos ${n} anos` })),
] as const
export const isComparison = (v: unknown): v is string => COMPARISONS.some((c) => c.key === v)

export const CAR_PERIODS = [
  { key: '12m', label: 'Últimos 12 meses' }, { key: 'ano', label: 'Este ano' },
  { key: '6m', label: 'Últimos 6 meses' }, { key: '3m', label: 'Últimos 3 meses' },
] as const
export type CarPeriod = (typeof CAR_PERIODS)[number]['key']
export const isCarPeriod = (v: unknown): v is CarPeriod => CAR_PERIODS.some((c) => c.key === v)

export interface Range { start: Date; end: Date }

export function spParts(d: Date) { const x = new Date(d.getTime() - SP); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() } }
const at = (y: number, m: number, d = 1) => new Date(Date.UTC(y, m, d) + SP)
/** Mês civil inteiro (m pode passar de 0–11: o calendário ajusta). */
export const monthRange = (y: number, m: number): Range => ({ start: at(y, m), end: new Date(at(y, m + 1).getTime() - 1) })
const monthLabel = (y: number, m: number) => { const x = new Date(Date.UTC(y, m, 1)); return `${MES[x.getUTCMonth()]}/${String(x.getUTCFullYear()).slice(2)}` }

export interface Bucket { label: string; cur: Range; prev: Range | null; /** Ainda não chegou. */ future: boolean; /** Rótulo do período anterior na mesma posição. */ prevLabel: string | null }
export interface Comparison {
  key: string
  label: string
  granularity: 'day' | 'month' | 'year'
  curLabel: string
  prevLabel: string | null
  cur: Range
  prev: Range | null
  /** Período anterior só até o mesmo ponto de hoje: comparação justa com um período em andamento. */
  prevToDate: Range | null
  buckets: Bucket[]
}

/** Mesmo ponto do mês, `back` meses antes (respeita mês mais curto). */
function samePointBack(now: Date, back: number): Date {
  const { y, m } = spParts(now)
  const ref = monthRange(y, m - back)
  return new Date(Math.min(ref.start.getTime() + (now.getTime() - at(y, m).getTime()), ref.end.getTime()))
}

export function buildComparison(key: string, now: Date): Comparison {
  const k = isComparison(key) ? key : 'mes'
  const label = COMPARISONS.find((c) => c.key === k)!.label
  const { y, m } = spParts(now)
  const past = (r: Range) => r.start.getTime() > now.getTime()

  if (k === 'mes') {
    const cur = monthRange(y, m), prev = monthRange(y, m - 1)
    const days = (r: Range) => Math.round((r.end.getTime() + 1 - r.start.getTime()) / 86_400_000)
    const nCur = days(cur), nPrev = days(prev)
    const day = (yy: number, mm: number, i: number): Range => ({ start: at(yy, mm, i), end: new Date(at(yy, mm, i + 1).getTime() - 1) })
    const EMPTY: Range = { start: new Date(1), end: new Date(0) }
    return {
      key: k, label, granularity: 'day', curLabel: monthLabel(y, m), prevLabel: monthLabel(y, m - 1), cur, prev,
      prevToDate: { start: prev.start, end: samePointBack(now, 1) },
      buckets: Array.from({ length: Math.max(nCur, nPrev) }, (_, i) => {
        const c = i < nCur ? day(y, m, i + 1) : EMPTY
        return { label: String(i + 1), cur: c, prev: i < nPrev ? day(y, m - 1, i + 1) : EMPTY, future: i >= nCur || past(c), prevLabel: null }
      }),
    }
  }

  const years = /^(\d)a$/.exec(k)
  if (years) {
    const n = Number(years[1])
    const buckets = Array.from({ length: n }, (_, i) => {
      const yy = y - n + 1 + i
      return { label: String(yy), cur: { start: at(yy, 0), end: new Date(at(yy + 1, 0).getTime() - 1) }, prev: null, future: false, prevLabel: null }
    })
    return { key: k, label, granularity: 'year', curLabel: `${y - n + 1} a ${y}`, prevLabel: null, cur: { start: buckets[0].cur.start, end: buckets[n - 1].cur.end }, prev: null, prevToDate: null, buckets }
  }

  const n = k === 'ano' ? 12 : Number(k.slice(0, -1))
  const first = k === 'ano' ? 0 : m - n + 1
  const shift = n
  const buckets = Array.from({ length: n }, (_, i) => {
    const cur = monthRange(y, first + i)
    return { label: k === 'ano' ? MES[i] : monthLabel(y, first + i), cur, prev: monthRange(y, first + i - shift), future: past(cur), prevLabel: monthLabel(y, first + i - shift) }
  })
  const cur = { start: buckets[0].cur.start, end: buckets[n - 1].cur.end }
  const prev = { start: buckets[0].prev.start, end: buckets[n - 1].prev.end }
  const span = (a: number, b: number) => `${monthLabel(y, a)} a ${monthLabel(y, b)}`
  return {
    key: k, label, granularity: 'month', cur, prev, buckets,
    curLabel: k === 'ano' ? String(y) : span(first, m), prevLabel: k === 'ano' ? String(y - 1) : span(first - n, first - 1),
    prevToDate: { start: prev.start, end: samePointBack(now, shift) },
  }
}

export function carPeriodRange(p: CarPeriod, now: Date): Range {
  const { y, m } = spParts(now)
  const start = p === 'ano' ? at(y, 0) : at(y, m - Number(p.slice(0, -1)) + 1)
  return { start, end: monthRange(y, m).end }
}

/** Ritmo do mês: quanto já passou e a projeção mantendo o ritmo atual. */
export function monthPace(value: number, now: Date): { elapsed: number; projected: number; daysLeft: number } {
  const { y, m, d } = spParts(now)
  const r = monthRange(y, m)
  const total = Math.round((r.end.getTime() + 1 - r.start.getTime()) / 86_400_000)
  const elapsed = Math.min(1, Math.max(1 / total, (now.getTime() - r.start.getTime()) / (r.end.getTime() + 1 - r.start.getTime())))
  return { elapsed, projected: Math.max(value, Math.round(value / elapsed)), daysLeft: total - d }
}

export type GoalPace = 'batida' | 'no ritmo' | 'atenção' | 'atrasada'
export function goalPace(value: number, target: number, elapsed: number): GoalPace {
  if (target > 0 && value >= target) return 'batida'
  const expected = target * elapsed
  return value >= expected ? 'no ritmo' : value >= expected * 0.8 ? 'atenção' : 'atrasada'
}
