'use client'

// =============================================================================
// Configurar comissões — tudo num lugar só (gestão):
//   • % da comissão por venda (regras de VENDA, ex.: Unidas 0,8%)
//   • Trimestral (liga/desliga, dia do pagamento, valor de cada item)
//   • Prévia do pagamento (DSR, dia, feriados locais; salário, dependentes e
//     VA/VR por colaborador)
//   • Promoções (liga/desliga, início/término, alcance, % e valores por item)
// =============================================================================

import { useEffect, useState } from 'react'
import { BadgePercent, CalendarRange, Plus, Receipt, Settings2, Trash2, Wallet } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DsrBase } from '@/lib/commission/folha-previa'

type Alcance = 'TODAS' | 'MARCADAS' | 'PLACAS' | 'CUPOM'
type ItemK = 'spf' | 'seguroAuto' | 'doc' | 'garantia' | 'laudo' | 'troca' | 'starglass'
interface Valores { retorno: number[]; spf: number; seguroAuto: number; doc: number; garantia: number; laudo: number; troca: number; starglass: number }
interface Promo {
  id: string; nome: string; ativo: boolean; inicio: string | null; fim: string | null; alcance: Alcance; placas: string[]; cupons: string[]
  comissaoPct: number | null; itens: { retorno: Array<number | null> } & Record<ItemK, number | null>; obs: string | null
}
interface Dados {
  regras: Array<{ id: string; nome: string; ativo: boolean; prioridade: number; tipo: string; percentual: number | null; fixo: number | null; para: string }>
  trimestral: { ativo: boolean; diaPagamento: number; valores: Valores }
  folha: { dsrAtivo: boolean; dsrBase: DsrBase; diaPagamento: number; feriadosExtras: string[] }
  colaboradores: Array<{ userId: string; nome: string; salarioFixo: number; dependentes: number; vaVrDia: number }>
  promocoes: Promo[]
}

const ITENS: Array<{ k: ItemK; rotulo: string }> = [
  { k: 'spf', rotulo: 'SPF (prestamista)' }, { k: 'seguroAuto', rotulo: 'Seguro do carro' }, { k: 'doc', rotulo: 'DOC (despachante)' },
  { k: 'garantia', rotulo: 'Garantia estendida' }, { k: 'laudo', rotulo: 'Laudo de entrada' }, { k: 'troca', rotulo: 'Trade-in (troca)' }, { k: 'starglass', rotulo: 'Starglass' },
]
const ALCANCE_TXT: Record<Alcance, string> = { TODAS: 'Todas as fichas faturadas', MARCADAS: 'Só fichas marcadas (ex.: carro TP)', PLACAS: 'Só as placas da lista', CUPOM: 'Fichas com o cupom (ex.: SUPERTP)' }

/** "1.234,56" / "0,8" / 12 → número; vazio → null. */
const lerNum = (v: string | number | null | undefined): number | null => {
  if (v == null || String(v).trim() === '') return null
  const s = String(v).trim()
  const x = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
  return Number.isFinite(x) ? x : null
}
const txt = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))

function Secao({ icon: Icon, titulo, sub, children }: { icon: typeof Wallet; titulo: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
      <div className="mb-3 flex items-start gap-2">
        <Icon size={18} className="mt-0.5 text-brand-600" />
        <div><h2 className="text-sm font-semibold text-gray-900">{titulo}</h2><p className="text-xs text-gray-500">{sub}</p></div>
      </div>
      {children}
    </section>
  )
}

function Num({ label, value, onChange, w = 'w-24', suf }: { label: string; value: string; onChange: (v: string) => void; w?: string; suf?: string }) {
  return (
    <label className="text-xs text-gray-600">{label}
      <div className="mt-1 flex items-center gap-1">
        <input className={cn('input', w)} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
        {suf && <span className="text-xs text-gray-400">{suf}</span>}
      </div>
    </label>
  )
}

function Liga({ on, onChange, rotulo }: { on: boolean; onChange: (v: boolean) => void; rotulo: [string, string] }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold', on ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500')}>
      <span className={cn('relative h-4 w-7 rounded-full transition', on ? 'bg-emerald-500' : 'bg-gray-300')}>
        <span className={cn('absolute top-0.5 h-3 w-3 rounded-full bg-white transition', on ? 'left-3.5' : 'left-0.5')} />
      </span>
      {on ? rotulo[0] : rotulo[1]}
    </button>
  )
}

