'use client'

import Link from 'next/link'
import { downloadCsv, fmtDate, qs, useFinanceData } from '@/components/finance/center/reports/shared'
import type { LeadsReport as Data } from '@/lib/reports/leads'
import { rangeLabel } from '@/lib/reports/period-core'
import { Bars, CompareChart, DataTable, PeriodFilter, PickFilter, ReportShell, ReportState, Stat, StatGrid, int, minutesLabel, pc, usePeriod, useReportParams, type Col } from './kit'

type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T
type D = Json<Data> & { store: string }
type Group = D['bySource'][number]
type Lead = D['rows'][number]
type Late = D['now']['rows'][number]

const TABS = [
  { key: 'geral', label: 'Visão geral' }, { key: 'funil', label: 'Funil' }, { key: 'atendimento', label: 'Atendimento' }, { key: 'perdas', label: 'Perdas' }, { key: 'lista', label: 'Lista de leads' },
]
const HELP = 'Mostra os leads que entraram no período e o que aconteceu com eles até agora. A conversão é a parte desses leads que virou negócio.'
const CONTACT = 'Lead com atendimento registrado, que já avançou de etapa ou que nasceu de um atendimento na loja.'

const groupCols = (first: string): Col<Group>[] => [
  { key: 'label', label: first, value: (r) => r.label, className: 'font-medium text-gray-900' },
  { key: 'received', label: 'Recebidos', value: (r) => r.received, right: true },
  { key: 'contacted', label: 'Com contato', value: (r) => r.contacted, right: true, help: CONTACT },
  { key: 'converted', label: 'Convertidos', value: (r) => r.converted, right: true },
  { key: 'conversion', label: 'Conversão', value: (r) => r.conversion, render: (r) => pc(r.conversion), right: true },
  { key: 'lost', label: 'Perdidos', value: (r) => r.lost, right: true },
  { key: 'open', label: 'Em aberto', value: (r) => r.open, right: true },
  { key: 'responseMin', label: '1º contato', value: (r) => r.responseMin, render: (r) => minutesLabel(r.responseMin), right: true, help: 'Metade dos leads foi atendida dentro desse tempo. Conta só os leads com o horário do atendimento registrado.' },
]
const leadLink = (r: { id: string; name: string; number: number | null }) => (
  <Link href={`/crm/leads/${r.id}`} className="font-medium text-brand-700 hover:underline">{r.name}{r.number ? <span className="ml-1 text-xs font-normal text-gray-500">nº {r.number}</span> : null}</Link>
)
const leadCols: Col<Lead>[] = [
  { key: 'name', label: 'Lead', value: (r) => r.name, render: leadLink },
  { key: 'createdAt', label: 'Entrada', value: (r) => r.createdAt, render: (r) => fmtDate(r.createdAt) },
  { key: 'source', label: 'Origem', value: (r) => r.source },
  { key: 'seller', label: 'Vendedor', value: (r) => r.seller },
  { key: 'unit', label: 'Unidade', value: (r) => r.unit },
  { key: 'status', label: 'Situação', value: (r) => r.status },
  { key: 'minutes', label: '1º contato', value: (r) => r.minutes, render: (r) => (r.minutes != null ? minutesLabel(r.minutes) : r.contacted ? 'Sem horário' : 'Sem contato'), right: true },
]
const lossCols: Col<Lead>[] = [...leadCols.slice(0, 6), { key: 'reason', label: 'Motivo', value: (r) => r.reason }]
const lateCols: Col<Late>[] = [
  { key: 'name', label: 'Lead', value: (r) => r.name, render: leadLink },
  { key: 'seller', label: 'Vendedor', value: (r) => r.seller },
  { key: 'unit', label: 'Unidade', value: (r) => r.unit },
  { key: 'status', label: 'Situação', value: (r) => r.status },
  { key: 'lastContactAt', label: 'Última atualização', value: (r) => r.lastContactAt, render: (r) => fmtDate(r.lastContactAt) },
  { key: 'dueAt', label: 'Retorno vencido', value: (r) => r.dueAt, render: (r) => (r.dueAt ? <span className="font-medium text-red-600" title={r.task ?? undefined}>{fmtDate(r.dueAt)}</span> : '—') },
]

