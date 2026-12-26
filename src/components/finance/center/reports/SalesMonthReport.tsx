'use client'

// Vendas do mês — carros, produtos, financiamentos, o que entra e o que sai do
// caixa e a conferência de cada venda com o financeiro.

import { Fragment, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { addMonths } from '@/lib/finance/reports-core'
import type { SalesMonth } from '@/lib/finance/sales-month'
import type { CashLine, SaleStatus } from '@/lib/finance/sales-month-core'
import { DealPeekLink } from '@/components/deals/DealPeek'
import { EntryDrawer } from '@/components/finance/EntryDrawer'
import { HelpHint } from '@/components/ui/help-hint'
import PrintHeader from '@/components/finance/center/print/PrintHeader'
import PrintFooter, { PrintFrame } from '@/components/finance/center/print/PrintFooter'
import { Kpi, MonthInput, Panel, StateBox, Toolbar, currentMonth, downloadCsv, fmt, monthLabel, td, tdR, th, thR, useFinanceData } from './shared'

const STATUS: Record<SaleStatus, { label: string; cls: string; help: string }> = {
  RECEBIDA: { label: 'Recebida', cls: 'bg-green-100 text-green-700', help: 'Tudo o que foi vendido está lançado e recebido.' },
  A_RECEBER: { label: 'A receber', cls: 'bg-blue-100 text-blue-700', help: 'Lançamento confere com a venda; falta receber uma parte.' },
  REPASSADA: { label: 'Repassada', cls: 'bg-green-100 text-green-700', help: 'O financiamento entrou do banco e saiu para o dono do carro pelo mesmo valor.' },
  TERCEIRO: { label: 'De terceiro', cls: 'bg-gray-100 text-gray-600', help: 'O dinheiro desta venda não passou pelo caixa da loja.' },
  SEM_LANCAMENTO: { label: 'Sem lançamento', cls: 'bg-amber-100 text-amber-700', help: 'A venda ainda não tem recebimento lançado no financeiro.' },
  DIVERGENTE: { label: 'Não confere', cls: 'bg-red-100 text-red-700', help: 'O valor lançado é diferente do valor da venda.' },
}
const day = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`
const money = (n: number) => (n ? fmt(n) : '—')
const foot = 'border-t border-gray-200 bg-gray-50 font-semibold text-gray-900'

export default function SalesMonthReport() {
  const [month, setMonth] = useState(currentMonth())
  const [entryId, setEntryId] = useState<string | null>(null)
  const { data, loading, error, reload } = useFinanceData<SalesMonth>(`/api/finance/center/sales-month?month=${month}`)
  const s = data?.sales, c = data?.cash
  const v = (f: (d: SalesMonth) => string) => (loading || !data ? '—' : f(data))

  const exportCsv = () => {
    if (!s || !c) return
    const rows: (string | number | null)[][] = []
    const line = (group: string, name: string, qty: number | null, value: number, extra: number | null = null, extra2: number | null = null) => rows.push([group, name, qty, value, extra, extra2])
    line('Carros vendidos', 'Estoque da loja', s.cars.own.cars, s.cars.own.value)
    line('Carros vendidos', 'De terceiros', s.cars.third.cars, s.cars.third.value)
    for (const p of s.products) line('Produtos', p.label, p.qty, p.value)
    for (const l of c.in.lines) line('Entra', l.label, l.count, l.total, l.done, l.open)
    for (const l of c.out.lines) line('Sai', l.label, l.count, l.total, l.done, l.open)
    for (const r of s.rows) line('Vendas', [r.dealNumber, r.customer, r.vehicle, r.plate, STATUS[r.status].label].filter(Boolean).join(' · '), r.cars, r.total, r.received, r.external ? null : r.posted - r.received)
    downloadCsv(`vendas-${month}`, ['Grupo', 'Item', 'Quantidade', 'Valor', 'Realizado', 'Previsto'], rows)
  }

  const carRows = s ? [
    { label: 'Estoque da loja', help: 'Carros vendidos pela loja. O valor da venda é receita da loja.', ...s.cars.own },
    { label: 'De terceiros', help: 'Vendas feitas para terceiros (ex.: Unidas). Contam para a equipe, mas o valor do carro não é receita da loja.', ...s.cars.third },
  ].filter((r) => r.sales > 0) : []

  return (
    <PrintFrame className="space-y-5 print:space-y-3">
      <PrintHeader title="Vendas do mês" subtitle={monthLabel(month)} />
      <PrintFooter label={`Vendas do mês · ${monthLabel(month)}`} />
      <h1 className="text-xl font-bold text-gray-900 print:hidden">Vendas do mês</h1>

      <Toolbar onCsv={data ? exportCsv : undefined} onReload={reload} loading={loading}>
        <div className="flex items-end gap-1">
          <button type="button" aria-label="Mês anterior" onClick={() => setMonth(addMonths(month, -1))} className="btn-secondary px-2"><ChevronLeft size={16} /></button>
          <MonthInput label="Mês" value={month} onChange={setMonth} />
          <button type="button" aria-label="Próximo mês" onClick={() => setMonth(addMonths(month, 1))} className="btn-secondary px-2"><ChevronRight size={16} /></button>
        </div>
      </Toolbar>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Carros vendidos" value={v((d) => String(d.sales.cars.all.cars))} hint={s ? `${s.cars.all.sales} venda(s)` : undefined} tone="blue" />
        <Kpi label="Valor dos carros" value={v((d) => fmt(d.sales.cars.all.value))} hint={s ? `Média ${fmt(s.cars.all.average)}` : undefined} tone="blue" helpText="Soma do preço de venda dos carros, já com o desconto." />
        <Kpi label="Produtos e serviços" value={v((d) => fmt(d.sales.totals.products))} hint={s ? `${s.products.reduce((a, p) => a + p.qty, 0)} vendido(s)` : undefined} tone="blue" />
        <Kpi label="Total vendido" value={v((d) => fmt(d.sales.totals.total))} tone="blue" helpText={'Carros + produtos e serviços + débitos incluídos na venda.\nInclui as vendas de terceiros.'} />
        <Kpi label="Entrou" value={v((d) => fmt(d.cash.in.done))} hint={c ? `Falta entrar ${fmt(c.in.open)}` : undefined} tone="green" helpText="Tudo o que foi recebido no mês, de qualquer origem. Igual ao Fluxo de caixa." />
        <Kpi label="Saiu" value={v((d) => fmt(d.cash.out.done))} hint={c ? `Falta sair ${fmt(c.out.open)}` : undefined} tone="red" helpText="Tudo o que foi pago no mês. Igual ao Fluxo de caixa." />
        <Kpi label="Saldo do mês" value={v((d) => fmt(d.cash.balance.done))} tone={(c?.balance.done ?? 0) < 0 ? 'red' : 'green'} helpText="Entrou menos saiu." />
        <Kpi label="Saldo com previstos" value={v((d) => fmt(d.cash.balance.total))} tone={(c?.balance.total ?? 0) < 0 ? 'red' : 'default'} helpText="Saldo do mês somando o que ainda falta entrar e sair." />
      </div>

      {(loading || error) && <Panel><StateBox loading={loading} error={error} empty={false} /></Panel>}
      {!loading && s && c && (
        <>
          <Panel title="Carros vendidos">
            {carRows.length === 0 ? <StateBox loading={false} error={null} empty emptyText="Nenhuma venda no mês." /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50"><tr><th className={th}>Origem</th><th className={thR}>Quantidade</th><th className={thR}>Valor total</th><th className={thR}>Valor médio</th></tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {carRows.map((r) => (
                      <tr key={r.label}><td className={td}><span className="inline-flex items-center gap-1">{r.label}<HelpHint text={r.help} size={12} /></span></td><td className={tdR}>{r.cars}</td><td className={tdR}>{fmt(r.value)}</td><td className={tdR}>{fmt(r.average)}</td></tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className={foot}><td className={td}>Total</td><td className={tdR}>{s.cars.all.cars}</td><td className={tdR}>{fmt(s.cars.all.value)}</td><td className={tdR}>{fmt(s.cars.all.average)}</td></tr>
                    {s.trades.count > 0 && <tr className="border-t border-gray-100"><td className={td}>Carros recebidos na troca</td><td className={tdR}>{s.trades.count}</td><td className={tdR}>{money(s.trades.value)}</td><td className={tdR}>—</td></tr>}
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>

          <ProductsPanel s={s} />

          {(s.fi.contracts > 0 || s.fi.parts.length > 0) && (
            <Panel title="Financiamentos" helpText="Contratos das vendas do mês e o que a loja ganha com eles. O valor financiado já faz parte do preço do carro.">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50"><tr><th className={th}>Item</th><th className={thR}>Quantidade</th><th className={thR}>Valor</th><th className={thR}>Recebido</th></tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    <tr><td className={td}>Valor financiado</td><td className={tdR}>{s.fi.contracts}</td><td className={tdR}>{fmt(s.fi.financed)}</td><td className={tdR}>—</td></tr>
                    {s.fi.parts.map((p) => <tr key={p.key}><td className={td}><span className="inline-flex items-center gap-1">{p.label}<HelpHint text={p.help} size={12} /></span></td><td className={tdR}>—</td><td className={tdR}>{fmt(p.value)}</td><td className={tdR}>{money(p.received)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          <div className="grid items-start gap-5 xl:grid-cols-2">
            <CashPanel title="O que entra" doneLabel="Entrou" openLabel="Falta entrar" side={c.in} onOpen={setEntryId} />
            <CashPanel title="O que sai" doneLabel="Saiu" openLabel="Falta sair" side={c.out} onOpen={setEntryId} />
          </div>

          {(c.undated.in.count > 0 || c.undated.out.count > 0) && (
            <Panel title="Contas sem vencimento" helpText="Contas em aberto sem data. Não entram em nenhum mês até receberem um vencimento.">
              <div className="flex flex-wrap gap-6 px-4 py-3 text-sm">
                {c.undated.in.count > 0 && <a href="/financeiro/receber" className="hover:underline"><span className="block text-xs text-gray-500">A receber ({c.undated.in.count})</span><span className="font-semibold tabular-nums text-gray-900">{fmt(c.undated.in.total)}</span></a>}
                {c.undated.out.count > 0 && <a href="/financeiro/pagar" className="hover:underline"><span className="block text-xs text-gray-500">A pagar ({c.undated.out.count})</span><span className="font-semibold tabular-nums text-gray-900">{fmt(c.undated.out.total)}</span></a>}
              </div>
            </Panel>
          )}

          <SalesPanel s={s} />
        </>
      )}
      {entryId && <EntryDrawer entryId={entryId} onClose={() => setEntryId(null)} onChanged={reload} />}
    </PrintFrame>
  )
}

function useOpen() {
  const [open, setOpen] = useState<Set<string>>(new Set())
  return { open, toggle: (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n }) }
}

function Toggle({ open, label, help, onClick }: { open: boolean; label: string; help?: string | null; onClick: () => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" aria-expanded={open} onClick={onClick} className="inline-flex items-center gap-1 text-left hover:text-brand-700">{open ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}{label}</button>
      {help && <HelpHint text={help} size={12} />}
    </span>
  )
}

function ProductsPanel({ s }: { s: SalesMonth['sales'] }) {
  const { open, toggle } = useOpen()
  const sum = (f: (p: SalesMonth['sales']['products'][number]) => number) => s.products.reduce((a, p) => a + f(p), 0)
  return (
    <Panel title="Produtos e serviços" helpText="Tudo o que foi vendido junto com os carros. As quantidades são as mesmas do dashboard de vendas.">
      <StateBox loading={false} error={null} empty={!s.products.length} emptyText="Nenhum produto vendido no mês." />
      {s.products.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50"><tr>
              <th className={th}>Produto</th><th className={thR}>Vendidos</th>
              <th className={thR}><span className="inline-flex items-center gap-1">Cortesias<HelpHint text="Dados de graça pela loja. Não contam como venda." size={12} /></span></th>
              <th className={thR}>Valor vendido</th><th className={thR}>Custo</th>
              <th className={thR}><span className="inline-flex items-center gap-1">Diferença<HelpHint text="Valor vendido menos o custo, antes das comissões." size={12} /></span></th>
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {s.products.map((p) => (
                <Fragment key={p.key}>
                  <tr>
                    <td className={td}><Toggle open={open.has(p.key)} label={p.label} help={p.help} onClick={() => toggle(p.key)} /></td>
                    <td className={tdR}>{p.qty}</td><td className={tdR}>{p.courtesy || '—'}</td>
                    <td className={tdR}>{money(p.value)}{p.noValue > 0 && <span className="block text-xs text-amber-700">{p.noValue} sem valor informado</span>}</td>
                    <td className={tdR}>{money(p.cost)}</td><td className={cn(tdR, p.margin < 0 && 'text-red-600')}>{money(p.margin)}</td>
                  </tr>
                  {open.has(p.key) && p.items.map((i) => (
                    <tr key={i.dealId} className="bg-gray-50/60 text-xs">
                      <td className="py-1.5 pl-9 pr-3 text-gray-600"><DealPeekLink dealId={i.dealId} className="font-mono text-brand-700 hover:underline">{i.dealNumber ?? i.dealId.slice(0, 8)}</DealPeekLink> {[i.customer, i.plate].filter(Boolean).join(' · ')}</td>
                      <td className={tdR}>{i.qty || '—'}</td><td className={tdR}>{i.courtesy || '—'}</td><td className={tdR}>{money(i.value)}</td><td /><td />
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr className={foot}><td className={td}>Total</td><td className={tdR}>{sum((p) => p.qty)}</td><td className={tdR}>{sum((p) => p.courtesy) || '—'}</td><td className={tdR}>{fmt(s.totals.products)}</td><td className={tdR}>{fmt(sum((p) => p.cost))}</td><td className={tdR}>{fmt(sum((p) => p.margin))}</td></tr></tfoot>
          </table>
        </div>
      )}
    </Panel>
  )
}

function CashPanel({ title, doneLabel, openLabel, side, onOpen }: { title: string; doneLabel: string; openLabel: string; side: { lines: CashLine[]; done: number; open: number; total: number }; onOpen: (id: string) => void }) {
  const { open, toggle } = useOpen()
  return (
    <Panel title={title} helpText="Pagos na data do pagamento e previstos no vencimento. Conta vencida e não baixada aparece no mês atual.">
      <StateBox loading={false} error={null} empty={!side.lines.length} emptyText="Nenhum movimento no mês." />
      {side.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50"><tr><th className={th}>Origem</th><th className={thR}>{doneLabel}</th><th className={thR}>{openLabel}</th><th className={thR}>Total</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {side.lines.map((l) => (
                <Fragment key={l.key}>
                  <tr><td className={td}><Toggle open={open.has(l.key)} label={`${l.label} (${l.count})`} help={l.help} onClick={() => toggle(l.key)} /></td><td className={tdR}>{money(l.done)}</td><td className={tdR}>{money(l.open)}</td><td className={cn(tdR, 'font-medium text-gray-900')}>{fmt(l.total)}</td></tr>
                  {open.has(l.key) && l.items.map((m, i) => (
                    <tr key={m.id ?? `x${i}`} className="bg-gray-50/60 text-xs">
                      <td className="py-1.5 pl-9 pr-3 text-gray-600">
                        {m.id ? <button type="button" onClick={() => onOpen(m.id!)} className="text-left text-brand-700 hover:underline">{m.description}</button> : m.description}
                        <span className={cn('block', m.overdue ? 'text-red-600' : 'text-gray-400')}>{[m.overdue ? 'Vencida' : day(m.ymd), m.counterparty].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td className={tdR}>{m.realized ? fmt(m.amount) : '—'}</td><td className={tdR}>{m.realized ? '—' : fmt(m.amount)}</td><td className={tdR}>{fmt(m.amount)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr className={foot}><td className={td}>Total</td><td className={tdR}>{fmt(side.done)}</td><td className={tdR}>{fmt(side.open)}</td><td className={tdR}>{fmt(side.total)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </Panel>
  )
}

function SalesPanel({ s }: { s: SalesMonth['sales'] }) {
  const k = s.check
  const box = (label: string, value: number, help?: string) => <div><p className="flex items-center gap-1 text-xs text-gray-500">{label}{help && <HelpHint text={help} size={12} />}</p><p className="font-semibold tabular-nums text-gray-900">{fmt(value)}</p></div>
  return (
    <Panel title="Vendas × financeiro" helpText="Confere o valor de cada venda com o que está lançado no financeiro, mesmo que o pagamento caia em outro mês.">
      <StateBox loading={false} error={null} empty={!s.rows.length} emptyText="Nenhuma venda no mês." />
      {s.rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-gray-100 px-4 py-3 text-sm">
            {s.cars.own.sales > 0 && <>{box('Vendas da loja', k.billed, 'Valor que a loja tem a receber dos clientes e bancos.')}{box('Lançado', k.posted)}{box('Recebido', k.received)}{box('A receber', k.toReceive)}</>}
            {s.cars.third.sales > 0 && <>{box('Entrou de terceiros', k.repasseIn, 'Financiamentos de carros de terceiros pagos pelo banco à loja.')}{box('Repassado', k.repasseOut)}</>}
            <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', k.pending ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700')}>{k.pending ? `${k.pending} para conferir` : 'Tudo confere'}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50"><tr><th className={th}>Venda</th><th className={th}>Cliente / carro</th><th className={th}>Vendedor</th><th className={thR}>Carro</th><th className={thR}>Produtos</th><th className={thR}>Débitos</th><th className={thR}>Total</th><th className={thR}>Lançado</th><th className={thR}>Recebido</th><th className={th}>Situação</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {s.rows.map((r) => {
                  const st = STATUS[r.status]
                  return (
                    <tr key={r.dealId} className="hover:bg-gray-50">
                      <td className={td}><DealPeekLink dealId={r.dealId} className="font-mono font-medium text-brand-700 hover:underline">{r.dealNumber ?? r.dealId.slice(0, 8)}</DealPeekLink><span className="block text-xs text-gray-500">{day(r.date)}</span></td>
                      <td className={td}>{r.customer ?? '—'}<span className="block text-xs text-gray-500">{[r.vehicle, r.plate].filter(Boolean).join(' · ')}</span></td>
                      <td className={td}>{r.seller ?? '—'}</td>
                      <td className={tdR}>{fmt(r.carValue)}</td><td className={tdR}>{money(r.productsValue)}</td><td className={tdR}>{money(r.debts)}</td>
                      <td className={cn(tdR, 'font-semibold text-gray-900')}>{fmt(r.total)}</td>
                      <td className={tdR}>{money(r.external ? r.repasseIn : r.posted)}</td><td className={tdR}>{money(r.external ? r.repasseIn : r.received)}</td>
                      <td className={td}><span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', st.cls)} title={st.help}>{st.label}</span>{r.diff !== 0 && <span className="block text-xs tabular-nums text-red-600">{fmt(r.diff)}</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot><tr className={foot}><td className={td} colSpan={3}>Total</td><td className={tdR}>{fmt(s.totals.vehicles)}</td><td className={tdR}>{fmt(s.totals.products)}</td><td className={tdR}>{fmt(s.totals.debts)}</td><td className={tdR}>{fmt(s.totals.total)}</td><td className={tdR}>{fmt(k.posted + k.repasseIn)}</td><td className={tdR}>{fmt(k.received + k.repasseIn)}</td><td /></tr></tfoot>
            </table>
          </div>
        </>
      )}
    </Panel>
  )
}
