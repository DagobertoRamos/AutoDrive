'use client'

// =============================================================================
// Configurações › F&I › Taxas e simulação
// Tabela de taxas da loja usada na simulação (site e sistema): taxa por prazo,
// política por idade do veículo e por % de entrada, limites, prestamista,
// tarifas e IOF. Simulador de teste ao lado (parcela, coeficiente, CET) e
// histórico de versões com restauração. Editar = capacidade "Configurar taxas"
// (Permissões do F&I) ou liberação individual; os demais gestores só leem.
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Calculator, History, Lock, Plus, RotateCcw, Save, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { Alert, api, brl, btnPrimary, btnSecondary, inputClass, PageHeader, smallInputClass } from '@/components/fi/ui'
import { FieldLabel } from '@/components/ui/field'
import { availableTerms, DEFAULT_RATE_TABLE, MARKET_TEMPLATE, simulateWith, vehicleAge, type RateTable } from '@/lib/finance/fi/rate-table-core'

interface Version { id: string; at: string; byName: string | null; summary: string }
interface Payload { table: RateTable; saved: boolean; updatedAt: string | null; updatedBy: string | null; canEdit: boolean; history: Version[] }

const TABS = [
  { id: 'taxas', label: 'Taxas por prazo' },
  { id: 'politica', label: 'Política de crédito' },
  { id: 'custos', label: 'Seguro, tarifas e IOF' },
  { id: 'site', label: 'Site' },
  { id: 'historico', label: 'Histórico' },
] as const
type Tab = (typeof TABS)[number]['id']

