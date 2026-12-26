'use client'

// =============================================================================
// Dashboard de vendas: meta do mês, cards por produto, comparativo com filtro
// de período e ranking. Vendedor vê o dele; gestão vê a unidade ou a loja e
// pode filtrar por vendedor. Clicar num card leva o produto para o gráfico.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, Car, CarFront, FileText, Handshake, RefreshCw, Settings2, Shield, ShieldCheck, ShoppingCart, Table2, Target, Umbrella, BarChart3, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { HelpHint } from '@/components/ui/help-hint'
import type { SalesDashboard } from '@/lib/sales/dashboard'
import type { SalesPrefs } from '@/lib/sales/prefs'
import { METRIC_LABEL, SALES_METRICS, type SalesMetric } from '@/lib/sales/metrics-core'
import { COMPARISONS, goalPace, type GoalPace } from '@/lib/sales/periods-core'
import { ComparisonChart } from './ComparisonChart'
import { ComparisonTable } from './ComparisonTable'
import { Delta } from './Delta'
import { SalesRanking } from './SalesRanking'
import { SalesSettings } from './SalesSettings'

type Data = SalesDashboard & { prefs: SalesPrefs; canManageGoals: boolean }

const ICON: Record<SalesMetric, LucideIcon> = {
  vendas: BarChart3, trocas: ArrowLeftRight, compras: ShoppingCart, consignacao: Handshake, docs: FileText,
  garantias: ShieldCheck, spf: Umbrella, seguroAuto: Shield, carros: CarFront,
}
const HINT: Partial<Record<SalesMetric, string>> = {
  trocas: 'Carros recebidos na troca.',
  docs: 'Vendas com documentação cobrada do cliente. Cortesia da loja não conta.',
  garantias: 'Garantias pagas pelo cliente. Cortesia da loja não conta.',
  spf: 'Seguro prestamista (proteção financeira) vendido no financiamento.',
}
const PACE: Record<GoalPace, { label: string; badge: string; bar: string }> = {
  batida: { label: 'Meta batida', badge: 'bg-emerald-50 text-emerald-700', bar: 'bg-emerald-600' },
  'no ritmo': { label: 'No ritmo', badge: 'bg-emerald-50 text-emerald-700', bar: 'bg-emerald-600' },
  'atenção': { label: 'Atenção', badge: 'bg-amber-50 text-amber-800', bar: 'bg-amber-500' },
  atrasada: { label: 'Abaixo do ritmo', badge: 'bg-red-50 text-red-700', bar: 'bg-red-600' },
}
const pct = (v: number, t: number) => Math.round((v / t) * 100)

function Bar({ value, target, className, mark }: { value: number; target: number; className: string; mark?: number }) {
  return (
    <div className="relative h-2 rounded-full bg-gray-100" role="progressbar" aria-valuenow={Math.min(100, pct(value, target))} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full', className)} style={{ width: `${Math.min(100, pct(value, target))}%` }} />
      {mark != null && mark < 1 && <span className="absolute -top-0.5 h-3 w-0.5 rounded bg-gray-500" style={{ left: `${mark * 100}%` }} title="Ritmo esperado até hoje" />}
    </div>
  )
}

