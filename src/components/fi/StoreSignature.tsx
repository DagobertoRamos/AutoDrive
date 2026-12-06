'use client'

// Assinatura eletrônica do contrato DA LOJA (conta da loja no provedor).
// Mostra a situação e os signatários; o envio fica num painel lateral com
// o PDF do contrato (anexado à ficha ou enviado agora). O servidor confere tudo.

import { useState } from 'react'
import { Copy, ExternalLink, FileSignature, RefreshCw, Send, XCircle } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { FieldLabel } from '@/components/ui/field'
import { Alert, api, btnDanger, btnPrimary, btnSecondary, dateTimeBR, Drawer, inputClass } from './ui'

type Sig = NonNullable<ProposalView['postApproval']['signature']>

const TONE: Record<string, string> = {
  ENVIADO: 'bg-amber-100 text-amber-800', PARCIAL: 'bg-blue-100 text-blue-800', ASSINADO: 'bg-green-100 text-green-800',
  RECUSADO: 'bg-red-100 text-red-700', CANCELADO: 'bg-gray-100 text-gray-600', EXPIRADO: 'bg-red-100 text-red-700',
}

export function StoreSignature({ view, sig, onChanged }: { view: ProposalView; sig: Sig; onChanged: () => void }) {
  const env = sig.envelope
  const [drawer, setDrawer] = useState<null | 'send' | 'cancel'>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const canSend = sig.live && view.status === 'APROVADA' && !!view.selectedSubmissionId && !env?.open

  const refresh = async () => {
    setBusy(true); setError(null)
    const r = await api(`/api/financing/proposals/${view.id}/signature/refresh`, { method: 'POST' })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onChanged()
  }
  const copy = (url: string) => { void navigator.clipboard?.writeText(url); setCopied(url); setTimeout(() => setCopied(null), 1500) }

  return (
    <div className="mt-3 rounded-lg border border-gray-200 px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-gray-900"><FileSignature size={15} className="text-gray-400" />Assinatura eletrônica do contrato</p>
          <p className="text-xs text-gray-500">
            {env ? `${env.fileName} · ${env.providerName} · enviado em ${dateTimeBR(env.sentAt)}` : sig.live ? `O contrato da loja vai para o cliente assinar pela ${sig.providerName}. O link também aparece no portal do cliente.` : sig.hint}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {env && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[env.status] ?? TONE.CANCELADO}`}>{env.statusLabel}</span>}
          {env?.open && sig.live && <button className={btnSecondary} onClick={refresh} disabled={busy} title="Consultar o provedor"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} />Atualizar</button>}
          {env?.open && sig.live && <button className={btnDanger} onClick={() => setDrawer('cancel')}><XCircle size={14} />Cancelar</button>}
          {canSend && <button className={btnPrimary} onClick={() => setDrawer('send')}><Send size={14} />{env ? 'Enviar de novo' : 'Enviar para assinatura'}</button>}
        </div>
      </div>
      {env && env.signers.length > 0 && (
        <ul className="mt-2 divide-y divide-gray-100 border-t border-gray-100">
          {env.signers.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
              <span className="min-w-0 text-gray-700">{s.name}{s.role && <span className="text-gray-400"> · {s.role}</span>}</span>
              <span className="flex items-center gap-2">
                <span className={s.status === 'ASSINOU' ? 'font-medium text-green-700' : s.status === 'RECUSOU' ? 'font-medium text-red-600' : 'text-gray-500'}>{s.statusLabel}{s.signedAt ? ` em ${dateTimeBR(s.signedAt)}` : ''}</span>
                {env.open && s.signUrl && s.status !== 'ASSINOU' && (
                  <>
                    <a href={s.signUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><ExternalLink size={12} />Abrir</a>
                    <button className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={() => copy(s.signUrl!)}><Copy size={12} />{copied === s.signUrl ? 'Copiado' : 'Copiar link'}</button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {env?.reason && !env.open && <p className="mt-1 text-xs text-gray-500">Motivo: {env.reason}</p>}
      {error && <p className="mt-1 text-xs text-red-600" role="alert">{error}</p>}
      {drawer === 'send' && <SendDrawer view={view} sig={sig} onClose={() => setDrawer(null)} onDone={onChanged} />}
      {drawer === 'cancel' && <CancelDrawer view={view} onClose={() => setDrawer(null)} onDone={onChanged} />}
    </div>
  )
}

function SendDrawer({ view, sig, onClose, onDone }: { view: ProposalView; sig: Sig; onClose: () => void; onDone: () => void }) {
  const [documentId, setDocumentId] = useState(sig.pdfs.at(-1)?.id ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [notifyEmail, setNotifyEmail] = useState(true)
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async () => {
    if (!file && !documentId) { setError('Escolha o contrato em PDF.'); return }
    setBusy(true); setError(null)
    try {
      const fd = new FormData()
      if (file) fd.set('file', file); else fd.set('documentId', documentId)
      fd.set('notifyEmail', String(notifyEmail)); fd.set('notifyWhatsapp', String(notifyWhatsapp))
      const res = await fetch(`/api/financing/proposals/${view.id}/signature`, { method: 'POST', credentials: 'include', body: fd })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) { setError(json?.error ?? 'Não foi possível enviar.'); return }
      onDone(); onClose()
    } catch { setError('Erro de rede.') } finally { setBusy(false) }
  }

  return (
    <Drawer title="Enviar contrato para assinatura" onClose={onClose} footer={<><button className={btnSecondary} onClick={onClose}>Cancelar</button><button className={btnPrimary} onClick={send} disabled={busy}><Send size={15} />{busy ? 'Enviando…' : 'Enviar'}</button></>}>
      <div className="space-y-4">
        <p className="text-sm text-gray-600">O contrato vai para a conta da loja na {sig.providerName}. Assinam o cliente{view.coBuyer ? ' e o co-comprador' : ''}; quando todos assinarem, a formalização passa sozinha para “Contrato assinado”.</p>
        {sig.pdfs.length > 0 && (
          <div>
            <FieldLabel>Contrato anexado à ficha</FieldLabel>
            <select className={inputClass} value={file ? '' : documentId} onChange={(e) => { setDocumentId(e.target.value); setFile(null) }} disabled={!!file}>
              <option value="">Selecione…</option>
              {sig.pdfs.map((d) => <option key={d.id} value={d.id}>{d.type}{d.fileName ? ` — ${d.fileName}` : ''}</option>)}
            </select>
          </div>
        )}
        <div>
          <FieldLabel>{sig.pdfs.length ? 'Ou envie outro PDF' : 'Contrato em PDF'}</FieldLabel>
          <input type="file" accept="application/pdf,.pdf" className={inputClass} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <p className="mt-1 text-xs text-gray-500">Fica guardado nos documentos da ficha. Até 4 MB.</p>
        </div>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notifyEmail} onChange={(e) => setNotifyEmail(e.target.checked)} />{sig.providerName} avisa o cliente por e-mail</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notifyWhatsapp} onChange={(e) => setNotifyWhatsapp(e.target.checked)} />{sig.providerName} avisa por WhatsApp (consome créditos da conta da loja)</label>
        </div>
        <Alert tone="info">O link de assinatura também aparece no portal do cliente (link seguro da ficha).</Alert>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      </div>
    </Drawer>
  )
}

function CancelDrawer({ view, onClose, onDone }: { view: ProposalView; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancel = async () => {
    setBusy(true); setError(null)
    const r = await api(`/api/financing/proposals/${view.id}/signature/cancel`, { method: 'POST', body: { reason } })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onDone(); onClose()
  }
  return (
    <Drawer title="Cancelar assinatura" onClose={onClose} footer={<><button className={btnSecondary} onClick={onClose}>Voltar</button><button className={btnDanger} onClick={cancel} disabled={busy || reason.trim().length < 3}><XCircle size={15} />{busy ? 'Cancelando…' : 'Cancelar envio'}</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-gray-600">O link deixa de valer e o cliente é avisado pelo provedor.</p>
        <div><FieldLabel required>Motivo</FieldLabel><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: contrato com valor errado" /></div>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      </div>
    </Drawer>
  )
}
