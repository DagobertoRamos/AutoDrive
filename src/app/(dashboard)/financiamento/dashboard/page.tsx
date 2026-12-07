'use client'

// =============================================================================
// F&I › Visão geral — o que está acontecendo, o que tem problema, o que fazer.
// Números principais, "Precisa da sua atenção", rankings (bancos, retorno,
// serviços, vendedores) e últimas fichas. Atualiza sozinho a cada 60 s.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRight, CheckCircle2, Plus, RefreshCw } from 'lucide-react'
import { HelpHint } from '@/components/ui/help-hint'
import { api, brl, btnPrimary, btnSecondary, PageHeader } from '@/components/fi/ui'
import { FiInsights, type Insights, type InsightPeriod } from '@/components/fi/FiInsights'

interface Attention { key: string; count: number; label: string; href: string; tone: 'warning' | 'danger' | 'info' }
interface FandiRow { id: string; proposalId: string; code: string | null; customer: string; vehicle: string | null; vehicleValue: number | null; downPayment: number | null; installments: number | null; installmentValue: number | null; estoque: string | null; status: string; active: boolean; version: number; submittedAt: string; error: string | null }
const FANDI_STATUS: Record<string, { label: string; cls: string }> = {
  ENVIADA: { label: 'Aguardando o FANDI', cls: 'bg-blue-50 text-blue-700' }, EM_ANALISE: { label: 'Em análise', cls: 'bg-indigo-50 text-indigo-700' },
  PENDENTE: { label: 'Com pendência', cls: 'bg-amber-50 text-amber-700' }, PRE_APROVADA: { label: 'Pré-aprovada', cls: 'bg-green-50 text-green-700' },
  APROVADA: { label: 'Aprovada', cls: 'bg-green-100 text-green-800' }, RECUSADA: { label: 'Recusada', cls: 'bg-red-50 text-red-700' },
  FALHA_ENVIO: { label: 'Não enviada', cls: 'bg-red-50 text-red-700' }, SUBSTITUIDA: { label: 'Substituída', cls: 'bg-gray-100 text-gray-600' },
  CANCELADA: { label: 'Cancelada', cls: 'bg-gray-100 text-gray-600' }, EXPIRADA: { label: 'Expirada', cls: 'bg-amber-50 text-amber-700' },
}
interface Overview {
  fandi?: FandiRow[]
  cards: { sentToday: number; approved: number; inAnalysis: number; pending: number; approvedCredit: number; awaitingPayment: { count: number; amount: number } }
  attention: Attention[]
}

const TONE: Record<Attention['tone'], string> = { danger: 'text-red-600', warning: 'text-amber-600', info: 'text-blue-600' }

