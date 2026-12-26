'use client'

// Comparativo: linhas acumuladas por dia (mês × mês), barras por mês (N meses ou
// ano) ou uma barra por ano. Um eixo só, em unidades. A tabela mostra os mesmos números.

import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { SalesDashboard } from '@/lib/sales/dashboard'
import { METRIC_LABEL, type SalesMetric } from '@/lib/sales/metrics-core'

const CUR = 'rgb(var(--brand-600))'
const PREV = '#7f8ea3'
const GRID = '#e5e7eb'
const AXIS = '#6b7280'

type Cmp = SalesDashboard['comparison']
interface Point { label: string; cur: number | null; prev: number | null; prevLabel: string | null }

function points(c: Cmp, metric: SalesMetric): Point[] {
  let a = 0, b = 0
  return c.buckets.map((x) => {
    if (c.granularity !== 'day') return { label: x.label, prevLabel: x.prevLabel, cur: x.future ? null : x.cur[metric], prev: x.prev ? x.prev[metric] : null }
    a += x.cur[metric]
    b += x.prev?.[metric] ?? 0
    return { label: x.label, prevLabel: x.prevLabel, cur: x.future ? null : a, prev: b }
  })
}

function Swatch({ color, line }: { color: string; line: boolean }) {
  return <span className={line ? 'h-0.5 w-4 rounded' : 'h-2.5 w-2.5 rounded-sm'} style={{ background: color }} />
}

export function ComparisonChart({ data: c, metric }: { data: Cmp; metric: SalesMetric }) {
  const rows = points(c, metric)
  const daily = c.granularity === 'day'
  const curName = (p: Point) => (daily ? `${c.curLabel} até dia ${p.label}` : c.granularity === 'year' ? 'Total' : c.key === 'ano' ? c.curLabel : p.label)
  const prevName = (p: Point) => (daily ? `${c.prevLabel} até dia ${p.label}` : c.key === 'ano' ? c.prevLabel : p.prevLabel)

  const tip = (props: { active?: boolean; payload?: readonly { payload?: unknown }[] }) => {
    const p = props.active ? (props.payload?.[0]?.payload as Point | undefined) : undefined
    if (!p) return null
    return (
      <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg">
        <p className="mb-1 font-semibold text-gray-900">{METRIC_LABEL[metric]}{daily ? '' : ` · ${p.label}`}</p>
        {p.cur != null && <p className="flex items-center gap-2 text-gray-600"><Swatch color={CUR} line={daily} />{curName(p)}<strong className="ml-auto pl-3 tabular-nums text-gray-900">{p.cur}</strong></p>}
        {p.prev != null && <p className="flex items-center gap-2 text-gray-600"><Swatch color={PREV} line={daily} />{prevName(p)}<strong className="ml-auto pl-3 tabular-nums text-gray-900">{p.prev}</strong></p>}
      </div>
    )
  }

  const axes = (
    <>
      <CartesianGrid stroke={GRID} vertical={false} />
      <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={8} />
      <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
    </>
  )

  return (
    <div>
      {c.prevLabel && (
        <div className="mb-2 flex flex-wrap gap-4 text-xs text-gray-600">
          <span className="flex items-center gap-1.5"><Swatch color={CUR} line={daily} />{c.curLabel}</span>
          <span className="flex items-center gap-1.5"><Swatch color={PREV} line={daily} />{c.prevLabel}</span>
        </div>
      )}
      <div className="h-64 w-full sm:h-72" role="img" aria-label={`${METRIC_LABEL[metric]}: ${c.label}`}>
        <ResponsiveContainer width="100%" height="100%">
          {daily ? (
            <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              {axes}
              <Tooltip content={tip} cursor={{ stroke: '#9ca3af', strokeWidth: 1 }} />
              <Line dataKey="prev" type="stepAfter" stroke={PREV} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              <Line dataKey="cur" type="stepAfter" stroke={CUR} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          ) : (
            <BarChart data={rows} margin={{ top: 16, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
              {axes}
              <Tooltip content={tip} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
              {c.prev && <Bar dataKey="prev" fill={PREV} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />}
              <Bar dataKey="cur" fill={CUR} radius={[4, 4, 0, 0]} maxBarSize={c.prev ? 22 : 40} isAnimationActive={false}>
                {!c.prev && <LabelList dataKey="cur" position="top" style={{ fontSize: 12, fill: '#374151', fontWeight: 600 }} />}
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  )
}
