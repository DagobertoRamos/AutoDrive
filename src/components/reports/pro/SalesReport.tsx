'use client'

import { DealPeekLink } from '@/components/deals/DealPeek'
import { downloadCsv, fmt, qs, useFinanceData } from '@/components/finance/center/reports/shared'
import type { SalesReport as Data } from '@/lib/reports/sales'
import { brDay, rangeLabel } from '@/lib/reports/period-core'
import { CompareChart, DataTable, PeriodFilter, PickFilter, ReportShell, ReportState, Stat, StatGrid, int, usePeriod, useReportParams, type Col } from './kit'

type D = Data & { store: string }
type Group = D['bySeller'][number]
type Row = D['rows'][number]

const TABS = [{ key: 'geral', label: 'Visão geral' }, { key: 'lista', label: 'Lista de vendas' }]
const HELP = 'Vendas e trocas concluídas no período, contadas na mesma data do dashboard e das comissões.'

const groupCols = (first: string): Col<Group>[] => [
  { key: 'label', label: first, value: (r) => r.label, className: 'font-medium text-gray-900' },
  { key: 'cars', label: 'Carros', value: (r) => r.cars, right: true },
  { key: 'value', label: 'Valor dos carros', value: (r) => r.value, render: (r) => fmt(r.value), right: true },
  { key: 'ticket', label: 'Média por carro', value: (r) => r.ticket, render: (r) => fmt(r.ticket), right: true },
  { key: 'trades', label: 'Trocas', value: (r) => r.trades, right: true },
  { key: 'docs', label: 'Docs', value: (r) => r.docs, right: true },
  { key: 'warranties', label: 'Garantias', value: (r) => r.warranties, right: true },
  { key: 'insurance', label: 'Seguros', value: (r) => r.insurance, right: true },
]
const cols: Col<Row>[] = [
  { key: 'dealNumber', label: 'Nº', value: (r) => r.dealNumber, render: (r) => <DealPeekLink dealId={r.dealId} className="whitespace-nowrap font-medium text-brand-700 hover:underline">{r.dealNumber ?? 'Abrir'}</DealPeekLink> },
  { key: 'date', label: 'Data', value: (r) => r.date, render: (r) => brDay(r.date) },
  { key: 'customer', label: 'Cliente', value: (r) => r.customer },
  { key: 'vehicle', label: 'Carro', value: (r) => r.vehicle, render: (r) => <>{r.vehicle ?? '—'}{r.plate && <span className="ml-1 text-xs text-gray-500">{r.plate}</span>}</> },
  { key: 'seller', label: 'Vendedor', value: (r) => r.seller },
  { key: 'unit', label: 'Unidade', value: (r) => r.unit },
  { key: 'value', label: 'Valor do carro', value: (r) => r.value, render: (r) => fmt(r.value), right: true },
  { key: 'total', label: 'Total da venda', value: (r) => r.total, render: (r) => fmt(r.total), right: true, help: 'Carro, débitos cobrados e produtos.' },
]

export default function SalesReport() {
  const params = useReportParams()
  const range = usePeriod(params)
  const tab = params.get('aba') === 'lista' ? 'lista' : 'geral'
  const { data: d, loading, error, reload } = useFinanceData<D>(`/api/reports/sales?${qs({ from: range.from, to: range.to, unitId: params.get('unidade'), sellerId: params.get('vendedor') })}`)
  const t = d?.totals, p = d?.previous
  const csv = () => d && downloadCsv(`vendas-${range.from}-a-${range.to}`, ['Nº', 'Data', 'Cliente', 'Carro', 'Placa', 'Vendedor', 'Unidade', 'Carros', 'Trocas', 'Docs', 'Garantias', 'Seguros', 'Valor do carro', 'Total da venda'],
    d.rows.map((r) => [r.dealNumber, brDay(r.date), r.customer, r.vehicle, r.plate, r.seller, r.unit, r.cars, r.trades, r.docs, r.warranties, r.insurance, r.value, r.total]))
  return (
    <ReportShell title="Relatório de vendas" help={HELP} period={rangeLabel(range)} store={d?.store} onCsv={d ? csv : undefined} onReload={reload} loading={loading}
      tabs={TABS} tab={tab} onTab={(k) => params.set({ aba: k === 'geral' ? '' : k })}
      filters={<>
        <PeriodFilter params={params} range={range} />
        <PickFilter label="Unidade" all="Todas" name="unidade" params={params} options={d?.filters.units} />
        <PickFilter label="Vendedor" all="Todos" name="vendedor" params={params} options={d?.filters.sellers} />
      </>}>
      {!d || !t || !p ? <ReportState loading={loading} error={error} /> : <>
        <StatGrid>
          <Stat label="Carros vendidos" value={t.cars} prev={p.cars} />
          <Stat label="Valor dos carros" value={t.value} prev={p.value} format={fmt} />
          <Stat label="Média por carro" value={t.ticket} prev={p.ticket} format={fmt} better="none" />
          <Stat label="Trocas" value={t.trades} prev={p.trades} />
          <Stat label="Docs vendidos" value={t.docs} prev={p.docs} />
          <Stat label="Garantias e seguros" value={t.warranties + t.insurance} prev={p.warranties + p.insurance} />
        </StatGrid>
        {tab === 'geral' ? <>
          <CompareChart title="Carros vendidos" series={d.series} name="carros vendidos" before={rangeLabel(d.before)} />
          <DataTable title="Por vendedor" rows={d.bySeller} cols={groupCols('Vendedor')} rowKey={(r) => r.key} initial="cars" />
          {d.byUnit.length > 1 && <DataTable title="Por unidade" rows={d.byUnit} cols={groupCols('Unidade')} rowKey={(r) => r.key} initial="cars" />}
        </> : <DataTable title={`${int(d.rows.length)} ${d.rows.length === 1 ? 'venda' : 'vendas'}`} rows={d.rows} cols={cols} rowKey={(r) => r.dealId} initial="date" footer={{ dealNumber: 'Total', value: fmt(t.value), total: fmt(t.total) }} />}
      </>}
    </ReportShell>
  )
}
