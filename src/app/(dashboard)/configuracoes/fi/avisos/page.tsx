'use client'

// =============================================================================
// Configurações do F&I › Avisos ao cliente — e-mail de acompanhamento da ficha.
// Liga/desliga o aviso AUTOMÁTICO (etapa avançou sozinha: pré-aprovado,
// aprovado, contrato assinado, banco pagou). O aviso manual (ao arrastar a etapa
// na ficha) continua disponível sempre — a equipe decide na hora.
// =============================================================================

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Mail, Save, Send, AlertTriangle } from 'lucide-react'
import { Alert, api, btnPrimary, btnSecondary, PageHeader, Toggle } from '@/components/fi/ui'
import { TRACKER_CUSTOMER_TEXT, TRACKER_LABEL, TRACKER_STAGES } from '@/lib/finance/fi/tracker-core'

interface Info { sender: { configured: boolean; fromEmail: string | null; scope: 'LOJA' | 'GLOBAL' | 'LEGADO' | null }; myEmail: string | null }

const SCOPE_LABEL: Record<string, string> = { LOJA: 'e-mail da loja', GLOBAL: 'e-mail padrão do AutoDrive', LEGADO: 'e-mail padrão do AutoDrive' }

export default function FiAvisosPage() {
  const [autoEmail, setAutoEmail] = useState<boolean | null>(null)
  const [saved, setSaved] = useState<boolean | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<'save' | 'sample' | null>(null)

  const load = useCallback(async () => {
    const [s, i] = await Promise.all([
      api<{ autoEmail: boolean }>('/api/settings/financing/settings/acompanhamento'),
      api<Info>('/api/settings/financing/acompanhamento'),
    ])
    if (s.ok && s.data) { setAutoEmail(s.data.autoEmail); setSaved(s.data.autoEmail) }
    if (i.ok && i.data) setInfo(i.data)
    const err = [s, i].find((x) => !x.ok)
    if (err) setMsg({ ok: false, text: err.error ?? 'Não foi possível carregar.' })
  }, [])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])

  const save = async () => {
    if (autoEmail == null) return
    setBusy('save'); setMsg(null)
    const r = await api('/api/settings/financing/settings/acompanhamento', { method: 'PUT', body: { autoEmail } })
    setBusy(null)
    if (r.ok) setSaved(autoEmail)
    setMsg(r.ok ? { ok: true, text: autoEmail ? 'Aviso automático ligado.' : 'Aviso automático desligado.' } : { ok: false, text: r.error ?? 'Erro ao salvar.' })
  }
  const sample = async () => {
    setBusy('sample'); setMsg(null)
    const r = await api<{ to: string }>('/api/settings/financing/acompanhamento', { method: 'POST' })
    setBusy(null)
    setMsg(r.ok ? { ok: true, text: `Exemplo enviado para ${r.data?.to ?? 'o seu e-mail'}. Confira a caixa de entrada (e o spam).` } : { ok: false, text: r.error ?? 'Não foi possível enviar.' })
  }

  const sender = info?.sender
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Avisos ao cliente" />
      {msg && <Alert tone={msg.ok ? 'success' : 'danger'}>{msg.text}</Alert>}

      {/* De onde sai o e-mail */}
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><Mail size={16} />E-mail de envio</h2>
        {!info ? <div className="mt-3 h-10 animate-pulse rounded-lg bg-gray-100" /> : sender?.configured ? (
          <p className="mt-2 flex items-start gap-2 text-sm text-gray-700"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" />
            <span>Os avisos saem de <strong>{sender.fromEmail}</strong> ({SCOPE_LABEL[sender.scope ?? 'GLOBAL']}).</span></p>
        ) : (
          <p className="mt-2 flex items-start gap-2 text-sm text-amber-800"><AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>Nenhum e-mail de envio configurado: os avisos não vão sair. Peça ao suporte do AutoDrive para configurar o e-mail da loja.</span></p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button className={btnSecondary} onClick={sample} disabled={busy != null || !sender?.configured || !info?.myEmail}><Send size={15} />{busy === 'sample' ? 'Enviando…' : 'Enviar exemplo para mim'}</button>
          {info?.myEmail && <span className="text-xs text-gray-500">Vai para {info.myEmail}</span>}
        </div>
      </section>

      {/* Liga/desliga */}
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Aviso automático</h2>
        <p className="mt-1 text-xs text-gray-500">Quando a etapa da ficha avança sozinha — banco pré-aprovou ou aprovou, contrato assinado, banco pagou — o cliente recebe um e-mail com as etapas e o link para acompanhar. Cada etapa é avisada uma vez.</p>
        <div className="mt-3">
          {autoEmail == null ? <div className="h-6 w-64 animate-pulse rounded bg-gray-100" /> : (
            <Toggle checked={autoEmail} onChange={setAutoEmail} label="Avisar o cliente automaticamente por e-mail" />
          )}
        </div>
        <p className="mt-2 text-xs text-gray-500">Mesmo desligado, a equipe pode avisar ao mudar a etapa na ficha (arrastando), marcando “Avisar o cliente por e-mail”.</p>
        <div className="mt-3 flex justify-end"><button className={btnPrimary} onClick={save} disabled={busy != null || autoEmail == null || autoEmail === saved}><Save size={15} />{busy === 'save' ? 'Salvando…' : 'Salvar'}</button></div>
      </section>

      {/* O que o cliente recebe */}
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">O que o cliente recebe em cada etapa</h2>
        <ul className="mt-2 divide-y divide-gray-100 text-sm">
          {TRACKER_STAGES.filter((s) => s !== 'ANALISE').map((s) => (
            <li key={s} className="py-2">
              <p className="font-medium text-gray-900">{TRACKER_LABEL[s]} — “{TRACKER_CUSTOMER_TEXT[s].headline}”</p>
              <p className="text-xs text-gray-500">{TRACKER_CUSTOMER_TEXT[s].detail}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
