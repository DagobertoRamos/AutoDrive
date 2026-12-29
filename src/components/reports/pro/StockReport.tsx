'use client'

import Link from 'next/link'
import { DealPeekLink } from '@/components/deals/DealPeek'
import { SelectInput, downloadCsv, fmt, fmtShort, qs, useFinanceData } from '@/components/finance/center/reports/shared'
import type { StockEvaluations, StockPosition, StockPreparation, StockTurnover } from '@/lib/reports/stock'
import { ORIGIN_SHORT, STOCK_STATUS_LABEL } from '@/lib/reports/stock-core'
import { brDay, pct, rangeLabel, spDay } from '@/lib/reports/period-core'
import { cn } from '@/lib/utils'
import { Bars, CompareChart, DataTable, PeriodFilter, PickFilter, ReportShell, ReportState, Stat, StatGrid, int, pc, usePeriod, useReportParams, type Col } from './kit'

type Extra = { store: string; canCost: boolean; view: string }
type Car = StockPosition['rows'][number]
type Sold = StockTurnover['rows'][number]
type Service = StockPreparation['rows'][number]
type Evaluation = StockEvaluations['rows'][number]

const TABS = [
  { key: 'atual', label: 'Estoque atual', view: 'estoque' }, { key: 'parados', label: 'Parados', view: 'estoque' }, { key: 'giro', label: 'Giro', view: 'giro' },
  { key: 'margem', label: 'Margem', view: 'estoque' }, { key: 'preparacao', label: 'Preparação', view: 'preparacao' }, { key: 'avaliacoes', label: 'Avaliações', view: 'avaliacoes' },
]
const HELP: Record<string, string> = {
  atual: 'Carros que estão no estoque hoje, pelo mesmo critério do dashboard: ficam fora os vendidos, cancelados e devolvidos.',
  parados: 'Carros em estoque há mais tempo que o escolhido, do mais antigo para o mais novo.',
  giro: 'Carros vendidos no período, na mesma data do dashboard, e quanto tempo ficaram em estoque.',
  margem: 'Margem prevista do estoque de hoje: preço atual menos a compra (ou o repasse) e a preparação. O lucro das vendas feitas fica em Financeiro, Lucratividade.',
  preparacao: 'Serviços em aberto hoje e os concluídos no período escolhido.',
  avaliacoes: 'Avaliações feitas no período e o que aconteceu com elas.',
}
const DAYS = ['30', '60', '90', '120', '180']
const days = (n: number | null | undefined) => (n == null ? '—' : `${int(n)} ${n === 1 ? 'dia' : 'dias'}`)
const many = (n: number, one: string, more: string) => `${int(n)} ${n === 1 ? one : more}`
const day = (s: string | null) => (s ? brDay(s) : '—')
const link = 'font-medium text-brand-700 hover:underline'
const vehicle = (name: string, year?: number | null, plate?: string | null) => <>{name}{year ? ` ${year}` : ''}{plate && <span className="ml-1 whitespace-nowrap text-xs text-gray-500">{plate}</span>}</>