function GoalCard({ d }: { d: Data }) {
  const m = d.month, target = m.goals.vendas, value = m.values.vendas
  const pace = target ? PACE[goalPace(value, target, m.elapsed)] : null
  return (
    <section className="card flex min-w-0 flex-col justify-between gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><Target size={18} className="text-brand-700" />Vendas e meta de {m.label}</h2>
        {pace && <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', pace.badge)}>{pace.label}</span>}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <p className="text-xs text-gray-500">Vendas no mês</p>
          <p className="text-4xl font-bold text-gray-900">{value}</p>
          <Delta value={value} base={m.prevToDate.vendas} suffix={`vs ${m.prevLabel}`} />
        </div>
        <div className="border-l border-gray-100 pl-4">
          <p className="text-xs text-gray-500">Meta mensal</p>
          {target ? (
            <>
              <p className="text-4xl font-bold text-gray-900">{target}</p>
              <p className="text-xs text-gray-600">{value >= target ? `${pct(value, target)}% da meta` : `Faltam ${target - value} em ${m.daysLeft} ${m.daysLeft === 1 ? 'dia' : 'dias'}`}</p>
            </>
          ) : (
            <>
              <p className="text-4xl font-bold text-gray-300">—</p>
              {d.canManageGoals ? <Link href="/metas" className="text-xs font-semibold text-brand-700 hover:underline">Definir meta</Link> : <p className="text-xs text-gray-500">Não definida</p>}
            </>
          )}
        </div>
      </div>
      {target && pace && <Bar value={value} target={target} className={pace.bar} mark={m.elapsed} />}
      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="flex items-center gap-1 text-gray-600">Projeção do mês <HelpHint text="Total no fim do mês se o ritmo de vendas até hoje continuar." /></dt>
          <dd className="font-semibold tabular-nums text-gray-900">{m.projected}</dd>
        </div>
        {d.storeGoal && (
          <div className="flex justify-between gap-3">
            <dt className="text-gray-600">{d.storeGoal.label}</dt>
            <dd className="font-semibold tabular-nums text-gray-900">{d.storeGoal.value} / {d.storeGoal.target}</dd>
          </div>
        )}
      </dl>
    </section>
  )
}

function Tile({ metric, d, active, onPick }: { metric: SalesMetric; d: Data; active: boolean; onPick: () => void }) {
  const Icon = ICON[metric]
  const cars = metric === 'carros'
  const value = cars ? d.cars.value : d.month.values[metric]
  const target = cars ? undefined : d.month.goals[metric]
  return (
    <div className={cn('card relative flex min-w-0 flex-col gap-1 p-4 transition-shadow hover:shadow-card-hover', active && 'ring-2 ring-brand-600')}>
      <button type="button" onClick={onPick} aria-pressed={active} aria-label={`Ver ${METRIC_LABEL[metric]} no gráfico`} className="absolute inset-0 rounded-[inherit]" />
      <div className="flex items-center gap-2 text-gray-600">
        <Icon size={16} className="shrink-0 text-brand-700" aria-hidden />
        <span className="truncate text-xs font-medium">{METRIC_LABEL[metric]}</span>
        {HINT[metric] && <span className="relative z-10 leading-none"><HelpHint text={HINT[metric]} size={12} /></span>}
      </div>
      <p className="text-2xl font-bold text-gray-900">{value}{target && <span className="ml-1 text-sm font-medium text-gray-500">/ {target}</span>}</p>
      {cars ? <p className="text-xs text-gray-500">{d.cars.label}</p> : <Delta value={value} base={d.month.prevToDate[metric]} suffix={`vs ${d.month.prevLabel}`} />}
      {target && <div className="mt-1"><Bar value={value} target={target} className={PACE[goalPace(value, target, d.month.elapsed)].bar} /></div>}
    </div>
  )
}

export function SalesOverview() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(true)
  const [metric, setMetric] = useState<SalesMetric>('vendas')
  const [table, setTable] = useState(false)
  const [settings, setSettings] = useState(false)
  const query = useRef<{ comparar?: string; vendedor?: string }>({})
  const seq = useRef(0)

  const load = useCallback(async (patch: { comparar?: string; vendedor?: string } = {}) => {
    query.current = { ...query.current, ...patch }
    const id = ++seq.current
    setBusy(true); setError(null)
    try {
      const qs = new URLSearchParams(Object.entries(query.current).filter((e): e is [string, string] => !!e[1]))
      const res = await fetch(`/api/dashboard/sales?${qs}`, { cache: 'no-store' })
      const json = await res.json().catch(() => null)
      if (id !== seq.current) return
      if (res.status === 403) { setHidden(true); return }
      if (!res.ok || !json?.success) throw new Error(json?.error ?? 'Não foi possível carregar as vendas.')
      setData(json.data)
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error ? e.message : 'Não foi possível carregar as vendas.')
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (hidden) return null
  if (!data) {
    if (error) return (
      <div className="card flex items-center justify-between gap-3 p-5 text-sm text-red-700">{error}<button type="button" onClick={() => load()} className="btn-secondary text-xs">Tentar de novo</button></div>
    )
    return <div className="grid gap-4 lg:grid-cols-3" aria-busy="true"><div className="h-60 animate-pulse rounded-xl bg-gray-100" /><div className="h-60 animate-pulse rounded-xl bg-gray-100 lg:col-span-2" /></div>
  }

  const shown = SALES_METRICS.filter((m) => m === 'vendas' || !data.prefs.ocultos.includes(m))
  const active = shown.includes(metric) ? metric : 'vendas'
  const c = data.comparison

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-gray-900">{data.scope.kind === 'SELF' ? 'Minhas vendas' : 'Vendas'}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {data.scope.kind !== 'SELF' && (
            <select aria-label="Vendedor" className="input w-auto py-2 text-sm" value={data.scope.sellerId ?? ''} onChange={(e) => load({ vendedor: e.target.value })}>
              <option value="">{data.scope.kind === 'UNIT' ? 'Toda a unidade' : 'Toda a loja'}</option>
              {data.sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {data.canManageGoals && <Link href="/metas" className="btn-secondary py-2 text-xs"><Target size={14} />Definir metas</Link>}
          <button type="button" onClick={() => load()} disabled={busy} aria-label="Atualizar vendas" className="btn-secondary px-2.5 py-2"><RefreshCw size={15} className={cn(busy && 'animate-spin')} /></button>
          <button type="button" onClick={() => setSettings(true)} aria-label="Configurar dashboard" className="btn-secondary px-2.5 py-2"><Settings2 size={15} /></button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}

      <div className={cn('space-y-4 transition-opacity', busy && 'opacity-60')}>
        <div className="grid gap-4 lg:grid-cols-3">
          <GoalCard d={data} />
          {shown.length > 1 && (
            <div className="grid grid-cols-2 content-start gap-3 sm:grid-cols-4 lg:col-span-2">
              {shown.filter((m) => m !== 'vendas').map((m) => <Tile key={m} metric={m} d={data} active={active === m} onPick={() => setMetric(m)} />)}
            </div>
          )}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-3">
          <section className={cn('card min-w-0 p-5', data.ranking ? 'lg:col-span-2' : 'lg:col-span-3')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><Car size={18} className="text-brand-700" />Comparativo</h2>
              <div className="flex items-center gap-2">
                <select aria-label="Período do comparativo" className="input w-auto py-2 text-sm" value={c.key} onChange={(e) => load({ comparar: e.target.value })}>
                  {COMPARISONS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
                <button type="button" onClick={() => setTable(!table)} aria-pressed={table} aria-label="Ver em tabela" title="Ver em tabela" className={cn('btn-secondary px-2.5 py-2', table && 'bg-brand-50 text-brand-800')}><Table2 size={15} /></button>
              </div>
            </div>
            {table ? <div className="mt-4"><ComparisonTable data={c} metrics={shown} /></div> : (
              <>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {shown.map((m) => (
                    <button key={m} type="button" onClick={() => setMetric(m)} aria-pressed={active === m} className={cn('rounded-full border px-3 py-1 text-xs font-medium', active === m ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-200 text-gray-700 hover:bg-gray-50')}>{METRIC_LABEL[m]}</button>
                  ))}
                </div>
                <div className="my-3 flex flex-wrap items-baseline gap-x-3">
                  <span className="text-2xl font-bold text-gray-900">{c.cur[active]}</span>
                  {c.prevToDate && <Delta value={c.cur[active]} base={c.prevToDate[active]} suffix={`que ${c.prevLabel} até o mesmo ponto (${c.prevToDate[active]})`} />}
                </div>
                <ComparisonChart data={c} metric={active} />
              </>
            )}
          </section>
          {data.ranking && <SalesRanking data={data.ranking} />}
        </div>
      </div>

      {settings && (
        <SalesSettings prefs={data.prefs} onClose={() => setSettings(false)} onSaved={(p) => { setSettings(false); load({ comparar: p.comparar }) }} />
      )}
    </div>
  )
}
