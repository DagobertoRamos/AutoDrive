'use client'

// =============================================================================
// Acompanhamento da ficha (o mesmo que o cliente vê no site):
// Análise → Pré-aprovado → Aprovação → Contrato → Finalizado.
// ✓ = etapas atingidas; a seguinte fica "em andamento" (igual ao portal).
// Mude a etapa ARRASTANDO a bolinha da etapa atual até outra (ou clicando nela).
// Ao soltar, confirma e pode avisar o cliente por e-mail.
// =============================================================================

import { useRef, useState } from 'react'
import { Check, Mail, MailX, X } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { progressOf, TRACKER_LABEL, TRACKER_REFUSED_LABEL, TRACKER_STAGES, TRACKER_CUSTOMER_TEXT, type TrackerStage } from '@/lib/finance/fi/tracker-core'
import { HelpHint } from '@/components/ui/help-hint'
import { Alert, api, btnPrimary, btnSecondary, dateTimeBR, Modal } from './ui'

type Tracker = ProposalView['tracker']

export function TrackerBar({ proposalId, tracker, canEdit, onChanged }: { proposalId: string; tracker: Tracker; canEdit: boolean; onChanged: () => void }) {
  const cur = TRACKER_STAGES.indexOf(tracker.stage)
  const rail = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const [target, setTarget] = useState<TrackerStage | null>(null)
  const [showLog, setShowLog] = useState(false)
  const editable = canEdit && !tracker.closed

  const indexAt = (clientX: number) => {
    const r = rail.current?.getBoundingClientRect()
    if (!r) return cur
    const x = Math.min(Math.max(clientX - r.left, 0), r.width)
    return Math.round((x / r.width) * (TRACKER_STAGES.length - 1))
  }
  const shown = drag ?? cur
  const prog = progressOf(TRACKER_STAGES[shown], true, tracker.closed)
  const fill = Math.max(prog.current ?? prog.reached, 0)

  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 pb-3 pt-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs font-medium text-gray-500">
          Acompanhamento do cliente
          <HelpHint text="É o que o cliente vê no link da ficha. Segue sozinho a situação dos bancos e do contrato; arraste a bolinha (ou clique numa etapa) para mudar e, se quiser, avisar o cliente por e-mail." size={12} />
          {tracker.manual && <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">ajustado pela equipe</span>}
        </p>
        {tracker.history.length > 0 && <button className="text-xs text-gray-500 hover:text-gray-800 hover:underline" onClick={() => setShowLog(!showLog)}>{showLog ? 'Ocultar avisos' : 'Ver avisos'}</button>}
      </div>

      <ol
        ref={rail}
        className="relative mx-4 mt-3 flex select-none items-start justify-between sm:mx-10"
        onPointerMove={(e) => { if (drag != null) setDrag(indexAt(e.clientX)) }}
        onPointerUp={(e) => {
          if (drag == null) return
          const to = indexAt(e.clientX)
          setDrag(null)
          if (to !== cur) setTarget(TRACKER_STAGES[to])
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {/* trilho */}
        <span aria-hidden className="absolute left-0 right-0 top-[15px] h-0.5 bg-gray-200" />
        <span aria-hidden className="absolute left-0 top-[15px] h-0.5 bg-brand-600 transition-all" style={{ width: `${(fill / (TRACKER_STAGES.length - 1)) * 100}%` }} />
        {TRACKER_STAGES.map((s, i) => {
          const done = i <= prog.reached, active = i === prog.current, handle = i === shown, grabbing = drag != null && handle
          if (tracker.refused && i === tracker.refusedIndex) {
            return (
              <li key={s} className="relative z-10 flex w-0 flex-col items-center">
                <span aria-label={`${i + 1}. Recusada`} className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-red-600 bg-red-600 text-white ring-4 ring-red-50"><X size={16} strokeWidth={3} /></span>
                <span className="mt-1.5 whitespace-nowrap text-xs font-bold text-red-700">{TRACKER_REFUSED_LABEL}</span>
                <span className="whitespace-nowrap text-[11px] text-gray-500">em {TRACKER_LABEL[s]}</span>
              </li>
            )
          }
          return (
            <li key={s} className="relative z-10 flex w-0 flex-col items-center">
              <button
                type="button"
                disabled={!editable}
                aria-label={`${i + 1}. ${TRACKER_LABEL[s]}${i === cur ? ' (etapa atual)' : ''}`}
                aria-current={i === cur ? 'step' : undefined}
                title={editable ? (i === cur ? 'Arraste para outra etapa' : `Mover para ${TRACKER_LABEL[s]}`) : undefined}
                onPointerDown={(e) => { if (!editable || i !== cur) return; e.preventDefault(); rail.current?.setPointerCapture(e.pointerId); setDrag(cur) }}
                onClick={() => { if (editable && i !== cur && drag == null) setTarget(s) }}
                className={[
                  'flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-bold transition-all',
                  done ? 'border-brand-600 bg-brand-600 text-white' : active ? 'border-brand-600 bg-white text-brand-700' : 'border-gray-300 bg-white text-gray-500',
                  handle && editable ? 'ring-4 ring-brand-100' : active ? 'ring-4 ring-brand-50' : '',
                  editable && i === cur ? (grabbing ? 'cursor-grabbing scale-110' : 'cursor-grab') : editable ? 'cursor-pointer hover:border-brand-400' : 'cursor-default',
                ].join(' ')}
              >
                {done ? <Check size={15} /> : i + 1}
              </button>
              <span className={`mt-1.5 whitespace-nowrap text-xs ${active || handle ? 'font-bold text-gray-900' : done ? 'font-medium text-gray-800' : 'text-gray-500'}`}>{TRACKER_LABEL[s]}</span>
              {active && <span className="whitespace-nowrap text-[11px] font-medium text-brand-700">em andamento</span>}
              {!active && s === 'FINALIZADO' && done && <span className="whitespace-nowrap text-[11px] font-medium text-brand-700">concluído</span>}
            </li>
          )
        })}
      </ol>
      {tracker.refused
        ? <RefusedBox proposalId={proposalId} tracker={tracker} canEdit={canEdit} onChanged={onChanged} />
        : tracker.closed && <p className="mt-3 text-center text-xs text-gray-500">Ficha encerrada: o acompanhamento não avança mais.</p>}

      {showLog && (
        <ul className="mt-4 divide-y divide-gray-100 border-t border-gray-100 text-xs">
          {tracker.history.map((h, k) => (
            <li key={k} className="flex flex-wrap items-center gap-2 py-1.5 text-gray-600">
              <span className="w-24 shrink-0 text-gray-400">{dateTimeBR(h.at)}</span>
              <span className={`font-medium ${h.refused ? 'text-red-700' : 'text-gray-800'}`}>{h.refused ? `${TRACKER_REFUSED_LABEL} · perguntado por outra pessoa` : TRACKER_LABEL[h.stage]}</span>
              <span>{h.manual ? `por ${h.by ?? 'equipe'}` : 'automático'}</span>
              {h.emailed === true && <span className="inline-flex items-center gap-1 text-green-700"><Mail size={12} />e-mail enviado</span>}
              {h.emailed === false && <span className="inline-flex items-center gap-1 text-red-700" title={h.emailError ?? undefined}><MailX size={12} />e-mail não enviado{h.emailError ? `: ${h.emailError}` : ''}</span>}
            </li>
          ))}
        </ul>
      )}

      {target && <MoveModal proposalId={proposalId} from={tracker.stage} to={target} email={tracker.customerEmail} onClose={() => setTarget(null)} onDone={() => { setTarget(null); onChanged() }} />}
    </div>
  )
}

/** Ficha recusada: lembra a equipe de perguntar por outra pessoa e manda o e-mail ao cliente. */
function RefusedBox({ proposalId, tracker, canEdit, onChanged }: { proposalId: string; tracker: Tracker; canEdit: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const send = async () => {
    setBusy(true); setMsg(null)
    const r = await api<{ email: { sent: boolean; error?: string } }>(`/api/financing/proposals/${proposalId}/tracker`, { method: 'POST', body: { action: 'refused' } })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, t: r.error ?? 'Não foi possível enviar.' }); return }
    if (!r.data?.email.sent) { setMsg({ ok: false, t: `E-mail não saiu: ${r.data?.email.error ?? 'erro'}. Confira o e-mail da loja em Comunicação › E-mail.` }); return }
    setMsg({ ok: true, t: 'Cliente avisado por e-mail.' })
    onChanged()
  }
  return (
    <div className="mt-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2.5 text-xs text-red-900">
      <p className="font-semibold">Ficha recusada. Pergunte ao cliente se ele tem outra pessoa que possa financiar (cônjuge, pai, mãe, irmão, amigo).</p>
      <p className="mt-0.5 text-red-800">
        {tracker.refusedNotifiedAt
          ? `Cliente perguntado por e-mail em ${dateTimeBR(tracker.refusedNotifiedAt)}. Pelo link ele pode indicar a pessoa — a indicação vira lead no CRM.`
          : tracker.customerEmail ? 'O cliente ainda não recebeu o e-mail com a pergunta.' : 'O cliente não tem e-mail na ficha — pergunte por telefone/WhatsApp ou cadastre o e-mail na aba Cadastro.'}
      </p>
      {canEdit && tracker.customerEmail && (
        <button className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50" disabled={busy} onClick={() => void send()}>
          <Mail size={13} />{busy ? 'Enviando…' : tracker.refusedNotifiedAt ? 'Mandar a pergunta de novo' : 'Perguntar ao cliente por e-mail'}
        </button>
      )}
      {msg && <p className={`mt-1.5 ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.t}</p>}
    </div>
  )
}

function MoveModal({ proposalId, from, to, email, onClose, onDone }: { proposalId: string; from: TrackerStage; to: TrackerStage; email: string | null; onClose: () => void; onDone: () => void }) {
  const [notify, setNotify] = useState(!!email)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null)
  const back = TRACKER_STAGES.indexOf(to) < TRACKER_STAGES.indexOf(from)

  const save = async () => {
    setBusy(true); setError(null)
    const r = await api<{ email: { sent: boolean; error?: string } | null }>(`/api/financing/proposals/${proposalId}/tracker`, { method: 'POST', body: { stage: to, notify } })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    if (notify && r.data?.email && !r.data.email.sent) { setWarn(`Etapa alterada, mas o e-mail não saiu: ${r.data.email.error ?? 'erro'}. Confira o e-mail da loja em Comunicação › E-mail.`); return }
    onDone()
  }

  return (
    <Modal title="Mudar etapa do acompanhamento" onClose={warn ? onDone : onClose} footer={warn
      ? <button className={btnPrimary} onClick={onDone}>Entendi</button>
      : <><button className={btnSecondary} onClick={onClose} disabled={busy}>Cancelar</button><button className={btnPrimary} onClick={save} disabled={busy}>{busy ? 'Salvando…' : notify ? 'Mudar e avisar' : 'Mudar etapa'}</button></>}>
      <div className="space-y-3 text-sm">
        <p><span className="text-gray-500">{TRACKER_LABEL[from]}</span> → <strong>{TRACKER_LABEL[to]}</strong></p>
        <p className="text-xs text-gray-600">O cliente vai ver: {to === 'ANALISE' ? 'Análise em andamento' : `${TRACKER_LABEL[to]} ✓${to !== 'FINALIZADO' ? ` · ${TRACKER_LABEL[TRACKER_STAGES[TRACKER_STAGES.indexOf(to) + 1]]} em andamento` : ''}`}.</p>
        {back && <Alert tone="warning">Você está voltando a etapa. O cliente passa a ver “{TRACKER_LABEL[to]}”.</Alert>}
        <p className="text-xs text-gray-500">Só muda o que o cliente vê no acompanhamento. A situação nos bancos e no contrato continua a mesma.</p>
        {email ? (
          <label className="flex items-start gap-2 rounded-lg border border-gray-200 p-3">
            <input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            <span>
              <span className="font-medium text-gray-900">Avisar o cliente por e-mail</span>
              <span className="block text-xs text-gray-500">Para {email}. Assunto: “{TRACKER_CUSTOMER_TEXT[to].headline}”, com as etapas e o link seguro para acompanhar.</span>
            </span>
          </label>
        ) : <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-600">O cliente não tem e-mail na ficha — cadastre na aba Cadastro para poder avisar.</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        {warn && <Alert tone="warning">{warn}</Alert>}
      </div>
    </Modal>
  )
}
