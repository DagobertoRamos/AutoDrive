'use client'

// =============================================================================
// Portal do cliente (link seguro do F&I) — situação, documentos e contrato.
// Simples e pensado para celular. Sem login: o link é a chave e expira.
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { CheckCircle2, Circle, FileText, HelpCircle, Upload, UserPlus, XCircle } from 'lucide-react'
import { CadastroForm, portalEndpoints } from '@/components/fi/CadastroForm'

interface Doc { id: string; type: string; status: string; label: string; canUpload: boolean }
interface View {
  store: string; code: string | null; customerFirstName: string; vehicle: string | null; headline: string; detail: string | null; signUrl?: string | null
  step: string; progress?: { reached: number; current: number | null; refused?: number | null }; refused?: boolean; documents: Doc[]; expiresAt: string | null
  simulation: null | { status: string; headline: string; detail: string; at: string; pending: number; quotes: { bank: string; installments: number; installmentValue: number; rateMonthly: number | null }[] }
  banks: { bank: string; status: string; label: string; installments: number | null; installmentValue: number | null }[]
  history: { at: string; code: string | null; vehicle: string | null; vehicleValue: number; downPayment: number; installments: number; bestInstallment: number | null; current: boolean }[]
  offer: null | { bank: string; amount: number | null; downPayment: number | null; installments: number | null; installmentValue: number | null; rateMonthly: number | null; cetMonthly: number | null; cetYearly: number | null; total: number | null }
}

