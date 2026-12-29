'use client'

// =============================================================================
// Peças dos relatórios (leads, vendas e comissões): filtros guardados na URL,
// indicador com comparação, gráfico atual × anterior, barras e tabela com
// ordenação. A folha impressa usa o nome da loja que vem com os dados.
// =============================================================================

import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { cn } from '@/lib/utils'
import { HelpHint } from '@/components/ui/help-hint'
import PrintFooter, { PrintFrame } from '@/components/finance/center/print/PrintFooter'
import { Panel, SelectInput, StateBox, SortTh, Toolbar, inputClass, td, tdR, useSort, type Option } from '@/components/finance/center/reports/shared'
import { PRESETS, isYmd, presetRange, spDay, variation, type DayRange, type Preset, type SeriesPoint } from '@/lib/reports/period-core'

// ── Filtros na URL ───────────────────────────────────────────────────────────
export function useReportParams() {
  const sp = useSearchParams()
  const get = (k: string) => sp.get(k) ?? ''
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k)
    const q = next.toString()
    window.history.replaceState(null, '', q ? `?${q}` : window.location.pathname)
  }
  return { get, set }
}
export type ReportParams = ReturnType<typeof useReportParams>

export function usePeriod(p: ReportParams): DayRange & { preset: Preset } {
  const preset = (PRESETS.some((x) => x.key === p.get('periodo')) ? p.get('periodo') : 'mes') as Preset
  const from = p.get('de'), to = p.get('ate')
  return useMemo(() => {
    const today = spDay(new Date())
    if (preset === 'outro' && isYmd(from) && isYmd(to)) return { preset, ...(from <= to ? { from, to } : { from: to, to: from }) }
    return { preset, ...presetRange(preset, today) }
  }, [preset, from, to])
}

const labelCls = 'flex min-w-0 flex-col gap-1 text-xs font-medium text-gray-600'

export function PeriodFilter({ params, range }: { params: ReportParams; range: DayRange & { preset: Preset } }) {
  return (
    <>
      <label className={labelCls}>Período
        <select className={cn(inputClass, 'w-full min-w-[10rem] sm:w-auto')} value={range.preset}
          onChange={(e) => params.set(e.target.value === 'outro' ? { periodo: 'outro', de: range.from, ate: range.to } : { periodo: e.target.value === 'mes' ? '' : e.target.value, de: '', ate: '' })}>
          {PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </label>
      {range.preset === 'outro' && (['de', 'ate'] as const).map((k) => (
        <label key={k} className={labelCls}>{k === 'de' ? 'De' : 'Até'}
          <input type="date" className={cn(inputClass, 'w-full sm:w-auto')} value={k === 'de' ? range.from : range.to} onChange={(e) => e.target.value && params.set({ [k]: e.target.value })} />
        </label>
      ))}
    </>
  )
}

/** Some quando só há uma opção e nada escolhido (vendedor vendo os próprios números). */
export function PickFilter({ label, all, name, params, options }: { label: string; all: string; name: string; params: ReportParams; options: Option[] | undefined }) {
  const value = params.get(name)
  if (!value && (options?.length ?? 0) < 2) return null
  return <SelectInput label={label} all={all} value={value} options={options ?? []} onChange={(v) => params.set({ [name]: v })} />
}

// ── Moldura ──────────────────────────────────────────────────────────────────
export function ReportShell({ title, help, period, store, filters, onCsv, onReload, loading, tabs, tab, onTab, children }: {
  title: string; help?: string; period: string; store?: string; filters: ReactNode; onCsv?: () => void; onReload: () => void; loading: boolean
  tabs: { key: string; label: string }[]; tab: string; onTab: (k: string) => void; children: ReactNode
}) {
  return (
    <>
      <PrintFrame className="space-y-4">
        <div className="hidden items-end justify-between border-b border-gray-400 pb-2 print:flex">
          <p className="text-sm font-bold text-gray-900">{store}</p>
          <p className="text-right text-xs text-gray-700"><strong className="block text-sm text-gray-900">{title} · {tabs.find((t) => t.key === tab)?.label}</strong>{period}</p>
        </div>
        <h1 className="flex items-center gap-1.5 text-xl font-bold text-gray-900 print:hidden">{title}{help && <HelpHint text={help} title={title} size={15} />}</h1>
        <Toolbar onCsv={onCsv} onReload={onReload} loading={loading}>{filters}</Toolbar>
        <div role="tablist" aria-label={title} className="flex gap-1 overflow-x-auto border-b border-gray-200 print:hidden">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={t.key === tab} onClick={() => onTab(t.key)}
              className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', t.key === tab ? 'border-brand-600 text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-800')}>{t.label}</button>
          ))}
        </div>
        {children}
      </PrintFrame>
      <PrintFooter label={title} />
    </>
  )
}

