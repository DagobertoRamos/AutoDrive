'use client'

import { DealPeekLink } from '@/components/deals/DealPeek'
import { MonthInput, currentMonth, downloadCsv, fmt, fmtDate, fmtShort, monthLabel, qs, useFinanceData } from '@/components/finance/center/reports/shared'
import { isMonthKey } from '@/lib/finance/reports-core'
import type { CommissionsReport as Data, QuarterlyReport } from '@/lib/reports/commissions'
import { brDay } from '@/lib/reports/period-core'
import { cn } from '@/lib/utils'
import { Bars, CompareChart, DataTable, PickFilter, ReportShell, ReportState, Stat, StatGrid, int, pc, useReportParams, type Col } from './kit'

type D = Data & { store: string }
type Group = D['byEarner'][number]
type Row = Omit<D['rows'][number], 'paidAt'> & { paidAt: string | null }
type QRow = { id: string; quarter: string; seller: string; dealId: string; dealNumber: string | null; customer: string | null; vehicle: string | null; date: string | null; items: string; total: number }

const TABS = [{ key: 'geral', label: 'Visão geral' }, { key: 'colaborador', label: 'Por colaborador' }, { key: 'lista', label: 'Por negociação' }, { key: 'trimestral', label: 'Trimestral' }]
const HELP = 'Comissões do mês em que contam, com os mesmos valores da tela Lançamentos. Estornadas não somam no total.'
const UNPAID = 'Comissão prevista, liberada ou ajustada que ainda não foi marcada como paga.'