// ── Colunas ──────────────────────────────────────────────────────────────────
const carCol: Col<Car> = { key: 'name', label: 'Carro', value: (r) => r.name, render: (r) => <Link href={`/estoque/${r.id}`} className={link}>{vehicle(r.name, r.year, r.plate)}</Link> }
const daysCol: Col<Car> = { key: 'days', label: 'Em estoque', value: (r) => r.days, render: (r) => <span className="whitespace-nowrap">{days(r.days)}</span>, right: true }
const statusCol: Col<Car> = { key: 'status', label: 'Situação', value: (r) => STOCK_STATUS_LABEL[r.status] ?? r.status }
const originCol: Col<Car> = { key: 'origin', label: 'Origem', value: (r) => ORIGIN_SHORT[r.origin] }
const priceCol: Col<Car> = {
  key: 'price', label: 'Preço', value: (r) => r.price, right: true,
  render: (r) => <>{r.price > 0 ? fmt(r.price) : 'Sem preço'}{r.current !== r.price && r.current > 0 && <span className="block text-xs text-gray-500">promoção {fmt(r.current)}</span>}</>,
}
const fipeCol: Col<Car> = { key: 'fipe', label: 'FIPE', value: (r) => r.fipe, render: (r) => fmt(r.fipe), right: true }
const money = (n: number) => <span className={cn(n < 0 && 'font-medium text-red-600')}>{fmt(n)}</span>
const marginCols: Col<Car>[] = [
  carCol, statusCol, daysCol,
  { key: 'current', label: 'Preço atual', value: (r) => r.current, render: (r) => fmt(r.current), right: true, help: 'Já considera a promoção em vigor.' },
  { key: 'purchase', label: 'Compra', value: (r) => r.purchase, render: (r) => fmt(r.purchase), right: true, help: 'Valor de compra ou de repasse cadastrado no carro.' },
  { key: 'prep', label: 'Preparação', value: (r) => r.prep, render: (r) => fmt(r.prep), right: true, help: 'Serviços do carro: valor real ou, sem ele, o previsto.' },
  { key: 'margin', label: 'Margem', value: (r) => r.margin?.margin, render: (r) => money(r.margin!.margin), right: true },
  { key: 'pct', label: '%', value: (r) => r.margin?.marginPct, render: (r) => pc(r.margin?.marginPct), right: true, help: 'Margem dividida pelo preço atual.' },
]
const soldCols: Col<Sold>[] = [
  { key: 'dealNumber', label: 'Nº', value: (r) => r.dealNumber, render: (r) => <DealPeekLink dealId={r.dealId} className={cn(link, 'whitespace-nowrap')}>{r.dealNumber ?? 'Abrir'}</DealPeekLink> },
  { key: 'vehicle', label: 'Carro', value: (r) => r.vehicle, render: (r) => vehicle(r.vehicle ?? '—', null, r.plate) },
  { key: 'origin', label: 'Origem', value: (r) => ORIGIN_SHORT[r.origin] },
  { key: 'entry', label: 'Entrada', value: (r) => r.entry, render: (r) => day(r.entry) },
  { key: 'date', label: 'Venda', value: (r) => r.date, render: (r) => brDay(r.date) },
  { key: 'days', label: 'Tempo', value: (r) => r.days, render: (r) => <span className="whitespace-nowrap">{days(r.days)}</span>, right: true },
  { key: 'value', label: 'Valor', value: (r) => r.value, render: (r) => fmt(r.value), right: true },
]
const modelCols: Col<StockTurnover['byModel'][number]>[] = [
  { key: 'label', label: 'Modelo', value: (r) => r.label, className: 'font-medium text-gray-900' },
  { key: 'cars', label: 'Vendidos', value: (r) => r.cars, right: true },
  { key: 'days', label: 'Tempo médio', value: (r) => r.days, render: (r) => days(r.days), right: true },
  { key: 'ticket', label: 'Preço médio', value: (r) => r.ticket, render: (r) => fmt(r.ticket), right: true },
  { key: 'inStock', label: 'Em estoque hoje', value: (r) => r.inStock, right: true },
]
type Group = StockPreparation['byType'][number]
const groupCols = (first: string, cost: boolean): Col<Group>[] => [
  { key: 'label', label: first, value: (r) => r.label, className: 'font-medium text-gray-900' },
  { key: 'open', label: 'Em aberto', value: (r) => r.open, right: true },
  { key: 'late', label: 'Atrasados', value: (r) => r.late, right: true },
  { key: 'done', label: 'Concluídos', value: (r) => r.done, right: true },
  { key: 'days', label: 'Tempo médio', value: (r) => r.days, render: (r) => days(r.days), right: true },
  ...(cost ? [{ key: 'cost', label: 'Gasto no período', value: (r: Group) => r.cost, render: (r: Group) => fmt(r.cost), right: true }] : []),
]
const serviceCols = (cost: boolean): Col<Service>[] => [
  { key: 'car', label: 'Carro', value: (r) => r.car, render: (r) => <Link href={`/estoque/${r.vehicleId}`} className={link}>{vehicle(r.car, null, r.plate)}</Link> },
  { key: 'description', label: 'Serviço', value: (r) => r.description, render: (r) => <>{r.description}<span className="block text-xs text-gray-500">{r.typeLabel}</span></> },
  { key: 'supplier', label: 'Fornecedor', value: (r) => r.supplier },
  { key: 'status', label: 'Situação', value: (r) => (r.late ? 'Atrasado' : r.statusLabel), render: (r) => (r.late ? <span className="font-medium text-red-600">Atrasado</span> : r.statusLabel) },
  { key: 'due', label: 'Previsão', value: (r) => r.due, render: (r) => day(r.due) },
  { key: 'finished', label: 'Conclusão', value: (r) => r.finished, render: (r) => day(r.finished) },
  { key: 'days', label: 'Tempo', value: (r) => r.days, render: (r) => days(r.days), right: true },
  ...(cost ? [
    { key: 'estimated', label: 'Previsto', value: (r: Service) => r.estimated, render: (r: Service) => fmt(r.estimated), right: true },
    { key: 'cost', label: 'Custo', value: (r: Service) => r.cost, render: (r: Service) => fmt(r.cost), right: true, help: 'Valor real; sem ele, o previsto.' },
  ] : []),
]
const evalCols: Col<Evaluation>[] = [
  { key: 'date', label: 'Data', value: (r) => r.date, render: (r) => brDay(r.date) },
  { key: 'car', label: 'Carro', value: (r) => r.car, render: (r) => <Link href={`/estoque/avaliacao/${r.id}/inspecao`} className={link}>{vehicle(r.car, r.year, r.plate)}</Link> },
  { key: 'owner', label: 'Cliente', value: (r) => r.owner },
  { key: 'evaluator', label: 'Avaliador', value: (r) => r.evaluator },
  { key: 'intention', label: 'Intenção', value: (r) => r.intentionLabel },
  { key: 'situation', label: 'Situação', value: (r) => r.situationLabel, render: (r) => <>{r.situationLabel}{r.stocked && <span className="block text-xs text-gray-500">entrou no estoque</span>}</> },
  { key: 'fipe', label: 'FIPE', value: (r) => r.fipe, render: (r) => fmt(r.fipe), right: true },
  { key: 'value', label: 'Avaliado', value: (r) => r.value, render: (r) => fmt(r.value), right: true },
  { key: 'fipePct', label: '% da FIPE', value: (r) => r.fipePct, render: (r) => pc(r.fipePct), right: true },
  { key: 'repairs', label: 'Reparos', value: (r) => r.repairs, render: (r) => fmt(r.repairs), right: true, help: 'Reparos previstos na avaliação.' },
]
const evaluatorCols: Col<StockEvaluations['byEvaluator'][number]>[] = [
  { key: 'label', label: 'Avaliador', value: (r) => r.label, className: 'font-medium text-gray-900' },
  { key: 'count', label: 'Avaliações', value: (r) => r.count, right: true },
  { key: 'approved', label: 'Aprovadas', value: (r) => r.approved, right: true },
  { key: 'stocked', label: 'Entraram no estoque', value: (r) => r.stocked, right: true },
  { key: 'stockedPct', label: 'Aproveitamento', value: (r) => r.stockedPct, render: (r) => pc(r.stockedPct), right: true },
  { key: 'fipePct', label: '% da FIPE', value: (r) => r.fipePct, render: (r) => pc(r.fipePct), right: true },
]

