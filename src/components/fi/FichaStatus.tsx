'use client'

// =============================================================================
// Ficha › Atualizar status — um botão, nove situações na linguagem da loja.
// Dados incompletos / inválidos: marcar o que está errado (vira pendência da ficha).
// Tudo vai para a linha do tempo da ficha e para o lead do cliente no CRM.
// =============================================================================

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Search, CircleDashed, Clock, FileWarning, HelpCircle, ThumbsDown, XCircle } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { CAMPOS_FICHA, STATUS_LOJA_LABEL, type StatusLoja } from '@/lib/finance/fi/status-update-core'
import { Alert, api, btnPrimary, btnSecondary, Modal } from './ui'

const OPCOES: { key: StatusLoja; icon: typeof CheckCircle2; cls: string; hint: string }[] = [
  { key: 'EM_ANALISE', icon: Search, cls: 'border-sky-500 bg-sky-50 text-sky-800', hint: 'Banco está analisando' },
  { key: 'APROVADO', icon: CheckCircle2, cls: 'border-emerald-500 bg-emerald-50 text-emerald-800', hint: 'Banco aprovou' },
  { key: 'PRE_APROVADO', icon: CircleDashed, cls: 'border-teal-500 bg-teal-50 text-teal-800', hint: 'Aprovado com condição' },
  { key: 'PENDENTE', icon: Clock, cls: 'border-amber-500 bg-amber-50 text-amber-800', hint: 'Banco pediu algo' },
  { key: 'REPROVADO', icon: ThumbsDown, cls: 'border-red-500 bg-red-50 text-red-800', hint: 'Banco recusou' },
  { key: 'DADOS_INCOMPLETOS', icon: FileWarning, cls: 'border-orange-500 bg-orange-50 text-orange-800', hint: 'Falta informação' },
  { key: 'DADOS_INVALIDOS', icon: AlertTriangle, cls: 'border-orange-600 bg-orange-50 text-orange-900', hint: 'Informação errada' },
  { key: 'FALHA', icon: XCircle, cls: 'border-gray-600 bg-gray-100 text-gray-800', hint: 'Não foi enviada' },
  { key: 'OUTROS', icon: HelpCircle, cls: 'border-brand-500 bg-brand-50 text-brand-800', hint: 'Só anotar' },
]
const PRAZOS = [12, 18, 24, 30, 36, 42, 48, 54, 60]
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20'
const maskMoney = (raw: string) => { const d = raw.replace(/\D/g, ''); if (!d) return ''; return (Number(d) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
const toNum = (s: string) => { if (!s.trim()) return null; const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null }

export function StatusUpdateModal({ view, onClose, onDone }: { view: ProposalView; onClose: () => void; onDone: () => void }) {
  const abertas = view.banks.filter((b) => !['RECUSADA', 'EXPIRADA', 'CANCELADA', 'SUBSTITUIDA', 'FALHA_ENVIO'].includes(b.current.status))
  const fandi = abertas.find((b) => (b.bankName ?? '').toUpperCase().includes('FANDI'))
  const [status, setStatus] = useState<StatusLoja | null>(null)
  const [sub, setSub] = useState<string>((fandi ?? abertas[0])?.current.id ?? '')
  const [campos, setCampos] = useState<string[]>([])
  const [outro, setOutro] = useState('')
  const [obs, setObs] = useState('')
  const [aprovado, setAprovado] = useState('')
  const [parcelas, setParcelas] = useState<number | ''>(view.terms.installments ?? '')
  const [valorParcela, setValorParcela] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const precisaCampos = status === 'DADOS_INCOMPLETOS' || status === 'DADOS_INVALIDOS'
  const temOferta = status === 'APROVADO' || status === 'PRE_APROVADO'
  const toggle = (k: string) => setCampos((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))

  const salvar = async () => {
    if (!status) { setError('Escolha a situação.'); return }
    if (precisaCampos && !campos.length && !outro.trim()) { setError('Marque o que está faltando ou errado.'); return }
    if (status === 'OUTROS' && !obs.trim()) { setError('Escreva o que aconteceu.'); return }
    setSaving(true); setError(null)
    const r = await api(`/api/financing/proposals/${view.id}/atualizar-status`, {
      method: 'POST',
      body: {
        status, submissionId: sub || null, campos: precisaCampos || status === 'PENDENTE' || status === 'REPROVADO' || status === 'FALHA' ? campos : [],
        outroCampo: outro.trim() || null, observacao: obs.trim() || null,
        offer: temOferta ? { approvedAmount: toNum(aprovado), installments: parcelas || null, installmentValue: toNum(valorParcela) } : null,
      },
    })
    setSaving(false)
    if (!r.ok) { setError(r.error); return }
    onDone(); onClose()
  }

  return (
    <Modal title="Atualizar status da ficha" onClose={onClose} xl>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {OPCOES.map(({ key, icon: Icon, cls, hint }) => (
            <button key={key} type="button" onClick={() => { setStatus(key); setError(null) }}
              className={`flex flex-col items-start gap-1 rounded-xl border-2 px-3 py-2.5 text-left transition ${status === key ? cls + ' shadow-md' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'}`}>
              <span className="flex items-center gap-1.5 text-sm font-bold"><Icon size={16} />{STATUS_LOJA_LABEL[key]}</span>
              <span className="text-[11px] opacity-80">{hint}</span>
            </button>
          ))}
        </div>

        {status && status !== 'OUTROS' && abertas.length > 1 && (
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-gray-600">Qual análise</span>
            <select className={input} value={sub} onChange={(e) => setSub(e.target.value)}>
              {abertas.map((b) => <option key={b.current.id} value={b.current.id}>{b.bankName} — versão {b.current.version}</option>)}
            </select>
          </label>
        )}
        {status && status !== 'OUTROS' && !abertas.length && (
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">Não há análise aberta: vou registrar uma análise no FANDI com este status.</p>
        )}

        {status && status !== 'APROVADO' && status !== 'PRE_APROVADO' && status !== 'OUTROS' && status !== 'EM_ANALISE' && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-gray-600">{precisaCampos ? 'O que está faltando ou errado? (obrigatório)' : 'Apontar o que está errado (opcional)'}</p>
            <div className="flex flex-wrap gap-1.5">
              {CAMPOS_FICHA.map((c) => (
                <button key={c.key} type="button" onClick={() => toggle(c.key)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium ${campos.includes(c.key) ? 'border-red-500 bg-red-50 text-red-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}>
                  {campos.includes(c.key) ? '✕ ' : ''}{c.label}
                </button>
              ))}
            </div>
            <input className={`${input} mt-2`} placeholder="Outro campo (ex.: nome do pai, tempo de empresa…)" value={outro} onChange={(e) => setOutro(e.target.value)} maxLength={120} />
          </div>
        )}

        {temOferta && (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm"><span className="mb-1 block text-xs font-medium text-gray-600">Valor aprovado (R$)</span><input className={input} inputMode="numeric" value={aprovado} onChange={(e) => setAprovado(maskMoney(e.target.value))} placeholder="0,00" /></label>
            <label className="text-sm"><span className="mb-1 block text-xs font-medium text-gray-600">Parcelas</span>
              <select className={input} value={parcelas} onChange={(e) => setParcelas(e.target.value ? Number(e.target.value) : '')}>
                <option value="">—</option>{PRAZOS.map((n) => <option key={n} value={n}>{n}x</option>)}
              </select>
            </label>
            <label className="text-sm"><span className="mb-1 block text-xs font-medium text-gray-600">Valor da parcela (R$)</span><input className={input} inputMode="numeric" value={valorParcela} onChange={(e) => setValorParcela(maskMoney(e.target.value))} placeholder="0,00" /></label>
          </div>
        )}

        {status && (
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-gray-600">Observação {status === 'OUTROS' ? '(obrigatório)' : '(opcional)'}</span>
            <textarea className={`${input} min-h-[80px]`} value={obs} onChange={(e) => setObs(e.target.value)} maxLength={450} placeholder="Ex.: banco pediu comprovante de renda dos últimos 3 meses" />
          </label>
        )}

        <p className="text-[11px] text-gray-500">A atualização entra na linha do tempo da ficha e no lead do cliente no CRM.</p>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <button className={btnSecondary} onClick={onClose}>Cancelar</button>
          <button className={btnPrimary} onClick={salvar} disabled={saving || !status}>{saving ? 'Salvando…' : 'Salvar status'}</button>
        </div>
      </div>
    </Modal>
  )
}