const money = (key: string, label: string, get: (r: Group) => number | null | undefined, help?: string): Col<Group> => ({ key, label, value: get, render: (r) => { const v = get(r); return v ? fmt(v) : '—' }, right: true, help })
const nameCol = (label: string): Col<Group> => ({ key: 'label', label, value: (r) => r.label, className: 'font-medium text-gray-900' })
const summaryCols = (label: string): Col<Group>[] => [
  nameCol(label), { key: 'count', label: 'Lançamentos', value: (r) => r.count, right: true }, money('paid', 'Pagas', (r) => r.paid), money('pending', 'A pagar', (r) => r.pending, UNPAID),
  money('total', 'Total', (r) => r.total), { key: 'share', label: 'Parte', value: (r) => r.share, render: (r) => pc(r.share), right: true },
]
const STATUS_CLS: Record<string, string> = { PAGO: 'bg-green-100 text-green-700', APROVADO: 'bg-blue-100 text-blue-700', CANCELADO: 'bg-red-100 text-red-600' }
const deal = (r: { dealId: string | null; dealNumber: string | null }) => (r.dealId ? <DealPeekLink dealId={r.dealId} className="whitespace-nowrap font-medium text-brand-700 hover:underline">{r.dealNumber ?? 'Abrir'}</DealPeekLink> : '—')
const rowCols: Col<Row>[] = [
  { key: 'period', label: 'Mês', value: (r) => r.period, render: (r) => monthLabel(r.period) },
  { key: 'dealNumber', label: 'Negociação', value: (r) => r.dealNumber, render: deal },
  { key: 'customer', label: 'Cliente e carro', value: (r) => r.customer, render: (r) => <>{r.customer ?? r.description ?? '—'}{r.vehicle && <span className="block text-xs text-gray-500">{r.vehicle}{r.plate ? ` · ${r.plate}` : ''}</span>}</> },
  { key: 'earner', label: 'Colaborador', value: (r) => r.earner },
  { key: 'type', label: 'Tipo', value: (r) => r.type, render: (r) => <>{r.type}{r.promo && <span className="block text-xs text-gray-500">{r.promo}</span>}</> },
  { key: 'statusLabel', label: 'Situação', value: (r) => r.statusLabel, render: (r) => <span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', STATUS_CLS[r.status] ?? 'bg-gray-100 text-gray-700')}>{r.statusLabel}</span> },
  { key: 'value', label: 'Comissão', value: (r) => r.value, render: (r) => <span className={cn('font-medium', r.status === 'CANCELADO' ? 'text-gray-400 line-through' : 'text-gray-900')}>{fmt(r.value)}</span>, right: true },
]
const quarterCols: Col<QRow>[] = [
  { key: 'date', label: 'Faturada em', value: (r) => r.date, render: (r) => (r.date ? brDay(r.date) : '—') },
  { key: 'dealNumber', label: 'Negociação', value: (r) => r.dealNumber, render: deal },
  { key: 'customer', label: 'Cliente e carro', value: (r) => r.customer, render: (r) => <>{r.customer ?? '—'}{r.vehicle && <span className="block text-xs text-gray-500">{r.vehicle}</span>}</> },
  { key: 'seller', label: 'Vendedor', value: (r) => r.seller },
  { key: 'items', label: 'Itens', value: (r) => r.items },
  { key: 'total', label: 'Valor', value: (r) => r.total, render: (r) => fmt(r.total), right: true },
]
const quarterRows = (q: QuarterlyReport['quarters'][number]): QRow[] => q.sellers.flatMap((s) => s.items.map((i) => ({
  id: `${q.key}:${i.dealId}`, quarter: q.label, seller: s.name, dealId: i.dealId, dealNumber: i.dealNumber, customer: i.customer, vehicle: i.vehicle, date: i.date,
  items: i.lines.map((l) => (l.qty > 1 ? `${l.qty}× ${l.label}` : l.label)).join(', ') || 'Sem agregados', total: i.total,
})))

export default function CommissionsReport() {
  const params = useReportParams()
  const month = (k: string, fallback: string) => (isMonthKey(params.get(k)) ? params.get(k) : fallback)
  let from = month('de', currentMonth()), to = month('ate', from > currentMonth() ? from : currentMonth())
  if (from > to) [from, to] = [to, from]
  const tab = TABS.some((t) => t.key === params.get('aba')) ? params.get('aba') : 'geral'
  const quarterly = tab === 'trimestral'
  const { data: d, loading, error, reload } = useFinanceData<D>(`/api/reports/commissions?${qs({ from, to, unitId: params.get('unidade'), earner: params.get('colaborador'), type: params.get('tipo'), status: params.get('situacao') })}`)
  const q = useFinanceData<QuarterlyReport & { store: string }>(quarterly ? `/api/reports/commissions?${qs({ view: 'trimestral', from, to, unitId: params.get('unidade') })}` : null)
  const t = d?.totals, p = d?.previous
  const period = from === to ? monthLabel(from) : `${monthLabel(from)} a ${monthLabel(to)}`
  const typeCols: Col<Group>[] = d ? [nameCol('Colaborador'), ...d.byType.map((x) => money(x.key, x.label, (r) => r.byType[x.key])), money('total', 'Total', (r) => r.total)] : []

  const csv = () => {
    if (quarterly) {
      if (q.data) downloadCsv(`comissao-trimestral-${from}-a-${to}`, ['Trimestre', 'Faturada em', 'Negociação', 'Cliente', 'Carro', 'Vendedor', 'Itens', 'Valor'], q.data.quarters.flatMap((x) => quarterRows(x)).map((r) => [r.quarter, r.date && brDay(r.date), r.dealNumber, r.customer, r.vehicle, r.seller, r.items, r.total]))
      return
    }
    if (!d) return
    if (tab === 'colaborador') return downloadCsv(`comissoes-por-colaborador-${from}-a-${to}`, ['Colaborador', ...d.byType.map((x) => x.label), 'Pagas', 'A pagar', 'Total'], d.byEarner.map((r) => [r.label, ...d.byType.map((x) => r.byType[x.key] ?? 0), r.paid, r.pending, r.total]))
    downloadCsv(`comissoes-${from}-a-${to}`, ['Mês', 'Negociação', 'Cliente', 'Carro', 'Placa', 'Colaborador', 'Unidade', 'Tipo', 'Promoção', 'Descrição', 'Situação', 'Base', 'Comissão', 'Paga em'],
      (d.rows as unknown as Row[]).map((r) => [monthLabel(r.period), r.dealNumber, r.customer, r.vehicle, r.plate, r.earner, r.unit, r.type, r.promo, r.description, r.statusLabel, r.base, r.value, r.paidAt ? fmtDate(r.paidAt) : '']))
  }

  return (
    <ReportShell title="Relatório de comissões" help={HELP} period={period} store={d?.store} onCsv={(quarterly ? q.data : d) ? csv : undefined} onReload={quarterly ? q.reload : reload} loading={quarterly ? q.loading : loading}
      tabs={d?.scope === 'proprio' ? TABS.filter((x) => x.key !== 'colaborador') : TABS} tab={tab} onTab={(k) => params.set({ aba: k === 'geral' ? '' : k })}
      filters={<>
        <MonthInput label="De" value={from} onChange={(v) => params.set({ de: v, ate: to })} />
        <MonthInput label="Até" value={to} onChange={(v) => params.set({ de: from, ate: v })} />
        <PickFilter label="Unidade" all="Todas" name="unidade" params={params} options={d?.filters.units} />
        {!quarterly && <>
          <PickFilter label="Colaborador" all="Todos" name="colaborador" params={params} options={d?.filters.earners} />
          <PickFilter label="Tipo" all="Todos" name="tipo" params={params} options={d?.filters.types} />
          <PickFilter label="Situação" all="Todas" name="situacao" params={params} options={d?.filters.statuses} />
        </>}
      </>}>
      {quarterly ? (
        !q.data ? <ReportState loading={q.loading} error={q.error} /> : q.data.quarters.length ? <>
          <StatGrid>{q.data.quarters.map((x) => <Stat key={x.key} label={x.label} value={x.total} format={fmt} note={`paga em ${brDay(x.payOn)}`} help="Trimestre inteiro, com os agregados das vendas faturadas nele. Não entra no total mensal." />)}</StatGrid>
          {q.data.quarters.map((x) => <DataTable key={x.key} title={x.label} rows={quarterRows(x)} cols={quarterCols} rowKey={(r) => r.id} initial="date" footer={{ date: 'Total', total: fmt(x.total) }} />)}
        </> : <DataTable title="Comissão trimestral" rows={[]} cols={quarterCols} rowKey={(r) => r.id} initial="date" empty="Nenhuma venda com comissão trimestral no período." />
      ) : !d || !t || !p ? <ReportState loading={loading} error={error} /> : <>
        <StatGrid>
          <Stat label="Total de comissões" value={t.total} prev={p.total} format={fmt} better="none" />
          <Stat label="Pagas" value={t.paid} prev={p.paid} format={fmt} better="none" />
          <Stat label="A pagar" value={t.pending} prev={p.pending} format={fmt} better="none" help={UNPAID} />
          <Stat label="Negociações" value={t.deals} prev={p.deals} help="Negociações que geraram comissão." />
          <Stat label="Média por negociação" value={t.perDeal} prev={p.perDeal} format={fmt} better="none" />
          <Stat label="Estornadas" value={t.canceled} prev={p.canceled} format={fmt} better="down" note={t.canceledCount ? `${int(t.canceledCount)} ${t.canceledCount === 1 ? 'lançamento' : 'lançamentos'}` : undefined} />
        </StatGrid>
        {tab === 'geral' && <>
          <CompareChart title="Comissões por mês" series={d.series} name="comissões" format={fmt} axis={fmtShort} before={d.before.from === d.before.to ? monthLabel(d.before.from) : `${monthLabel(d.before.from)} a ${monthLabel(d.before.to)}`} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars title="Por tipo" rows={d.byType.map((x) => ({ key: x.key, label: x.label, value: x.total, note: pc(x.share) }))} format={fmt} />
            <Bars title="Por situação" help="A estornada aparece aqui, mas não soma no total." rows={d.byStatus.map((x) => ({ key: x.key, label: x.label, value: x.total, note: int(x.count) }))} format={fmt} />
          </div>
          {d.byUnit.length > 1 && <DataTable title="Por unidade" rows={d.byUnit} cols={summaryCols('Unidade')} rowKey={(r) => r.key} initial="total" />}
        </>}
        {tab === 'colaborador' && <>
          <DataTable title="Resumo" rows={d.byEarner} cols={summaryCols('Colaborador')} rowKey={(r) => r.key} initial="total" footer={{ label: 'Total', count: int(t.count), paid: fmt(t.paid), pending: fmt(t.pending), total: fmt(t.total) }} />
          <DataTable title="Por tipo de comissão" rows={d.byEarner} cols={typeCols} rowKey={(r) => r.key} initial="total" footer={{ label: 'Total', total: fmt(t.total), ...Object.fromEntries(d.byType.map((x) => [x.key, fmt(x.total)])) }} />
        </>}
        {tab === 'lista' && <DataTable title={`${int(d.rows.length)} ${d.rows.length === 1 ? 'lançamento' : 'lançamentos'}`} rows={d.rows as unknown as Row[]} cols={rowCols} rowKey={(r) => r.id} initial="period" footer={{ period: 'Total', value: fmt(t.total) }} />}
      </>}
    </ReportShell>
  )
}