// ── Abas ─────────────────────────────────────────────────────────────────────
const carsTitle = (n: number) => many(n, 'carro', 'carros')
const share = (list: { count: number; value: number }[], total: number) => (r: { count: number; value: number }) => `R$ ${fmtShort(r.value)} · ${pc(pct(r.count, total))}`

function Position({ d }: { d: StockPosition }) {
  const t = d.totals, note = share(d.bands, t.cars)
  return (
    <>
      <StatGrid>
        <Stat label="Carros em estoque" value={t.cars} />
        <Stat label="Valor de venda" value={t.value} format={fmt} help="Soma dos preços de venda cadastrados, a mesma do dashboard." />
        <Stat label="Tempo médio" value={t.days} format={days} note={t.noEntry ? `${int(t.noEntry)} sem data de entrada` : undefined} />
        <Stat label="Mais de 90 dias" value={d.bands[3].count} note={t.cars ? pc(pct(d.bands[3].count, t.cars)) : undefined} />
        <Stat label="Preço sobre a FIPE" value={t.fipePct} format={pc} help="Preço atual dividido pela FIPE, só dos carros que têm os dois valores." note={many(t.withFipe, 'carro com FIPE', 'carros com FIPE')} />
        <Stat label="Sem preço" value={t.noPrice} />
      </StatGrid>
      <div className="grid gap-4 lg:grid-cols-3 print:grid-cols-2 print:gap-2">
        <Bars title="Por situação" rows={d.byStatus.map((r) => ({ key: r.key, label: r.label, value: r.count, note: note(r) }))} />
        <Bars title="Por origem" rows={d.byOrigin.map((r) => ({ key: r.key, label: r.label, value: r.count, note: note(r) }))} />
        <Bars title="Tempo em estoque" help="Carro sem data de entrada conta como recém-chegado." rows={d.bands.map((r) => ({ key: r.key, label: r.label, value: r.count, note: note(r) }))} />
      </div>
      <DataTable title={carsTitle(d.rows.length)} rows={d.rows} rowKey={(r) => r.id} initial="days" empty="Nenhum carro em estoque com esses filtros."
        cols={[carCol, { key: 'km', label: 'Km', value: (r) => r.km, render: (r) => int(r.km), right: true }, statusCol, originCol, ...(d.filters.units.length > 1 ? [{ key: 'unit', label: 'Unidade', value: (r: Car) => r.unit }] : []), daysCol, priceCol, fipeCol]}
        footer={{ name: 'Total', price: fmt(t.value) }} />
    </>
  )
}

