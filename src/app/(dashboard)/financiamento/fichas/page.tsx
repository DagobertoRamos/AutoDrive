'use client'

// =============================================================================
// F&I › Fichas — lista paginada (filtros no servidor). Uma ficha = um cliente +
// um veículo, com as propostas de cada banco dentro dela.
// =============================================================================

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowDownWideNarrow, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, FileText, ListFilter, Plus, RotateCcw, Search, X } from 'lucide-react'
import { api, brlOrDash, btnPrimary, dateTimeBR, EmptyState, inputClass, PageHeader, StatusBadge } from '@/components/fi/ui'
import { NewProposalModal } from '@/components/fi/NewProposalModal'

interface Row {
  id: string; code: string | null; status: string; statusLabel: string; statusTone: string
  proponentNome: string; proponentDoc: string | null; vehicle: string | null; amountRequested: number; approvedValue: number
  bankNome: string | null; banksCount: number; pending: boolean; funding: string | null; fundingStatus: string; createdAt: string; updatedAt: string
}

const FILTERS: { key: string; label: string; q: string }[] = [
  { key: 'todas', label: 'Todas', q: '' },
  { key: 'analise', label: 'Em análise', q: 'etapa=analise' },
  { key: 'pendencias', label: 'Com pendência', q: 'etapa=pendencias' },
  { key: 'aprovadas', label: 'Aprovadas', q: 'etapa=aprovadas' },
  { key: 'formalizacao', label: 'Em formalização', q: 'etapa=formalizacao' },
  { key: 'finalizadas', label: 'Finalizadas', q: 'etapa=finalizadas' },
  { key: 'recusadas', label: 'Recusadas', q: 'status=RECUSADA' },
  { key: 'rascunhos', label: 'Rascunhos', q: 'status=SIMULACAO' },
  { key: 'canceladas', label: 'Canceladas', q: 'status=CANCELADA' },
]

const PERIODS: { key: string; label: string }[] = [
  { key: 'todos', label: 'Qualquer data' },
  { key: 'hoje', label: 'Hoje' },
  { key: '7d', label: 'Últimos 7 dias' },
  { key: '30d', label: 'Últimos 30 dias' },
  { key: 'mes', label: 'Este mês' },
  { key: 'mes_ant', label: 'Mês passado' },
  { key: 'custom', label: 'Personalizado' },
]

const ORDERS: { key: string; label: string }[] = [
  { key: 'recentes', label: 'Mais novas primeiro' },
  { key: 'antigas', label: 'Mais antigas primeiro' },
  { key: 'atualizadas', label: 'Atualizadas recentemente' },
  { key: 'valor', label: 'Maior valor financiado' },
]

// Data de hoje (AAAA-MM-DD) no fuso de Brasília, deslocada em `days` dias.
function dayBR(days = 0, base?: Date): string {
  const d = new Date((base ?? new Date()).getTime() + days * 86400000)
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
}
function periodRange(key: string, de: string, ate: string): { de: string; ate: string } {
  const today = dayBR()
  switch (key) {
    case 'hoje': return { de: today, ate: today }
    case '7d': return { de: dayBR(-6), ate: today }
    case '30d': return { de: dayBR(-29), ate: today }
    case 'mes': return { de: `${today.slice(0, 7)}-01`, ate: today }
    case 'mes_ant': {
      const [y, m] = today.split('-').map(Number)
      const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1
      const last = new Date(Date.UTC(py, pm, 0)).getUTCDate()
      const mm = String(pm).padStart(2, '0')
      return { de: `${py}-${mm}-01`, ate: `${py}-${mm}-${last}` }
    }
    case 'custom': return { de, ate }
    default: return { de: '', ate: '' }
  }
}
const fmtDay = (d: string) => (d ? d.split('-').reverse().join('/') : '')
const dateBR = (s: string) => new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
const timeBR = (s: string) => new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${active ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50'}`}>
      {children}
    </button>
  )
}