export default function LeadsReport() {
  const params = useReportParams()
  const range = usePeriod(params)
  const tab = TABS.some((t) => t.key === params.get('aba')) ? params.get('aba') : 'geral'
  const { data: d, loading, error, reload } = useFinanceData<D>(`/api/reports/leads?${qs({ from: range.from, to: range.to, unitId: params.get('unidade'), sellerId: params.get('vendedor'), source: params.get('origem') })}`)
  const t = d?.totals, p = d?.previous

  const csv = () => {
    if (!d) return
    const file = `leads-${tab}-${range.from}-a-${range.to}`
    if (tab === 'atendimento') return downloadCsv(file, ['Nº', 'Lead', 'Vendedor', 'Unidade', 'Origem', 'Situação', 'Última atualização', 'Retorno vencido', 'Assunto'], d.now.rows.map((r) => [r.number, r.name, r.seller, r.unit, r.source, r.status, fmtDate(r.lastContactAt), r.dueAt ? fmtDate(r.dueAt) : '', r.task]))
    const rows = tab === 'perdas' ? d.rows.filter((r) => r.reason) : d.rows
    downloadCsv(file, ['Nº', 'Lead', 'Entrada', 'Origem', 'Vendedor', 'Unidade', 'Situação', 'Teve contato', 'Minutos até o 1º contato', 'Motivo da perda'],
      rows.map((r) => [r.number, r.name, fmtDate(r.createdAt), r.source, r.seller, r.unit, r.status, r.contacted ? 'Sim' : 'Não', r.minutes == null ? null : Math.round(r.minutes), r.reason]))
  }

  return (
    <ReportShell title="Relatório de leads" help={HELP} period={rangeLabel(range)} store={d?.store} onCsv={d ? csv : undefined} onReload={reload} loading={loading}
      tabs={TABS} tab={tab} onTab={(k) => params.set({ aba: k === 'geral' ? '' : k })}
      filters={<>
        <PeriodFilter params={params} range={range} />
        <PickFilter label="Unidade" all="Todas" name="unidade" params={params} options={d?.filters.units} />
        <PickFilter label="Vendedor" all="Todos" name="vendedor" params={params} options={d?.filters.sellers} />
        <PickFilter label="Origem" all="Todas" name="origem" params={params} options={d?.filters.sources} />
      </>}>
      {!d || !t || !p ? <ReportState loading={loading} error={error} /> : <>
        {tab === 'atendimento' ? (
          <StatGrid>
            <Stat label="1º contato" value={t.responseMin} prev={p.responseMin} format={minutesLabel} better="down" help="Metade dos leads foi atendida dentro desse tempo." note={`medido em ${int(t.responseCount)} de ${int(t.received)}`} />
            <Stat label="Com contato" value={t.contactRate} prev={p.contactRate} format={pc} points help={CONTACT} />
            <Stat label="Fora do prazo" value={t.late} prev={p.late} better="down" help="Leads do período que passaram do prazo de atendimento definido no CRM, mesmo que tenham sido atendidos depois." note={t.withSla ? undefined : 'sem prazo registrado'} />
            <Stat label="Atrasados agora" value={d.now.delayed} help="Leads em aberto há mais de 48 horas sem atualização. Posição de agora, de qualquer período." />
            <Stat label="Retornos vencidos" value={d.now.overdueTasks} help="Leads em aberto com retorno marcado para uma data que já passou. Posição de agora, de qualquer período." />
            <Stat label="Visitas no período" value={d.visits.total} note={([[d.visits.done, 'feitas'], [d.visits.open, 'marcadas'], [d.visits.noShow, 'faltas'], [d.visits.canceled, 'canceladas']] as const).filter(([n]) => n).map(([n, l]) => `${int(n)} ${l}`).join(', ') || undefined} />
          </StatGrid>
        ) : (
          <StatGrid>
            <Stat label="Leads recebidos" value={t.received} prev={p.received} />
            <Stat label="Com contato" value={t.contactRate} prev={p.contactRate} format={pc} points help={CONTACT} />
            <Stat label="Convertidos" value={t.converted} prev={p.converted} />
            <Stat label="Conversão" value={t.conversion} prev={p.conversion} format={pc} points help="Leads convertidos divididos pelos recebidos no período." />
            <Stat label="Perdidos" value={t.lost} prev={p.lost} better="down" />
            <Stat label="Em aberto" value={t.open} prev={p.open} better="none" />
          </StatGrid>
        )}
        {tab === 'geral' && <>
          <CompareChart title="Leads recebidos" series={d.series} name="leads recebidos" before={rangeLabel(d.before)} />
          <DataTable title="Por origem" rows={d.bySource} cols={groupCols('Origem')} rowKey={(r) => r.key} initial="received" />
          {d.scope !== 'own' && <DataTable title="Por vendedor" rows={d.bySeller} cols={groupCols('Vendedor')} rowKey={(r) => r.key} initial="received" />}
          {d.scope === 'all' && <DataTable title="Por unidade" rows={d.byUnit} cols={groupCols('Unidade')} rowKey={(r) => r.key} initial="received" />}
        </>}
        {tab === 'funil' && <div className="grid gap-4 lg:grid-cols-2">
          <Bars title="Funil do período" help="Cada etapa mostra quantos leads do período chegaram até ela. O percentual é sobre os recebidos." rows={[
            { key: 'r', label: 'Recebidos', value: t.received },
            ...([['c', 'Com contato', t.contacted], ['q', 'Qualificados', t.qualified], ['v', 'Convertidos', t.converted]] as const).map(([key, label, value]) => ({ key, label, value, note: t.received ? pc((value / t.received) * 100) : undefined })),
          ]} />
          <Bars title="Situação atual" help="Em que etapa estão hoje os leads que entraram no período." rows={d.byStage.map((s) => ({ key: s.label, label: s.label, value: s.count, note: t.received ? pc((s.count / t.received) * 100) : undefined }))} />
        </div>}
        {tab === 'atendimento' && <>
          <Bars title="Tempo até o 1º contato" help="Do cadastro do lead ao primeiro atendimento registrado. Lead que veio com histórico de outro sistema aparece sem horário." rows={d.bands.map((b) => ({ key: b.key, label: b.label, value: b.count, note: t.received ? pc((b.count / t.received) * 100) : undefined }))} />
          <DataTable title="Precisam de atenção agora" help="Leads em aberto atrasados ou com retorno vencido." rows={d.now.rows} cols={lateCols} rowKey={(r) => r.id} initial="lastContactAt" dir="asc" empty="Nenhum lead atrasado." />
        </>}
        {tab === 'perdas' && <>
          <Bars title="Motivos da perda" help="Leads do período marcados como perdidos ou desqualificados." rows={d.reasons.map((r) => ({ key: r.label, label: r.label, value: r.total, note: pc(r.share) }))} empty="Nenhum lead perdido no período." />
          <DataTable title="Leads perdidos e desqualificados" rows={d.rows.filter((r) => r.reason)} cols={lossCols} rowKey={(r) => r.id} initial="createdAt" empty="Nenhum lead perdido no período." />
        </>}
        {tab === 'lista' && <DataTable title={`${int(d.rows.length)} ${d.rows.length === 1 ? 'lead' : 'leads'}`} rows={d.rows} cols={leadCols} rowKey={(r) => r.id} initial="createdAt" />}
      </>}
    </ReportShell>
  )
}
