'use client'

// =============================================================================
// ExtratoBancario — extrato do colaborador como extrato de banco: data, hora,
// descrição, valor (+/−) e saldo. Fichas ainda não faturadas aparecem à parte
// como PROVISÃO (não entram no saldo até a NF do veículo ser autorizada).
// GET /api/commissions/colaborador/extrato?earner=…
// =============================================================================

import { Fragment, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Hourglass, Pencil } from 'lucide-react'
import { cn } from '@/lib/utils'
import { extratoDoMes, mesDoLancamento } from '@/lib/commission/extrato-filtro'

type Tipo = 'COMISSAO' | 'AGREGADOS' | 'ESTORNO' | 'PAGAMENTO'
interface Lanc { id: string; em: string; tipo: Tipo; descricao: string; detalhe: string | null; valor: number; saldo: number; period: string | null; status: string | null; pagamentoEm?: string | null }
interface Abertura {
  cliente: string | null; modelo: string | null; placa: string | null; cupom: string | null
  comissoes: { base: number; pct: number | null; valor: number; regra: string | null }[]
  agregados: { rotulo: string; qtd: number; unitario: number; valor: number; manual: boolean }[]
  promocoes: string[]; trimestralEm: string | null
}
interface Prov { abertura?: Abertura; marcadas?: string[]; dealId: string; codigo: string | null; em: string | null; situacao: string | null; descricao: string; detalhe: string | null; comissao: number; agregados: number; total: number }
interface Dados {
  lancamentos: Lanc[]
  totais: { comissoes: number; agregados: number; estornos: number; pagamentos: number; saldo: number }
  provisao: { itens: Prov[]; total: number; comissao: number; agregados: number }
  promocoesMarcaveis?: Promo[]
  podeMarcar?: boolean
}
interface Promo { id: string; nome: string; ativo: boolean }

