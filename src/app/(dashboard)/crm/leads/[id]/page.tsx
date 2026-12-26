'use client'

// =============================================================================
// CRM Workspace 360° do Lead — Fase A
// Cabeçalho fixo + abas (Resumo | Histórico | Atividades | Veículos | Negociações)
// Transferência (próprio ou gestão) · Interações · Resumo comercial · Visitas
// Veículos de interesse · Negociações vinculadas · Temperatura · Etiquetas
// =============================================================================

import { SiteLeadPhotos } from '@/components/crm/SiteLeadPhotos'
import { LeadVehicleInterests } from '@/components/crm/LeadVehicleInterests'
import { WhatsAppPhone } from '@/components/crm/WhatsAppPhone'
import { UnidasEmDiaCard } from '@/components/crm/UnidasEmDiaCard'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { use, useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  ArrowLeft, Banknote, Calendar, Car, CheckCircle2, ChevronRight,
  Clock, FileText, Handshake, Loader2, MessageSquare, MoreVertical,
  Plus, RefreshCw, User, X, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { RequiredMark } from '@/components/ui/field'
import { useCrmSettings } from '@/hooks/useCrmSettings'
import { reasonsFor, sourceLabelOf, temperatureOf, type CloseOutcome } from '@/lib/crm/settings-core'
import CloseReasonModal from '@/components/crm/CloseReasonModal'
import type { Pipeline } from '@/lib/crm/pipelines-core'
import { DealPeekLink } from '@/components/deals/DealPeek'
import { DealSearchPicker, type DealOption } from '@/components/crm/DealSearchPicker'
import { HelpHint, WithHint } from '@/components/ui/help-hint'
import { opsHint, opsText } from '@/lib/glossary-ops'
import { FatalQuestion, ReplyLibrary } from '@/components/crm/QuickReplies'
import {
  COMMERCIAL_SUMMARY_TEMPLATES, CONTACT_RESULT_GROUPS, QUICK_SUMMARIES, RESULT_SUMMARIES,
  contactResultLabel, fillReply, isNoResponseResult, vehicleLabel, type ReplyContext,
} from '@/lib/crm/reply-library'

// ── Types ─────────────────────────────────────────────────────────────────────
interface LeadTag    { id: string; name: string; color: string | null }
interface VisitItem  { id: string; scheduledAt: string; status: string; objective: string | null; vehicleRef: string | null; clientConfirmed: boolean }
interface VehicleItem { id: string; vehicleId: string | null; brand: string | null; model: string | null; version: string | null; year?: number | null; priceViewed?: number | string | null; plate: string | null; isPrimary: boolean; status: string; interest: string; role: string; removedAt: string | null }
interface PendencyRef  { id: string; type: string; status: string; priority: string; dueDate: string | null; description: string | null; createdAt: string }
interface DealLink   { id: string; dealId: string; isPrimary: boolean; linkedAt: string; deal: { id: string; dealNumber: string | null; status: string; type: string } | null }
interface Summary    { id: string; version: number; objective: string | null; desiredVehicle: string | null; hasTradeIn: boolean; narrative: string | null; authorName: string | null; createdAt: string }
interface Interaction { id: string; type: string; channel: string | null; result: string | null; summary: string | null; authorName: string | null; occurredAt: string }
interface Task        { id: string; type: string; title: string; status: string; dueAt: string | null; notes: string | null; assignedToUserName: string | null }
interface TimelineItem { id: string; at: string; type: string; title: string; detail: string | null; actorName: string | null }

interface LeadDetail {
  id: string; leadNumber: number | null; name: string | null; phone: string | null; email: string | null
  source: string | null; status: string; notes: string | null; lostReason: string | null
  assignedToUserId: string | null; assignedToUserName: string | null; unitId: string | null; unitName: string | null
  customerId: string | null; vehicleId: string | null; convertedDealId: string | null
  searchedVehicle?: string | null; storeName?: string | null
  lastContactAt: string | null; createdAt: string; updatedAt: string; temperature: string | null
  pipelineId: string | null; stageId: string | null; leadType: string | null
  financing?: { proposalId: string; code: string | null; label: string | null; milestone: string | null } | null
}

interface Workspace {
  nextVisit: VisitItem | null
  vehicleInterests: VehicleItem[]
  linkedDeals: DealLink[]
  latestSummary: Summary | null
}

interface Payload {
  lead: LeadDetail; tags: LeadTag[]; availableTags: LeadTag[]
  workspace: Workspace
  tasks: Task[]; timeline: TimelineItem[]
  relations: { customer: { name: string | null } | null; deal: { dealNumber: string | null } | null }
}

type Tab = 'summary' | 'history' | 'activities' | 'vehicles' | 'deals'
const TABS: { id: Tab; label: string }[] = [
  { id: 'summary',    label: 'Resumo' },
  { id: 'history',    label: 'Histórico' },
  { id: 'activities', label: 'Atividades' },
  { id: 'vehicles',   label: 'Veículos' },
  { id: 'deals',      label: 'Negociações' },
]

const INT_TYPES = ['CALL','WHATSAPP','EMAIL','NOTE','VISIT','PROPOSAL','FINANCING','NEGOTIATION','ATTENDANCE','NO_CONTACT','OTHER']
const INT_LABELS: Record<string,string> = { EVALUATION:'Avaliação', CALL:'Ligação', WHATSAPP:'WhatsApp', EMAIL:'E-mail', NOTE:'Nota interna', VISIT:'Visita', PROPOSAL:'Proposta', FINANCING:'Financiamento', NEGOTIATION:'Negociação', ATTENDANCE:'Atendimento presencial', NO_CONTACT:'Sem contato', OTHER:'Outro' }
const TRANSFER_REASONS = [['CLIENT_REQUEST','Solicitação do cliente'],['SELLER_EXPERTISE','Especialidade do vendedor'],['ABSENCE','Ausência'],['UNIT_CHANGE','Mudança de unidade'],['OVERLOAD','Sobrecarga'],['DISTRIBUTION_ERROR','Erro de distribuição'],['MANAGEMENT_REQUEST','Solicitação gerencial'],['OTHER','Outro']]

// ── Helpers ───────────────────────────────────────────────────────────────────
/** Nome, vendedor e carro principal do lead para preencher as mensagens prontas. */
function replyContextOf(lead: LeadDetail, workspace?: Workspace | null, sender?: string | null): ReplyContext {
  const live = (workspace?.vehicleInterests ?? []).filter(v => !v.removedAt)
  const v = live.find(x => x.isPrimary) ?? live[0]
  // O carro que o cliente pesquisou: interesse principal (com versão e ano) ou, sem ele, o texto do anúncio.
  const carro = vehicleLabel(v) || lead.searchedVehicle || ''
  return { nome: lead.name, vendedor: sender || lead.assignedToUserName, carro, loja: lead.storeName }
}
const interactionTitle = (i: Interaction) => [INT_LABELS[i.type] ?? i.type, contactResultLabel(i.result)].filter(Boolean).join(' · ')

const fmtDT = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', year:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—'

// ── Transfer modal ─────────────────────────────────────────────────────────────
function TransferModal({ leadId, currentName, onClose, onDone }: { leadId: string; currentName: string | null; onClose: () => void; onDone: () => void }) {
  const [sellers, setSellers] = useState<{ id: string; name: string | null }[]>([])
  const [toUserId, setToUserId] = useState('')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    fetch('/api/crm/context', { credentials: 'include' }).then(r => r.json()).then(j => setSellers(j?.data?.sellers ?? [])).catch(() => {})
  }, [])

  const submit = async () => {
    if (!toUserId) { setErr('Selecione o novo responsável.'); return }
    if (!reason)  { setErr('Informe o motivo.'); return }
    setBusy(true); setErr('')
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/transfer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ toUserId, reason, note, transferTasks: true, transferVisits: true }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(j?.error ?? 'Falha ao transferir.'); return }
      onDone()
    } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-[99] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-800" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-gray-900 dark:text-white">Transferir lead</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <p className="mb-4 text-[11px] text-gray-500 dark:text-gray-400">Responsável atual: <b>{currentName ?? '—'}</b></p>
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Novo responsável <RequiredMark /></label>
            <select value={toUserId} onChange={e => setToUserId(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white">
              <option value="">— Selecione —</option>
              {sellers.map(s => <option key={s.id} value={s.id}>{s.name ?? s.id}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Motivo <RequiredMark /></label>
            <select value={reason} onChange={e => setReason(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white">
              <option value="">— Selecione —</option>
              {TRANSFER_REASONS.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Observação</label>
            <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
          </div>
          <p className="text-[10px] text-gray-400">Tarefas abertas e visitas futuras também serão transferidas.</p>
          {err && <p className="text-[11px] text-red-600">{err}</p>}
        </div>
        <div className="mt-4 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm dark:border-white/10 dark:text-gray-300">Cancelar</button>
          <button onClick={submit} disabled={busy} className="flex-1 rounded-lg bg-brand-600 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {busy ? <Loader2 size={14} className="mx-auto animate-spin" /> : 'Transferir'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Interaction form ───────────────────────────────────────────────────────────
function InteractionForm({ leadId, ctx, phone, onSaved }: { leadId: string; ctx: ReplyContext; phone: string | null; onSaved: () => void }) {
  const [type, setType] = useState('NOTE')
  const [result, setResult] = useState('')
  const [summary, setSummary] = useState('')
  const [nextAction, setNextAction] = useState('')
  const [nextActionAt, setNextActionAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // Escolher o resultado já sugere o resumo (só se o vendedor ainda não escreveu).
  const autoSummary = useRef('')
  const pickResult = (r: string) => {
    setResult(r)
    const next = r && RESULT_SUMMARIES[r] ? fillReply(RESULT_SUMMARIES[r], ctx) : ''
    if (!summary.trim() || summary === autoSummary.current) { setSummary(next); autoSummary.current = next }
  }

  const save = async () => {
    if (!summary.trim()) { setErr('Descreva a interação.'); return }
    setBusy(true); setErr('')
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/interactions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ type, result: result || null, summary: summary || null, nextAction: nextAction || null, nextActionAt: nextActionAt ? new Date(nextActionAt).toISOString() : null, occurredAt: new Date().toISOString() }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(j?.error ?? 'Falha ao registrar.'); return }
      setSummary(''); setResult(''); setNextAction(''); setNextActionAt('')
      onSaved()
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-800">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><MessageSquare size={15} />Registrar interação</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Tipo</label>
          <select value={type} onChange={e => setType(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white">
            {INT_TYPES.map(t => <option key={t} value={t}>{INT_LABELS[t] ?? t}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Resultado</label>
          <select value={result} onChange={e => pickResult(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white">
            <option value="">— opcional —</option>
            {CONTACT_RESULT_GROUPS.map(g => (
              <optgroup key={g.id} label={g.label}>
                {g.results.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </div>
      {isNoResponseResult(result) && (
        <FatalQuestion ctx={ctx} phone={phone} hint="Cliente sumido? Mande a última tentativa — quem responde volta pro jogo." />
      )}
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[10px] font-semibold uppercase text-gray-400">Resumo <RequiredMark /></label>
        <select value="" onChange={e => { const t = e.target.value; if (t) setSummary(s => s.trim() ? `${s.trim()} ${t}` : t) }} aria-label="Resumo pronto"
          className="max-w-[60%] rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] text-gray-600 dark:border-white/10 dark:bg-slate-700 dark:text-gray-300">
          <option value="">Resumo pronto…</option>
          {QUICK_SUMMARIES.map(q => { const t = fillReply(q, ctx); return <option key={q} value={t}>{t}</option> })}
        </select>
      </div>
      <textarea rows={3} value={summary} onChange={e => setSummary(e.target.value)} placeholder="O que aconteceu" className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white dark:placeholder-gray-500" />
      <div className="grid gap-3 sm:grid-cols-2">
        <input value={nextAction} onChange={e => setNextAction(e.target.value)} placeholder="Próxima ação" className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white" />
        <input type="datetime-local" value={nextActionAt} onChange={e => setNextActionAt(e.target.value)} className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white" />
      </div>
      {err && <p className="text-[11px] text-red-600">{err}</p>}
      <button onClick={save} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}Registrar
      </button>
    </div>
  )
}

// ── SummaryTab — Resumo editável + histórico + próximas ações + veículos ─────
const PEND_TYPE_LABELS: Record<string,string> = { VISITA_AGENDADA:'Visita agendada', FOLLOWUP:'Follow-up', ALIMENTAR_SISTEMA:'Alimentar sistema', ACOMPANHAMENTO:'Acompanhamento', PENDENCIA:'Pendência' }

function SummaryTab({ leadId, lead, workspace, tasks, interactions, timeline, relations, onRefresh }: {
  leadId: string; lead: LeadDetail; workspace: Workspace; tasks: Task[]
  interactions: Interaction[]; timeline: TimelineItem[]
  relations: { customer: { name: string | null } | null; deal: { dealNumber: string | null } | null }
  onRefresh: () => void
}) {
  const { settings } = useCrmSettings()
  const { data: session } = useSession()
  const replyCtx = replyContextOf(lead, workspace, session?.user?.name)
  // Resumo comercial
  const [narrative, setNarrative] = useState('')
  const [savingNarr, setSavingNarr] = useState(false)
  const [summaryHistory, setSummaryHistory] = useState<Summary[]>([])
  const [showSummaryHistory, setShowSummaryHistory] = useState(false)

  // Próximas ações
  const [tasksList, setTasksList] = useState<Task[]>(tasks)
  const [showTaskForm, setShowTaskForm] = useState(false)
  const [taskForm, setTaskForm] = useState({ title: '', type: 'FOLLOW_UP', dueAt: '', notes: '', assignedToUserId: '' })
  const [savingTask, setSavingTask] = useState(false)
  const [taskComment, setTaskComment] = useState<Record<string,string>>({})

  // Pendências vinculadas
  const [pendencies, setPendencies] = useState<PendencyRef[]>([])
  const [showPendencyForm, setShowPendencyForm] = useState(false)
  const [pendencyForm, setPendencyForm] = useState({ title: '', type: 'FOLLOWUP', dueDate: '', priority: 'MEDIA', remind: false })
  const [savingPend, setSavingPend] = useState(false)

  // Veículos rápidos

  useEffect(() => { setTasksList(tasks) }, [tasks])

  useEffect(() => {
    fetch(`/api/crm/leads/${leadId}/pendency`, { credentials: 'include' }).then(r => r.json()).then(j => setPendencies(j?.data ?? [])).catch(() => {})
    fetch(`/api/crm/leads/${leadId}/summary`, { credentials: 'include' }).then(r => r.json()).then(j => setSummaryHistory(j?.data?.history ?? [])).catch(() => {})
  }, [leadId])

  const saveNarrative = async () => {
    if (!narrative.trim()) return
    setSavingNarr(true)
    try {
      await fetch(`/api/crm/leads/${leadId}/summary`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ narrative: narrative.trim() }) })
      setNarrative('')
      const r = await fetch(`/api/crm/leads/${leadId}/summary`, { credentials: 'include' }).then(x => x.json()).catch(() => null)
      setSummaryHistory(r?.data?.history ?? [])
      onRefresh()
    } finally { setSavingNarr(false) }
  }

  const completeTask = async (t: Task) => {
    const res = await fetch(`/api/crm/tasks/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ status: t.status === 'DONE' ? 'PENDING' : 'DONE', notes: taskComment[t.id] || t.notes }) })
    if (res.ok) { onRefresh() }
  }

  const createTask = async () => {
    if (!taskForm.title.trim()) return
    setSavingTask(true)
    try {
      await fetch(`/api/crm/leads/${leadId}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...taskForm, dueAt: taskForm.dueAt ? new Date(taskForm.dueAt).toISOString() : null }) })
      setTaskForm({ title: '', type: 'FOLLOW_UP', dueAt: '', notes: '', assignedToUserId: '' }); setShowTaskForm(false); onRefresh()
    } finally { setSavingTask(false) }
  }

  const createPendency = async () => {
    if (!pendencyForm.title.trim() || !pendencyForm.dueDate) return
    setSavingPend(true)
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/pendency`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(pendencyForm) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { alert(j?.error ?? 'Falha ao criar pendência.'); return }
      setPendencies(prev => [j.data, ...prev]); setShowPendencyForm(false); setPendencyForm({ title: '', type: 'FOLLOWUP', dueDate: '', priority: 'MEDIA', remind: false })
    } finally { setSavingPend(false) }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">

      {/* ── Coluna esquerda: dados + veículos + próximas ações ── */}
      <div className="space-y-4">

        {/* Dados do lead */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
          <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Dados do lead</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
            {[['Cliente', lead.name],['Telefone', lead.phone],['E-mail', lead.email],['Origem', sourceLabelOf(settings, lead.source)],['Criado em', fmtDT(lead.createdAt)],['Responsável', lead.assignedToUserName],['Unidade', lead.unitName],['Cliente vinculado', relations.customer?.name]].map(([k, v]) => (
              <div key={String(k)}><dt className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">{k === 'Origem' ? <WithHint text={opsText('ORIGEM')}>{k}</WithHint> : k}</dt><dd className="text-gray-700 dark:text-gray-300 truncate">{k === 'Telefone' ? <WhatsAppPhone phone={lead.phone} /> : (v ?? '—')}</dd></div>
            ))}
          </dl>
          {lead.notes && <div className="mt-3 rounded-lg bg-gray-50 p-3 text-[12px] text-gray-600 dark:bg-slate-800 dark:text-gray-300">{lead.notes}</div>}
        </div>

        <LeadVehicleInterests leadId={leadId} items={workspace.vehicleInterests} onChange={onRefresh} />

        {/* Próximas ações */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><Clock size={14} className="text-amber-500" />Próximas ações {tasksList.filter(t=>t.status==='PENDING').length > 0 && <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-white">{tasksList.filter(t=>t.status==='PENDING').length}</span>}</h3>
            <button onClick={() => setShowTaskForm(v => !v)} className="flex items-center gap-1 text-[11px] text-brand-600 hover:underline"><Plus size={11} />Nova ação</button>
          </div>

          {showTaskForm && (
            <div className="mb-3 rounded-lg border border-brand-100 bg-brand-50/50 p-3 space-y-2 dark:border-brand-900/30 dark:bg-brand-950/20">
              <label className="block text-[10px] font-semibold uppercase text-gray-400">Título <RequiredMark /></label>
              <input placeholder="Ex.: Ligar para o cliente" value={taskForm.title} onChange={e => setTaskForm(f=>({...f,title:e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              <div className="grid grid-cols-2 gap-2">
                <select value={taskForm.type} onChange={e => setTaskForm(f=>({...f,type:e.target.value}))} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white">
                  {[['FOLLOW_UP','Follow-up'],['CALL','Ligação'],['WHATSAPP','WhatsApp'],['EMAIL','E-mail'],['VISIT','Visita'],['OTHER','Outro']].map(([v,l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <input type="datetime-local" value={taskForm.dueAt} onChange={e => setTaskForm(f=>({...f,dueAt:e.target.value}))} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              </div>
              <textarea rows={2} placeholder="Observação" value={taskForm.notes} onChange={e => setTaskForm(f=>({...f,notes:e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              <div className="flex gap-2">
                <button onClick={createTask} disabled={savingTask||!taskForm.title.trim()} className="flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{savingTask ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}Salvar</button>
                <button onClick={() => setShowTaskForm(false)} className="text-[11px] text-gray-500">Cancelar</button>
              </div>
            </div>
          )}

          {tasksList.filter(t => t.status === 'PENDING').map(t => (
            <div key={t.id} className="mb-2 rounded-lg border border-amber-100 bg-amber-50/60 p-3 dark:border-amber-900/30 dark:bg-amber-950/20">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-gray-900 dark:text-white">{t.title}</p>
                    {t.assignedToUserName && <p className="text-[11px] text-gray-500 dark:text-gray-400"><User size={10} className="inline mr-0.5" />{t.assignedToUserName}</p>}
                    {t.notes && <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2">{t.notes}</p>}
                    {t.dueAt && <p className="mt-0.5 text-[10px] tabular-nums text-amber-600 dark:text-amber-400"><Clock size={10} className="inline mr-0.5" />{fmtDT(t.dueAt)}</p>}
                  </div>
                </div>
                <button onClick={() => completeTask(t)} title="Marcar como concluída" className="shrink-0 rounded-lg border border-gray-200 bg-white p-1.5 text-gray-500 hover:border-green-300 hover:bg-green-50 hover:text-green-700 dark:border-white/10 dark:bg-slate-700">
                  <CheckCircle2 size={14} />
                </button>
              </div>
              {/* Caixa de interação do vendedor/gerente/SDR */}
              <div className="mt-2 flex gap-1.5">
                <input value={taskComment[t.id] ?? ''} onChange={e => setTaskComment(prev => ({...prev, [t.id]: e.target.value}))} placeholder="Comentário" className="flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] dark:border-white/15 dark:bg-slate-700 dark:text-white" onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); completeTask(t) } }} />
                <button onClick={() => completeTask(t)} className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700">OK</button>
              </div>
            </div>
          ))}

          {tasksList.filter(t => t.status === 'DONE').length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px] text-gray-400 hover:text-gray-600">{tasksList.filter(t=>t.status==='DONE').length} concluída(s)</summary>
              {tasksList.filter(t=>t.status==='DONE').map(t => (
                <div key={t.id} className="mt-1 flex items-center gap-2 rounded-lg bg-gray-50 p-2 text-[11px] text-gray-500 dark:bg-slate-800 line-through opacity-60">
                  <CheckCircle2 size={12} className="shrink-0 text-emerald-500" />{t.title}
                  {t.dueAt && <span className="ml-auto tabular-nums">{fmtDT(t.dueAt)}</span>}
                </div>
              ))}
            </details>
          )}

          {tasksList.length === 0 && !showTaskForm && (
            <p className="text-[12px] text-gray-400 italic">Nenhuma próxima ação.</p>
          )}
        </div>

        {/* Pendências vinculadas */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><FileText size={14} className="text-purple-500" />Alertas / Pendências</h3>
            <button onClick={() => setShowPendencyForm(v => !v)} className="flex items-center gap-1 text-[11px] text-brand-600 hover:underline"><Plus size={11} />Nova</button>
          </div>

          {showPendencyForm && (
            <div className="mb-3 rounded-lg border border-purple-100 bg-purple-50/40 p-3 space-y-2 dark:border-purple-900/30 dark:bg-purple-950/20">
              <label className="block text-[10px] font-semibold uppercase text-gray-400">Título <RequiredMark /></label>
              <input value={pendencyForm.title} onChange={e => setPendencyForm(f=>({...f,title:e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              <div className="grid grid-cols-2 gap-2">
                <select value={pendencyForm.type} onChange={e => setPendencyForm(f=>({...f,type:e.target.value}))} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white">
                  {Object.entries(PEND_TYPE_LABELS).map(([v,l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <select value={pendencyForm.priority} onChange={e => setPendencyForm(f=>({...f,priority:e.target.value}))} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white">
                  {[['URGENTE','Urgente'],['ALTA','Alta'],['MEDIA','Média'],['BAIXA','Baixa']].map(([v,l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <label className="block text-[10px] font-semibold uppercase text-gray-400">Vencimento <RequiredMark /></label>
              <input type="date" value={pendencyForm.dueDate} onChange={e => setPendencyForm(f=>({...f,dueDate:e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              <label className="flex items-center gap-2 text-[12px] text-gray-600 dark:text-gray-300"><input type="checkbox" checked={pendencyForm.remind} onChange={e => setPendencyForm(f=>({...f,remind:e.target.checked}))} className="rounded border-gray-300" />Lembrete automático por push</label>
              <div className="flex gap-2">
                <button onClick={createPendency} disabled={savingPend||!pendencyForm.title.trim()||!pendencyForm.dueDate} className="flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-purple-700 disabled:opacity-50">{savingPend ? <Loader2 size={11} className="animate-spin" /> : 'Criar pendência'}</button>
                <button onClick={() => setShowPendencyForm(false)} className="text-[11px] text-gray-500">Cancelar</button>
              </div>
            </div>
          )}

          {pendencies.length === 0 ? (
            <p className="text-[12px] text-gray-400 italic">Nenhuma pendência vinculada.</p>
          ) : pendencies.map(p => (
            <div key={p.id} className="mb-2 flex items-center gap-2 rounded-lg border border-gray-100 p-2.5 dark:border-white/5 text-[12px]">
              <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold shrink-0', p.priority==='URGENTE'?'bg-red-100 text-red-700':p.priority==='ALTA'?'bg-amber-100 text-amber-700':'bg-gray-100 text-gray-600')}>{p.priority}</span>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-gray-800 dark:text-gray-200 truncate">{PEND_TYPE_LABELS[p.type] ?? p.type}</p>
                {p.description && <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">{p.description}</p>}
              </div>
              <div className="shrink-0 text-right">
                <p className={cn('text-[10px] font-semibold', p.status==='ABERTA'?'text-amber-600':'text-gray-400')}>{p.status}</p>
                {p.dueDate && <p className="text-[10px] tabular-nums text-gray-400">{new Date(p.dueDate).toLocaleDateString('pt-BR')}</p>}
              </div>
              <Link href={`/pendencias/central?id=${p.id}`} className="shrink-0 text-[10px] font-medium text-sky-600 hover:underline">Ver</Link>
            </div>
          ))}
        </div>
      </div>

      {/* ── Coluna direita: resumo comercial + histórico ── */}
      <div className="space-y-4">

        {/* Caixa de resumo — digitar e salvar */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
          <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><FileText size={15} />Resumo comercial</h3>

          {/* Última versão */}
          {workspace.latestSummary?.narrative && (
            <div className="mb-3 rounded-lg border border-brand-100 bg-brand-50/40 p-3 text-[12px] text-gray-700 dark:border-brand-900/30 dark:bg-brand-950/20 dark:text-gray-300">
              <p className="line-clamp-4 whitespace-pre-wrap">{workspace.latestSummary.narrative}</p>
              <p className="mt-2 text-[10px] text-gray-400">v{workspace.latestSummary.version} · {workspace.latestSummary.authorName} · {fmtDT(workspace.latestSummary.createdAt)}</p>
            </div>
          )}

          {/* Caixa de nova entrada */}
          <div className="mb-1.5 flex flex-wrap gap-1">
            {COMMERCIAL_SUMMARY_TEMPLATES.map(t => (
              <button key={t.id} type="button" onClick={() => setNarrative(n => n.trim() ? `${n.trimEnd()}\n\n${fillReply(t.text, replyCtx)}` : fillReply(t.text, replyCtx))}
                className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600 hover:bg-gray-200 dark:bg-slate-700 dark:text-gray-300 dark:hover:bg-slate-600">
                + {t.title}
              </button>
            ))}
          </div>
          <textarea
            rows={4}
            value={narrative}
            onChange={e => setNarrative(e.target.value)}
            placeholder="Resumo da conversa"
            className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm placeholder-gray-400 focus:border-brand-400 focus:outline-none dark:border-white/10 dark:bg-slate-800 dark:text-white dark:placeholder-gray-500"
          />
          <div className="mt-2 flex items-center gap-2">
            <button onClick={saveNarrative} disabled={savingNarr || !narrative.trim()} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {savingNarr ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}Salvar resumo
            </button>
            {narrative.trim() && <button onClick={() => setNarrative('')} className="text-[12px] text-gray-400 hover:text-gray-600">Limpar</button>}
          </div>
        </div>

        {/* Histórico de resumos + interações (linha do tempo) */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><Clock size={14} />Histórico</h3>
            {summaryHistory.length > 0 && (
              <button onClick={() => setShowSummaryHistory(v => !v)} className="text-[11px] text-brand-600 hover:underline">{showSummaryHistory ? 'Ocultar versões' : `Ver ${summaryHistory.length} versão(ões)`}</button>
            )}
          </div>

          {/* Versões anteriores do resumo */}
          {showSummaryHistory && summaryHistory.map(s => (
            <div key={s.id} className="mb-2 rounded-lg border border-gray-100 bg-gray-50 p-3 text-[12px] dark:border-white/5 dark:bg-slate-800">
              <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{s.narrative}</p>
              <p className="mt-1 text-[10px] text-gray-400">v{s.version} · {s.authorName} · {fmtDT(s.createdAt)}</p>
            </div>
          ))}

          {/* Linha do tempo unificada (interações + timeline) */}
          <div className="space-y-0">
            {[
              ...interactions.map(i => ({ id:'i_'+i.id, at: i.occurredAt, type: i.type, title: interactionTitle(i), detail: i.summary, actorName: i.authorName })),
              ...(timeline ?? [])
            ].sort((a,b) => new Date(b.at).getTime() - new Date(a.at).getTime()).map((ev, idx, arr) => (
              <div key={ev.id+idx} className="flex gap-2.5">
                <div className="flex flex-col items-center">
                  <div className="mt-1.5 h-2 w-2 rounded-full bg-brand-300 shrink-0" />
                  {idx < arr.length - 1 && <div className="mt-1 w-px flex-1 bg-gray-100 dark:bg-slate-700 min-h-[16px]" />}
                </div>
                <div className="pb-3 min-w-0 flex-1">
                  <p className="text-[10px] text-gray-400 tabular-nums">{fmtDT(ev.at)}{ev.actorName ? ` · ${ev.actorName}` : ''}</p>
                  <p className="text-[12px] font-medium text-gray-800 dark:text-gray-200">{ev.title}</p>
                  {ev.detail && <p className="mt-0.5 text-[11px] text-gray-600 dark:text-gray-300 line-clamp-3 whitespace-pre-wrap">{ev.detail}</p>}
                </div>
              </div>
            ))}
            {(!interactions.length && !timeline?.length) && (
              <p className="py-4 text-center text-[12px] text-gray-400">Nenhuma interação registrada.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── VehiclesTab — CRUD completo: interesse + avaliação + editar + excluir ──────
const BLANK_EVAL = { plate:'', brand:'', model:'', km:'', ownerName:'' }
type EvalItem = { id:string; status:string; plate:string|null; brand:string|null; model:string|null; evaluatedValue:unknown; createdAt:string; cancelledAt?:string|null; cancelReason?:string|null; vehicleId?:string|null }
const EVAL_STATUS: Record<string,string> = { DRAFT:'Rascunho', IN_PROGRESS:'Em andamento', AGUARDANDO_APROVACAO:'Aguardando aprovação', LIBERADA:'Liberada', PENDING_REVIEW:'Em revisão', FINALIZED:'Finalizada', APPROVED:'Aprovada', REJECTED:'Recusada', REOPENED:'Reaberta', CANCELADA:'Cancelada', CANCELED:'Cancelada', AGUARDANDO_ENTRADA:'Aguardando entrada', NO_ESTOQUE:'No estoque' }
const MANAGER_ROLES = ['MASTER','ADM','GERENTE_GERAL','GERENTE']

function VehiclesTab({ leadId, workspace, onRefresh }: { leadId:string; workspace:Workspace; onRefresh:()=>void }) {
  const [showEvalForm, setShowEvalForm] = useState(false)
  const [evalForm, setEvalForm] = useState(BLANK_EVAL)
  const [evalBusy, setEvalBusy] = useState(false)
  const [evalErr, setEvalErr] = useState('')
  const [evals, setEvals] = useState<EvalItem[]>([])
  const { data: vSession } = useSession()
  const canCancelEval = MANAGER_ROLES.includes((vSession?.user as { role?: string })?.role ?? '')
  const [cancelId, setCancelId] = useState<string|null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelErr, setCancelErr] = useState('')
  const [cancelBusy, setCancelBusy] = useState(false)
  const cancelEval = async () => {
    if (!cancelId) return
    if (!cancelReason.trim()) { setCancelErr('Informe o motivo.'); return }
    setCancelBusy(true); setCancelErr('')
    try {
      const res = await fetch(`/api/evaluations/${cancelId}/cancel`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ reason: cancelReason.trim() }) })
      const j = await res.json().catch(()=>({}))
      if (!res.ok) { setCancelErr(j?.error ?? 'Não foi possível cancelar.'); return }
      setCancelId(null); setCancelReason(''); reloadEvals(); onRefresh()
    } finally { setCancelBusy(false) }
  }

  const reloadEvals = useCallback(() => {
    fetch(`/api/crm/leads/${leadId}/evaluations`,{credentials:'include'}).then(r=>r.json()).then(j=>setEvals(j?.data?.map((l:{evaluation:unknown})=>l.evaluation).filter(Boolean)??[])).catch(()=>{})
  },[leadId])
  useEffect(()=>{ reloadEvals() },[reloadEvals])

  const startEval = async () => {
    if (!evalForm.plate.trim()) { setEvalErr('Informe a placa.'); return }
    setEvalBusy(true); setEvalErr('')
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/evaluations`,{ method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({...evalForm, km: evalForm.km ? Number(evalForm.km):undefined}) })
      const j = await res.json().catch(()=>({}))
      if (!res.ok) { setEvalErr(j?.error??'Falha.'); return }
      setShowEvalForm(false); setEvalForm(BLANK_EVAL); reloadEvals(); onRefresh()
    } finally { setEvalBusy(false) }
  }

  return (
    <div className="space-y-4">

      <LeadVehicleInterests leadId={leadId} items={workspace.vehicleInterests} onChange={onRefresh} iconSize={15} />

      {/* Avaliações — nova + lista */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><Car size={15} />Veículo do cliente / Avaliações</h3>
          <button onClick={()=>setShowEvalForm(v=>!v)} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"><Plus size={12}/>Nova avaliação</button>
        </div>

        {showEvalForm && (
          <div className="mb-4 rounded-lg border border-brand-100 bg-brand-50/60 p-3 dark:border-brand-900/40 dark:bg-brand-950/20">
            <p className="mb-2 text-[11px] font-semibold text-brand-700 dark:text-brand-300">Veículo do cliente para avaliação</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {[['plate','Placa'],['brand','Marca'],['model','Modelo'],['ownerName','Proprietário']].map(([k,l])=>(
                <div key={k} className={cn(k==='ownerName'&&'sm:col-span-2')}>
                  <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">{l}{k==='plate' && <> <RequiredMark /></>}</label>
                  <input value={(evalForm as Record<string,string>)[k]} onChange={e=>setEvalForm(f=>({...f,[k]:k==='plate'?e.target.value.toUpperCase():e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
                </div>
              ))}
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">KM</label>
                <input type="number" value={evalForm.km} onChange={e=>setEvalForm(f=>({...f,km:e.target.value}))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              </div>
            </div>
            {evalErr && <p className="mt-1 text-[11px] text-red-600">{evalErr}</p>}
            <div className="mt-2 flex gap-2">
              <button onClick={()=>setShowEvalForm(false)} className="rounded px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-100">Cancelar</button>
              <button onClick={startEval} disabled={evalBusy} className="flex items-center gap-1 rounded-lg bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {evalBusy?<Loader2 size={12} className="animate-spin"/>:<CheckCircle2 size={12}/>}Iniciar avaliação 360°
              </button>
            </div>
          </div>
        )}

        {evals.length===0 ? (
          <p className="text-[12px] text-gray-400 italic">Nenhuma avaliação vinculada.</p>
        ) : evals.map(ev=>{
          const cancelled = !!ev.cancelledAt || ['CANCELADA','CANCELED'].includes(String(ev.status).toUpperCase())
          return (
          <div key={ev.id} className={cn('mb-2 rounded-lg border border-gray-100 p-2.5 dark:border-white/5', cancelled && 'bg-gray-50 dark:bg-white/5')}>
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className={cn('text-[13px] font-medium text-gray-900 dark:text-white', cancelled && 'text-gray-500 line-through dark:text-gray-400')}>{[ev.brand,ev.model,ev.plate].filter(Boolean).join(' · ')||'Avaliação'}</p>
                <p className="text-[10px] tabular-nums text-gray-400">
                  {fmtDT(ev.createdAt)} · <span className={cn(cancelled && 'font-semibold text-red-600')}>{EVAL_STATUS[String(ev.status).toUpperCase()] ?? ev.status}</span>
                  {cancelled && ev.cancelReason && <> · {ev.cancelReason}</>}
                </p>
              </div>
              <div className="ml-3 flex shrink-0 items-center gap-3">
                {canCancelEval && !cancelled && <button onClick={()=>{ setCancelId(ev.id); setCancelReason(''); setCancelErr('') }} className="text-[11px] font-medium text-red-600 hover:underline">Cancelar avaliação</button>}
                <Link href={`/estoque/avaliacao/${ev.id}/inspecao`} className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400">Abrir →</Link>
              </div>
            </div>
            {cancelId===ev.id && (
              <div className="mt-2 space-y-2">
                <input autoFocus value={cancelReason} onChange={e=>setCancelReason(e.target.value)} placeholder="Motivo do cancelamento" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
                {cancelErr && <p className="text-[11px] text-red-600">{cancelErr}</p>}
                <div className="flex justify-end gap-2">
                  <button onClick={()=>setCancelId(null)} className="rounded px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-100">Voltar</button>
                  <button onClick={cancelEval} disabled={cancelBusy} className="flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50">{cancelBusy && <Loader2 size={12} className="animate-spin"/>}Cancelar avaliação</button>
                </div>
              </div>
            )}
          </div>
        )})}
      </div>
    </div>
  )
}

const humanEnum = (v: string) => { const t = v.toLowerCase().replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }

// ── DealsTab (Fase D/E) ────────────────────────────────────────────────────────
function DealsTab({ leadId, workspace, lead, onRefresh }: { leadId: string; workspace: Workspace; lead: LeadDetail; onRefresh: () => void }) {
  const [linking, setLinking] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [justLinked, setJustLinked] = useState<Workspace['linkedDeals']>([])
  const linked = [...workspace.linkedDeals, ...justLinked.filter((j) => !workspace.linkedDeals.some((l) => l.dealId === j.dealId))]

  const linkDeal = async (deal: DealOption) => {
    setLinking(true); setLinkError('')
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/deals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ dealId: deal.id }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setLinkError(j?.error ?? 'Não foi possível vincular.'); return }
      // Aparece na hora; o recarregamento do lead confirma em seguida.
      setJustLinked((prev) => [...prev, { id: deal.id, dealId: deal.id, isPrimary: false, linkedAt: new Date().toISOString(), deal: { id: deal.id, dealNumber: deal.number, status: deal.status, type: deal.type } }])
      onRefresh()
    } finally { setLinking(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><Handshake size={15} />Negociações vinculadas</h3>
        <Link href={`/negociacoes/nova?leadId=${leadId}`} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"><Plus size={12} />Nova negociação</Link>
      </div>

      {linked.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">Nenhuma negociação vinculada.</p>
      ) : linked.map(dl => (
        <div key={dl.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-slate-800">
          <Handshake size={18} className="shrink-0 text-gray-400" />
          <div className="flex-1 min-w-0">
            <p className="font-medium text-gray-900 dark:text-white">{dl.deal?.dealNumber ?? `NEG-${dl.dealId.slice(-8)}`}</p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">{dl.deal ? `${humanEnum(dl.deal.status)} · ${humanEnum(dl.deal.type)}` : '—'}</p>
          </div>
          <div className="flex items-center gap-2">
            {dl.isPrimary && <span className="rounded bg-brand-100 px-1.5 py-0.5 text-[9px] font-bold text-brand-700 dark:bg-brand-900 dark:text-brand-300">Principal</span>}
            {dl.deal && <DealPeekLink dealId={dl.dealId} className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400">Abrir →</DealPeekLink>}
          </div>
        </div>
      ))}

      {/* Vincular existente */}
      <div>
        <DealSearchPicker leadId={leadId} disabled={linking} onSelect={(d) => void linkDeal(d)} placeholder="Vincular negociação: número, cliente, CPF, placa ou veículo" />
        {linkError && <p className="mt-1 text-xs text-red-600">{linkError}</p>}
      </div>
    </div>
  )
}

// ── ActionModal (Fase D/E — conversão, insucesso, reciclar, arquivar, unificar) ─

function ActionModal({ action, lead, workspace, onClose, onDone }: { action: string; lead: LeadDetail; workspace: Workspace; onClose: () => void; onDone: () => void }) {
  const [fatalOpen, setFatalOpen] = useState(false)
  const { data: session } = useSession()
  const { settings } = useCrmSettings()
  const reasonOptions = reasonsFor(settings, action === 'recycle' ? 'RECYCLED' : 'LOST').map(r => r.label)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [competitor, setCompetitor] = useState('')
  const [recycleAt, setRecycleAt] = useState('')
  const [mergeId, setMergeId] = useState('')
  const [dealId, setDealId] = useState(lead.convertedDealId ?? '')
  const [dealLabel, setDealLabel] = useState(lead.convertedDealId ? 'Negociação já vinculada' : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [rescued, setRescued] = useState(false)

  const titles: Record<string,string> = { convert:'Marcar como sucesso', lose:'Marcar como perdido', recycle:'Reciclar / Compra futura', archive:'Arquivar lead', merge:'Unificar leads' }

  const submit = async () => {
    if ((action === 'lose' || action === 'archive' || action === 'merge') && !reason.trim()) { setErr('Informe o motivo.'); return }
    if (action === 'merge' && !mergeId.trim()) { setErr('Informe o lead secundário.'); return }
    setBusy(true); setErr('')
    try {
      let url = '', body: Record<string,unknown> = {}
      if (action === 'convert') { url = 'convert'; body = { dealId: dealId || null, note } }
      else if (action === 'lose') { url = 'lose'; body = { outcome: 'LOST', reason, note, competitor } }
      else if (action === 'recycle') { url = 'lose'; body = { outcome: 'RECYCLED', reason: reason || 'Compra futura', note, recycleAt: recycleAt || null } }
      else if (action === 'archive') { url = 'archive'; body = { reason } }
      else if (action === 'merge') { url = 'merge'; body = { secondaryLeadId: mergeId, reason } }
      const res = await fetch(`/api/crm/leads/${lead.id}/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(j?.error ?? 'Falha na operação.'); return }
      if (j?.rescuedToSdr) { setRescued(true); return }
      onDone()
    } finally { setBusy(false) }
  }

  // Perdido com Mesa SDR: o lead saiu do vendedor e foi para o resgate.
  if (rescued) return (
    <div className="fixed inset-0 z-[99] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-800">
        <h3 className="text-sm font-bold text-gray-900 dark:text-white">Lead enviado para resgate</h3>
        <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">O lead foi marcado como perdido e entrou na Caixa de Leads da Mesa SDR para uma nova tentativa. O motivo ficou registrado no histórico.</p>
        <Link href="/crm/kanban" className="mt-4 block rounded-lg bg-brand-600 py-2 text-center text-sm font-semibold text-white hover:bg-brand-700">Voltar ao funil</Link>
      </div>
    </div>
  )

  return (
    <div className="fixed inset-0 z-[99] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-800" onClick={e => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-white">{titles[action] ?? action}{action === 'recycle' && <HelpHint title="Reciclar" text="Encerra o atendimento agora, mas guarda o lead para uma nova tentativa na data de retorno (ex.: cliente vai comprar daqui a alguns meses)." />}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>

        <div className="space-y-3">
          {(action === 'lose' || action === 'recycle' || action === 'archive') && lead.phone && (
            fatalOpen
              ? <FatalQuestion ctx={replyContextOf(lead, workspace, session?.user?.name)} phone={lead.phone} hint="Antes de encerrar, a última tentativa: muitos clientes respondem a esta pergunta." />
              : <button type="button" onClick={() => setFatalOpen(true)} className="flex w-full items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-left text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">
                  Antes de encerrar: mandar a pergunta fatal?<ChevronRight size={13} />
                </button>
          )}
          {action === 'convert' && (
            <>
              <p className="text-[12px] text-gray-500 dark:text-gray-400">Sucesso = conversão em negociação. Não libera comissão ou ranking.</p>
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Negociação</label>
                {dealId && dealLabel ? (
                  <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm dark:border-white/10 dark:bg-slate-700 dark:text-white">
                    <span className="flex-1 truncate">{dealLabel}</span>
                    <button type="button" onClick={() => { setDealId(''); setDealLabel('') }} className="text-gray-400 hover:text-gray-600" aria-label="Trocar negociação"><X size={14} /></button>
                  </div>
                ) : (
                  <DealSearchPicker leadId={lead.id} onSelect={(d) => { setDealId(d.id); setDealLabel([d.number, d.customer].filter(Boolean).join(' · ')) }} />
                )}
              </div>
            </>
          )}

          {(action === 'lose' || action === 'recycle') && (
            <>
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Motivo{action === 'lose' && <> <RequiredMark /></>}</label>
                <select value={reason} onChange={e => setReason(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white">
                  <option value="">— Selecione —</option>
                  {reasonOptions.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              {action === 'lose' && (
                <input value={competitor} onChange={e => setCompetitor(e.target.value)} placeholder="Concorrente" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              )}
              {action === 'recycle' && (
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Data de retorno</label>
                  <input type="date" value={recycleAt} onChange={e => setRecycleAt(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
                </div>
              )}
            </>
          )}

          {(action === 'archive' || action === 'merge') && (
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Motivo <RequiredMark /></label>
              <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
          )}

          {action === 'merge' && (
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Lead secundário <RequiredMark /></label>
              <input value={mergeId} onChange={e => setMergeId(e.target.value)} placeholder="Número do lead duplicado (ex.: 118)" inputMode="numeric"className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
              <p className="mt-1 text-[10px] text-gray-400">O histórico do lead secundário passa para este lead.</p>
            </div>
          )}

          {action !== 'merge' && (
            <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Observação" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
          )}

          {err && <p className="text-[11px] text-red-600">{err}</p>}
        </div>

        <div className="mt-4 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm dark:border-white/10 dark:text-gray-300">Cancelar</button>
          <button onClick={submit} disabled={busy} className={cn('flex-1 rounded-lg py-2 text-sm font-semibold text-white disabled:opacity-50', action === 'convert' ? 'bg-emerald-600 hover:bg-emerald-700' : action === 'merge' ? 'bg-purple-600 hover:bg-purple-700' : action === 'archive' ? 'bg-gray-700 hover:bg-gray-800' : 'bg-red-600 hover:bg-red-700')}>
            {busy ? <Loader2 size={14} className="mx-auto animate-spin" /> : titles[action]}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Visit status config ────────────────────────────────────────────────────────
const VISIT_STATUS_CFG: Record<string,{ label:string; cls:string }> = {
  SCHEDULED:    { label: 'Agendada',     cls: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-300' },
  CONFIRMED:    { label: 'Confirmada',   cls: 'border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300' },
  RESCHEDULED:  { label: 'Reagendada',  cls: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300' },
  COMPLETED:    { label: 'Realizada',   cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300' },
  NO_SHOW:      { label: 'Não compareceu', cls: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300' },
  CANCELLED:    { label: 'Cancelada',   cls: 'border-gray-200 bg-gray-50 text-gray-500 dark:border-white/10 dark:bg-slate-800 dark:text-gray-400' },
}

// ── ActivitiesTab ──────────────────────────────────────────────────────────────
function ActivitiesTab({ leadId, workspace, tasks, onRefresh }: { leadId: string; workspace: Workspace; tasks: Task[]; onRefresh: () => void }) {
  const [visits, setVisits]         = useState<VisitItem[]>([])
  const [showSchedule, setShowSched] = useState(false)
  const [rescheduleId, setReschedId] = useState<string | null>(null)
  const [busy, setBusy]             = useState<string | null>(null)

  // Formulário de agendamento
  const [schedForm, setSchedForm] = useState({ scheduledAt: '', objective: '', vehicleRef: '', notes: '', durationMinutes: 60 })
  const [schedErr, setSchedErr]   = useState('')
  const [schedBusy, setSchedBusy] = useState(false)

  // Formulário de reagendamento
  const [reschedForm, setReschedForm] = useState({ scheduledAt: '', reason: '' })
  const [reschedErr, setReschedErr]   = useState('')

  const loadVisits = useCallback(async () => {
    const r = await fetch(`/api/crm/leads/${leadId}/visits`, { credentials: 'include' }).then(x => x.json()).catch(() => null)
    setVisits((r?.data ?? []) as VisitItem[])
  }, [leadId])

  useEffect(() => { void loadVisits() }, [loadVisits])

  const doAction = async (visitId: string, action: string, extra?: Record<string,unknown>) => {
    setBusy(visitId)
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/visits/${visitId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ action, ...extra }) })
      if (!res.ok) { const j = await res.json().catch(() => ({})); alert(j?.error ?? 'Falha na ação.'); return }
      await loadVisits(); onRefresh()
    } finally { setBusy(null) }
  }

  const scheduleVisit = async () => {
    if (!schedForm.scheduledAt) { setSchedErr('Informe a data e hora.'); return }
    setSchedBusy(true); setSchedErr('')
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/visits`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...schedForm, scheduledAt: new Date(schedForm.scheduledAt).toISOString() }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setSchedErr(j?.error ?? 'Falha ao agendar.'); return }
      setShowSched(false); setSchedForm({ scheduledAt: '', objective: '', vehicleRef: '', notes: '', durationMinutes: 60 })
      await loadVisits(); onRefresh()
    } finally { setSchedBusy(false) }
  }

  const doReschedule = async (visitId: string) => {
    if (!reschedForm.scheduledAt) { setReschedErr('Informe a nova data.'); return }
    await doAction(visitId, 'reschedule', { scheduledAt: new Date(reschedForm.scheduledAt).toISOString(), reason: reschedForm.reason })
    setReschedId(null); setReschedForm({ scheduledAt: '', reason: '' })
  }

  const now = Date.now()
  const active = visits.filter(v => ['SCHEDULED','CONFIRMED','RESCHEDULED'].includes(v.status))
  const past   = visits.filter(v => !['SCHEDULED','CONFIRMED','RESCHEDULED'].includes(v.status))

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2"><Calendar size={15} />Visitas e atividades</h3>
        <button onClick={() => setShowSched(v => !v)} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">
          <Plus size={12} />Agendar visita
        </button>
      </div>

      {/* Formulário de agendamento */}
      {showSchedule && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-4 dark:border-brand-900/50 dark:bg-brand-950/30">
          <h4 className="mb-3 text-sm font-semibold text-brand-800 dark:text-brand-300">Nova visita</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Data e hora <RequiredMark /></label>
              <input type="datetime-local" value={schedForm.scheduledAt} onChange={e => setSchedForm(f => ({ ...f, scheduledAt: e.target.value }))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Duração (min)</label>
              <input type="number" min={15} max={480} value={schedForm.durationMinutes} onChange={e => setSchedForm(f => ({ ...f, durationMinutes: Number(e.target.value) }))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Veículo para demonstração</label>
              <input placeholder="Ex.: Fiat Mobi Like 1.0" value={schedForm.vehicleRef} onChange={e => setSchedForm(f => ({ ...f, vehicleRef: e.target.value }))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Objetivo</label>
              <input placeholder="Ex.: Test drive" value={schedForm.objective} onChange={e => setSchedForm(f => ({ ...f, objective: e.target.value }))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Observações</label>
              <textarea rows={2} value={schedForm.notes} onChange={e => setSchedForm(f => ({ ...f, notes: e.target.value }))} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-700 dark:text-white" />
            </div>
          </div>
          {schedErr && <p className="mt-1 text-[11px] text-red-600">{schedErr}</p>}
          <div className="mt-3 flex gap-2">
            <button onClick={() => setShowSched(false)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs dark:border-white/10">Cancelar</button>
            <button onClick={scheduleVisit} disabled={schedBusy} className="flex items-center gap-1 rounded-lg bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {schedBusy ? <Loader2 size={12} className="animate-spin" /> : <Calendar size={12} />}Agendar
            </button>
          </div>
        </div>
      )}

      {/* Visitas ativas */}
      {active.map(v => {
        const st = VISIT_STATUS_CFG[v.status] ?? VISIT_STATUS_CFG.SCHEDULED
        const isPast = new Date(v.scheduledAt).getTime() < now
        const isToday = new Date(v.scheduledAt).toDateString() === new Date().toDateString()
        return (
          <div key={v.id} className={cn('rounded-xl border p-4', st.cls)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn('rounded-md px-1.5 py-0.5 text-[9px] font-bold border', st.cls)}>{st.label}</span>
                  {isToday && <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 dark:bg-amber-900 dark:text-amber-300">Hoje!</span>}
                  {isPast && !isToday && <span className="rounded-md bg-red-100 px-1.5 py-0.5 text-[9px] font-bold text-red-700 dark:bg-red-900 dark:text-red-300">Atrasada</span>}
                </div>
                <p className="mt-1.5 text-sm font-semibold text-gray-900 dark:text-white tabular-nums">{fmtDT(v.scheduledAt)}</p>
                {v.objective   && <p className="mt-0.5 text-[12px] text-gray-600 dark:text-gray-300">{v.objective}</p>}
                {v.vehicleRef  && <p className="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400"><Car size={10} />{v.vehicleRef}</p>}
                {v.clientConfirmed && <p className="mt-1 text-[10px] font-semibold text-green-700 dark:text-green-400">✓ Confirmado pelo cliente</p>}
              </div>
            </div>
            {/* Ações por status */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {v.status !== 'CONFIRMED' && (
                <button disabled={busy === v.id} onClick={() => void doAction(v.id, 'confirm')} className="rounded-md border border-green-300 bg-white px-2 py-1 text-[10px] font-semibold text-green-700 hover:bg-green-50 disabled:opacity-50 dark:border-green-800 dark:bg-slate-700 dark:text-green-300">
                  ✓ Confirmar
                </button>
              )}
              <button disabled={busy === v.id} onClick={() => void doAction(v.id, 'arrive')} className="rounded-md border border-blue-300 bg-white px-2 py-1 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-blue-800 dark:bg-slate-700 dark:text-blue-300">
                Chegou
              </button>
              <button disabled={busy === v.id} onClick={() => void doAction(v.id, 'complete')} className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-800 dark:bg-slate-700 dark:text-emerald-300">
                Realizada
              </button>
              <button disabled={busy === v.id} onClick={() => void doAction(v.id, 'no_show')} className="rounded-md border border-red-300 bg-white px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:bg-slate-700 dark:text-red-300">
                Não compareceu
              </button>
              <button disabled={busy === v.id} onClick={() => setReschedId(rescheduleId === v.id ? null : v.id)} className="rounded-md border border-amber-300 bg-white px-2 py-1 text-[10px] font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50 dark:border-amber-800 dark:bg-slate-700 dark:text-amber-300">
                Reagendar
              </button>
              <button disabled={busy === v.id} onClick={() => { if (window.confirm('Cancelar esta visita?')) void doAction(v.id, 'cancel', { reason: 'Cancelado pelo usuário' }) }} className="rounded-md border border-gray-300 bg-white px-2 py-1 text-[10px] font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50 dark:border-white/10 dark:bg-slate-700 dark:text-gray-300">
                Cancelar
              </button>
            </div>
            {/* Formulário de reagendamento inline */}
            {rescheduleId === v.id && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                <p className="mb-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Reagendar visita</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Nova data e hora <RequiredMark /></label>
                    <input type="datetime-local" value={reschedForm.scheduledAt} onChange={e => setReschedForm(f => ({ ...f, scheduledAt: e.target.value }))} className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase text-gray-400">Motivo</label>
                    <input value={reschedForm.reason} onChange={e => setReschedForm(f => ({ ...f, reason: e.target.value }))} placeholder="Opcional" className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-white/20 dark:bg-slate-700 dark:text-white" />
                  </div>
                </div>
                {reschedErr && <p className="mt-1 text-[10px] text-red-600">{reschedErr}</p>}
                <div className="mt-2 flex gap-2">
                  <button onClick={() => setReschedId(null)} className="rounded px-2 py-1 text-[10px] text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-600">Cancelar</button>
                  <button onClick={() => void doReschedule(v.id)} disabled={busy === v.id} className="rounded bg-amber-600 px-3 py-1 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50">Confirmar reagendamento</button>
                </div>
              </div>
            )}
          </div>
        )
      })}

      {/* Tarefas pendentes */}
      {tasks.filter(t => t.status === 'PENDING').map(t => (
        <div key={t.id} className="rounded-xl border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-slate-800">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-gray-900 dark:text-white">{t.title}</p>
            <span className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700">Pendente</span>
          </div>
          {t.dueAt && <p className="mt-0.5 text-[11px] tabular-nums text-gray-500 dark:text-gray-400">{fmtDT(t.dueAt)}</p>}
        </div>
      ))}

      {/* Visitas encerradas */}
      {past.length > 0 && (
        <details className="group rounded-xl border border-gray-100 dark:border-white/5">
          <summary className="flex cursor-pointer items-center justify-between px-4 py-3 text-[12px] font-medium text-gray-500 dark:text-gray-400">
            Histórico de visitas ({past.length})
            <ChevronRight size={14} className="transition-transform group-open:rotate-90" />
          </summary>
          <div className="space-y-2 px-4 pb-4">
            {past.map(v => {
              const st = VISIT_STATUS_CFG[v.status] ?? VISIT_STATUS_CFG.CANCELLED
              return (
                <div key={v.id} className="rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-white/5 dark:bg-slate-800/40">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="text-gray-700 dark:text-gray-300 tabular-nums">{fmtDT(v.scheduledAt)}</span>
                    <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold border', st.cls)}>{st.label}</span>
                  </div>
                  {v.objective && <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">{v.objective}</p>}
                </div>
              )
            })}
          </div>
        </details>
      )}

      {active.length === 0 && tasks.filter(t => t.status === 'PENDING').length === 0 && past.length === 0 && (
        <div className="py-12 text-center">
          <Calendar size={28} className="mx-auto mb-2 text-gray-200 dark:text-gray-600" strokeWidth={1.5} />
          <p className="text-sm text-gray-400">Nenhuma visita ou atividade registrada.</p>
          <button onClick={() => setShowSched(true)} className="mt-2 text-xs text-brand-600 hover:underline">Agendar a primeira visita</button>
        </div>
      )}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
// Roles que podem alterar a etapa do lead (vendedor SÓ visualiza).
const STAGE_CHANGE_ROLES = new Set(['MASTER','ADM','GERENTE_GERAL','GERENTE_ADMINISTRATIVO','GERENTE','VENDEDOR_LIDER','USUARIO_LIDER'])
// SDR também pode mover etapa.
const SDR_ROLES = new Set(['MASTER','ADM','GERENTE_GERAL','GERENTE_ADMINISTRATIVO','GERENTE','VENDEDOR_LIDER','USUARIO_LIDER'])

export default function LeadWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: leadId } = use(params)
  // Voltar respeita a origem: quem abriu pelo kanban (?de=kanban) volta ao kanban.
  const fromKanban = useSearchParams().get('de') === 'kanban'
  const backHref = fromKanban ? '/crm/kanban' : '/crm/leads'
  const backLabel = fromKanban ? 'Voltar ao kanban' : 'Voltar para leads'
  const { data: session } = useSession()
  const userRole = (session?.user as { role?: string })?.role ?? ''
  const canChangeStage = STAGE_CHANGE_ROLES.has(userRole)

  const [payload, setPayload] = useState<Payload | null>(null)
  const [interactions, setInteractions] = useState<Interaction[]>([])
  const [pipelines, setPipelines] = useState<Pipeline[]>([])
  const { settings } = useCrmSettings()
  const [closing, setClosing] = useState<{ target: { stageId?: string; pipelineId?: string }; outcome: CloseOutcome } | null>(null)
  const [stageError, setStageError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('summary')
  const [showTransfer, setShowTransfer] = useState(false)
  const [activeAction, setActiveAction] = useState<string | null>(null)
  const [showInteraction, setShowInteraction] = useState(false)
  const [showReplies, setShowReplies] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const [assuming, setAssuming] = useState(false)
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t) }, [toast])

  // Lead sem responsável: o vendedor assume (gestão e o vendedor são avisados).
  const assumir = async () => {
    if (!leadId || assuming) return
    setAssuming(true)
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/assume`, { method: 'POST', credentials: 'include' })
      const j = await res.json().catch(() => null)
      if (!res.ok) { setToast({ ok: false, text: j?.error ?? 'Não foi possível assumir o lead.' }); return }
      setToast({ ok: true, text: 'Pronto! Agora você é o responsável por este lead.' })
      void load()
    } finally { setAssuming(false) }
  }

  // Funis e etapas configurados (mesmos do Kanban).
  useEffect(() => {
    fetch('/api/crm/pipelines', { credentials: 'include' }).then(r => r.json())
      .then(j => { if (j?.data) setPipelines(j.data as Pipeline[]) })
      .catch(() => {})
  }, [])

  const load = useCallback(async () => {
    if (!leadId) return
    setLoading(true)
    try {
      const [pRes, iRes] = await Promise.all([
        fetch(`/api/crm/leads/${leadId}`, { credentials: 'include' }).then(r => r.json()).catch(() => null),
        fetch(`/api/crm/leads/${leadId}/interactions?perPage=30`, { credentials: 'include' }).then(r => r.json()).catch(() => null),
      ])
      if (pRes?.data) setPayload(pRes.data as Payload)
      if (iRes?.data) setInteractions(iRes.data as Interaction[])
    } finally { setLoading(false) }
  }, [leadId])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const h = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [])

  const [sentToSdr, setSentToSdr] = useState(false)
  const patchLead = async (body: Record<string, unknown>) => {
    setStageError(null)
    const res = await fetch(`/api/crm/leads/${leadId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) })
    const j = await res.json().catch(() => null) as { error?: string; rescuedToSdr?: boolean } | null
    if (!res.ok) setStageError(j?.error ?? 'Não foi possível alterar a etapa.')
    else if (j?.rescuedToSdr) setSentToSdr(true)
    void load()
  }

  // Move de etapa/funil; etapa de "Perdido" pede o motivo.
  const moveTo = (target: { stageId?: string; pipelineId?: string }) => {
    const destPipeline = pipelines.find(p => p.id === (target.pipelineId ?? payload?.lead.pipelineId))
    const destStage = target.stageId ? destPipeline?.stages.find(s => s.id === target.stageId) : null
    const outcome = destStage?.statusCode as CloseOutcome | undefined
    if (outcome && ['LOST', 'DISCARDED', 'RECYCLED'].includes(outcome) && payload?.lead.status !== outcome) {
      setClosing({ target, outcome })
      return
    }
    void patchLead(target)
  }

  if (loading) return (
    <div className="flex h-64 items-center justify-center"><Loader2 size={24} className="animate-spin text-brand-600" /></div>
  )
  // Vendedor que perdeu o lead deixa de vê-lo: ele foi para o resgate do SDR.
  if (!payload && sentToSdr) return (
    <div className="rounded-xl border border-sky-200 bg-sky-50 p-8 text-center"><p className="font-semibold text-sky-800">Lead enviado para resgate na Mesa SDR</p><p className="mt-1 text-sm text-sky-700">O motivo da perda ficou registrado no histórico.</p><Link href="/crm/kanban" className="mt-4 inline-block text-sm text-brand-600 hover:underline">← Voltar ao funil</Link></div>
  )
  if (!payload) return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center"><p className="text-red-700">Lead não encontrado ou sem acesso.</p><Link href={backHref} className="mt-4 inline-block text-sm text-brand-600 hover:underline">← {backLabel}</Link></div>
  )

  const { lead, tags, availableTags, workspace, tasks, timeline, relations } = payload
  const replyCtx = replyContextOf(lead, workspace, session?.user?.name)
  const temp = temperatureOf(settings, lead.temperature)
  const pendingTasks = tasks?.filter(t => t.status === 'PENDING') ?? []
  const hasTemp = lead.temperature && lead.temperature !== 'UNCLASSIFIED'

  return (
    <div className="space-y-4">
      {closing && (
        <CloseReasonModal
          outcome={closing.outcome} leadName={lead.name} phone={lead.phone} replyCtx={replyCtx}
          onClose={() => setClosing(null)}
          onConfirm={(reason) => { const c = closing; setClosing(null); void patchLead({ ...c.target, lostReason: reason }) }}
        />
      )}
      {toast && (
        <div role="status" className={cn('fixed left-1/2 top-4 z-[100] -translate-x-1/2 animate-bounce-in rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-2xl', toast.ok ? 'bg-emerald-600' : 'bg-red-600')}>
          {toast.text}
        </div>
      )}
      {showTransfer && <TransferModal leadId={leadId} currentName={lead.assignedToUserName} onClose={() => setShowTransfer(false)} onDone={() => { setShowTransfer(false); void load() }} />}

      {lead.source === 'UNIDAS' && <UnidasEmDiaCard leadId={leadId} onChange={() => void load()} />}

      {/* ── Cabeçalho ── */}
      <div className="rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900">
        {/* Barra de identidade */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-white/5">
          <div className="flex items-center gap-3 min-w-0">
            <Link href={backHref} aria-label={backLabel} title={backLabel} className="shrink-0 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"><ArrowLeft size={18} /></Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {lead.leadNumber && <span className="font-mono text-xs text-gray-400 dark:text-gray-500">#{lead.leadNumber}</span>}
                <h1 className="text-lg font-bold text-gray-900 dark:text-white truncate">{lead.name ?? lead.phone ?? 'Lead sem identificação'}</h1>
                {hasTemp && (
                  <span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white" style={{ background: temp.color }}>{temp.label}</span>
                )}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                <span className={cn('flex items-center gap-1', !lead.assignedToUserId && 'font-bold text-red-600 dark:text-red-400')}><User size={10} />{lead.assignedToUserName ?? 'Sem responsável'}</span>
                {lead.unitName && <span>· {lead.unitName}</span>}
                <span>· {sourceLabelOf(settings, lead.source)}</span>
              </p>
            </div>
          </div>

          {/* Ações principais */}
          <div className="flex flex-wrap items-center gap-2">
            {!lead.assignedToUserId && (
              <button onClick={() => void assumir()} disabled={assuming} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60">
                {assuming ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}Assumir lead
              </button>
            )}
            <button onClick={() => setShowTransfer(true)} className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-300">
              <ChevronRight size={13} />Transferir
            </button>
            <button onClick={() => { setShowInteraction(v => !v); setTab('summary') }} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700">
              <MessageSquare size={13} />Interação
            </button>
            <button onClick={() => setShowReplies(v => !v)} aria-expanded={showReplies} className={cn('flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium', showReplies ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-950/30 dark:text-brand-300' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-300')}>
              <Zap size={13} />Respostas
            </button>
            <button onClick={() => setTab('activities')} className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-300">
              <Calendar size={13} />Visita
            </button>
            <button onClick={() => setTab('deals')} className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-300">
              <Handshake size={13} />Negociação
            </button>

            {/* Menu ⋮ */}
            <div ref={menuRef} className="relative">
              <button onClick={() => setMenuOpen(v => !v)} aria-label="Mais ações" aria-haspopup="menu" aria-expanded={menuOpen} className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-400">
                <MoreVertical size={15} />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 top-9 z-30 min-w-[180px] rounded-xl border border-gray-200 bg-white py-1 shadow-xl dark:border-white/10 dark:bg-slate-800">
                  {[
                    ['Transferir lead', () => { setMenuOpen(false); setShowTransfer(true) }],
                    ['Marcar como sucesso', () => { setMenuOpen(false); setActiveAction('convert') }],
                    ['Marcar como perdido', () => { setMenuOpen(false); setActiveAction('lose') }],
                    ['Reciclar / Compra futura', () => { setMenuOpen(false); setActiveAction('recycle') }],
                    ['Arquivar lead', () => { setMenuOpen(false); setActiveAction('archive') }],
                    ['Unificar com outro lead', () => { setMenuOpen(false); setActiveAction('merge') }],
                    ['Editar lead', () => { setMenuOpen(false) }],
                  ].map(([label, action]) => (
                    <button key={String(label)} role="menuitem" onClick={() => (action as () => void)()} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-slate-700">{String(label)}</button>
                  ))}
                </div>
              )}
            </div>
            <button onClick={() => void load()} disabled={loading} className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-800 dark:text-gray-400">
              <RefreshCw size={13} className={cn(loading && 'animate-spin')} />
            </button>
          </div>
        </div>

        {/* Barra de funil + etapa */}
        <div className="flex flex-wrap items-center gap-4 px-5 py-2.5">
          {(() => {
            const curPipeline = pipelines.find(p => p.id === lead.pipelineId) ?? null
            const pipelineStages = (curPipeline?.stages ?? []).filter(s => s.active).sort((a, b) => a.order - b.order)
            const curStage = curPipeline?.stages.find(s => s.id === lead.stageId) ?? null
            const selectCls = 'rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-[11px] font-medium text-gray-700 focus:border-brand-400 focus:outline-none dark:border-white/10 dark:bg-slate-700 dark:text-gray-200'
            return (
              <div className="flex flex-wrap items-center gap-2">
                {curStage && <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: curStage.color }} title={curStage.name} />}
                {pipelines.length > 1 && (
                  <>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Funil</span>
                    {canChangeStage ? (
                      <select value={lead.pipelineId ?? ''} onChange={e => moveTo({ pipelineId: e.target.value })} className={selectCls} aria-label="Funil">
                        {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    ) : (
                      <span className={selectCls}>{curPipeline?.name ?? '—'}</span>
                    )}
                  </>
                )}
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Etapa<HelpHint {...opsHint('FUNIL')} /></span>
                {/* Somente gerente+/SDR podem mudar; vendedor vê badge somente-leitura */}
                {canChangeStage && pipelineStages.length > 0 ? (
                  <select value={lead.stageId ?? ''} onChange={e => moveTo({ stageId: e.target.value })} className={selectCls} aria-label="Etapa">
                    {!lead.stageId && <option value="" disabled>Sem etapa neste funil</option>}
                    {pipelineStages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : (
                  <span className={selectCls}>{curStage?.name ?? 'Sem etapa'}</span>
                )}
                {stageError && <span className="rounded-md bg-red-50 px-2 py-0.5 text-[11px] text-red-700 dark:bg-red-900/30 dark:text-red-300">{stageError}</span>}
              </div>
            )
          })()}

          {/* Temperatura */}
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Temp.<HelpHint {...opsHint('TEMPERATURA')} /></span>
            <div className="flex gap-1">
              {settings.temperatures.filter(t => t.active).map(t => (
                <button key={t.value} onClick={() => void fetch(`/api/crm/leads/${leadId}/temperature`,{method:'PATCH',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({temperature:t.value})}).then(()=>load())} title={t.label}
                  className={cn('h-5 w-5 rounded-full border-2 transition', lead.temperature === t.value ? 'border-gray-900 dark:border-white scale-110' : 'border-transparent hover:scale-105')}
                  style={{ background: t.color }} />
              ))}
            </div>
          </div>

          {/* Financiamento (F&I) — o vendedor vê a novidade sem abrir o F&I */}
          {lead.financing?.label && (
            <Link href={`/financiamento/fichas/${lead.financing.proposalId}`} className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
              ['APROVADA', 'PRE_APROVADA', 'BANCO_PAGOU', 'CONTRATO_ASSINADO', 'FINALIZADA'].includes(lead.financing.milestone ?? '') ? 'bg-green-50 text-green-700 ring-green-200'
                : ['RECUSADA', 'CANCELADA'].includes(lead.financing.milestone ?? '') ? 'bg-red-50 text-red-700 ring-red-200'
                  : lead.financing.milestone === 'DOCUMENTACAO_PENDENTE' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-blue-50 text-blue-700 ring-blue-200')}>
              <Banknote size={12} aria-hidden />{lead.financing.label}
            </Link>
          )}

          {/* Tipo de lead */}
          {(settings.leadTypes.some(t => t.active) || lead.leadType) && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Tipo</span>
              <select value={lead.leadType ?? ''} onChange={e => void patchLead({ leadType: e.target.value })} aria-label="Tipo de lead"
                className="rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-[11px] font-medium text-gray-700 focus:border-brand-400 focus:outline-none dark:border-white/10 dark:bg-slate-700 dark:text-gray-200">
                <option value="">Sem tipo</option>
                {settings.leadTypes.filter(t => t.active || t.id === lead.leadType).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
          )}

          {/* Tags */}
          <div className="flex flex-wrap items-center gap-1">
            {tags.map(t => (
              <span key={t.id} className="inline-flex items-center gap-1 rounded-full border border-gray-100 bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:border-white/10 dark:bg-slate-700 dark:text-gray-300">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.color ?? '#9ca3af' }} />{t.name}
              </span>
            ))}
          </div>

          {/* Próxima visita */}
          {workspace.nextVisit && (
            <span className="flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
              <Calendar size={11} />Visita {fmtDT(workspace.nextVisit.scheduledAt)}
            </span>
          )}

          {/* Deal vinculado */}
          {relations.deal?.dealNumber && (
            <DealPeekLink dealId={lead.convertedDealId} className="flex items-center gap-1 text-[11px] font-medium text-emerald-600 hover:underline dark:text-emerald-400">
              <Handshake size={11} />{relations.deal.dealNumber}
            </DealPeekLink>
          )}

          <div className="ml-auto text-[10px] tabular-nums text-gray-400 dark:text-gray-500">
            {lead.lastContactAt ? `Último contato ${fmtDT(lead.lastContactAt)}` : `Criado ${fmtDT(lead.createdAt)}`}
          </div>
        </div>
      </div>

      {/* ── Respostas prontas (colapsável) ── */}
      {showReplies && (
        <div className="relative rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-slate-800">
          <button onClick={() => setShowReplies(false)} className="absolute right-3 top-3 text-gray-400 hover:text-gray-600" aria-label="Fechar"><X size={14} /></button>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white"><Zap size={15} />Respostas prontas</h3>
          <FatalQuestion ctx={replyCtx} phone={lead.phone} className="mb-3" hint="Cliente não responde? Use antes de encerrar o lead." />
          <ReplyLibrary ctx={replyCtx} phone={lead.phone} />
        </div>
      )}

      {/* ── Interação rápida (colapsável) ── */}
      {showInteraction && (
        <div className="relative">
          <button onClick={() => setShowInteraction(false)} className="absolute right-3 top-3 z-10 text-gray-400 hover:text-gray-600"><X size={14} /></button>
          <InteractionForm leadId={leadId} ctx={replyCtx} phone={lead.phone} onSaved={() => { setShowInteraction(false); void load() }} />
        </div>
      )}

      {/* ── Abas ── */}
      <div>
        <div className="flex gap-0.5 overflow-x-auto border-b border-gray-200 dark:border-white/10">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={cn('flex-none px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition',
                tab === t.id ? 'border-brand-600 text-brand-700 dark:text-brand-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
              )}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {/* ── Tab: Resumo ── */}
          {tab === 'summary' && <SiteLeadPhotos leadId={leadId} />}
          {tab === 'summary' && (
            <SummaryTab leadId={leadId} lead={lead} workspace={workspace} tasks={pendingTasks} interactions={interactions} timeline={timeline ?? []} relations={relations} onRefresh={load} />
          )}

          {/* ── Tab: Histórico ── */}
          {tab === 'history' && (
            <div className="space-y-2">
              {[...interactions.map(i => ({ id: 'i_'+i.id, at: i.occurredAt, type: i.type, title: interactionTitle(i), detail: i.summary, actorName: i.authorName })),
                ...(timeline ?? [])
              ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).map((ev, idx) => (
                <div key={ev.id+idx} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <div className="mt-1 h-2.5 w-2.5 rounded-full bg-brand-400" />
                    <div className="w-0.5 flex-1 bg-gray-100 dark:bg-slate-700 my-1" />
                  </div>
                  <div className="pb-3 min-w-0 flex-1">
                    <p className="text-[11px] text-gray-400 tabular-nums">{fmtDT(ev.at)}{ev.actorName ? ` · ${ev.actorName}` : ''}</p>
                    <p className="text-[13px] font-medium text-gray-900 dark:text-white">{ev.title}</p>
                    {ev.detail && <p className="mt-0.5 text-[12px] text-gray-600 dark:text-gray-300 line-clamp-3">{ev.detail}</p>}
                  </div>
                </div>
              ))}
              {(!interactions.length && !timeline?.length) && <p className="py-12 text-center text-sm text-gray-400">Nenhum histórico registrado.</p>}
            </div>
          )}

          {/* ── Tab: Atividades ── */}
          {tab === 'activities' && (
            <ActivitiesTab leadId={leadId} workspace={workspace} tasks={tasks ?? []} onRefresh={load} />
          )}

          {/* ── Tab: Veículos ── */}
          {tab === 'vehicles' && (
            <VehiclesTab leadId={leadId} workspace={workspace} onRefresh={load} />
          )}

          {/* ── Tab: Negociações ── */}
          {tab === 'deals' && (
            <DealsTab leadId={leadId} workspace={workspace} lead={lead} onRefresh={load} />
          )}
        </div>
      </div>

      {/* ── Modais D/E (conversão, insucesso, arquivo, unificação) ── */}
      {activeAction && (
        <ActionModal action={activeAction} lead={lead} workspace={workspace} onClose={() => setActiveAction(null)} onDone={() => { setActiveAction(null); void load() }} />
      )}
    </div>
  )
}
