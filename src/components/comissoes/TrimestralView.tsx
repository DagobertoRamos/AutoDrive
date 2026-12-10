'use client'

// =============================================================================
// Comissão Trimestral — agregados por ficha faturada (retorno, SPF, seguro,
// DOC, garantia, laudo, troca), somados no trimestre e pagos no dia 30 do mês
// seguinte ao fechamento. Itens automáticos vêm da Ficha Única; o resto é
// marcado aqui.
// =============================================================================

import { Fragment, useEffect, useState } from 'react'
import { CalendarRange, Pencil, Settings2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import ColaboradoresLista from './ColaboradoresLista'

type Item = 'retorno' | 'spf' | 'seguroAuto' | 'doc' | 'garantia' | 'laudo' | 'troca' | 'starglass'
type Itens = { retorno: number | null; spf: number; seguroAuto: number; doc: number; garantia: number; laudo: number; troca: number; starglass: number }
interface Ficha {
  dealId: string; dealNumber: string | null; codigo: string | null; cliente: string | null; veiculo: string | null
  faturadaEm: string | null; nf: string | null
  auto: Itens; manual: (Partial<Itens> & { obs?: string | null; por?: string | null; em?: string | null }) | null; final: Itens
  linhas: Array<{ item: Item; rotulo: string; qtd: number; unitario: number; valor: number }>; total: number
  marcadas?: string[]; promocoes?: Array<{ id: string; nome: string }>
}
interface Valores { retorno: number[]; spf: number; seguroAuto: number; doc: number; garantia: number; laudo: number; troca: number; starglass: number }
interface Dados {
  trimestre: { key: string; label: string; pagamentoEm: string; meses: string[] }
  fichas: Ficha[]; total: number; porItem: Record<string, { qtd: number; valor: number }>
  porMes?: Array<{ mes: string; fichas: number; valor: number }>
  atual: string
  historico: Array<{ key: string; label: string; pagamentoEm: string; fichas: number; total: number; emAndamento: boolean }>
  colaborador: { nome: string; temVendedor: boolean }
  config: { ativo: boolean; diaPagamento: number; valores: Valores }
  podeMarcar: boolean; podeConfigurar: boolean
  promocoesMarcaveis?: Array<{ id: string; nome: string; ativo: boolean; inicio: string | null; fim: string | null }>
  vendedores?: Array<{ id: string; nome: string }>
}

const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const dia = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—')
const COLS: Array<{ k: Item; rotulo: string; manual?: boolean }> = [
  { k: 'retorno', rotulo: 'Retorno' }, { k: 'spf', rotulo: 'SPF' }, { k: 'seguroAuto', rotulo: 'Seguro', manual: true },
  { k: 'doc', rotulo: 'DOC' }, { k: 'garantia', rotulo: 'Garantia' }, { k: 'laudo', rotulo: 'Laudo', manual: true }, { k: 'troca', rotulo: 'Troca' }, { k: 'starglass', rotulo: 'Starglass', manual: true },
]
const ROTULO_VALOR: Record<Exclude<Item, 'retorno'>, string> = { spf: 'SPF (prestamista)', seguroAuto: 'Seguro do carro', doc: 'DOC (despachante)', garantia: 'Garantia estendida', laudo: 'Laudo de entrada', troca: 'Carro na troca (trade-in)', starglass: 'Starglass' }

export default function TrimestralView({ earnerFixo }: { earnerFixo?: string }) {
  const [tri, setTri] = useState('')
  const [earner, setEarner] = useState(earnerFixo ?? '')
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [versao, setVersao] = useState(0)
  const [editando, setEditando] = useState<string | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [promos, setPromos] = useState<string[]>([])
  const [config, setConfig] = useState<Valores | null>(null)
  const [salvando, setSalvando] = useState(false)

  const alvo = earner
  const colaboradores = dados?.vendedores ?? []
  // Gestão sem cadastro de vendedor: nada de abrir o trimestral de outra pessoa
  // como se fosse o dela — escolhe o vendedor primeiro.
  const semAlvo = !!dados && !dados.colaborador.temVendedor && !earner && colaboradores.length > 0

  useEffect(() => {
    let vivo = true
    const q = new URLSearchParams()
    if (tri) q.set('tri', tri)
    if (alvo) q.set('earner', alvo)
    fetch(`/api/commissions/trimestral?${q}`, { credentials: 'include' }).then((r) => r.json()).then((j) => {
      if (!vivo) return
      if (j.success) {
        setDados(j.data); setErro(null)
      } else { setErro(j.error ?? 'Não foi possível carregar o trimestral.') }
    }).catch(() => { if (vivo) setErro('Não foi possível carregar o trimestral.') }).finally(() => { if (vivo) setLoading(false) })
    return () => { vivo = false }
  }, [tri, alvo, versao])

  const recarregar = () => { setLoading(true); setVersao((v) => v + 1) }

  function abrir(f: Ficha) {
    const m = f.manual ?? {}
    const v: Record<string, string> = { obs: m.obs ?? '' }
    for (const c of COLS) v[c.k] = c.k in m ? (m[c.k] == null ? '0' : String(m[c.k])) : 'auto'
    setForm(v); setPromos(f.marcadas ?? []); setEditando(f.dealId)
  }

  async function salvarFicha(dealId: string) {
    setSalvando(true)
    try {
      const manual: Record<string, unknown> = { obs: form.obs }
      for (const c of COLS) {
        const v = form[c.k]
        manual[c.k] = v === 'auto' ? 'auto' : c.k === 'retorno' ? (v === '0' ? null : Number(v)) : Number(v)
      }
      const r = await fetch('/api/commissions/trimestral', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ earner: alvo || undefined, dealId, manual }) })
      const j = await r.json()
      if (!j.success) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      const antes = dados?.fichas.find((x) => x.dealId === dealId)?.marcadas ?? []
      if ([...antes].sort().join() !== [...promos].sort().join()) {
        const rp = await fetch('/api/commissions/trimestral', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ earner: alvo || undefined, dealId, promos }) })
        const jp = await rp.json()
        if (!jp.success) { setErro(jp.error ?? 'Não foi possível marcar a promoção.'); return }
      }
      setEditando(null); recarregar()
    } finally { setSalvando(false) }
  }

  async function salvarConfig() {
    if (!config) return
    setSalvando(true)
    try {
      const r = await fetch('/api/commissions/trimestral', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { valores: config } }) })
      const j = await r.json()
      if (!j.success) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      setConfig(null); recarregar()
    } finally { setSalvando(false) }
  }

  const celula = (f: Ficha, k: Item) => {
    const v = f.final[k]
    const manual = !!f.manual && k in f.manual
    const txt = k === 'retorno' ? (v ? `R${v}` : '—') : v ? String(v) : '—'
    return (
      <span className={cn('inline-flex items-center gap-1', v ? 'font-medium text-gray-800' : 'text-gray-300')} title={manual ? `Marcado à mão (automático: ${k === 'retorno' ? (f.auto.retorno ? `R${f.auto.retorno}` : 'sem') : f.auto[k]})` : 'Automático da Ficha Única'}>
        {txt}{manual && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
      </span>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {earnerFixo ? <h2 className="text-base font-semibold text-gray-900">Comissão Trimestral</h2> : <h1 className="text-xl font-bold text-gray-900">Comissão Trimestral</h1>}
          <p className="mt-0.5 text-sm text-gray-500">Agregados das fichas faturadas no trimestre, pagos no dia {dados?.config.diaPagamento ?? 30} do mês seguinte ao fechamento.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!earnerFixo && colaboradores.length > 0 && (
            <select value={earner} onChange={(e) => { setLoading(true); setEarner(e.target.value) }} className="input w-auto">
              <option value="">{dados?.colaborador.temVendedor ? `${dados.colaborador.nome} (eu)` : 'Escolha o vendedor'}</option>
              {colaboradores.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          )}
          {dados?.podeConfigurar && (
            <button onClick={() => setConfig(config ? null : { ...dados.config.valores, retorno: [...dados.config.valores.retorno] })} className="btn-secondary text-xs">
              <Settings2 size={13} /> Tabela de valores
            </button>
          )}
        </div>
      </div>

      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}

      {config && (
        <div className="rounded-xl border border-brand-100 bg-brand-50/40 p-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-800">Tabela de valores do trimestral</p>
            <button onClick={() => setConfig(null)} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {config.retorno.map((v, i) => (
              <label key={i} className="text-xs text-gray-600">Retorno R{i + 1}
                <input className="input mt-1" type="number" min={0} step="0.01" value={v} onChange={(e) => { const r = [...config.retorno]; r[i] = Number(e.target.value); setConfig({ ...config, retorno: r }) }} />
              </label>
            ))}
            {(Object.keys(ROTULO_VALOR) as Array<keyof typeof ROTULO_VALOR>).map((k) => (
              <label key={k} className="text-xs text-gray-600">{ROTULO_VALOR[k]}
                <input className="input mt-1" type="number" min={0} step="0.01" value={config[k]} onChange={(e) => setConfig({ ...config, [k]: Number(e.target.value) })} />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-500">Vale para todos os trimestres, inclusive os já fechados (o cálculo é sempre refeito com a tabela atual).</p>
          <div className="mt-3 flex justify-end"><button onClick={salvarConfig} disabled={salvando} className="btn-primary text-xs">{salvando ? 'Salvando...' : 'Salvar tabela'}</button></div>
        </div>
      )}

      {semAlvo && <ColaboradoresLista aba="trimestral" titulo="Escolha o colaborador para ver o trimestral" />}

      {/* Trimestres */}
      {!semAlvo && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(dados?.historico ?? []).map((h) => (
          <button
            key={h.key}
            onClick={() => { setLoading(true); setTri(h.key) }}
            className={cn('rounded-xl border p-4 text-left transition', (tri || dados?.atual) === h.key ? 'border-brand-400 bg-brand-50 ring-1 ring-brand-300' : 'border-gray-200 bg-white hover:border-brand-200')}
          >
            <p className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-gray-500">
              <CalendarRange size={12} /> {h.label}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{loading && !dados ? '—' : fmt(h.total)}</p>
            <p className="mt-0.5 text-xs text-gray-500">
              {h.fichas} ficha(s) · {h.emAndamento ? 'em andamento — ' : ''}pago em {dia(h.pagamentoEm)}
            </p>
          </button>
        ))}
      </div>}

      {dados && !semAlvo && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{dados.trimestre.label}{dados.colaborador.nome ? ` · ${dados.colaborador.nome}` : ''}</p>
              <p className="text-xs text-gray-500">Pagamento em {dia(dados.trimestre.pagamentoEm)}{dados.trimestre.key === dados.atual ? ' · acumulado até agora' : ''}</p>
            </div>
            <p className="text-2xl font-bold tabular-nums text-brand-700">{fmt(dados.total)}</p>
          </div>
          {(dados.porMes ?? []).length > 0 && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {(dados.porMes ?? []).map((m) => (
                <div key={m.mes} className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
                  <p className="text-xs capitalize text-gray-500">{MESES[Number(m.mes.slice(5, 7)) - 1]}</p>
                  <p className="text-sm font-semibold tabular-nums text-gray-900">{fmt(m.valor)}</p>
                  <p className="text-[11px] text-gray-400">{m.fichas} ficha(s)</p>
                </div>
              ))}
            </div>
          )}
          {Object.keys(dados.porItem).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {Object.entries(dados.porItem).map(([k, v]) => (
                <span key={k} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">
                  {k === 'retorno' ? 'Retorno' : ROTULO_VALOR[k as keyof typeof ROTULO_VALOR] ?? k}: {v.qtd} · <b>{fmt(v.valor)}</b>
                </span>
              ))}
            </div>
          )}
          {!dados.colaborador.temVendedor && <p className="mt-3 text-xs text-amber-700">Este usuário não tem cadastro de vendedor; escolha um colaborador.</p>}
        </div>
      )}

      {/* Fichas */}
      {!semAlvo && <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                {['Ficha', 'Faturada', ...COLS.map((c) => c.rotulo), 'Total', ''].map((h, i) => (
                  <th key={i} className="whitespace-nowrap px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && !dados ? (
                <tr><td colSpan={COLS.length + 4} className="px-4 py-6"><div className="h-4 animate-pulse rounded bg-gray-200" /></td></tr>
              ) : !dados?.fichas.length ? (
                <tr><td colSpan={COLS.length + 4} className="py-12 text-center text-sm text-gray-400">Nenhuma ficha faturada neste trimestre.</td></tr>
              ) : dados.fichas.map((f) => (
                <Fragment key={f.dealId}>
                  <tr className="align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-gray-900">{f.codigo ?? f.dealNumber}</p>
                      <p className="max-w-[220px] truncate text-xs text-gray-500" title={`${f.cliente ?? ''} · ${f.veiculo ?? ''}`}>{f.cliente ?? '—'}{f.veiculo ? ` · ${f.veiculo}` : ''}</p>
                      {(f.promocoes ?? []).map((p) => (
                        <span key={p.id} className="mr-1 mt-1 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Promoção: {p.nome}</span>
                      ))}
                      {(f.marcadas ?? []).filter((id) => !(f.promocoes ?? []).some((p) => p.id === id)).map((id) => (
                        <span key={id} className="mr-1 mt-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500" title="Marcada, mas a promoção está desligada ou fora do período">
                          {dados.promocoesMarcaveis?.find((p) => p.id === id)?.nome ?? id} (sem efeito agora)
                        </span>
                      ))}
                      {f.manual?.obs && <p className="mt-0.5 max-w-[220px] truncate text-xs italic text-gray-400" title={f.manual.obs}>{f.manual.obs}</p>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-gray-600">{dia(f.faturadaEm)}<br /><span className="text-gray-400">NF {f.nf}</span></td>
                    {COLS.map((c) => <td key={c.k} className="px-3 py-2.5 text-center tabular-nums">{celula(f, c.k)}</td>)}
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold tabular-nums text-brand-700">{fmt(f.total)}</td>
                    <td className="px-3 py-2.5">
                      {dados.podeMarcar && editando !== f.dealId && (
                        <button onClick={() => abrir(f)} className="text-gray-400 hover:text-brand-600" title="Marcar itens desta ficha"><Pencil size={14} /></button>
                      )}
                    </td>
                  </tr>
                  {editando === f.dealId && (
                    <tr className="bg-brand-50/40">
                      <td colSpan={COLS.length + 4} className="px-3 py-3">
                        <div className="flex flex-wrap items-end gap-3">
                          <label className="text-xs text-gray-600">Retorno
                            <select className="input mt-1 w-auto" value={form.retorno} onChange={(e) => setForm({ ...form, retorno: e.target.value })}>
                              <option value="auto">Automático ({f.auto.retorno ? `R${f.auto.retorno}` : 'sem'})</option>
                              <option value="0">Sem retorno</option>
                              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>R{n}</option>)}
                            </select>
                          </label>
                          {COLS.filter((c) => c.k !== 'retorno').map((c) => (
                            <label key={c.k} className="text-xs text-gray-600">{c.rotulo}
                              <select className="input mt-1 w-auto" value={form[c.k]} onChange={(e) => setForm({ ...form, [c.k]: e.target.value })}>
                                <option value="auto">{c.manual ? 'Não (padrão)' : `Automático (${f.auto[c.k]})`}</option>
                                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? 'Não' : n === 1 ? 'Sim (1)' : String(n)}</option>)}
                              </select>
                            </label>
                          ))}
                          {(dados.promocoesMarcaveis ?? []).length > 0 && (
                            <div className="text-xs text-gray-600">Promoções
                              <div className="mt-1 flex flex-wrap gap-2">
                                {(dados.promocoesMarcaveis ?? []).map((p) => (
                                  <label key={p.id} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1.5" title={p.ativo ? `Vale de ${dia(p.inicio)} a ${dia(p.fim)}` : 'Promoção desligada'}>
                                    <input type="checkbox" checked={promos.includes(p.id)} onChange={(e) => setPromos(e.target.checked ? [...promos, p.id] : promos.filter((x) => x !== p.id))} />
                                    {p.nome}{!p.ativo && <span className="text-gray-400"> (desligada)</span>}
                                  </label>
                                ))}
                              </div>
                            </div>
                          )}
                          <label className="min-w-[200px] flex-1 text-xs text-gray-600">Observação
                            <input className="input mt-1" value={form.obs} onChange={(e) => setForm({ ...form, obs: e.target.value })} placeholder="ex.: seguro fechado com a corretora X" />
                          </label>
                          <div className="flex gap-2">
                            <button onClick={() => setEditando(null)} className="btn-secondary text-xs">Cancelar</button>
                            <button onClick={() => salvarFicha(f.dealId)} disabled={salvando} className="btn-primary text-xs">{salvando ? 'Salvando...' : 'Salvar'}</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t px-4 py-2 text-xs text-gray-400">
          Automático da Ficha Única: troca, DOC, garantia, SPF e retorno (quando a ficha traz a taxa). Seguro do carro, laudo de entrada e Starglass: marque no lápis. <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> = marcado à mão.</span>
        </p>
      </div>}
    </div>
  )
}
