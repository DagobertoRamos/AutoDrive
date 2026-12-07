'use client'

// =============================================================================
// Painel F&I › indicadores do período: números, fichas por situação, últimas
// fichas e rankings (bancos, retorno, serviços, vendedores, origem).
// =============================================================================

import Link from 'next/link'
import type { ReactNode } from 'react'
import { Award, Building2, Clock, Coins, Package, TrendingUp, Users } from 'lucide-react'
import { brl } from './ui'

export type InsightPeriod = 'mes' | '30d' | '90d' | 'ano'
interface BankRow { bankId: string; bankName: string; sent: number; approved: number; refused: number; approvalRate: number | null; approvedVolume: number; avgResponseMinutes: number | null; avgReturnPercent?: number | null; returnValue?: number }
export interface Insights {
  period: InsightPeriod
  kpis: { fichas: number; requested: number; approvalRate: number | null; productsSold: number; productsTotal: number; funded: { count: number; amount: number }; returnTotal?: number }
  byStatus: { status: string; label: string; tone: string; count: number }[]
  byOrigin: { origin: string; label: string; count: number }[]
  latest: { id: string; code: string | null; status: string; statusLabel: string; statusTone: string; customer: string; vehicle: string | null; value: number | null; bankName: string | null; attempts: number; origin: string | null; updatedAt: string }[]
  bankRanking: BankRow[]
  returnRanking: BankRow[] | null
  productRanking: { name: string; kind: string | null; count: number; total: number }[]
  sellerRanking: { sellerId: string; name: string; fichas: number; approved: number }[]
}

const PERIODS: { key: InsightPeriod; label: string }[] = [{ key: 'mes', label: 'Este mês' }, { key: '30d', label: '30 dias' }, { key: '90d', label: '90 dias' }, { key: 'ano', label: 'Este ano' }]
const TONE_BAR: Record<string, string> = { success: 'bg-green-500', danger: 'bg-red-500', warning: 'bg-amber-500', info: 'bg-blue-500', progress: 'bg-indigo-500', neutral: 'bg-gray-400' }
const TONE_BADGE: Record<string, string> = { success: 'bg-green-50 text-green-700', danger: 'bg-red-50 text-red-700', warning: 'bg-amber-50 text-amber-700', info: 'bg-blue-50 text-blue-700', progress: 'bg-indigo-50 text-indigo-700', neutral: 'bg-gray-100 text-gray-700' }
const pctTxt = (n: number | null | undefined, d = 1) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })}%`)
const minutes = (m: number | null) => (m == null ? '—' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`)
const MEDAL = ['text-amber-500', 'text-gray-400', 'text-orange-700']