const aged = (d: StockPosition, limit: number) => d.rows.filter((r) => r.days != null && r.days > limit)
function Stale({ d, limit }: { d: StockPosition; limit: number }) {
  const rows = aged(d, limit), value = rows.reduce((s, r) => s + r.price, 0)
  return (
    <>
      <StatGrid>
        <Stat label={`Há mais de ${limit} dias`} value={rows.length} />
        <Stat label="Parte do estoque" value={pct(rows.length, d.totals.cars)} format={pc} note={`de ${many(d.totals.cars, 'carro', 'carros')}`} />
        <Stat label="Valor parado" value={value} format={fmt} help="Soma dos preços de venda cadastrados." />
        <Stat label="Mais antigo" value={rows.reduce<number | null>((m, r) => Math.max(m ?? 0, r.days ?? 0), null)} format={days} />
        <Stat label="Tempo médio do estoque" value={d.totals.days} format={days} />
        <Stat label="Sem data de entrada" value={d.totals.noEntry} help="Sem a data de entrada não dá para saber se o carro está parado." />
      </StatGrid>
      <Bars title="Tempo em estoque" rows={d.bands.map((r) => ({ key: r.key, label: r.label, value: r.count, note: fmt(r.value) }))} />
      <DataTable title={carsTitle(rows.length)} rows={rows} rowKey={(r) => r.id} initial="days" empty={`Nenhum carro há mais de ${limit} dias em estoque.`}
        cols={[carCol, { key: 'entry', label: 'Entrada', value: (r) => r.entry, render: (r) => day(r.entry) }, daysCol, statusCol, originCol, priceCol, fipeCol]} footer={{ name: 'Total', price: fmt(value) }} />
    </>
  )
}

