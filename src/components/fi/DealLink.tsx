'use client'

// Negociação da ficha: o sistema liga sozinho pelo CPF + placa; aqui fica o
// vínculo manual (sugestões + busca) e o desvincular.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { FileText, Link2, Search, Unlink } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { Alert, api, btnPrimary, btnSecondary, inputClass, Modal } from './ui'

interface Sug { id: string; number: string | null; status: string; customerName: string | null; plates: string[]; sameDoc: boolean; samePlate: boolean; takenByOther: boolean; external: boolean }

export function DealLinkBar({ view, canEdit, onChanged }: { view: ProposalView; canEdit: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const paid = view.postApproval.funding.status === 'PAGO' || view.postApproval.funding.status === 'PAGO_PARCIAL'
  const unlink = async () => {
    if (!confirm('Desvincular a ficha desta negociação?')) return
    setBusy(true); setError(null)
    const r = await api(`/api/financing/proposals/${view.id}/deal`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onChanged()
  }
  return (
    <div className="mt-3 rounded-lg border border-gray-200 px-3 py-2.5 text-sm">
      {view.deal ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-gray-700">
            Negociação <Link className="font-semibold text-brand-700 hover:underline" href={`/negociacoes/${view.deal.id}`}>{view.deal.number ?? 'abrir'}</Link>
            {view.deal.external && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">Unidas · o valor do banco entra e é repassado à Unidas</span>}
          </p>
          {canEdit && !paid && (
            <div className="flex items-center gap-3">
              <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setOpen(true)}>Trocar</button>
              <button className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:underline disabled:opacity-50" disabled={busy} onClick={unlink}><Unlink size={12} />Desvincular</button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-amber-800">Ainda sem negociação. O sistema procura sozinho pelo CPF do cliente e pela placa do carro; se não achar, vincule aqui.</p>
          {canEdit && <button className={btnSecondary} onClick={() => setOpen(true)}><Link2 size={14} />Vincular negociação</button>}
        </div>
      )}
      {view.deal && <NotasFiscais view={view} />}
      {error && <p className="mt-1 text-xs text-red-600" role="alert">{error}</p>}
      {open && <LinkDealModal view={view} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onChanged() }} />}
    </div>
  )
}

function LinkDealModal({ view, onClose, onDone }: { view: ProposalView; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('')
  const [data, setData] = useState<{ plate: string | null; suggestions: Sug[]; results: Sug[] } | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await api<{ plate: string | null; suggestions: Sug[]; results: Sug[] }>(`/api/financing/proposals/${view.id}/deal${q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
      if (r.ok) setData(r.data); else setError(r.error)
    }, q ? 350 : 0)
    return () => clearTimeout(t)
  }, [q, view.id])

  const save = async () => {
    if (!chosen) return
    setBusy(true); setError(null)
    const r = await api(`/api/financing/proposals/${view.id}/deal`, { method: 'POST', body: { dealId: chosen } })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onDone()
  }

  const row = (s: Sug) => (
    <label key={s.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${chosen === s.id ? 'border-brand-500 bg-brand-50' : 'border-gray-200'} ${s.id === view.deal?.id ? 'opacity-50' : ''}`}>
      <input type="radio" name="deal" className="mt-1" checked={chosen === s.id} disabled={s.id === view.deal?.id} onChange={() => setChosen(s.id)} />
      <span className="min-w-0">
        <span className="font-medium text-gray-900">{s.number ?? 'Sem número'}</span>
        <span className="text-gray-600"> · {s.customerName ?? 'cliente não informado'}{s.plates.length ? ` · ${s.plates.join(', ')}` : ''}</span>
        <span className="mt-0.5 block text-[11px] text-gray-500">
          {[s.sameDoc && 'mesmo CPF', s.samePlate && 'mesma placa', s.external && 'Unidas', s.takenByOther && 'já tem outra ficha', s.status.toLowerCase()].filter(Boolean).join(' · ')}
        </span>
      </span>
    </label>
  )

  return (
    <Modal title="Vincular negociação" onClose={onClose} wide footer={<><button className={btnSecondary} onClick={onClose}>Cancelar</button><button className={btnPrimary} disabled={!chosen || busy} onClick={save}><Link2 size={15} />{busy ? 'Vinculando…' : 'Vincular'}</button></>}>
      <div className="space-y-3">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input className={`${inputClass} pl-9`} placeholder="Buscar por número, cliente, CPF ou placa" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </div>
        {!data && <p className="text-sm text-gray-500">Procurando…</p>}
        {data && data.results.length > 0 && <div className="space-y-2">{data.results.map(row)}</div>}
        {data && (
          <div>
            <p className="mb-1 text-xs font-medium text-gray-500">Sugestões pelo CPF do cliente{data.plate ? ` e pela placa ${data.plate}` : ''}</p>
            {data.suggestions.length ? <div className="space-y-2">{data.suggestions.map(row)}</div> : <p className="text-sm text-gray-500">Nenhuma negociação com o mesmo CPF ou placa.</p>}
          </div>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  )
}

/** Notas fiscais da negociação ligada (as da Unidas chegam sozinhas da Ficha Única). */
function NotasFiscais({ view }: { view: ProposalView }) {
  const notas = view.notasFiscais ?? []
  return (
    <div className="mt-2 border-t border-gray-100 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-gray-600">Notas fiscais</p>
        <Link className="text-xs font-medium text-brand-700 hover:underline" href={`/negociacoes/${view.deal!.id}?aba=nfe`}>Anexar ou ver na negociação</Link>
      </div>
      {notas.length ? (
        <ul className="mt-1 space-y-1">
          {notas.map((n) => (
            <li key={n.id}>
              <a className="inline-flex items-center gap-1.5 text-sm text-brand-700 hover:underline" href={n.url} target="_blank" rel="noopener noreferrer">
                <FileText size={14} />{n.label}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-0.5 text-xs text-gray-500">
          {view.deal!.external ? 'Ainda sem nota. Quando a Unidas emitir, a extensão baixa a DANFE da Ficha Única e ela aparece aqui.' : 'Nenhuma nota anexada na negociação ainda.'}
        </p>
      )}
    </div>
  )
}