// ── Indicadores ──────────────────────────────────────────────────────────────
export const int = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR'))
export const pc = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)
export function minutesLabel(m: number | null | undefined): string {
  if (m == null) return '—'
  if (m < 1) return 'menos de 1 min'
  const r = Math.round(m)
  if (r < 60) return `${r} min`
  if (r < 1440) return `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}`
  const h = Math.round(r / 60)
  return `${Math.floor(h / 24)} ${h < 48 ? 'dia' : 'dias'}${h % 24 ? ` ${h % 24} h` : ''}`
}

/** `better`: para que lado é bom variar. `points`: o valor já é percentual, compara em pontos. */
export function Stat({ label, value, prev, format = int, better = 'up', points, help, note }: {
  label: string; value: number | null; prev?: number | null; format?: (n: number | null) => string; better?: 'up' | 'down' | 'none'; points?: boolean; help?: string; note?: string
}) {
  const diff = value == null || prev == null ? null : points ? Math.round((value - prev) * 10) / 10 : variation(value, prev)
  // Sobre base muito pequena o percentual só assusta: fica o número anterior.
  const showDiff = diff != null && (points || Math.abs(diff) < 1000)
  const Icon = !diff ? Minus : diff > 0 ? ArrowUp : ArrowDown
  const tone = !diff || better === 'none' ? 'text-gray-500' : (diff > 0) === (better === 'up') ? 'text-green-700' : 'text-red-600'
  return (
    <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-4 shadow-card print:break-inside-avoid print:p-2 print:shadow-none">
      <p className="flex items-center gap-1 text-xs font-medium text-gray-500">{label}{help && <HelpHint text={help} title={label} size={12} />}</p>
      <p className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-gray-900 sm:text-xl">{format(value)}</p>
      {prev !== undefined && (
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-gray-500">
          {showDiff && <span className={cn('inline-flex items-center gap-0.5 font-medium tabular-nums', tone)}><Icon size={12} aria-hidden="true" />{`${Math.abs(diff).toLocaleString('pt-BR')}${points ? ' p.p.' : '%'}`}</span>}
          <span>antes {format(prev)}</span>
        </p>
      )}
      {note && <p className="mt-0.5 text-xs text-gray-500">{note}</p>}
    </div>
  )
}
export const StatGrid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6 print:grid-cols-3 print:gap-2">{children}</div>

// ── Gráficos ─────────────────────────────────────────────────────────────────
const CUR = 'rgb(var(--brand-600))', PREV = '#7f8ea3', GRID = '#e5e7eb', AXIS = '#6b7280'