const pctFmt = (d: number | null, digits = 2) => (d == null ? '—' : `${(d * 100).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`)
const num = (v: string) => { const n = Number(v.replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const when = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

function Num({ value, onChange, step = 0.01, min, max, disabled, suffix, className }: { value: number | null; onChange: (n: number | null) => void; step?: number; min?: number; max?: number; disabled?: boolean; suffix?: string; className?: string }) {
  return (
    <div className={`relative ${className ?? ''}`}>
      <input type="number" inputMode="decimal" step={step} min={min} max={max} disabled={disabled} className={`${smallInputClass} ${suffix ? 'pr-10' : ''} disabled:bg-gray-50`} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : num(e.target.value))} />
      {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">{suffix}</span>}
    </div>
  )
}

export default function FiRatesPage() {
  const [data, setData] = useState<Payload | null>(null)
  const [t, setT] = useState<RateTable | null>(null)
  const [tab, setTab] = useState<Tab>('taxas')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [denied, setDenied] = useState('')

  const load = useCallback(async () => {
    const r = await api<Payload>('/api/financing/rates')
    if (!r.ok || !r.data) { setDenied(r.error ?? 'Não foi possível carregar.'); return }
    setData(r.data); setT(structuredClone(r.data.table))
  }, [])
  useEffect(() => { const id = setTimeout(() => void load(), 0); return () => clearTimeout(id) }, [load])

  const dirty = useMemo(() => !!t && !!data && JSON.stringify(t) !== JSON.stringify(data.table), [t, data])
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const ro = !data?.canEdit
  const set = (patch: Partial<RateTable>) => setT((cur) => (cur ? { ...cur, ...patch } : cur))

  const save = async (body: { table?: RateTable; restoreOf?: string }) => {
    setSaving(true); setMsg(null)
    const r = await api<{ table: RateTable; version: Version }>('/api/financing/rates', { method: 'PUT', body })
    setSaving(false)
    if (!r.ok || !r.data) { setMsg({ ok: false, text: r.error ?? 'Erro ao salvar.' }); return }
    setMsg({ ok: true, text: body.restoreOf ? 'Versão restaurada. O site e o sistema já usam estas taxas.' : 'Taxas salvas. O site e o sistema já usam estas taxas.' })
    await load()
  }

  if (denied) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600"><Lock size={24} /></div>
        <div><p className="text-lg font-semibold text-gray-800">Configuração restrita</p><p className="mt-1 max-w-md text-sm text-gray-500">{denied}</p></div>
      </div>
    )
  }
  if (!data || !t) return <p className="py-10 text-center text-sm text-gray-500">Carregando taxas…</p>

  return (
    <div className="space-y-4">
      <PageHeader
        title="Taxas e simulação"
        subtitle={data.saved ? <>Última alteração por <b>{data.updatedBy ?? '—'}</b> em {when(data.updatedAt)}</> : 'Usando a tabela padrão do sistema — ajuste e salve a da sua loja.'}
        helpText="Taxas de referência para a simulação no site e no sistema. É só estimativa: quem aprova e define a taxa final é o banco."
        actions={!ro && (
          <div className="flex items-center gap-2">
            {dirty && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">Alterações não salvas</span>}
            <button className={btnSecondary} disabled={!dirty || saving} onClick={() => setT(structuredClone(data.table))}><Undo2 size={15} />Desfazer</button>
            <button className={btnPrimary} disabled={!dirty || saving} onClick={() => save({ table: t })}><Save size={15} />{saving ? 'Salvando…' : 'Salvar'}</button>
          </div>
        )}
      />
      {ro && <Alert tone="info">Você pode consultar as taxas, mas não alterar. Quem libera é a administração em <b>Configurações › F&amp;I › Permissões</b> (“Configurar taxas e simulação”) ou no cadastro do colaborador.</Alert>}
      {msg && <Alert tone={msg.ok ? 'success' : 'danger'}>{msg.text}</Alert>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-1 rounded-xl border border-gray-200 bg-white p-1">
            {TABS.map((x) => (
              <button key={x.id} onClick={() => setTab(x.id)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === x.id ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{x.label}</button>
            ))}
          </div>

          {tab === 'taxas' && <RatesTab t={t} set={set} ro={ro} />}
          {tab === 'politica' && <PolicyTab t={t} set={set} ro={ro} />}
          {tab === 'custos' && <CostsTab t={t} set={set} ro={ro} />}
          {tab === 'site' && <SiteTab t={t} set={set} ro={ro} />}
          {tab === 'historico' && <HistoryTab history={data.history} ro={ro} dirty={dirty} saving={saving} onRestore={(id) => save({ restoreOf: id })} />}
        </div>
        <Simulator t={t} />
      </div>
    </div>
  )
}

function Card({ title, hint, actions, children }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div><h2 className="text-sm font-semibold text-gray-900">{title}</h2>{hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}</div>
        {actions}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

type TabProps = { t: RateTable; set: (p: Partial<RateTable>) => void; ro: boolean }

function RatesTab({ t, set, ro }: TabProps) {
  const rows = [...t.rates].sort((a, b) => a.installments - b.installments)
  const upd = (n: number, patch: Partial<RateTable['rates'][number]>) => set({ rates: t.rates.map((r) => (r.installments === n ? { ...r, ...patch } : r)) })
  const free = [6, 10, 12, 18, 24, 30, 36, 42, 48, 54, 60, 72, 84].filter((n) => !t.rates.some((r) => r.installments === n))
  return (
    <Card title="Taxa base por prazo" hint="Taxa de juros mensal de referência. Os ajustes da política de crédito somam ou subtraem pontos percentuais sobre ela."
      actions={!ro && free.length > 0 && (
        <select className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" value="" onChange={(e) => { const n = Number(e.target.value); if (n) set({ rates: [...t.rates, { installments: n, rate: rows.find((r) => r.installments >= n)?.rate ?? rows[rows.length - 1]?.rate ?? 2.5, active: true }] }) }}>
          <option value="">+ Adicionar prazo</option>{free.map((n) => <option key={n} value={n}>{n}x</option>)}
        </select>
      )}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-gray-500"><th className="pb-2 font-medium">Prazo</th><th className="pb-2 font-medium">Taxa (% a.m.)</th><th className="pb-2 font-medium">Equivalente ao ano</th><th className="pb-2 font-medium">Coeficiente</th><th className="pb-2 font-medium">Ativo</th><th /></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => {
              const i = r.rate / 100
              const coef = i > 0 ? i / (1 - Math.pow(1 + i, -r.installments)) : 1 / r.installments
              return (
                <tr key={r.installments} className={r.active ? '' : 'opacity-50'}>
                  <td className="py-2 font-semibold text-gray-900">{r.installments}x</td>
                  <td className="py-2"><Num className="w-28" value={r.rate} min={0.1} max={15} disabled={ro} suffix="%" onChange={(v) => upd(r.installments, { rate: v ?? 0 })} /></td>
                  <td className="py-2 text-gray-600">{pctFmt(Math.pow(1 + i, 12) - 1)} a.a.</td>
                  <td className="py-2 font-mono text-xs text-gray-600">{coef.toFixed(6)}</td>
                  <td className="py-2"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={r.active} onChange={(e) => upd(r.installments, { active: e.target.checked })} /></td>
                  <td className="py-2 text-right">{!ro && t.rates.length > 1 && <button className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Remover prazo" onClick={() => set({ rates: t.rates.filter((x) => x.installments !== r.installments) })}><Trash2 size={15} /></button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-gray-500">Coeficiente = parcela por R$ 1,00 financiado (Tabela Price). Ex.: R$ 50.000 × coeficiente = parcela sem seguro, tarifas e IOF.</p>
    </Card>
  )
}

function PolicyTab({ t, set, ro }: TabProps) {
  const bands = [...t.ageBands].sort((a, b) => (a.upToYears ?? 999) - (b.upToYears ?? 999))
  const updAge = (idx: number, patch: Partial<RateTable['ageBands'][number]>) => set({ ageBands: bands.map((b, i) => (i === idx ? { ...b, ...patch } : b)) })
  const downs = [...t.downBands].sort((a, b) => a.minPct - b.minPct)
  const updDown = (idx: number, patch: Partial<RateTable['downBands'][number]>) => set({ downBands: downs.map((b, i) => (i === idx ? { ...b, ...patch } : b)) })
  const terms = [...t.rates].sort((a, b) => a.installments - b.installments).map((r) => r.installments)
  return (
    <div className="space-y-4">
      {!ro && (t.ageBands.length === 0 || t.downBands.length === 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/50 px-4 py-3">
          <p className="text-sm text-gray-700"><b>Comece pelo modelo de mercado:</b> carro mais novo e mais entrada pagam menos; carro antigo tem prazo menor. Depois ajuste aos seus bancos.</p>
          <button className={btnSecondary} onClick={() => set({ ageBands: t.ageBands.length ? t.ageBands : MARKET_TEMPLATE.ageBands, downBands: t.downBands.length ? t.downBands : MARKET_TEMPLATE.downBands })}><Sparkles size={15} />Usar modelo</button>
        </div>
      )}

      <Card title="Idade do veículo" hint="Idade = ano atual − ano do modelo. O ajuste soma (ou subtrai) pontos percentuais na taxa; o prazo máximo limita as opções; “fora da política” não simula."
        actions={!ro && t.ageBands.length < 8 && <button className={btnSecondary} onClick={() => set({ ageBands: [...bands.filter((b) => b.upToYears !== null), { upToYears: (Math.max(0, ...bands.map((b) => b.upToYears ?? 0)) + 3), adjust: 0, maxInstallments: null, blocked: false }, ...bands.filter((b) => b.upToYears === null)] })}><Plus size={15} />Faixa</button>}>
        {bands.length === 0 ? <p className="text-sm text-gray-500">Sem ajuste por idade: todos os veículos usam a taxa base.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-gray-500"><th className="pb-2 font-medium">Faixa</th><th className="pb-2 font-medium">Ajuste na taxa</th><th className="pb-2 font-medium">Prazo máximo</th><th className="pb-2 font-medium">Fora da política</th><th /></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {bands.map((b, i) => {
                  const prev = i > 0 ? bands[i - 1].upToYears : null
                  return (
                    <tr key={i} className={b.blocked ? 'bg-red-50/40' : ''}>
                      <td className="py-2">
                        {b.upToYears === null
                          ? <span className="text-gray-700">Acima de {prev ?? 0} anos</span>
                          : <div className="flex items-center gap-2 text-gray-700">{prev != null ? `${prev + 1} a` : 'Até'}<Num className="w-20" step={1} min={0} max={40} value={b.upToYears} disabled={ro} onChange={(v) => updAge(i, { upToYears: Math.max(0, Math.trunc(v ?? 0)) })} />anos</div>}
                      </td>
                      <td className="py-2"><Num className="w-28" value={b.adjust} min={-5} max={5} disabled={ro || b.blocked} suffix="p.p." onChange={(v) => updAge(i, { adjust: v ?? 0 })} /></td>
                      <td className="py-2">
                        <select className={`${smallInputClass} w-32`} disabled={ro || b.blocked} value={b.maxInstallments ?? ''} onChange={(e) => updAge(i, { maxInstallments: e.target.value ? Number(e.target.value) : null })}>
                          <option value="">Sem limite</option>{terms.map((n) => <option key={n} value={n}>{n}x</option>)}
                        </select>
                      </td>
                      <td className="py-2"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={b.blocked} onChange={(e) => updAge(i, { blocked: e.target.checked })} /></td>
                      <td className="py-2 text-right">{!ro && <button className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" onClick={() => set({ ageBands: bands.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!ro && !bands.some((b) => b.upToYears === null) && <button className="mt-2 text-xs font-medium text-brand-700 hover:underline" onClick={() => set({ ageBands: [...bands, { upToYears: null, adjust: 0, maxInstallments: null, blocked: true }] })}>+ Faixa “acima de” (o que passar da última)</button>}
          </div>
        )}
      </Card>

      <Card title="Entrada" hint="Vale a maior faixa que a entrada atingir. Ex.: entrada de 45% usa a faixa “a partir de 40%”."
        actions={!ro && t.downBands.length < 8 && <button className={btnSecondary} onClick={() => set({ downBands: [...downs, { minPct: Math.min(90, (downs[downs.length - 1]?.minPct ?? -10) + 10), adjust: 0 }] })}><Plus size={15} />Faixa</button>}>
        {downs.length === 0 ? <p className="text-sm text-gray-500">Sem ajuste por entrada.</p> : (
          <div className="space-y-2">
            {downs.map((b, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                Entrada a partir de <Num className="w-24" step={1} min={0} max={90} value={b.minPct} disabled={ro} suffix="%" onChange={(v) => updDown(i, { minPct: v ?? 0 })} />
                → ajuste <Num className="w-28" min={-5} max={5} value={b.adjust} disabled={ro} suffix="p.p." onChange={(v) => updDown(i, { adjust: v ?? 0 })} />
                {!ro && <button className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" onClick={() => set({ downBands: downs.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Limites" hint="Fora dos limites a simulação avisa o cliente e a equipe.">
        <div className="grid gap-3 sm:grid-cols-2">
          <div><FieldLabel>Entrada mínima</FieldLabel><Num value={t.minDownPct} step={1} min={0} max={90} suffix="%" disabled={ro} onChange={(v) => set({ minDownPct: v ?? 0 })} /></div>
          <div><FieldLabel>Valor mínimo a financiar</FieldLabel><Num value={t.minFinanced} step={500} min={0} suffix="R$" disabled={ro} onChange={(v) => set({ minFinanced: v ?? 0 })} /></div>
        </div>
      </Card>
    </div>
  )
}

function CostsTab({ t, set, ro }: TabProps) {
  const updFee = (id: string, patch: Partial<RateTable['fees'][number]>) => set({ fees: t.fees.map((f) => (f.id === id ? { ...f, ...patch } : f)) })
  return (
    <div className="space-y-4">
      <Card title="Seguro prestamista" hint="Quita o saldo em caso de morte ou invalidez. É opcional para o cliente: não pode ser imposto (venda casada — STJ, Tema 972).">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-gray-700 sm:col-span-3"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={t.prestamista.enabled} onChange={(e) => set({ prestamista: { ...t.prestamista, enabled: e.target.checked } })} />Incluir na simulação</label>
          <div><FieldLabel>Percentual</FieldLabel><Num value={t.prestamista.pct} min={0} max={15} suffix="%" disabled={ro || !t.prestamista.enabled} onChange={(v) => set({ prestamista: { ...t.prestamista, pct: v ?? 0 } })} /></div>
          <div className="sm:col-span-2"><FieldLabel>Calculado sobre</FieldLabel>
            <select className={inputClass} disabled={ro || !t.prestamista.enabled} value={t.prestamista.base} onChange={(e) => set({ prestamista: { ...t.prestamista, base: e.target.value as 'VEHICLE' | 'FINANCED' } })}>
              <option value="VEHICLE">Valor do veículo</option><option value="FINANCED">Valor financiado (veículo − entrada)</option>
            </select>
          </div>
        </div>
      </Card>

      <Card title="Tarifas" hint="Somadas ao valor financiado. Cobre só o que o banco realmente cobra (STJ, Tema 958: avaliação e registro valem quando o serviço é prestado)."
        actions={!ro && t.fees.length < 10 && <button className={btnSecondary} onClick={() => set({ fees: [...t.fees, { id: `f${Date.now().toString(36)}`, label: 'Nova tarifa', amount: 0, active: true }] })}><Plus size={15} />Tarifa</button>}>
        {t.fees.length === 0 ? <p className="text-sm text-gray-500">Nenhuma tarifa na simulação.</p> : (
          <div className="space-y-2">
            {t.fees.map((f) => (
              <div key={f.id} className={`grid grid-cols-[auto_minmax(0,1fr)_140px_auto] items-center gap-2 ${f.active ? '' : 'opacity-50'}`}>
                <input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={f.active} onChange={(e) => updFee(f.id, { active: e.target.checked })} title="Ativa" />
                <input className={smallInputClass} disabled={ro} maxLength={60} value={f.label} onChange={(e) => updFee(f.id, { label: e.target.value })} />
                <Num value={f.amount} step={10} min={0} suffix="R$" disabled={ro} onChange={(v) => updFee(f.id, { amount: v ?? 0 })} />
                {!ro ? <button className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" onClick={() => set({ fees: t.fees.filter((x) => x.id !== f.id) })}><Trash2 size={15} /></button> : <span />}
              </div>
            ))}
            <p className="pt-1 text-right text-xs text-gray-500">Total ativo: <b>{brl(t.fees.filter((f) => f.active).reduce((s, f) => s + f.amount, 0))}</b></p>
          </div>
        )}
      </Card>

      <Card title="IOF" hint="Pessoa física: 0,38% fixo + 0,0082% ao dia, limitado a 365 dias (Decreto 6.306/2007). Só mude se a legislação mudar.">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-gray-700 sm:col-span-3"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={t.iof.enabled} onChange={(e) => set({ iof: { ...t.iof, enabled: e.target.checked } })} />Incluir IOF financiado</label>
          <div><FieldLabel>Alíquota fixa</FieldLabel><Num value={t.iof.extraPct} step={0.01} min={0} max={3} suffix="%" disabled={ro || !t.iof.enabled} onChange={(v) => set({ iof: { ...t.iof, extraPct: v ?? 0 } })} /></div>
          <div><FieldLabel>Alíquota diária</FieldLabel><Num value={t.iof.dailyPct} step={0.0001} min={0} max={0.1} suffix="%" disabled={ro || !t.iof.enabled} onChange={(v) => set({ iof: { ...t.iof, dailyPct: v ?? 0 } })} /></div>
          <div><FieldLabel>Limite de dias</FieldLabel><Num value={t.iof.maxDays} step={1} min={1} max={365} disabled={ro || !t.iof.enabled} onChange={(v) => set({ iof: { ...t.iof, maxDays: Math.max(1, Math.trunc(v ?? 365)) } })} /></div>
        </div>
        {!ro && JSON.stringify(t.iof) !== JSON.stringify(DEFAULT_RATE_TABLE.iof) && <button className="mt-3 text-xs font-medium text-brand-700 hover:underline" onClick={() => set({ iof: DEFAULT_RATE_TABLE.iof })}>Voltar ao IOF da legislação</button>}
      </Card>
    </div>
  )
}

function SiteTab({ t, set, ro }: TabProps) {
  const s = t.site
  const up = (p: Partial<RateTable['site']>) => set({ site: { ...s, ...p } })
  return (
    <Card title="Simulação no site" hint="O que o cliente vê depois de escolher o carro e a entrada.">
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro} checked={s.enabled} onChange={(e) => up({ enabled: e.target.checked })} />Mostrar a simulação de parcelas ao cliente</label>
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro || !s.enabled} checked={s.showDownTip} onChange={(e) => up({ showDownTip: e.target.checked })} />Sugerir entrada maior para baixar a parcela</label>
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4 rounded border-gray-300" disabled={ro || !s.enabled} checked={s.showSpecialRate} onChange={(e) => up({ showSpecialRate: e.target.checked })} />Avisar que, após aprovado, a loja pode pedir taxa especial ao banco</label>
        <div><FieldLabel helpText="Aparece junto do aviso padrão (“é apenas uma simulação… a taxa varia por banco e CPF”).">Observação extra (opcional)</FieldLabel>
          <textarea className={inputClass} rows={3} maxLength={400} disabled={ro || !s.enabled} value={s.disclaimer} onChange={(e) => up({ disclaimer: e.target.value })} placeholder="Ex.: Condições sujeitas à análise de crédito. Taxas de referência de dezembro/2026." />
        </div>
      </div>
    </Card>
  )
}

function HistoryTab({ history, ro, dirty, saving, onRestore }: { history: Version[]; ro: boolean; dirty: boolean; saving: boolean; onRestore: (id: string) => void }) {
  return (
    <Card title="Histórico de versões" hint="Cada salvamento vira uma versão (últimas 30). Restaurar cria uma nova versão igual à escolhida.">
      {history.length === 0 ? <p className="text-sm text-gray-500">Nenhuma alteração salva ainda.</p> : (
        <ol className="space-y-2">
          {history.map((h, i) => (
            <li key={h.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-medium text-gray-900"><History size={14} className="text-gray-400" />{when(h.at)} · {h.byName ?? '—'}{i === 0 && <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700">atual</span>}</p>
                <p className="mt-0.5 text-xs text-gray-500">{h.summary}</p>
              </div>
              {!ro && i > 0 && <button className={btnSecondary} disabled={saving || dirty} title={dirty ? 'Salve ou desfaça as alterações antes' : undefined} onClick={() => { if (confirm('Restaurar esta versão? As taxas atuais continuam no histórico.')) onRestore(h.id) }}><RotateCcw size={14} />Restaurar</button>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

/** Simulador de teste — mostra na hora o efeito do que está sendo editado (antes de salvar). */
function Simulator({ t }: { t: RateTable }) {
  const [value, setValue] = useState(80000)
  const [down, setDown] = useState(20000)
  const [year, setYear] = useState<number | null>(new Date().getFullYear() - 3)
  const age = vehicleAge(year)
  const terms = availableTerms(t, age)
  const all = [...t.rates].filter((r) => r.active).map((r) => r.installments).sort((a, b) => a - b)
  const [sel, setSel] = useState(48)
  const selTerm = terms.includes(sel) ? sel : terms[terms.length - 1] ?? all[0]
  const d = simulateWith(t, { vehicleValue: value, downPayment: down, installments: selTerm, modelYear: year })
  return (
    <aside className="h-fit space-y-3 rounded-xl border border-gray-200 bg-white p-4 xl:sticky xl:top-20">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900"><Calculator size={16} className="text-brand-600" />Simulador de teste</h2>
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-3 sm:col-span-1 xl:col-span-3"><FieldLabel>Valor do veículo</FieldLabel><Num value={value} step={1000} min={0} suffix="R$" onChange={(v) => setValue(v ?? 0)} /></div>
        <div className="col-span-2 xl:col-span-2"><FieldLabel>Entrada</FieldLabel><Num value={down} step={1000} min={0} suffix="R$" onChange={(v) => setDown(v ?? 0)} /></div>
        <div><FieldLabel>Ano modelo</FieldLabel><Num value={year} step={1} min={1980} max={new Date().getFullYear() + 1} onChange={(v) => setYear(v ? Math.trunc(v) : null)} /></div>
      </div>
      {terms.length === 0 ? (
        <Alert tone="warning">Veículo fora da política de idade — o site mostra “consulte condições” sem parcela.</Alert>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-500"><th className="pb-1 font-medium">Prazo</th><th className="pb-1 font-medium">Taxa</th><th className="pb-1 font-medium">Parcela</th><th className="pb-1 text-right font-medium">CET a.m.</th></tr></thead>
            <tbody>
              {terms.map((n) => {
                const x = simulateWith(t, { vehicleValue: value, downPayment: down, installments: n, modelYear: year })
                return (
                  <tr key={n} onClick={() => setSel(n)} className={`cursor-pointer border-t border-gray-100 ${n === selTerm ? 'bg-brand-50 font-semibold text-brand-800' : 'hover:bg-gray-50'}`}>
                    <td className="py-1.5">{n}x</td><td>{pctFmt(x.rate)}</td><td>{brl(x.installmentValue)}</td><td className="text-right">{pctFmt(x.cetMonthly)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <dl className="space-y-1 rounded-lg bg-gray-50 p-3 text-xs">
            <Row k="Valor liberado (veículo − entrada)" v={brl(d.base)} />
            {d.prestamista > 0 && <Row k={`Seguro prestamista (${t.prestamista.pct}%)`} v={brl(d.prestamista)} />}
            {d.feeItems.map((f) => <Row key={f.label} k={f.label} v={brl(f.amount)} />)}
            {d.iof > 0 && <Row k="IOF estimado" v={brl(d.iof)} />}
            <Row k="Valor financiado" v={brl(d.financed)} strong />
            <Row k="Taxa base → final" v={`${pctFmt(d.baseRate)} → ${pctFmt(d.rate)}`} />
            {(d.ageAdjust !== 0 || d.downAdjust !== 0) && <Row k="Ajustes (idade / entrada)" v={`${(d.ageAdjust * 100).toFixed(2)} / ${(d.downAdjust * 100).toFixed(2)} p.p.`} />}
            <Row k={`Total em ${d.installments}x`} v={brl(d.total)} />
            <Row k="CET" v={`${pctFmt(d.cetMonthly)} a.m. · ${pctFmt(d.cetYearly)} a.a.`} strong />
          </dl>
          {d.issues.length > 0 && <div className="space-y-1">{d.issues.map((s) => <p key={s} className="flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{s}</p>)}</div>}
        </>
      )}
      <p className="text-[11px] leading-relaxed text-gray-400">Estimativa de referência. CET considera o valor liberado ao cliente contra as parcelas (seguro, tarifas e IOF inclusos).</p>
    </aside>
  )
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'border-t border-gray-200 pt-1 font-semibold text-gray-900' : 'text-gray-600'}`}><dt>{k}</dt><dd className="whitespace-nowrap">{v}</dd></div>
}