function Turnover({ d }: { d: StockTurnover }) {
  const t = d.totals, p = d.previous
  return (
    <>
      <StatGrid>
        <Stat label="Carros vendidos" value={t.sold} prev={p.sold} />
        <Stat label="Tempo até vender" value={t.days} prev={p.days} format={days} better="down" help="Média de dias entre a entrada no estoque e a venda." note={t.noEntry ? `${many(t.noEntry, 'venda', 'vendas')} sem data de entrada` : undefined} />
        <Stat label="Entraram no estoque" value={t.entered} help="Carros com data de entrada no período." />
        <Stat label="Saíram sem venda" value={t.left} help="Devolvidos, cancelados ou retirados do estoque no período." />
        <Stat label="Em estoque hoje" value={t.inStock} />
        <Stat label="Estoque dura" value={t.coverage} format={days} help="No ritmo de vendas do período, em quantos dias o estoque de hoje seria vendido." />
      </StatGrid>
      <CompareChart title="Carros vendidos" series={d.series} name="carros vendidos" before={rangeLabel(d.before)} />
      <DataTable title="Por modelo" rows={d.byModel} cols={modelCols} rowKey={(r) => r.key} initial="cars" empty="Nenhuma venda no período." />
      <DataTable title={many(d.rows.length, 'venda', 'vendas')} rows={d.rows} cols={soldCols} rowKey={(r) => r.dealId} initial="date" footer={{ dealNumber: 'Total', value: fmt(t.value) }} empty="Nenhuma venda no período." />
    </>
  )
}

function Margin({ d, m }: { d: StockPosition; m: NonNullable<StockPosition['margin']> }) {
  const rows = d.rows.filter((r) => r.margin)
  return (
    <>
      <StatGrid>
        <Stat label="Margem prevista" value={m.margin} format={fmt} note={many(m.cars, 'carro com compra informada', 'carros com compra informada')} />
        <Stat label="Margem sobre o preço" value={m.marginPct} format={pc} />
        <Stat label="Média por carro" value={m.average} format={fmt} />
        <Stat label="Custo desses carros" value={m.cost} format={fmt} help="Compra ou repasse mais a preparação." />
        <Stat label="Abaixo do custo" value={m.below} help="Carros com preço atual menor que o custo." />
        <Stat label="Fora da conta" value={m.noCost} help="Carros sem valor de compra ou sem preço: não dá para calcular a margem." />
      </StatGrid>
      <DataTable title={carsTitle(rows.length)} rows={rows} cols={marginCols} rowKey={(r) => r.id} initial="margin" empty="Nenhum carro em estoque tem o valor de compra informado. Preencha no cadastro do carro para ver a margem."
        footer={{ name: 'Total', current: fmt(m.revenue), purchase: fmt(rows.reduce((s, r) => s + (r.purchase ?? 0), 0)), prep: fmt(rows.reduce((s, r) => s + (r.prep ?? 0), 0)), margin: fmt(m.margin), pct: pc(m.marginPct) }} />
    </>
  )
}

function Preparation({ d }: { d: StockPreparation }) {
  const t = d.totals, p = d.previous
  return (
    <>
      <StatGrid>
        <Stat label="Carros em preparação" value={t.cars} />
        <Stat label="Serviços em aberto" value={t.open} note={t.openCost ? `previsto ${fmt(t.openCost)}` : undefined} />
        <Stat label="Atrasados" value={t.late} help="Em serviço, com a previsão de entrega vencida." />
        <Stat label="Concluídos" value={t.done} prev={p.done} />
        <Stat label="Tempo médio" value={t.days} prev={p.days} format={days} better="down" help="Do envio ao prestador até a conclusão." />
        {d.canCost && <Stat label="Gasto no período" value={t.doneCost} prev={p.doneCost} format={fmt} better="none" help="Custo dos serviços concluídos: valor real ou, sem ele, o previsto." />}
      </StatGrid>
      <DataTable title="Por tipo de serviço" rows={d.byType} cols={groupCols('Serviço', d.canCost)} rowKey={(r) => r.key} initial="done" empty="Nenhum serviço em aberto nem concluído no período." />
      {d.rows.length > 0 && <>
        <DataTable title="Por fornecedor" rows={d.bySupplier} cols={groupCols('Fornecedor', d.canCost)} rowKey={(r) => r.key} initial="done" />
        <DataTable title={many(d.rows.length, 'serviço', 'serviços')} rows={d.rows} cols={serviceCols(d.canCost)} rowKey={(r) => r.id} initial="days" />
      </>}
    </>
  )
}

