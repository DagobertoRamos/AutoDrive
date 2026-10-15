'use client'

// Configurações › F&I › Credenciais — assinatura eletrônica DA LOJA (BYOC).
// Token cifrado no servidor; a tela só recebe o valor mascarado. Mostra a URL
// e a chave do webhook desta loja e oferece cadastrá-lo direto no provedor.

import { useCallback, useEffect, useState } from 'react'
import { Copy, FileSignature, Pencil, Plug, Plus, Save, Trash2, Webhook, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { HelpHint } from '@/components/ui/help-hint'
import { RequiredMark } from '@/components/ui/field'
import type { SignatureProviderInfo } from '@/lib/finance/fi/signature/specs'

type Env = 'HOMOLOGACAO' | 'PRODUCAO'
interface Row {
  id: string; provider: string; providerName: string; environment: Env; current: boolean; maskedHints: Record<string, string>; updatedAt: string
  webhook: { url: string | null; key: string | null; missing: string | null; header: string; registeredAt: string | null }
}

const inputCls = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500'

export function SignatureSettings({ cryptoReady }: { cryptoReady: boolean }) {
  const [rows, setRows] = useState<Row[]>([])
  const [providers, setProviders] = useState<SignatureProviderInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState<null | { editing: Row | null }>(null)
  const [provider, setProvider] = useState('zapsign')
  const [environment, setEnvironment] = useState<Env>('HOMOLOGACAO')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const json = await fetch('/api/settings/financing/signature', { credentials: 'include' }).then((r) => r.json())
      setRows(json?.data ?? []); setProviders(json?.providers ?? [])
    } catch { setRows([]) } finally { setLoading(false) }
  }, [])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])

  const info = providers.find((p) => p.key === provider)
  const open = (editing: Row | null) => {
    setProvider(editing?.provider ?? 'zapsign'); setEnvironment(editing?.environment ?? 'HOMOLOGACAO'); setFields({}); setError(null); setModal({ editing })
  }
  const copy = (t: string) => { void navigator.clipboard?.writeText(t); setToast({ ok: true, msg: 'Copiado.' }) }

  const save = async () => {
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/settings/financing/signature', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, environment, fields }) })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) { setError(json?.error ?? 'Erro ao salvar.'); return }
      setModal(null); await load()
    } catch { setError('Erro de rede.') } finally { setSaving(false) }
  }

  const action = async (r: Row, kind: 'test' | 'webhook' | 'delete') => {
    if (kind === 'delete' && !confirm(`Excluir a conta ${r.providerName} (${r.environment === 'PRODUCAO' ? 'produção' : 'homologação'})?`)) return
    setBusy(`${kind}:${r.id}`); setToast(null)
    try {
      const url = kind === 'delete' ? `/api/settings/financing/signature/${r.id}` : `/api/settings/financing/signature/${r.id}/${kind}`
      const res = await fetch(url, { method: kind === 'delete' ? 'DELETE' : 'POST', credentials: 'include' })
      const json = await res.json().catch(() => null)
      if (kind === 'test') setToast({ ok: !!json?.success, msg: json?.message ?? json?.error ?? 'Sem resposta.' })
      else if (!res.ok || json?.success === false) setToast({ ok: false, msg: json?.error ?? 'Não foi possível concluir.' })
      else { setToast({ ok: true, msg: kind === 'webhook' ? `Webhook cadastrado na ${r.providerName}.` : 'Excluída.' }); await load() }
    } catch { setToast({ ok: false, msg: 'Erro de rede.' }) } finally { setBusy(null) }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-base font-bold text-gray-900"><FileSignature size={17} className="text-gray-400" />Assinatura eletrônica<HelpHint text="Contratos da loja assinados pelo cliente, com a conta da própria loja no provedor. O link de assinatura aparece no portal do cliente e a ficha avança sozinha quando todos assinam." size={13} /></h2>
          <p className="mt-0.5 text-sm text-gray-500">Conta da loja no provedor de assinatura.</p>
        </div>
        <button onClick={() => open(null)} disabled={!cryptoReady} className="btn-secondary text-sm disabled:opacity-50"><Plus size={15} />Configurar</button>
      </div>

      {toast && (
        <div className={cn('flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm', toast.ok ? 'border-green-200 bg-green-50 text-green-700' : 'border-red-200 bg-red-50 text-red-700')}>
          <Plug size={16} className="shrink-0" /><span>{toast.msg}</span>
          <button onClick={() => setToast(null)} className="ml-auto rounded p-0.5 hover:bg-black/5"><X size={14} /></button>
        </div>
      )}

      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white shadow-card">
        {loading ? <div className="p-4"><div className="h-4 w-1/2 animate-pulse rounded bg-gray-200" /></div>
          : rows.length === 0 ? <p className="px-4 py-6 text-center text-sm text-gray-400">Nenhuma conta de assinatura configurada.</p>
            : rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
                    {r.providerName}
                    <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', r.environment === 'PRODUCAO' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700')}>{r.environment === 'PRODUCAO' ? 'Produção' : 'Homologação'}</span>
                    {r.current && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">Em uso</span>}
                  </p>
                  <div className="flex flex-wrap gap-1">{Object.entries(r.maskedHints).map(([k, v]) => <span key={k} className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-gray-600">{k === 'apiToken' ? 'Token' : k === 'authMode' ? 'Autenticação' : k}: {v}</span>)}</div>
                  <div className="space-y-0.5 text-[11px] text-gray-500">
                    <div className="flex items-center gap-1"><Webhook size={12} />{r.webhook.registeredAt ? `Webhook cadastrado em ${new Date(r.webhook.registeredAt).toLocaleDateString('pt-BR')}` : 'Webhook (cadastre pelo botão ou na conta da loja):'}</div>
                    {r.webhook.missing ? <div className="text-amber-600">{r.webhook.missing}</div> : !r.webhook.registeredAt && (
                      <>
                        <button type="button" onClick={() => copy(r.webhook.url!)} className="flex max-w-[320px] items-center gap-1 truncate font-mono hover:text-brand-600" title="Copiar URL"><Copy size={11} className="shrink-0" />{r.webhook.url}</button>
                        <button type="button" onClick={() => copy(r.webhook.key!)} className="flex items-center gap-1 font-mono hover:text-brand-600" title="Copiar valor do cabeçalho"><Copy size={11} className="shrink-0" />Cabeçalho {r.webhook.header}: {r.webhook.key}</button>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!r.webhook.registeredAt && !r.webhook.missing && <button onClick={() => action(r, 'webhook')} disabled={!!busy} className="btn-secondary text-xs disabled:opacity-50"><Webhook size={13} />Cadastrar webhook</button>}
                  <button onClick={() => action(r, 'test')} disabled={!!busy} className="inline-flex rounded-lg p-1.5 text-gray-400 hover:bg-blue-50 hover:text-blue-600 disabled:opacity-50" title="Testar conexão"><Plug size={15} /></button>
                  <button onClick={() => open(r)} className="inline-flex rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700" title="Editar"><Pencil size={15} /></button>
                  <button onClick={() => action(r, 'delete')} disabled={!!busy} className="inline-flex rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Excluir"><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
      </div>

      {modal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4">
          <div className="my-4 w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold text-gray-900">Assinatura eletrônica</h2><button onClick={() => setModal(null)} className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"><X size={18} /></button></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block text-xs font-medium text-gray-700">Provedor <RequiredMark /></label>
                <select className={inputCls} value={provider} onChange={(e) => { setProvider(e.target.value); setFields({}) }} disabled={!!modal.editing}>
                  {providers.map((p) => <option key={p.key} value={p.key} disabled={!p.integrated}>{p.name}{p.integrated ? '' : ' (em breve)'}</option>)}
                </select>
              </div>
              <div><label className="mb-1 block text-xs font-medium text-gray-700">Ambiente</label>
                <select className={inputCls} value={environment} onChange={(e) => setEnvironment(e.target.value as Env)} disabled={!!modal.editing}>
                  <option value="HOMOLOGACAO">Homologação</option><option value="PRODUCAO">Produção</option>
                </select>
              </div>
              {info && <p className="col-span-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">{info.intro}</p>}
              {info?.fields.map((f) => (
                <div key={f.key} className="col-span-2">
                  <label className="mb-1 flex items-center gap-1 text-xs font-medium text-gray-700">{f.label}{!f.optional && !modal.editing && <RequiredMark />}{f.help && <HelpHint text={f.help} size={12} />}</label>
                  <input type={f.secret ? 'password' : 'text'} className={inputCls} value={fields[f.key] ?? ''} onChange={(e) => setFields((x) => ({ ...x, [f.key]: e.target.value }))} autoComplete={f.secret ? 'new-password' : 'off'} placeholder={modal.editing ? '(em branco = manter)' : ''} />
                </div>
              ))}
              {error && <p className="col-span-2 text-sm text-red-600">{error}</p>}
            </div>
            <div className="mt-5 flex justify-end gap-2"><button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancelar</button><button onClick={save} disabled={saving || !info?.integrated} className="btn-primary text-sm"><Save size={15} />{saving ? 'Salvando...' : 'Salvar'}</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