function Card({ title, icon, children, action }: { title: string; icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">{icon}{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
const Empty = ({ text }: { text: string }) => <p className="px-4 py-6 text-sm text-gray-500">{text}</p>
const Pos = ({ i }: { i: number }) => <span className={`w-5 shrink-0 text-center text-xs font-bold ${MEDAL[i] ?? 'text-gray-400'}`}>{i + 1}º</span>
const Bar = ({ value, max, cls = 'bg-brand-500' }: { value: number; max: number; cls?: string }) => (
  <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100"><div className={`h-full rounded-full ${cls}`} style={{ width: `${max > 0 ? Math.max(3, (value / max) * 100) : 0}%` }} /></div>
)

export function FiInsights({ data, period, onPeriod }: { data: Insights | null; period: InsightPeriod; onPeriod: (p: InsightPeriod) => void }) {
  const k = data?.kpis
  const kpis: { label: string; value: string; sub?: string }[] = k ? [
    { label: 'Fichas no período', value: String(k.fichas), sub: k.requested ? `${brl(k.requested)} solicitados` : undefined },
    { label: 'Taxa de aprovação', value: pctTxt(k.approvalRate), sub: 'aprovadas ÷ (aprovadas + recusadas)' },
    { label: 'Pago pelos bancos', value: brl(k.funded.amount), sub: `${k.funded.count} contrato${k.funded.count === 1 ? '' : 's'}` },
    { label: 'Serviços vendidos', value: String(k.productsSold), sub: k.productsTotal ? brl(k.productsTotal) : undefined },
    ...(k.returnTotal != null ? [{ label: 'Retorno previsto', value: brl(k.returnTotal), sub: 'sobre propostas aprovadas' }] : []),
  ] : []
  const maxStatus = Math.max(0, ...(data?.byStatus ?? []).map((s) => s.count))
  const maxBank = Math.max(0, ...(data?.bankRanking ?? []).map((b) => b.approved))
  const maxRet = Math.max(0, ...(data?.returnRanking ?? []).map((b) => b.returnValue ?? 0))
  const maxProd = Math.max(0, ...(data?.productRanking ?? []).map((p) => p.total))
  const maxOrigin = Math.max(0, ...(data?.byOrigin ?? []).map((o) => o.count))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900">Indicadores do período</h2>
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" onClick={() => onPeriod(p.key)} aria-pressed={period === p.key}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${period === p.key ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>{p.label}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        {!data && Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-[74px] animate-pulse rounded-xl bg-gray-100" />)}
        {kpis.map((c) => (
          <div key={c.label} className="rounded-xl border border-gray-200 bg-white px-4 py-3">
            <p className="text-xs text-gray-500">{c.label}</p>
            <p className="mt-1 truncate text-lg font-bold text-gray-900">{c.value}</p>
            {c.sub && <p className="truncate text-[11px] text-gray-500">{c.sub}</p>}
          </div>
        ))}
      </div>

      {data && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Fichas por situação" icon={<TrendingUp size={15} className="text-brand-600" />}>
              {!data.byStatus.length ? <Empty text="Nenhuma ficha no período." /> : (
                <ul className="space-y-2.5 px-4 py-3">
                  {data.byStatus.map((s) => (
                    <li key={s.status} className="text-sm">
                      <div className="mb-1 flex justify-between"><span className="text-gray-700">{s.label}</span><span className="font-semibold tabular-nums">{s.count}</span></div>
                      <Bar value={s.count} max={maxStatus} cls={TONE_BAR[s.tone] ?? 'bg-gray-400'} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Ranking de bancos" icon={<Building2 size={15} className="text-brand-600" />} action={<span className="text-[11px] text-gray-500">por aprovações</span>}>
              {!data.bankRanking.length ? <Empty text="Nenhuma proposta enviada a banco no período." /> : (
                <ul className="divide-y divide-gray-100">
                  {data.bankRanking.slice(0, 8).map((b, i) => (
                    <li key={b.bankId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <Pos i={i} />
                      <div className="min-w-0 flex-1">
                        <div className="flex justify-between gap-2"><span className="truncate font-medium text-gray-900">{b.bankName}</span><span className="shrink-0 tabular-nums text-gray-700">{b.approved}/{b.sent}</span></div>
                        <Bar value={b.approved} max={maxBank} cls="bg-green-500" />
                        <p className="mt-0.5 text-[11px] text-gray-500">Aprovação {pctTxt(b.approvalRate)} · {brl(b.approvedVolume)} · resposta {minutes(b.avgResponseMinutes)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {data.returnRanking ? (
              <Card title="Ranking de retorno" icon={<Coins size={15} className="text-brand-600" />} action={<span className="text-[11px] text-gray-500">retorno previsto</span>}>
                {!data.returnRanking.length ? <Empty text="Nenhum retorno registrado nas propostas aprovadas do período." /> : (
                  <ul className="divide-y divide-gray-100">
                    {data.returnRanking.slice(0, 8).map((b, i) => (
                      <li key={b.bankId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                        <Pos i={i} />
                        <div className="min-w-0 flex-1">
                          <div className="flex justify-between gap-2"><span className="truncate font-medium text-gray-900">{b.bankName}</span><span className="shrink-0 font-semibold tabular-nums">{brl(b.returnValue ?? 0)}</span></div>
                          <Bar value={b.returnValue ?? 0} max={maxRet} cls="bg-amber-500" />
                          <p className="mt-0.5 text-[11px] text-gray-500">Retorno médio {pctTxt(b.avgReturnPercent, 2)} · {b.approved} aprovada{b.approved === 1 ? '' : 's'}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ) : (
              <Card title="Origem das fichas" icon={<TrendingUp size={15} className="text-brand-600" />}>
                <OriginList data={data} max={maxOrigin} />
              </Card>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Ranking de serviços" icon={<Package size={15} className="text-brand-600" />} action={<span className="text-[11px] text-gray-500">seguro, garantia, proteção…</span>}>
              {!data.productRanking.length ? <Empty text="Nenhum serviço vendido nas fichas do período." /> : (
                <ul className="divide-y divide-gray-100">
                  {data.productRanking.slice(0, 8).map((p, i) => (
                    <li key={p.name} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <Pos i={i} />
                      <div className="min-w-0 flex-1">
                        <div className="flex justify-between gap-2"><span className="truncate font-medium text-gray-900">{p.name}</span><span className="shrink-0 font-semibold tabular-nums">{brl(p.total)}</span></div>
                        <Bar value={p.total} max={maxProd} cls="bg-indigo-500" />
                        <p className="mt-0.5 text-[11px] text-gray-500">{p.count} venda{p.count === 1 ? '' : 's'}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Ranking de vendedores" icon={<Users size={15} className="text-brand-600" />} action={<span className="text-[11px] text-gray-500">aprovadas / fichas</span>}>
              {!data.sellerRanking.length ? <Empty text="Nenhuma ficha com vendedor no período." /> : (
                <ul className="divide-y divide-gray-100">
                  {data.sellerRanking.slice(0, 8).map((s, i) => (
                    <li key={s.sellerId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <Pos i={i} />
                      <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{s.name}</span>
                      <span className="shrink-0 tabular-nums text-gray-700"><b className="text-green-700">{s.approved}</b> / {s.fichas}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {data.returnRanking ? (
              <Card title="Origem das fichas" icon={<TrendingUp size={15} className="text-brand-600" />}>
                <OriginList data={data} max={maxOrigin} />
              </Card>
            ) : (
              <Card title="Destaque" icon={<Award size={15} className="text-brand-600" />}>
                <Highlights data={data} />
              </Card>
            )}
          </div>

          <Card title="Últimas fichas" icon={<Clock size={15} className="text-brand-600" />} action={<Link href="/financiamento/fichas" className="text-xs font-medium text-brand-700 hover:underline">Ver todas</Link>}>
            {!data.latest.length ? <Empty text="Nenhuma ficha ainda." /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-left text-xs text-gray-500">
                    <tr><th className="px-4 py-2 font-medium">Cliente</th><th className="px-4 py-2 font-medium">Carro</th><th className="px-4 py-2 text-right font-medium">Valor</th><th className="px-4 py-2 font-medium">Banco</th><th className="px-4 py-2 font-medium">Situação</th><th className="px-4 py-2 font-medium">Atualizada</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.latest.map((f) => (
                      <tr key={f.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5"><Link href={`/financiamento/fichas/${f.id}`} className="font-medium text-gray-900 hover:underline">{f.customer}</Link><span className="block text-[11px] text-gray-500">{f.code}{f.attempts ? ` · ${f.attempts} envio${f.attempts === 1 ? '' : 's'}` : ''}</span></td>
                        <td className="max-w-[240px] truncate px-4 py-2.5" title={f.vehicle ?? ''}>{f.vehicle ?? '—'}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{f.value != null ? brl(f.value) : '—'}</td>
                        <td className="px-4 py-2.5">{f.bankName ?? '—'}</td>
                        <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_BADGE[f.statusTone] ?? TONE_BADGE.neutral}`}>{f.statusLabel}</span></td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-gray-500">{new Date(f.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function OriginList({ data, max }: { data: Insights; max: number }) {
  if (!data.byOrigin.length) return <Empty text="Nenhuma ficha no período." />
  return (
    <ul className="space-y-2.5 px-4 py-3">
      {data.byOrigin.map((o) => (
        <li key={o.origin} className="text-sm">
          <div className="mb-1 flex justify-between"><span className="text-gray-700">{o.label}</span><span className="font-semibold tabular-nums">{o.count}</span></div>
          <Bar value={o.count} max={max} />
        </li>
      ))}
    </ul>
  )
}

function Highlights({ data }: { data: Insights }) {
  const fastest = [...data.bankRanking].filter((b) => b.avgResponseMinutes != null).sort((a, b) => a.avgResponseMinutes! - b.avgResponseMinutes!)[0]
  const bestRate = [...data.bankRanking].filter((b) => b.approved + b.refused >= 3 && b.approvalRate != null).sort((a, b) => b.approvalRate! - a.approvalRate!)[0]
  const items = [
    bestRate && { label: 'Maior aprovação', value: `${bestRate.bankName} · ${pctTxt(bestRate.approvalRate)}` },
    fastest && { label: 'Resposta mais rápida', value: `${fastest.bankName} · ${minutes(fastest.avgResponseMinutes)}` },
    data.productRanking[0] && { label: 'Serviço mais vendido', value: `${data.productRanking[0].name} · ${data.productRanking[0].count}x` },
    data.sellerRanking[0] && { label: 'Vendedor destaque', value: `${data.sellerRanking[0].name} · ${data.sellerRanking[0].approved} aprovada(s)` },
  ].filter(Boolean) as { label: string; value: string }[]
  if (!items.length) return <Empty text="Sem dados suficientes no período." />
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((it) => <li key={it.label} className="px-4 py-2.5 text-sm"><p className="text-[11px] text-gray-500">{it.label}</p><p className="truncate font-medium text-gray-900">{it.value}</p></li>)}
    </ul>
  )
}