const brl = (n: number | null) => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const pct = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`)
const STEPS = ['Análise', 'Pré-aprovado', 'Aprovação', 'Contrato', 'Finalizado']

export default function MinhaFichaPage() {
  const { token } = useParams<{ token: string }>()
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/site/fi-portal/${encodeURIComponent(token)}`, { cache: 'no-store' })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) { setError(json?.error ?? 'Link inválido ou vencido.'); return }
    setView(json.data); setError(null)
  }, [token])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])
  // A situação muda conforme os bancos e a equipe respondem: atualiza sozinha.
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30_000); return () => clearInterval(t) }, [load])

  const upload = async (file: File) => {
    if (!target) return
    setUploading(target); setMsg(null)
    const fd = new FormData(); fd.append('file', file)
    const res = await fetch(`/api/site/fi-portal/${encodeURIComponent(token)}/documents/${target}`, { method: 'POST', body: fd })
    const json = await res.json().catch(() => null)
    setUploading(null); setTarget(null)
    if (!res.ok || !json?.success) { setMsg(json?.error ?? 'Não foi possível enviar.'); return }
    setMsg('Documento enviado. Obrigado!')
    load()
  }

  if (error) return <Shell><p className="rounded-xl bg-white p-6 text-center text-gray-700 shadow-sm">{error}</p></Shell>
  if (!view) return <Shell><div className="h-40 animate-pulse rounded-xl bg-white" /></Shell>

  // Etapas: análise → pré-aprovado → aprovação → contrato → finalizado (concluídas com ✓, a atual em destaque).
  const prog = view.progress ?? { reached: -1, current: null }
  return (
    <Shell store={view.store}>
      <section className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="text-xs text-gray-500">{view.code ? `Ficha ${view.code}` : 'Sua ficha'}{view.vehicle ? ` · ${view.vehicle}` : ''}</p>
        <h1 className="mt-1 text-xl font-bold text-gray-900">{view.customerFirstName ? `${view.customerFirstName}, ` : ''}{view.headline.charAt(0).toLowerCase() + view.headline.slice(1)}</h1>
        {view.detail && <p className="mt-1 text-sm text-gray-600">{view.detail}</p>}
        {view.signUrl && <a href={view.signUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center justify-center rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700">Assinar o contrato</a>}
        {(view.step !== 'ENCERRADO' || view.refused) && (
          <ol className="mt-5 flex items-start" aria-label="Etapas do financiamento">
            {STEPS.map((label, i) => {
              const done = i <= prog.reached
              const current = prog.current === i
              const no = view.refused && prog.refused === i
              return (
                <li key={label} className="relative flex flex-1 flex-col items-center gap-1.5 text-center" aria-current={current ? 'step' : undefined}>
                  {i > 0 && <span className={`absolute top-[11px] h-0.5 ${no ? 'bg-red-400' : i <= prog.reached || current ? 'bg-green-500' : 'bg-gray-200'}`} style={{ right: 'calc(50% + 14px)', width: 'calc(100% - 28px)' }} aria-hidden />}
                  {no
                    ? <XCircle size={24} className="relative z-10 rounded-full bg-white text-red-600" aria-hidden />
                    : done
                    ? <CheckCircle2 size={24} className="relative z-10 rounded-full bg-white text-green-600" aria-hidden />
                    : current
                      ? <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 border-green-600 bg-white"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-green-600" /></span>
                      : <Circle size={24} className="relative z-10 rounded-full bg-white text-gray-300" aria-hidden />}
                  <span className={`text-[11px] leading-tight ${no ? 'font-semibold text-red-700' : done ? 'font-medium text-gray-800' : current ? 'font-semibold text-green-700' : 'text-gray-400'}`}>{no ? 'Recusada' : label}</span>
                  {current && !no && <span className="text-[10px] text-green-700">em andamento</span>}
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {view.refused && <Indicar token={token} />}

      {view.documents.length > 0 && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Documentos</h2>
          <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = '' }} />
          <ul className="mt-3 divide-y divide-gray-100">
            {view.documents.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-2"><FileText size={18} className="shrink-0 text-gray-400" aria-hidden /><div className="min-w-0"><p className="truncate text-sm font-medium text-gray-900">{d.type}</p><p className="text-xs text-gray-500">{d.label}</p></div></div>
                {d.canUpload && <button className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gray-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" disabled={uploading === d.id} onClick={() => { setTarget(d.id); input.current?.click() }}><Upload size={14} />{uploading === d.id ? 'Enviando…' : 'Enviar'}</button>}
              </li>
            ))}
          </ul>
          {msg && <p className="mt-2 text-sm text-gray-700" role="status">{msg}</p>}
        </section>
      )}

      {view.simulation && view.simulation.quotes.length > 0 && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Respostas dos bancos</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {view.simulation.quotes.map((q) => (
              <li key={q.bank} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="font-medium text-gray-900">{q.bank}</span>
                <span className="text-right text-gray-700">{q.installments}x de <strong>{brl(q.installmentValue)}</strong>{q.rateMonthly != null && <span className="block text-xs text-gray-500">{pct(q.rateMonthly)} ao mês</span>}</span>
              </li>
            ))}
          </ul>
          {view.simulation.pending > 0 && <p className="mt-2 text-xs text-gray-500">Aguardando {view.simulation.pending === 1 ? 'mais 1 banco' : `mais ${view.simulation.pending} bancos`}.</p>}
          <p className="mt-2 text-[11px] text-gray-400">Valores estimados pelos bancos. A aprovação depende da análise de crédito.</p>
        </section>
      )}

      {view.banks.length > 0 && !view.offer && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Análise nos bancos</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {view.banks.map((b, i) => (
              <li key={`${b.bank}-${i}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="font-medium text-gray-900">{b.bank}</span>
                <span className="text-right text-gray-700">{b.label}{b.installmentValue != null && <span className="block text-xs text-gray-500">{b.installments}x de {brl(b.installmentValue)}</span>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view.offer && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Condições do financiamento</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <Item label="Banco" value={view.offer.bank} />
            <Item label="Valor financiado" value={brl(view.offer.amount)} />
            <Item label="Entrada" value={brl(view.offer.downPayment)} />
            <Item label="Parcelas" value={view.offer.installmentValue ? `${view.offer.installments}x de ${brl(view.offer.installmentValue)}` : '—'} />
            <Item label="Taxa ao mês" value={pct(view.offer.rateMonthly)} />
            <Item label="CET ao mês" value={pct(view.offer.cetMonthly)} help="Custo Efetivo Total do financiamento, incluindo juros e demais encargos informados pelo banco." />
            <Item label="CET ao ano" value={pct(view.offer.cetYearly)} />
            <Item label="Total a pagar" value={brl(view.offer.total)} />
          </dl>
        </section>
      )}

      {view.step === 'PREPARANDO' && <Complement token={token} onDone={load} />}
      {view.history.length > 1 && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Suas simulações</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {view.history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="py-2.5 text-sm">
                <p className="text-gray-900">{h.vehicle ?? 'Veículo'} · {brl(h.vehicleValue)} · entrada {brl(h.downPayment)} · {h.installments}x</p>
                <p className="text-xs text-gray-500">{new Date(h.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}{h.bestInstallment != null ? ` · melhor parcela ${brl(h.bestInstallment)}` : ''}{h.current ? '' : h.code ? ` · ficha ${h.code}` : ''}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="px-2 text-center text-[11px] text-gray-400">Este link é pessoal{view.expiresAt ? ` e vale até ${new Date(view.expiresAt).toLocaleDateString('pt-BR')}` : ''}. Não compartilhe.</p>
    </Shell>
  )
}

function Item({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div><dt className="flex items-center gap-1 text-xs text-gray-500">{label}{help && <span title={help} aria-label={help}><HelpCircle size={12} aria-hidden /></span>}</dt><dd className="font-semibold text-gray-900">{value}</dd></div>
  )
}

function Complement({ token, onDone }: { token: string; onDone: () => void }) {
  const endpoints = useMemo(() => portalEndpoints(token), [token])
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-gray-900">Complete sua ficha</h2>
      <CadastroForm endpoints={endpoints} mode="cliente" onSaved={onDone} />
    </section>
  )
}

/** Ficha recusada: o cliente indica outra pessoa para financiar (vira lead no CRM e avisa a equipe). */
function Indicar({ token }: { token: string }) {
  const [nome, setNome] = useState('')
  const [cel, setCel] = useState('')
  const [parentesco, setParentesco] = useState('')
  const [aut, setAut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState('')
  const [ok, setOk] = useState(false)
  const field = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none'
  if (ok) return <section className="rounded-2xl bg-green-50 p-5 text-sm text-green-900 shadow-sm"><p className="font-semibold">Indicação recebida!</p><p className="mt-1">A loja vai entrar em contato com {nome.split(' ')[0]} para fazer a análise.</p></section>
  const enviar = async () => {
    setErro(''); setBusy(true)
    const res = await fetch(`/api/site/fi-portal/${encodeURIComponent(token)}/mensagem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'INDICACAO', nome, celular: cel, parentesco, autorizado: aut }) })
    const json = await res.json().catch(() => null)
    setBusy(false)
    if (!res.ok || !json?.success) { setErro(json?.error ?? 'Não foi possível enviar.'); return }
    setOk(true)
  }
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><UserPlus size={18} aria-hidden />Tem outra pessoa que possa financiar para você?</h2>
      <p className="mt-1 text-xs text-gray-500">Cônjuge, pai, mãe, irmão(ã) ou amigo(a). A loja refaz a ficha no nome dela.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-gray-600">Nome completo<input className={field} value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} /></label>
        <label className="text-xs text-gray-600">Celular (WhatsApp)<input className={field} inputMode="numeric" value={cel} onChange={(e) => setCel(e.target.value.replace(/[^\d() -]/g, '').slice(0, 16))} placeholder="(11) 90000-0000" /></label>
        <label className="text-xs text-gray-600">Parentesco (opcional)
          <select className={field} value={parentesco} onChange={(e) => setParentesco(e.target.value)}>
            <option value="">—</option>{['Cônjuge', 'Pai', 'Mãe', 'Filho(a)', 'Irmão(ã)', 'Outro familiar', 'Amigo(a)'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-xs text-gray-700"><input type="checkbox" className="mt-0.5" checked={aut} onChange={(e) => setAut(e.target.checked)} />A pessoa sabe e autorizou o contato da loja.</label>
      {erro && <p className="mt-2 text-sm text-red-700" role="alert">{erro}</p>}
      <button type="button" className="mt-3 w-full rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50 sm:w-auto" disabled={busy} onClick={() => void enviar()}>{busy ? 'Enviando…' : 'Enviar indicação'}</button>
    </section>
  )
}

function Shell({ children, store }: { children: React.ReactNode; store?: string }) {
  return (
    <main className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        {store && <p className="text-center text-sm font-semibold text-gray-700">{store}</p>}
        {children}
      </div>
    </main>
  )
}