function Evaluations({ d }: { d: StockEvaluations }) {
  const t = d.totals, p = d.previous
  const bars = (list: { key: string; label: string; count: number }[]) => list.map((r) => ({ key: r.key, label: r.label, value: r.count, note: pc(pct(r.count, t.count)) }))
  return (
    <>
      <StatGrid>
        <Stat label="Avaliações" value={t.count} prev={p.count} />
        <Stat label="Aprovadas" value={t.approved} prev={p.approved} />
        <Stat label="Entraram no estoque" value={t.stocked} prev={p.stocked} />
        <Stat label="Aproveitamento" value={t.stockedPct} prev={p.stockedPct} format={pc} points help="De cada 100 avaliações, quantas viraram carro no estoque." />
        <Stat label="Em andamento" value={t.pending} />
        <Stat label="Avaliado sobre a FIPE" value={t.fipePct} prev={p.fipePct} format={pc} points better="none" help="Valor avaliado dividido pela FIPE, só das avaliações que têm os dois valores." />
      </StatGrid>
      <CompareChart title="Avaliações" series={d.series} name="avaliações" before={rangeLabel(d.before)} />
      <div className="grid gap-4 lg:grid-cols-2 print:grid-cols-2 print:gap-2">
        <Bars title="Situação" rows={bars(d.bySituation)} empty="Nenhuma avaliação no período." />
        <Bars title="Intenção" rows={bars(d.byIntention)} empty="Nenhuma avaliação no período." />
      </div>
      {t.count > 0 && <>
        <DataTable title="Por avaliador" rows={d.byEvaluator} cols={evaluatorCols} rowKey={(r) => r.key} initial="count" />
        <DataTable title={many(t.count, 'avaliação', 'avaliações')} rows={d.rows} cols={evalCols} rowKey={(r) => r.id} initial="date" />
      </>}
    </>
  )
}

// ── CSV ──────────────────────────────────────────────────────────────────────
const carHead = ['Placa', 'Carro', 'Ano', 'Km', 'Situação', 'Origem', 'Unidade', 'Entrada', 'Dias em estoque', 'Preço', 'Preço atual', 'FIPE']
const carCsv = (r: Car) => [r.plate, r.name, r.year, r.km, STOCK_STATUS_LABEL[r.status] ?? r.status, ORIGIN_SHORT[r.origin], r.unit, r.entry && brDay(r.entry), r.days, r.price, r.current, r.fipe]