export function CompareChart({ title, help, series, name, format = int, axis = int, before }: {
  title: string; help?: string; series: SeriesPoint[]; name: string; format?: (n: number) => string; axis?: (n: number) => string; before: string
}) {
  const any = series.some((s) => s.cur || s.prev)
  return (
    <Panel title={title} helpText={help}>
      {any ? (
        <div className="h-64 px-2 py-3 print:h-auto" role="img" aria-label={`${title}: ${name} no período e no período anterior (${before})`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={12} />
              <YAxis width={48} allowDecimals={false} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} tickFormatter={(v) => axis(Number(v))} />
              <Tooltip cursor={{ fill: '#f3f4f6' }} content={({ active, payload }) => {
                const p = active ? payload?.[0]?.payload as SeriesPoint | undefined : undefined
                if (!p) return null
                return (
                  <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 shadow-lg">
                    {p.cur != null && <p>{p.label}: <strong className="tabular-nums text-gray-900">{format(p.cur)}</strong></p>}
                    {p.prev != null && <p>{p.prevLabel}: <strong className="tabular-nums text-gray-900">{format(p.prev)}</strong></p>}
                  </div>
                )
              }} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-gray-600">{v}</span>} />
              <Bar name="Período" dataKey="cur" fill={CUR} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
              <Bar name="Período anterior" dataKey="prev" fill={PREV} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <StateBox loading={false} error={null} empty />}
    </Panel>
  )
}

/** Barras horizontais com o número ao lado (funil, motivos, faixas). */
export function Bars({ title, help, rows, format = int, empty }: {
  title: string; help?: string; rows: { key: string; label: string; value: number; note?: string }[]; format?: (n: number) => string; empty?: string
}) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <Panel title={title} helpText={help}>
      {rows.some((r) => r.value) ? (
        <ul className="space-y-3 p-4">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 text-gray-700">{r.label}</span>
                <span className="shrink-0 tabular-nums"><strong className="text-gray-900">{format(r.value)}</strong>{r.note && <span className="ml-2 text-xs text-gray-500">{r.note}</span>}</span>
              </div>
              <div className="mt-1 h-2 rounded bg-gray-100"><div className="h-2 rounded bg-brand-600" style={{ width: `${(r.value / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      ) : <StateBox loading={false} error={null} empty emptyText={empty} />}
    </Panel>
  )
}

// ── Tabela ───────────────────────────────────────────────────────────────────
export interface Col<T> { key: string; label: string; value: (r: T) => string | number | null | undefined; render?: (r: T) => ReactNode; right?: boolean; help?: string; className?: string }
const PAGE = 50

export function DataTable<T>({ title, help, rows, cols, rowKey, initial, dir = 'desc', footer, empty }: {
  title: string; help?: string; rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; initial: string; dir?: 'asc' | 'desc'; footer?: Record<string, ReactNode>; empty?: string
}) {
  const { sort, toggle, apply } = useSort<string>(initial, dir)
  const [shown, setShown] = useState(PAGE)
  const list = apply(rows, (r, k) => cols.find((c) => c.key === k)?.value(r))
  return (
    <Panel title={title} helpText={help} className={rows.length > 20 ? 'print:break-inside-auto' : undefined}>
      {!rows.length ? <StateBox loading={false} error={null} empty emptyText={empty} /> : (
        <>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50"><tr>{cols.map((c) => <SortTh key={c.key} k={c.key} label={c.label} sort={sort} toggle={toggle} right={c.right} helpText={c.help} />)}</tr></thead>
              <tbody className="divide-y divide-gray-100">
                {list.map((r, i) => (
                  <tr key={rowKey(r)} className={cn('hover:bg-gray-50', i >= shown && 'hidden print:table-row')}>
                    {cols.map((c) => <td key={c.key} className={cn(c.right ? tdR : td, c.className)}>{c.render ? c.render(r) : c.value(r) ?? '—'}</td>)}
                  </tr>
                ))}
              </tbody>
              {footer && <tfoot className="border-t border-gray-300 bg-gray-50 font-semibold"><tr>{cols.map((c) => <td key={c.key} className={c.right ? tdR : td}>{footer[c.key] ?? ''}</td>)}</tr></tfoot>}
            </table>
          </div>
          {list.length > shown && (
            <div className="border-t border-gray-100 p-3 text-center print:hidden">
              <button type="button" className="btn-secondary text-sm" onClick={() => setShown((n) => n + PAGE * 4)}>Mostrar mais ({int(list.length - shown)})</button>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

export function ReportState({ loading, error }: { loading: boolean; error: string | null }) {
  return <Panel><StateBox loading={loading} error={error} empty={false} /></Panel>
}