export default function FiOverviewPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [period, setPeriod] = useState<InsightPeriod>('mes')
  const [insights, setInsights] = useState<Insights | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const busy = useRef(false)

  const load = useCallback(async (silent = false) => {
    if (busy.current) return
    busy.current = true
    if (!silent) setLoading(true)
    const [r, ins] = await Promise.all([
      api<Overview>('/api/financing/overview'),
      api<Insights>(`/api/financing/overview/insights?period=${period}`),
    ])
    if (r.ok) { setData(r.data); setError(null) } else if (!silent) setError(r.error)
    if (ins.ok && ins.data) setInsights(ins.data)
    setUpdatedAt(new Date())
    setLoading(false)
    busy.current = false
  }, [period])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])
  // Atualização automática: a cada 60 s com a aba visível e ao voltar para a aba.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void load(true) }
    const t = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const c = data?.cards
  const cards: { label: string; value: string; href: string; hint?: 'PAGAMENTO_BANCO' }[] = c ? [
    { label: 'Propostas hoje', value: String(c.sentToday), href: '/financiamento/fichas?etapa=analise' },
    { label: 'Em análise', value: String(c.inAnalysis), href: '/financiamento/fichas?etapa=analise' },
    { label: 'Aprovadas', value: String(c.approved), href: '/financiamento/fichas?etapa=aprovadas' },
    { label: 'Pendências', value: String(c.pending), href: '/financiamento/fichas?etapa=pendencias' },
    { label: 'Crédito aprovado no mês', value: brl(c.approvedCredit), href: '/financiamento/fichas?etapa=aprovadas' },
    { label: 'Aguardando pagamento', value: c.awaitingPayment.count ? `${c.awaitingPayment.count} · ${brl(c.awaitingPayment.amount)}` : '0', href: '/financiamento/aguardando-pagamento', hint: 'PAGAMENTO_BANCO' },
  ] : []

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <PageHeader
        title="F&I"
        helpTerm="FI"
        actions={<>
          {updatedAt && <span className="hidden text-xs text-gray-500 sm:inline">Atualizado às {updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · automático</span>}
          <button onClick={() => void load()} className={btnSecondary} disabled={loading} aria-label="Atualizar"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>
          <Link href="/financiamento/fichas?nova=1" className={btnPrimary}><Plus size={16} />Nova ficha</Link>
        </>}
      />

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {!data && loading && Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[66px] animate-pulse rounded-xl bg-gray-100" />)}
        {cards.map((card) => (
          <Link key={card.label} href={card.href} className="rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-300">
            <p className="flex items-center gap-1 text-xs text-gray-500">{card.label}{card.hint && <HelpHint term={card.hint} size={11} />}</p>
            <p className="mt-1 truncate text-lg font-bold text-gray-900">{card.value}</p>
          </Link>
        ))}
      </div>

      <FiInsights data={insights} period={period} onPeriod={setPeriod} />

      <section className="rounded-xl border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-gray-900">Análises no FANDI</h2>
          <span className="text-xs text-gray-500">cada disparo é uma análise; trocar carro/condições abre uma nova</span>
        </div>
        {!data?.fandi?.length ? (
          <p className="px-4 py-6 text-sm text-gray-500">Nenhuma análise disparada no FANDI ainda. Na ficha, use <b>Disparar análise no FANDI</b>.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr><th className="px-4 py-2 font-medium">Cliente</th><th className="px-4 py-2 font-medium">Carro</th><th className="px-4 py-2 text-right font-medium">Entrada</th><th className="px-4 py-2 text-right font-medium">Prazo</th><th className="px-4 py-2 font-medium">Estoque</th><th className="px-4 py-2 font-medium">Situação</th><th className="px-4 py-2 font-medium">Enviada em</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.fandi.map((r) => {
                  const st = FANDI_STATUS[r.status] ?? { label: r.status, cls: 'bg-gray-100 text-gray-700' }
                  return (
                    <tr key={r.id} className={r.active ? '' : 'text-gray-500'}>
                      <td className="px-4 py-2.5"><Link href={`/financiamento/fichas/${r.proposalId}`} className="font-medium text-gray-900 hover:underline">{r.customer}</Link><span className="block text-[11px] text-gray-500">{r.code}{r.version > 1 ? ` · análise ${r.version}` : ''}</span></td>
                      <td className="max-w-[260px] truncate px-4 py-2.5" title={r.vehicle ?? ''}>{r.vehicle ?? '—'}{r.vehicleValue ? <span className="block text-[11px] text-gray-500">{brl(r.vehicleValue)}</span> : null}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{r.downPayment != null ? brl(r.downPayment) : '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{r.installments ? `${r.installments}x${r.installmentValue ? ` ${brl(r.installmentValue)}` : ''}` : '—'}</td>
                      <td className="px-4 py-2.5 text-xs">{r.estoque === 'FLEET' ? 'Ouro Verde (FLEET)' : r.estoque === 'RAC' ? 'Unidas (RAC)' : '—'}</td>
                      <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>{r.error && <span className="mt-0.5 block max-w-[220px] text-[11px] text-red-600">{r.error}</span>}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-gray-500">{new Date(r.submittedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white">
        <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">Precisa da sua atenção</h2>
        {data && data.attention.length === 0 ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-gray-500"><CheckCircle2 size={16} className="text-green-600" />Nada pendente agora.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {(data?.attention ?? []).map((a) => (
              <li key={a.key}>
                <Link href={a.href} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-gray-50">
                  <span className="flex items-center gap-2 text-gray-800"><AlertTriangle size={15} className={TONE[a.tone]} aria-hidden />{a.label}</span>
                  <ArrowRight size={15} className="text-gray-400" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