export default function StockReport() {
  const params = useReportParams()
  const range = usePeriod(params)
  const wanted = TABS.find((t) => t.key === params.get('aba')) ?? TABS[0]
  const limit = Number(DAYS.includes(params.get('dias')) ? params.get('dias') : '90')
  const now = wanted.view === 'estoque'
  const { data: loaded, loading, error, reload } = useFinanceData<(StockPosition | StockTurnover | StockPreparation | StockEvaluations) & Extra>(`/api/reports/stock?${qs({
    view: wanted.view, unitId: params.get('unidade'), origin: wanted.view === 'avaliacoes' ? '' : params.get('origem'), ...(now ? { status: params.get('situacao') } : { from: range.from, to: range.to }),
  })}`)
  // Ao trocar de aba os dados da anterior ainda estão na mão: só vale o que é da aba aberta.
  const data = loaded?.view === wanted.view ? loaded : null
  const is = <T,>(view: string) => (wanted.view === view && data ? data as unknown as T & Extra : null)
  const pos = is<StockPosition>('estoque'), turn = is<StockTurnover>('giro'), prep = is<StockPreparation>('preparacao'), evals = is<StockEvaluations>('avaliacoes')
  const today = spDay(new Date()), stamp = now ? today : `${range.from}-a-${range.to}`

  const csv = () => {
    if (pos && wanted.key === 'margem') downloadCsv(`margem-${stamp}`, [...carHead, 'Compra', 'Preparação', 'Custo', 'Margem', 'Margem %'], pos.rows.filter((r) => r.margin).map((r) => [...carCsv(r), r.purchase, r.prep, r.margin!.cost, r.margin!.margin, r.margin!.marginPct]))
    else if (pos) downloadCsv(`${wanted.key === 'parados' ? 'parados' : 'estoque'}-${stamp}`, carHead, (wanted.key === 'parados' ? aged(pos, limit) : pos.rows).map(carCsv))
    else if (turn) downloadCsv(`giro-${stamp}`, ['Nº', 'Venda', 'Carro', 'Placa', 'Origem', 'Unidade', 'Entrada', 'Dias até vender', 'Carros', 'Valor'], turn.rows.map((r) => [r.dealNumber, brDay(r.date), r.vehicle, r.plate, ORIGIN_SHORT[r.origin], r.unit, r.entry && brDay(r.entry), r.days, r.cars, r.value]))
    else if (prep) downloadCsv(`preparacao-${stamp}`, ['Placa', 'Carro', 'Serviço', 'Tipo', 'Fornecedor', 'Situação', 'Previsão', 'Conclusão', 'Dias', ...(prep.canCost ? ['Previsto', 'Custo'] : [])], prep.rows.map((r) => [r.plate, r.car, r.description, r.typeLabel, r.supplier, r.late ? 'Atrasado' : r.statusLabel, r.due && brDay(r.due), r.finished && brDay(r.finished), r.days, ...(prep.canCost ? [r.estimated, r.cost] : [])]))
    else if (evals) downloadCsv(`avaliacoes-${stamp}`, ['Data', 'Carro', 'Ano', 'Placa', 'Cliente', 'Avaliador', 'Intenção', 'Situação', 'Entrou no estoque', 'FIPE', 'Avaliado', '% da FIPE', 'Reparos'], evals.rows.map((r) => [brDay(r.date), r.car, r.year, r.plate, r.owner, r.evaluator, r.intentionLabel, r.situationLabel, r.stocked ? 'Sim' : 'Não', r.fipe, r.value, r.fipePct, r.repairs]))
  }

  return (
    <ReportShell title="Relatório de estoque" help={HELP[wanted.key]} period={now ? `Posição de ${brDay(today)}` : rangeLabel(range)} store={data?.store} onCsv={data ? csv : undefined} onReload={reload} loading={loading}
      tabs={TABS.filter((t) => t.key !== 'margem' || !loaded || loaded.canCost)} tab={wanted.key} onTab={(k) => params.set({ aba: k === 'atual' ? '' : k })}
      filters={<>
        {!now && <PeriodFilter params={params} range={range} />}
        {wanted.key === 'parados' && <SelectInput label="Parados há" value={String(limit)} options={DAYS.map((n) => ({ id: n, name: `Mais de ${n} dias` }))} onChange={(v) => params.set({ dias: v === '90' ? '' : v })} />}
        <PickFilter label="Unidade" all="Todas" name="unidade" params={params} options={data?.filters.units} />
        {wanted.view !== 'avaliacoes' && <PickFilter label="Origem" all="Todas" name="origem" params={params} options={data?.filters.origins} />}
        {now && <PickFilter label="Situação" all="Todas" name="situacao" params={params} options={data?.filters.statuses} />}
      </>}>
      {!data ? <ReportState loading={loading} error={error} />
        : pos ? (wanted.key === 'parados' ? <Stale d={pos} limit={limit} /> : wanted.key === 'margem' && pos.margin ? <Margin d={pos} m={pos.margin} />
          : wanted.key === 'margem' ? <ReportState loading={false} error="Você não tem permissão para ver custos e margem." /> : <Position d={pos} />)
          : turn ? <Turnover d={turn} /> : prep ? <Preparation d={prep} /> : evals ? <Evaluations d={evals} /> : null}
    </ReportShell>
  )
}