export default function ConfiguracaoComissoesPage() {
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [salvando, setSalvando] = useState<string | null>(null)

  // formulários locais (texto, para aceitar vírgula)
  const [pcts, setPcts] = useState<Record<string, string>>({})
  const [tri, setTri] = useState<{ ativo: boolean; dia: string; retorno: string[] } & Record<ItemK, string> | null>(null)
  const [folha, setFolha] = useState<{ dsrAtivo: boolean; dsrBase: DsrBase; dia: string; feriados: string } | null>(null)
  const [colabs, setColabs] = useState<Record<string, { salario: string; dep: string; vaVr: string }>>({})
  const [promos, setPromos] = useState<Promo[]>([])

  function preencher(d: Dados) {
    setDados(d)
    setPcts(Object.fromEntries(d.regras.map((r) => [r.id, txt(r.percentual)])))
    const v = d.trimestral.valores
    setTri({ ativo: d.trimestral.ativo, dia: String(d.trimestral.diaPagamento), retorno: v.retorno.map((x) => txt(x)), spf: txt(v.spf), seguroAuto: txt(v.seguroAuto), doc: txt(v.doc), garantia: txt(v.garantia), laudo: txt(v.laudo), troca: txt(v.troca), starglass: txt(v.starglass) })
    setFolha({ dsrAtivo: d.folha.dsrAtivo, dsrBase: d.folha.dsrBase, dia: String(d.folha.diaPagamento), feriados: d.folha.feriadosExtras.join(', ') })
    setColabs(Object.fromEntries(d.colaboradores.map((c) => [c.userId, { salario: txt(c.salarioFixo || null), dep: String(c.dependentes), vaVr: txt(c.vaVrDia || null) }])))
    setPromos(d.promocoes)
  }

  useEffect(() => {
    let vivo = true
    fetch('/api/commissions/configuracao', { credentials: 'include' }).then((r) => r.json()).then((j) => {
      if (!vivo) return
      if (j.success) { preencher(j.data); setErro(null) } else setErro(j.error ?? 'Não foi possível carregar.')
    }).catch(() => { if (vivo) setErro('Não foi possível carregar.') })
    return () => { vivo = false }
  }, [])

  async function salvar(chave: string, body: Record<string, unknown>, ok: string) {
    setSalvando(chave); setErro(null); setAviso(null)
    try {
      const r = await fetch('/api/commissions/configuracao', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json()
      if (!j.success) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      preencher(j.data)
      setAviso(j.data.recalculadas ? `${ok} ${j.data.recalculadas} ficha(s) recalculada(s).` : ok)
    } catch { setErro('Não foi possível salvar.') } finally { setSalvando(null) }
  }

  const setPromo = (i: number, p: Partial<Promo>) => setPromos(promos.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const setPromoItem = (i: number, k: ItemK, v: string) => setPromo(i, { itens: { ...promos[i].itens, [k]: lerNum(v) } })
  const setPromoRet = (i: number, n: number, v: string) => { const r = [...promos[i].itens.retorno]; r[n] = lerNum(v); setPromo(i, { itens: { ...promos[i].itens, retorno: r } }) }
  function dobrarItens(i: number) {
    if (!dados) return
    const v = dados.trimestral.valores
    setPromo(i, { itens: { retorno: v.retorno.map((x) => x * 2), spf: v.spf * 2, seguroAuto: v.seguroAuto * 2, doc: v.doc * 2, garantia: v.garantia * 2, laudo: v.laudo * 2, troca: v.troca * 2, starglass: v.starglass * 2 } })
  }
  function novaPromo() {
    setPromos([...promos, { id: `p${Date.now().toString(36)}`, nome: 'Nova promoção', ativo: false, inicio: null, fim: null, alcance: 'TODAS', placas: [], cupons: [], comissaoPct: null, itens: { retorno: [null, null, null, null, null], spf: null, seguroAuto: null, doc: null, garantia: null, laudo: null, troca: null, starglass: null }, obs: null }])
  }

  if (erro && !dados) return <div className="p-6 text-sm text-red-600">{erro}</div>
  if (!dados || !tri || !folha) return <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-gray-100" />)}</div>

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center gap-2">
        <Settings2 size={20} className="text-brand-600" />
        <div><h1 className="text-lg font-bold text-gray-900">Configurar comissões</h1><p className="text-xs text-gray-500">Percentuais, trimestral, prévia do pagamento e promoções da loja.</p></div>
      </div>
      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}
      {aviso && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{aviso}</p>}

      <Secao icon={Wallet} titulo="Comissão por venda" sub="Percentual sobre o valor do carro. Fichas Unidas: só faturadas, no mês do faturamento. Ao salvar, as comissões ainda previstas são recalculadas (pagas não mudam).">
        <div className="divide-y divide-gray-100">
          {dados.regras.length === 0 && <p className="text-sm text-gray-400">Nenhuma regra de venda cadastrada.</p>}
          {dados.regras.map((r) => (
            <div key={r.id} className="flex flex-wrap items-end gap-3 py-2">
              <div className="min-w-[200px] flex-1">
                <p className={cn('text-sm font-medium', r.ativo ? 'text-gray-900' : 'text-gray-400 line-through')}>{r.nome}</p>
                <p className="text-xs text-gray-400">{r.para} · prioridade {r.prioridade}</p>
              </div>
              {r.tipo === 'PERCENTUAL'
                ? <Num label="Percentual" value={pcts[r.id] ?? ''} onChange={(v) => setPcts({ ...pcts, [r.id]: v })} w="w-20" suf="%" />
                : <p className="text-xs text-gray-500">Valor fixo — edite em Regras</p>}
              <Liga on={r.ativo} onChange={(v) => salvar(`r${r.id}`, { secao: 'regra', id: r.id, ativo: v }, v ? 'Regra ligada.' : 'Regra desligada.')} rotulo={['Ativa', 'Inativa']} />
              {r.tipo === 'PERCENTUAL' && (
                <button className="btn-primary text-xs" disabled={salvando === `r${r.id}` || lerNum(pcts[r.id]) === r.percentual}
                  onClick={() => salvar(`r${r.id}`, { secao: 'regra', id: r.id, percentual: lerNum(pcts[r.id]) }, 'Percentual salvo.')}>
                  {salvando === `r${r.id}` ? 'Salvando...' : 'Salvar'}
                </button>
              )}
            </div>
          ))}
        </div>
      </Secao>

      <Secao icon={CalendarRange} titulo="Trimestral (agregados)" sub="Valor por item das fichas faturadas no trimestre; pago no dia escolhido do mês seguinte ao fechamento.">
        <div className="flex flex-wrap items-end gap-3">
          <Liga on={tri.ativo} onChange={(v) => setTri({ ...tri, ativo: v })} rotulo={['Trimestral ligado', 'Trimestral desligado']} />
          <Num label="Dia do pagamento" value={tri.dia} onChange={(v) => setTri({ ...tri, dia: v })} w="w-16" />
        </div>
        <div className="mt-3 flex flex-wrap gap-3">
          {tri.retorno.map((v, i) => <Num key={i} label={`Retorno R${i + 1}`} value={v} onChange={(x) => { const r = [...tri.retorno]; r[i] = x; setTri({ ...tri, retorno: r }) }} w="w-20" />)}
          {ITENS.map((it) => <Num key={it.k} label={it.rotulo} value={tri[it.k]} onChange={(x) => setTri({ ...tri, [it.k]: x })} w="w-20" />)}
        </div>
        <div className="mt-3 flex justify-end">
          <button className="btn-primary text-xs" disabled={salvando === 'tri'} onClick={() => salvar('tri', {
            secao: 'trimestral',
            config: { ativo: tri.ativo, diaPagamento: lerNum(tri.dia) ?? 30, valores: { retorno: tri.retorno.map((x) => lerNum(x) ?? 0), ...Object.fromEntries(ITENS.map((it) => [it.k, lerNum(tri[it.k]) ?? 0])) } },
          }, 'Trimestral salvo.')}>{salvando === 'tri' ? 'Salvando...' : 'Salvar trimestral'}</button>
        </div>
      </Secao>

      <Secao icon={Receipt} titulo="Prévia do pagamento" sub="DSR sobre comissões, dia do pagamento e feriados locais (além dos nacionais). INSS e IRRF seguem a tabela oficial do ano.">
        <div className="flex flex-wrap items-end gap-3">
          <Liga on={folha.dsrAtivo} onChange={(v) => setFolha({ ...folha, dsrAtivo: v })} rotulo={['DSR ligado', 'DSR desligado']} />
          <label className="text-xs text-gray-600">Calendário do DSR
            <select className="input mt-1 w-auto" value={folha.dsrBase} onChange={(e) => setFolha({ ...folha, dsrBase: e.target.value as DsrBase })}>
              <option value="PAGAMENTO">Mês do pagamento (Unidas)</option>
              <option value="TRABALHADO">Mês trabalhado</option>
            </select>
          </label>
          <Num label="Dia do pagamento" value={folha.dia} onChange={(v) => setFolha({ ...folha, dia: v })} w="w-16" />
          <label className="min-w-[220px] flex-1 text-xs text-gray-600">Feriados locais (DD/MM ou DD/MM/AAAA)
            <input className="input mt-1" value={folha.feriados} onChange={(e) => setFolha({ ...folha, feriados: e.target.value })} placeholder="25/01, 09/07" />
          </label>
          <button className="btn-primary text-xs" disabled={salvando === 'folha'} onClick={() => salvar('folha', {
            secao: 'folha', dsrAtivo: folha.dsrAtivo, dsrBase: folha.dsrBase, diaPagamento: lerNum(folha.dia) ?? 30, feriadosExtras: folha.feriados.split(/[\s,;]+/).filter(Boolean),
          }, 'Prévia salva.')}>{salvando === 'folha' ? 'Salvando...' : 'Salvar'}</button>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-500"><th className="py-1 pr-3">Colaborador</th><th className="pr-3">Salário fixo</th><th className="pr-3">Dependentes IR</th><th className="pr-3">VA/VR por dia</th><th /></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {dados.colaboradores.map((c) => {
                const f = colabs[c.userId] ?? { salario: '', dep: '0', vaVr: '' }
                const set = (p: Partial<typeof f>) => setColabs({ ...colabs, [c.userId]: { ...f, ...p } })
                return (
                  <tr key={c.userId}>
                    <td className="py-2 pr-3 text-gray-900">{c.nome}</td>
                    <td className="pr-3"><input className="input w-28" inputMode="decimal" value={f.salario} onChange={(e) => set({ salario: e.target.value })} placeholder="2.000,00" /></td>
                    <td className="pr-3"><input className="input w-16" type="number" min={0} max={20} value={f.dep} onChange={(e) => set({ dep: e.target.value })} /></td>
                    <td className="pr-3"><input className="input w-24" inputMode="decimal" value={f.vaVr} onChange={(e) => set({ vaVr: e.target.value })} placeholder="38,00" /></td>
                    <td className="text-right">
                      <button className="btn-secondary text-xs" disabled={salvando === `c${c.userId}`} onClick={() => salvar(`c${c.userId}`, {
                        secao: 'colaborador', userId: c.userId, salarioFixo: lerNum(f.salario) ?? 0, dependentes: lerNum(f.dep) ?? 0, vaVrDia: lerNum(f.vaVr) ?? 0,
                      }, `${c.nome}: salvo.`)}>{salvando === `c${c.userId}` ? '...' : 'Salvar'}</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-gray-400">Dias trabalhados do mês (para o VA/VR) são ajustados no Meu Extrato → Ajustar; sem ajuste, contam os dias úteis (seg–sáb sem feriado).</p>
        </div>
      </Secao>

      <Secao icon={BadgePercent} titulo="Promoções" sub="Valem só para fichas FATURADAS entre o início e o término (em branco = sem limite), e só com a promoção ligada. Campo em branco = não muda; a promoção nunca reduz o valor normal.">
        <div className="space-y-3">
          {promos.map((p, i) => (
            <div key={p.id} className={cn('rounded-lg border p-3', p.ativo ? 'border-emerald-200 bg-emerald-50/30' : 'border-gray-200')}>
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-[220px] flex-1 text-xs text-gray-600">Nome
                  <input className="input mt-1" value={p.nome} onChange={(e) => setPromo(i, { nome: e.target.value })} />
                </label>
                <Liga on={p.ativo} onChange={(v) => setPromo(i, { ativo: v })} rotulo={['Ligada', 'Desligada']} />
                <label className="flex flex-col text-xs text-gray-600">Início
                  <input type="date" className="input mt-1 w-auto" value={p.inicio ?? ''} onChange={(e) => setPromo(i, { inicio: e.target.value || null })} />
                </label>
                <label className="flex flex-col text-xs text-gray-600">Término
                  <input type="date" className="input mt-1 w-auto" value={p.fim ?? ''} onChange={(e) => setPromo(i, { fim: e.target.value || null })} />
                </label>
                <button className="text-gray-400 hover:text-red-600" title="Excluir promoção" onClick={() => setPromos(promos.filter((_, k) => k !== i))}><Trash2 size={16} /></button>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="flex flex-col text-xs text-gray-600">Vale para
                  <select className="input mt-1 w-auto" value={p.alcance} onChange={(e) => setPromo(i, { alcance: e.target.value as Alcance })}>
                    {(Object.keys(ALCANCE_TXT) as Alcance[]).map((a) => <option key={a} value={a}>{ALCANCE_TXT[a]}</option>)}
                  </select>
                </label>
                <Num label="Comissão da venda" value={txt(p.comissaoPct)} onChange={(v) => setPromo(i, { comissaoPct: lerNum(v) })} w="w-20" suf="% (em branco = normal)" />
              </div>
              {p.alcance === 'PLACAS' && (
                <label className="mt-3 block text-xs text-gray-600">Placas (separadas por vírgula, espaço ou linha)
                  <textarea className="input mt-1 h-16" defaultValue={p.placas.join(', ')} onBlur={(e) => setPromo(i, { placas: e.target.value.split(/[\s,;]+/).filter(Boolean) })} />
                </label>
              )}
              {p.alcance === 'CUPOM' && (
                <label className="mt-3 block text-xs text-gray-600">Cupom começa com (separe por vírgula; ex.: SUPERTP pega SUPERTP7KDEZ26)
                  <input className="input mt-1" defaultValue={(p.cupons ?? []).join(', ')} onBlur={(e) => setPromo(i, { cupons: e.target.value.split(/[\s,;]+/).filter(Boolean) })} />
                  <span className="mt-1 block text-[11px] text-gray-500">A ficha com esse cupom entra sozinha; dá para marcar outras à mão no Trimestral.</span>
                </label>
              )}
              {p.alcance === 'MARCADAS' && <p className="mt-2 text-[11px] text-gray-500">Marque as fichas em Comissões → Trimestral (lápis da ficha → Promoções).</p>}
              <div className="mt-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-gray-600">Valores promocionais do trimestral</p>
                  <button className="text-xs text-brand-600 hover:underline" onClick={() => dobrarItens(i)}>Dobrar todos os itens</button>
                </div>
                <div className="mt-1 flex flex-wrap gap-3">
                  {p.itens.retorno.map((v, n) => <Num key={n} label={`R${n + 1}`} value={txt(v)} onChange={(x) => setPromoRet(i, n, x)} w="w-20" />)}
                  {ITENS.map((it) => <Num key={it.k} label={it.rotulo} value={txt(p.itens[it.k])} onChange={(x) => setPromoItem(i, it.k, x)} w="w-20" />)}
                </div>
              </div>
              <label className="mt-3 block text-xs text-gray-600">Observação
                <input className="input mt-1" value={p.obs ?? ''} onChange={(e) => setPromo(i, { obs: e.target.value || null })} />
              </label>
            </div>
          ))}
          <div className="flex justify-between">
            <button className="btn-secondary inline-flex items-center gap-1 text-xs" onClick={novaPromo}><Plus size={14} /> Nova promoção</button>
            <button className="btn-primary text-xs" disabled={salvando === 'promos'} onClick={() => salvar('promos', { secao: 'promocoes', promocoes: promos }, 'Promoções salvas.')}>
              {salvando === 'promos' ? 'Salvando...' : 'Salvar promoções'}
            </button>
          </div>
        </div>
      </Secao>

      <p className="text-center text-xs text-gray-400">Regras avançadas (faixas por quantidade, gerentes, serviços) continuam em <a href="/comissoes/regras" className="text-brand-600 hover:underline">Regras</a>.</p>
    </div>
  )
}
