'use client'

// =============================================================================
// Cancelar ficha (com motivo rápido) e "Subir nova ficha com este cliente".
// A nova ficha nasce com cliente, co-comprador, veículo, valores, negociação e
// lead da anterior; documentos enviados podem ir junto (transferidos).
// =============================================================================

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, FileText, User } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { FieldLabel } from '@/components/ui/field'
import { Alert, api, brlOrDash, btnDanger, btnPrimary, btnSecondary, inputClass, Modal } from './ui'

type View = ProposalView

const REASONS = [
  { label: 'Cliente desistiu', redo: false },
  { label: 'Vai refazer com outros dados', redo: true },
  { label: 'Trocou de carro ou condições', redo: true },
  { label: 'Recusada em todos os bancos', redo: false },
  { label: 'Ficha duplicada', redo: false },
  { label: 'Comprou à vista', redo: false },
]

/** Resumo do que vai para a nova ficha. */
function CarryOver({ view, moveDocs, setMoveDocs }: { view: View; moveDocs: boolean; setMoveDocs: (v: boolean) => void }) {
  const docs = view.documents.filter((d) => d.hasFile && d.status !== 'REPROVADO').length
  const terms = [view.vehicle.description, view.terms.vehicleValue != null ? brlOrDash(view.terms.vehicleValue) : null, view.terms.downPayment ? `entrada ${brlOrDash(view.terms.downPayment)}` : null, view.terms.installments ? `${view.terms.installments}x` : null].filter(Boolean).join(' · ')
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/60 p-3 text-sm">
      <p className="text-xs font-medium text-gray-500">Vai para a nova ficha</p>
      <p className="flex items-center gap-2 text-gray-800"><User size={14} className="shrink-0 text-gray-400" />Cadastro de {view.customer.name}{view.coBuyer ? ` + co-comprador ${view.coBuyer.name}` : ''}</p>
      {terms && <p className="flex items-center gap-2 text-gray-800"><Copy size={14} className="shrink-0 text-gray-400" />{terms}</p>}
      {view.deal && <p className="pl-6 text-xs text-gray-500">Negociação nº {view.deal.number} continua vinculada.</p>}
      {view.possuiCnh && <p className="pl-6 text-xs text-gray-500">Respostas da ficha (como “Possui CNH”) também vão.</p>}
      {docs > 0 && (
        <label className="flex items-start gap-2 pt-1">
          <input type="checkbox" className="mt-0.5" checked={moveDocs} onChange={(e) => setMoveDocs(e.target.checked)} />
          <span className="text-gray-800"><FileText size={14} className="mr-1 inline text-gray-400" />Levar os {docs} documento(s) já enviados
            <span className="block text-xs text-gray-500">Eles saem desta ficha e passam para a nova.</span></span>
        </label>
      )}
      <p className="pl-6 text-xs text-gray-500">Depois é só ajustar o que mudou (Editar operação) e enviar aos bancos.</p>
    </div>
  )
}

function useRedo(view: View) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const redo = async (body: { cancelReason?: string; moveDocuments: boolean }) => {
    setBusy(true); setError(null)
    const r = await api<{ id: string; code: string | null }>(`/api/financing/proposals/${view.id}/redo`, { method: 'POST', body })
    setBusy(false)
    if (!r.ok || !r.data) {
      const existing = (r.json?.details as { id?: string } | undefined)?.id
      if (existing) { router.push(`/financiamento/fichas/${existing}`); return false }
      setError(r.error); return false
    }
    router.push(`/financiamento/fichas/${r.data.id}`)
    return true
  }
  return { redo, busy, error, setError }
}

export function CancelModal({ view, onClose, onDone }: { view: View; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [chip, setChip] = useState<string | null>(null)
  const [redoToo, setRedoToo] = useState(false)
  const [moveDocs, setMoveDocs] = useState(true)
  const [cancelBusy, setCancelBusy] = useState(false)
  const r = useRedo(view)
  const busy = cancelBusy || r.busy
  const text = [chip, reason.trim()].filter(Boolean).join(' — ')

  const pick = (c: (typeof REASONS)[number]) => {
    const on = chip !== c.label
    setChip(on ? c.label : null)
    if (on) setRedoToo(c.redo)
  }
  const save = async () => {
    if (text.length < 3) { r.setError('Escolha ou escreva o motivo.'); return }
    if (redoToo) { await r.redo({ cancelReason: text, moveDocuments: moveDocs }); return }
    setCancelBusy(true); r.setError(null)
    const res = await api(`/api/financing/proposals/${view.id}/cancel`, { method: 'POST', body: { reason: text } })
    setCancelBusy(false)
    if (!res.ok) { r.setError(res.error); return }
    onDone(); onClose()
  }

  return (
    <Modal title="Cancelar ficha" onClose={onClose} footer={<>
      <button className={btnSecondary} onClick={onClose} disabled={busy}>Voltar</button>
      {redoToo
        ? <button className={btnPrimary} onClick={save} disabled={busy}>{busy ? 'Abrindo…' : 'Cancelar e subir nova ficha'}</button>
        : <button className={btnDanger} onClick={save} disabled={busy}>{busy ? 'Cancelando…' : 'Cancelar ficha'}</button>}
    </>}>
      <div className="space-y-3">
        <div>
          <FieldLabel required>Motivo</FieldLabel>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {REASONS.map((c) => (
              <button key={c.label} type="button" onClick={() => pick(c)} aria-pressed={chip === c.label}
                className={`rounded-full border px-2.5 py-1 text-xs ${chip === c.label ? 'border-red-300 bg-red-50 font-medium text-red-800' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{c.label}</button>
            ))}
          </div>
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={chip ? 'Detalhe (opcional)' : 'Ou escreva o motivo'} maxLength={250} />
        </div>
        <p className="text-xs text-gray-500">As propostas abertas nos bancos são canceladas. Quando a integração permite, o banco é avisado.</p>
        <label className="flex items-start gap-2 rounded-lg border border-gray-200 p-3 text-sm">
          <input type="checkbox" className="mt-0.5" checked={redoToo} onChange={(e) => setRedoToo(e.target.checked)} />
          <span><span className="font-medium text-gray-900">Subir nova ficha com os dados deste cliente</span>
            <span className="block text-xs text-gray-500">Abre outra ficha já preenchida, sem digitar o cadastro de novo.</span></span>
        </label>
        {redoToo && <CarryOver view={view} moveDocs={moveDocs} setMoveDocs={setMoveDocs} />}
        {r.error && <Alert tone="danger">{r.error}</Alert>}
      </div>
    </Modal>
  )
}

/** Ficha já encerrada (cancelada, recusada ou vencida): abrir outra com o mesmo cliente. */
export function RedoModal({ view, onClose }: { view: View; onClose: () => void }) {
  const [moveDocs, setMoveDocs] = useState(true)
  const r = useRedo(view)
  return (
    <Modal title="Subir nova ficha com este cliente" onClose={onClose} footer={<>
      <button className={btnSecondary} onClick={onClose} disabled={r.busy}>Voltar</button>
      <button className={btnPrimary} onClick={() => r.redo({ moveDocuments: moveDocs })} disabled={r.busy}>{r.busy ? 'Abrindo…' : 'Abrir nova ficha'}</button>
    </>}>
      <div className="space-y-3">
        <CarryOver view={view} moveDocs={moveDocs} setMoveDocs={setMoveDocs} />
        {r.error && <Alert tone="danger">{r.error}</Alert>}
      </div>
    </Modal>
  )
}