const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
// datas e horas sempre no horário de Brasília
const sp = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString()
const dataBR = (iso: string) => sp(iso).slice(0, 10).split('-').reverse().join('/')
const horaBR = (iso: string) => sp(iso).slice(11, 16)
const mesTxt = (p: string) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}` }
const diaTxt = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—')

const TIPO: Record<Tipo, { rotulo: string; cor: string }> = {
  COMISSAO: { rotulo: 'Comissão', cor: 'bg-green-100 text-green-700' },
  AGREGADOS: { rotulo: 'Trimestral', cor: 'bg-blue-100 text-blue-700' },
  ESTORNO: { rotulo: 'Estorno', cor: 'bg-red-100 text-red-700' },
  PAGAMENTO: { rotulo: 'Pagamento', cor: 'bg-gray-200 text-gray-700' },
}

/** Marcar a ficha numa promoção (ex.: Super TP) quando o cupom não entrou automático. */
function EditarPromocoes({ i, promos, earner, onSalvo }: { i: Prov; promos: Promo[]; earner?: string; onSalvo: () => void }) {
  const [editando, setEditando] = useState(false)
  const [sel, setSel] = useState<string[]>(i.marcadas ?? [])
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  if (promos.length === 0) return null
  const salvar = async () => {
    setSalvando(true); setErro(null)
    try {
      const r = await fetch('/api/commissions/trimestral', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ earner: earner ?? null, dealId: i.dealId, promos: sel }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      setEditando(false); onSalvo()
    } catch { setErro('Não foi possível salvar.') } finally { setSalvando(false) }
  }
  if (!editando) {
    return (
      <button type="button" onClick={() => { setSel(i.marcadas ?? []); setEditando(true) }} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">
        <Pencil size={12} /> Editar promoções{(i.marcadas ?? []).length > 0 && <span className="text-gray-500">({(i.marcadas ?? []).map((id) => promos.find((p) => p.id === id)?.nome ?? id).join(', ')} marcada à mão)</span>}
      </button>
    )
  }
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-xs font-semibold text-gray-600">Promoções desta ficha</p>
      <p className="text-[11px] text-gray-500">Marque quando a venda é da promoção mas o cupom não entrou automático.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {promos.map((p) => (
          <label key={p.id} className="flex items-center gap-1.5 rounded border border-gray-200 px-2 py-1.5 text-sm" title={p.ativo ? '' : 'Promoção desligada em Comissões → Configurar'}>
            <input type="checkbox" checked={sel.includes(p.id)} onChange={(e) => setSel(e.target.checked ? [...sel, p.id] : sel.filter((x) => x !== p.id))} />
            {p.nome}{!p.ativo && <span className="text-[10px] text-gray-400">(desligada)</span>}
          </label>
        ))}
      </div>
      {erro && <p className="mt-2 text-xs text-red-600">{erro}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => setEditando(false)} disabled={salvando} className="btn-secondary text-xs">Cancelar</button>
        <button type="button" onClick={salvar} disabled={salvando} className="btn-primary text-xs">{salvando ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </div>
  )
}

/** Conta da ficha provisionada, linha a linha. */
function ProvisaoAberta({ i, editar }: { i: Prov; editar?: React.ReactNode }) {
  const a = i.abertura
  if (!a) return editar ? <>{editar}</> : null
  const dados = [['Cliente', a.cliente], ['Veículo', [a.modelo, a.placa].filter(Boolean).join(' · ') || null], ['Cupom', a.cupom], ['Promoção', a.promocoes.join(', ') || null]] as const
  const linha = (k: string, nome: string, conta: string, valor: number) => (
    <div key={k} className="flex items-baseline justify-between gap-3 py-1.5">
      <p className="min-w-0 text-gray-800">{nome}<span className="block text-xs text-gray-500">{conta}</span></p>
      <p className="whitespace-nowrap tabular-nums text-gray-900">{fmt(valor)}</p>
    </div>
  )
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        {dados.filter(([, v]) => v).map(([r, v]) => <p key={r} className="text-xs text-gray-500">{r}: <span className="font-medium text-gray-800">{v}</span></p>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold text-gray-600">Comissão da venda</p>
          <div className="divide-y divide-gray-100">
            {a.comissoes.length === 0 && <p className="py-1.5 text-xs text-gray-500">Nenhuma regra de comissão vale para esta ficha.</p>}
            {a.comissoes.map((c, k) => linha(`c${k}`, c.pct != null ? `${c.pct.toLocaleString('pt-BR')}% do valor do carro` : c.regra ?? 'Comissão', c.pct != null ? `${fmt(c.base)} × ${c.pct.toLocaleString('pt-BR')}%` : 'valor fixo', c.valor))}
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-gray-600">Agregados{a.trimestralEm && <span className="font-normal text-gray-500"> · se faturar hoje, pagos no trimestral em {diaTxt(a.trimestralEm)}</span>}</p>
          <div className="divide-y divide-gray-100">
            {a.agregados.length === 0 && <p className="py-1.5 text-xs text-gray-500">Nenhum agregado nesta ficha.</p>}
            {a.agregados.map((g) => linha(g.rotulo, g.rotulo, `${g.qtd} × ${fmt(g.unitario)} · ${g.manual ? 'marcado à mão' : 'lido da Ficha Única'}`, g.valor))}
          </div>
        </div>
      </div>
      {editar}
      <p className="border-t border-amber-200 pt-2 text-right text-gray-700">{fmt(i.comissao)} + {fmt(i.agregados)} = <b className="tabular-nums text-amber-800">{fmt(i.total)}</b> <span className="text-xs text-gray-500">(antes de DSR e impostos)</span></p>
    </div>
  )
}

export default function ExtratoBancario({ earner }: { earner?: string }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [mes, setMes] = useState('')
  const [tipo, setTipo] = useState<'' | Tipo>('')
  const [aberta, setAberta] = useState<string | null>(null)
  const [versao, setVersao] = useState(0)

  useEffect(() => {
    let vivo = true
    fetch(`/api/commissions/colaborador/extrato${earner ? `?earner=${encodeURIComponent(earner)}` : ''}`, { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => { if (vivo) { if (j.success) setDados(j.data); else setErro(j.error ?? 'Não foi possível montar o extrato.') } })
      .catch(() => { if (vivo) setErro('Não foi possível montar o extrato.') })
    return () => { vivo = false }
  }, [earner, versao])

  const meses = useMemo(() => [...new Set((dados?.lancamentos ?? []).map((l) => mesDoLancamento(l.em)))], [dados])
  const recorte = useMemo(() => (dados ? extratoDoMes(dados.lancamentos, mes) : null), [dados, mes])
  const visiveis = (recorte?.lancamentos ?? []).filter((l) => !tipo || l.tipo === tipo)
  const noFiltro = { entradas: visiveis.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0), saidas: visiveis.filter((l) => l.valor < 0).reduce((s, l) => s + l.valor, 0) }
  const t = recorte?.totais
  const p = dados?.provisao

  if (erro) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>
  return (
    <div className="space-y-5">
      {/* Filtro: vale para os cartões e para a lista */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <select value={mes} onChange={(e) => setMes(e.target.value)} className="input w-auto">
            <option value="">Todo o período</option>
            {meses.map((m) => <option key={m} value={m}>{mesTxt(m)}</option>)}
          </select>
          <select value={tipo} onChange={(e) => setTipo(e.target.value as '' | Tipo)} className="input w-auto">
            <option value="">Todos os lançamentos</option>
            {(Object.keys(TIPO) as Tipo[]).map((k) => <option key={k} value={k}>{TIPO[k].rotulo}</option>)}
          </select>
        </div>
        {(mes || tipo) && <p className="text-xs text-gray-500">No filtro: <span className="text-green-700">+{fmt(noFiltro.entradas)}</span> · <span className="text-red-600">{fmt(noFiltro.saidas)}</span></p>}
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { rotulo: mes ? `Saldo de ${mesTxt(mes)}` : 'Saldo', valor: t?.saldo, cls: 'border-brand-200 text-brand-700' },
          { rotulo: 'Comissões', valor: t?.comissoes, cls: 'border-gray-200 text-gray-900' },
          { rotulo: 'Agregados (trimestral)', valor: t?.agregados, cls: 'border-gray-200 text-gray-900' },
          { rotulo: 'Pagos / estornos', valor: t ? t.pagamentos + t.estornos : undefined, cls: 'border-gray-200 text-gray-900' },
          { rotulo: mes ? 'Provisão (todas, hoje)' : 'Provisão (não faturadas)', valor: p?.total, cls: 'border-amber-200 bg-amber-50/60 text-amber-800' },
        ].map((c) => (
          <div key={c.rotulo} className={cn('rounded-xl border bg-white p-3 shadow-card', c.cls)}>
            <p className="text-[11px] uppercase tracking-wide opacity-70">{c.rotulo}</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">{c.valor == null ? '—' : fmt(c.valor)}</p>
          </div>
        ))}
      </div>

      {/* Provisão */}
      {p && p.itens.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-amber-200 bg-white shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/60 px-4 py-2.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-800"><Hourglass size={14} /> Provisão — fichas ainda não faturadas</p>
            <p className="text-xs text-amber-700">Entram no extrato quando a NF do veículo for autorizada · {fmt(p.comissao)} comissão + {fmt(p.agregados)} agregados</p>
          </div>
          <table className="min-w-full divide-y divide-gray-100 text-sm">
            <thead className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr><th className="hidden px-4 py-2 text-left sm:table-cell">Emissão</th><th className="px-4 py-2 text-left">Descrição</th><th className="hidden px-4 py-2 text-right sm:table-cell">Comissão</th><th className="hidden px-4 py-2 text-right sm:table-cell">Agregados</th><th className="px-4 py-2 text-right">Previsto</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {p.itens.map((i) => (
                <Fragment key={i.dealId}>
                <tr onClick={() => setAberta(aberta === i.dealId ? null : i.dealId)} className="cursor-pointer hover:bg-amber-50/50">
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-gray-600 sm:table-cell">{i.em ? dataBR(i.em) : '—'}</td>
                  <td className="px-4 py-2.5">
                    <button type="button" aria-expanded={aberta === i.dealId} onClick={(e) => { e.stopPropagation(); setAberta(aberta === i.dealId ? null : i.dealId) }} className="text-left font-medium text-gray-900"><ChevronRight size={14} className={cn('mr-1 inline transition-transform', aberta === i.dealId && 'rotate-90')} />{i.descricao}{i.situacao && <span className="ml-1.5 text-xs font-normal text-gray-500">({i.situacao})</span>}</button>
                    {i.em && <p className="text-xs text-gray-500 sm:hidden">emitida em {dataBR(i.em)}</p>}
                    {i.detalhe && aberta !== i.dealId && <p className="text-xs text-gray-500">{i.detalhe}</p>}
                  </td>
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-700 sm:table-cell">{fmt(i.comissao)}</td>
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-700 sm:table-cell">{fmt(i.agregados)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums text-amber-700">{fmt(i.total)}</td>
                </tr>
                {aberta === i.dealId && <tr><td colSpan={5} className="bg-amber-50/30 px-4 py-3"><ProvisaoAberta i={i} editar={dados?.podeMarcar ? <EditarPromocoes key={(i.marcadas ?? []).join(',')} i={i} promos={dados.promocoesMarcaveis ?? []} earner={earner} onSalvo={() => setVersao((v) => v + 1)} /> : undefined} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Extrato */}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3 text-left">Data</th>
                <th className="px-2 py-3 text-left">Hora</th>
                <th className="px-4 py-3 text-left">Descrição</th>
                <th className="px-4 py-3 text-right">Valor</th>
                <th className="px-4 py-3 text-right">{mes ? 'Saldo do mês' : 'Saldo'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {!dados ? (
                Array.from({ length: 5 }).map((_, i) => <tr key={i}>{Array.from({ length: 5 }).map((__, j) => <td key={j} className="px-4 py-3"><div className="h-4 animate-pulse rounded bg-gray-200" /></td>)}</tr>)
              ) : visiveis.length === 0 ? (
                <tr><td colSpan={5} className="py-12 text-center text-sm text-gray-400">Nenhum lançamento{mes || tipo ? ' neste filtro' : ''}.</td></tr>
              ) : visiveis.map((l, i) => {
                const novoDia = i === 0 || dataBR(visiveis[i - 1].em) !== dataBR(l.em)
                return (
                  <tr key={l.id} className={cn(novoDia && i > 0 && 'border-t-2 border-gray-100')}>
                    <td className="whitespace-nowrap px-4 py-2.5 align-top tabular-nums text-gray-700">{novoDia ? dataBR(l.em) : ''}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 align-top tabular-nums text-gray-500">{horaBR(l.em)}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-gray-900">
                        <span className={cn('mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase', TIPO[l.tipo].cor)}>{TIPO[l.tipo].rotulo}</span>
                        {l.descricao}
                      </p>
                      {l.detalhe && <p className="mt-0.5 text-xs text-gray-500">{l.detalhe}</p>}
                      {l.tipo === 'AGREGADOS' && l.pagamentoEm && <p className="text-[11px] text-blue-600">pago no trimestral em {diaTxt(l.pagamentoEm)}</p>}
                      {l.tipo === 'COMISSAO' && l.period && <p className="text-[11px] text-gray-400">mês trabalhado {mesTxt(l.period)}{l.status === 'PAGO' ? ' · paga' : ''}</p>}
                    </td>
                    <td className={cn('whitespace-nowrap px-4 py-2.5 text-right align-top font-semibold tabular-nums', l.valor >= 0 ? 'text-green-700' : 'text-red-600')}>
                      {l.valor >= 0 ? '+' : '−'}{fmt(Math.abs(l.valor))}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right align-top tabular-nums text-gray-600">{fmt(l.saldo)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-400">Comissão entra na data e hora do faturamento da ficha (NF do veículo autorizada). Saldo = comissões + agregados − estornos − pagamentos; com um mês escolhido, conta só o que entrou e saiu nele. Salário fixo, DSR e impostos ficam na prévia do pagamento.</p>
    </div>
  )
}