function FichasInner() {
  const sp = useSearchParams()
  const router = useRouter()
  const initial = FILTERS.find((f) => f.q && (sp.get('etapa') ? f.q === `etapa=${sp.get('etapa')}` : f.q === `status=${sp.get('status')}`))?.key ?? 'todas'
  const [filter, setFilter] = useState(initial)
  const [period, setPeriod] = useState('todos')
  const [customDe, setCustomDe] = useState('')
  const [customAte, setCustomAte] = useState('')
  const [order, setOrder] = useState('recentes')
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(sp.get('nova') === '1')

  useEffect(() => { const t = setTimeout(() => { setTerm(q.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [q])

  const range = useMemo(() => periodRange(period, customDe, customAte), [period, customDe, customAte])

  const load = useCallback(async () => {
    setLoading(true)
    const f = FILTERS.find((x) => x.key === filter)
    const params = [f?.q, term ? `q=${encodeURIComponent(term)}` : '', range.de ? `de=${range.de}` : '', range.ate ? `ate=${range.ate}` : '', `ordem=${order}`, `page=${page}`, 'pageSize=25'].filter(Boolean).join('&')
    const r = await api<Row[]>(`/api/financing/proposals?${params}`)
    if (r.ok) { setRows(r.data ?? []); setTotal(Number(r.json?.total ?? 0)); setError(null) } else setError(r.error)
    setLoading(false)
  }, [filter, term, range, order, page])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])

  const statusLabel = FILTERS.find((f) => f.key === filter)?.label
  const periodLabel = period === 'custom'
    ? (range.de || range.ate ? `${range.de ? fmtDay(range.de) : '…'} – ${range.ate ? fmtDay(range.ate) : '…'}` : null)
    : period !== 'todos' ? PERIODS.find((p) => p.key === period)?.label : null
  const orderLabel = ORDERS.find((o) => o.key === order)?.label
  const activeCount = (filter !== 'todas' ? 1 : 0) + (periodLabel ? 1 : 0) + (order !== 'recentes' ? 1 : 0)
  const clearAll = () => { setFilter('todas'); setPeriod('todos'); setCustomDe(''); setCustomAte(''); setOrder('recentes'); setPage(1) }

  const pages = Math.max(1, Math.ceil(total / 25))
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Fichas" actions={<button className={btnPrimary} onClick={() => setCreating(true)}><Plus size={16} />Nova ficha</button>} />

      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden />
            <input className={`${inputClass} pl-9 pr-9`} placeholder="Buscar por ficha, cliente, CPF/CNPJ ou veículo" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar ficha" />
            {q && <button type="button" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Limpar busca"><X size={14} /></button>}
          </div>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="fichas-filtros"
            className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${open || activeCount ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
            <ListFilter size={16} />Filtros
            {activeCount > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{activeCount}</span>}
            <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>

        <div id="fichas-filtros" className={`grid transition-all duration-200 ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
          <div className="overflow-hidden">
            <div className="space-y-4 border-t border-gray-100 px-4 py-4">
              <fieldset>
                <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Situação</legend>
                <div className="flex flex-wrap gap-1.5">
                  {FILTERS.map((f) => <Chip key={f.key} active={filter === f.key} onClick={() => { setFilter(f.key); setPage(1) }}>{f.label}</Chip>)}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500"><CalendarDays size={13} />Data de criação</legend>
                <div className="flex flex-wrap gap-1.5">
                  {PERIODS.map((p) => <Chip key={p.key} active={period === p.key} onClick={() => { setPeriod(p.key); setPage(1) }}>{p.label}</Chip>)}
                </div>
                {period === 'custom' && (
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <label className="text-xs text-gray-600">De
                      <input type="date" className={`${inputClass} mt-1 w-44`} value={customDe} max={customAte || undefined} onChange={(e) => { setCustomDe(e.target.value); setPage(1) }} />
                    </label>
                    <label className="text-xs text-gray-600">Até
                      <input type="date" className={`${inputClass} mt-1 w-44`} value={customAte} min={customDe || undefined} onChange={(e) => { setCustomAte(e.target.value); setPage(1) }} />
                    </label>
                  </div>
                )}
              </fieldset>
              <fieldset>
                <legend className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500"><ArrowDownWideNarrow size={13} />Ordenar por</legend>
                <div className="flex flex-wrap gap-1.5">
                  {ORDERS.map((o) => <Chip key={o.key} active={order === o.key} onClick={() => { setOrder(o.key); setPage(1) }}>{o.label}</Chip>)}
                </div>
              </fieldset>
              <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                <button type="button" onClick={clearAll} disabled={activeCount === 0} className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900 disabled:opacity-40"><RotateCcw size={14} />Limpar filtros</button>
                <button type="button" onClick={() => setOpen(false)} className="rounded-lg bg-gray-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-gray-800">Ver {total} ficha{total === 1 ? '' : 's'}</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
        <span>{loading ? 'Carregando…' : `${total} ficha${total === 1 ? '' : 's'}`}</span>
        <span className="text-gray-300">·</span><span>{orderLabel}</span>
        {filter !== 'todas' && <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">{statusLabel}<button type="button" onClick={() => { setFilter('todas'); setPage(1) }} aria-label="Remover filtro de situação" className="text-gray-400 hover:text-gray-700"><X size={12} /></button></span>}
        {periodLabel && <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">{periodLabel}<button type="button" onClick={() => { setPeriod('todos'); setPage(1) }} aria-label="Remover filtro de data" className="text-gray-400 hover:text-gray-700"><X size={12} /></button></span>}
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        {!loading && rows.length === 0 ? <EmptyState icon={<FileText size={28} />} text="Nenhuma ficha encontrada." /> : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr><th className="px-4 py-2.5 font-medium">Ficha</th><th className="px-4 py-2.5 font-medium">Cliente</th><th className="px-4 py-2.5 font-medium">Veículo</th><th className="px-4 py-2.5 text-right font-medium">Financiado</th><th className="px-4 py-2.5 font-medium">Situação</th><th className="px-4 py-2.5 font-medium">Banco</th><th className="px-4 py-2.5 font-medium">Criada</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-gray-50" onClick={() => router.push(`/financiamento/fichas/${r.id}`)}>
                  <td className="whitespace-nowrap px-4 py-2.5"><Link href={`/financiamento/fichas/${r.id}`} className="font-medium text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>{r.code ?? 'Ficha'}</Link></td>
                  <td className="px-4 py-2.5"><p className="font-medium text-gray-900">{r.proponentNome}</p>{r.proponentDoc && <p className="text-xs text-gray-500">{r.proponentDoc}</p>}</td>
                  <td className="px-4 py-2.5 text-gray-700">{r.vehicle ?? '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-gray-900">{brlOrDash(r.approvedValue || r.amountRequested || null)}</td>
                  <td className="px-4 py-2.5"><div className="flex flex-wrap gap-1"><StatusBadge meta={{ label: r.statusLabel, tone: r.statusTone }} />{r.pending && <StatusBadge meta={{ label: 'Pendência', tone: 'warning', icon: 'file' }} />}{r.fundingStatus === 'PAGO' && <StatusBadge meta={{ label: 'Banco pagou', tone: 'success', icon: 'wallet' }} />}</div></td>
                  <td className="px-4 py-2.5 text-gray-700">{r.bankNome ?? (r.banksCount ? `${r.banksCount} banco${r.banksCount > 1 ? 's' : ''}` : '—')}</td>
                  <td className="whitespace-nowrap px-4 py-2.5"><p className="text-gray-700">{dateBR(r.createdAt)} <span className="text-gray-400">{timeBR(r.createdAt)}</span></p><p className="text-xs text-gray-400" title="Última atualização">atualizada {dateTimeBR(r.updatedAt)}</p></td>
                </tr>
              ))}
              {loading && rows.length === 0 && Array.from({ length: 5 }).map((_, i) => <tr key={i}><td colSpan={7} className="px-4 py-3"><div className="h-5 animate-pulse rounded bg-gray-100" /></td></tr>)}
            </tbody>
          </table>
        )}
      </div>

      {total > 25 && (
        <div className="flex items-center justify-end gap-2 text-sm text-gray-600">
          <span>{total} fichas · página {page} de {pages}</span>
          <button className="rounded-lg border border-gray-200 p-1.5 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior"><ChevronLeft size={16} /></button>
          <button className="rounded-lg border border-gray-200 p-1.5 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Próxima página"><ChevronRight size={16} /></button>
        </div>
      )}

      {creating && <NewProposalModal onClose={() => setCreating(false)} />}
    </div>
  )
}

export default function FichasPage() {
  return <Suspense fallback={null}><FichasInner /></Suspense>
}
