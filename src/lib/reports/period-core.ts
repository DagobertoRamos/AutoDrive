// =============================================================================
// Relatórios — período e comparação (PURO, testado). Datas 'AAAA-MM-DD' no
// calendário de São Paulo; o servidor converte para instantes com spDayStart/End.
//
// Período anterior:
//   • começa no dia 1º → mesmos meses anteriores, até o mesmo dia do mês
//     (01–28/dez × 01–28/nov; mês fechado × mês fechado);
//   • outro começo → a mesma quantidade de dias imediatamente antes.
// =============================================================================

export interface DayRange { from: string; to: string }

const YMD = /^\d{4}-\d{2}-\d{2}$/
const DAY = 86_400_000
const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`)
const key = (d: Date) => d.toISOString().slice(0, 10)
export const isYmd = (s: string | null | undefined): s is string => !!s && YMD.test(s) && !Number.isNaN(utc(s).getTime()) && key(utc(s)) === s
export const addDays = (ymd: string, n: number) => key(new Date(utc(ymd).getTime() + n * DAY))
export const daysIn = (r: DayRange) => Math.round((utc(r.to).getTime() - utc(r.from).getTime()) / DAY) + 1
const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** Dia civil em São Paulo (UTC−3). */
export const spDay = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)

/** Mesmo dia, `n` meses depois (negativo = antes); mês curto usa o último dia. */
function shiftMonth(ymd: string, n: number, toEnd = false): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const yy = t.getUTCFullYear(), mm = t.getUTCMonth() + 1
  return `${yy}-${pad(mm)}-${pad(toEnd ? lastDay(yy, mm) : Math.min(d, lastDay(yy, mm)))}`
}

export function previousDayRange(r: DayRange): DayRange {
  if (r.from.endsWith('-01')) {
    const [y1, m1] = r.from.split('-').map(Number), [y2, m2, d2] = r.to.split('-').map(Number)
    const months = (y2 - y1) * 12 + (m2 - m1) + 1
    return { from: shiftMonth(r.from, -months), to: shiftMonth(r.to, -months, d2 === lastDay(y2, m2)) }
  }
  const n = daysIn(r)
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) }
}

export type Preset = 'mes' | 'mes-passado' | '7d' | '30d' | '3m' | 'ano' | 'outro'
export const PRESETS: { key: Preset; label: string }[] = [
  { key: 'mes', label: 'Este mês' }, { key: 'mes-passado', label: 'Mês passado' }, { key: '7d', label: 'Últimos 7 dias' },
  { key: '30d', label: 'Últimos 30 dias' }, { key: '3m', label: 'Últimos 3 meses' }, { key: 'ano', label: 'Este ano' }, { key: 'outro', label: 'Escolher datas' },
]

export function presetRange(p: Preset, today: string): DayRange {
  const first = `${today.slice(0, 8)}01`
  if (p === 'mes-passado') { const from = shiftMonth(first, -1); return { from, to: addDays(first, -1) } }
  if (p === '7d') return { from: addDays(today, -6), to: today }
  if (p === '30d') return { from: addDays(today, -29), to: today }
  if (p === '3m') return { from: shiftMonth(first, -2), to: today }
  if (p === 'ano') return { from: `${today.slice(0, 4)}-01-01`, to: today }
  return { from: first, to: today }
}

/** Lê o período pedido; inválido ou vazio = mês atual. Limite de 3 anos. */
export function parseRange(from: string | null, to: string | null, today: string): DayRange {
  if (!isYmd(from) || !isYmd(to)) return presetRange('mes', today)
  const r = from <= to ? { from, to } : { from: to, to: from }
  return daysIn(r) > 1097 ? { from: addDays(r.to, -1096), to: r.to } : r
}

const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
export type Granularity = 'dia' | 'semana' | 'mes'
export interface Bucket extends DayRange { label: string }

export function granularityOf(r: DayRange): Granularity {
  const n = daysIn(r)
  return n <= 31 ? 'dia' : n <= 120 ? 'semana' : 'mes'
}

export function buckets(r: DayRange, g: Granularity): Bucket[] {
  const out: Bucket[] = []
  for (let from = r.from; from <= r.to;) {
    const end = g === 'dia' ? from : g === 'semana' ? addDays(from, 6) : shiftMonth(from, 0, true)
    const to = end > r.to ? r.to : end
    out.push({ from, to, label: g === 'mes' ? `${MES[Number(from.slice(5, 7)) - 1]}/${from.slice(2, 4)}` : `${from.slice(8)}/${from.slice(5, 7)}` })
    from = addDays(to, 1)
  }
  return out
}

export interface SeriesPoint { label: string; prevLabel: string | null; cur: number | null; prev: number | null }

/** Soma por posição (1º dia com 1º dia, 1º mês com 1º mês…). `day` = AAAA-MM-DD. */
export function compareSeries<T>(cur: T[], prev: T[], range: DayRange, before: DayRange, day: (x: T) => string, value: (x: T) => number = () => 1): SeriesPoint[] {
  const g = granularityOf(range)
  const a = buckets(range, g), b = buckets(before, g)
  const sum = (list: T[], bs: Bucket[]) => {
    const out = bs.map(() => 0)
    for (const x of list) { const d = day(x); const i = bs.findIndex((k) => d >= k.from && d <= k.to); if (i >= 0) out[i] += value(x) }
    return out
  }
  const sa = sum(cur, a), sb = sum(prev, b)
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({
    label: a[i]?.label ?? '', prevLabel: b[i]?.label ?? null, cur: a[i] ? sa[i] : null, prev: b[i] ? sb[i] : null,
  }))
}

/** Variação em %; null quando não há base para comparar. */
export const variation = (cur: number, prev: number): number | null => (prev ? Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10 : null)
export const pct = (part: number, total: number): number | null => (total ? Math.round((part / total) * 1000) / 10 : null)

export const brDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`
export const rangeLabel = (r: DayRange) => (r.from === r.to ? brDay(r.from) : `${brDay(r.from)} a ${brDay(r.to)}`)
