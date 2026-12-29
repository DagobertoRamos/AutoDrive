'use client'

// =============================================================================
// Prévia do pagamento (Meu Extrato): comissões do mês trabalhado → pagas no dia
// 30 do mês seguinte com o salário fixo e o DSR, menos INSS e IRRF.
// =============================================================================

import { useEffect, useState } from 'react'
import { CalendarClock, MinusCircle, Pencil, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DescontoDoMes, DescontoFolha } from '@/lib/commission/descontos-folha'
import DescontosFolhaEditor from './DescontosFolhaEditor'
import type { DsrBase } from '@/lib/commission/folha-previa'

interface Previa {
  period: string
  pagamentoEm: string
  salarioFixo: number
  comissoes: number
  dsr: { period: string; diasUteis: number; domingos: number; feriados: string[]; descansos: number; valor: number } | null
  outros?: Array<{ rotulo: string; valor: number }>
  bruto: number
  inss: number
  irrf: { base: number; deducao: number; usouSimplificado: boolean; tabela: number; redutor: number; valor: number }
  liquido: number
  horasExtras: number
  dsrHorasExtras: number
  descontos: DescontoDoMes[]
  totalDescontos: number
  aReceber: number
}
interface Mes {
  agregados: { total: number; fichas: number; porItem: Record<string, { qtd: number; valor: number }>; trimestre: string; pagamentoEm: string }
  vaVr: { porDia: number; dias: number; diasPadrao: number; diasInformados: boolean; valor: number }
  resumo: { liquido: number; agregados: number; vaVr: number; total: number }
}
interface Dados {
  previa: Previa
  mes?: Mes
  lancamentos: number
  colaborador: { nome: string; salarioFixo: number; dependentes: number; vaVrDia?: number; descontos: DescontoFolha[]; horasExtras: Record<string, number>; configurado: boolean }
  loja: { dsrAtivo: boolean; dsrBase: DsrBase; diaPagamento: number; feriadosExtras: string[] }
  podeEditarColaborador: boolean
  podeConfigurarLoja: boolean
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const mesTxt = (p: string) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}` }
const diaTxt = (iso: string) => iso.split('-').reverse().join('/')
const diaCurto = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7)
const ITEM_TXT: Record<string, string> = { retorno: 'Retorno', spf: 'SPF', seguroAuto: 'Seguro', doc: 'DOC', garantia: 'Garantia', laudo: 'Laudo', troca: 'Troca', starglass: 'Starglass' }

export default function PreviaPagamentoCard({ period, earner, descontosAbertos = false, onSalvo }: { period?: string; earner?: string; /** aba Descontos: já abre o cadastro */ descontosAbertos?: boolean; onSalvo?: () => void }) {
  const [mesEscolhido, setMesEscolhido] = useState('')
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [editando, setEditando] = useState(false)
  const [form, setForm] = useState({ salarioFixo: '', dependentes: '', feriados: '', dsrAtivo: true, dsrBase: 'PAGAMENTO' as DsrBase, diaPagamento: '30', vaVrDia: '', diasTrabalhados: '' })
  const [editandoDescontos, setEditandoDescontos] = useState(descontosAbertos)
  const [salvando, setSalvando] = useState(false)
  const [versao, setVersao] = useState(0)

  // Mês escolhido no cartão > filtro do extrato > padrão da API (mês passado).
  const mes = mesEscolhido || period || ''

  useEffect(() => {
    let vivo = true
    const q = new URLSearchParams()
    if (mes) q.set('period', mes)
    if (earner) q.set('earner', earner)
    fetch(`/api/commissions/folha-previa?${q}`, { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => {
        if (!vivo) return
        if (j.success) { setDados(j.data); setErro(null) } else { setDados(null); setErro(j.error ?? 'Não foi possível montar a prévia.') }
      })
      .catch(() => { if (vivo) setErro('Não foi possível montar a prévia.') })
      .finally(() => { if (vivo) setLoading(false) })
    return () => { vivo = false }
  }, [mes, earner, versao])

  const recarregar = () => { setLoading(true); setVersao((v) => v + 1) }

  function abrirEdicao() {
    if (!dados) return
    setForm({
      salarioFixo: dados.colaborador.salarioFixo ? String(dados.colaborador.salarioFixo).replace('.', ',') : '',
      dependentes: String(dados.colaborador.dependentes ?? 0),
      feriados: dados.loja.feriadosExtras.join(', '),
      dsrAtivo: dados.loja.dsrAtivo,
      dsrBase: dados.loja.dsrBase,
      diaPagamento: String(dados.loja.diaPagamento),
      vaVrDia: dados.colaborador.vaVrDia ? String(dados.colaborador.vaVrDia).replace('.', ',') : '',
      diasTrabalhados: dados.mes?.vaVr.diasInformados ? String(dados.mes.vaVr.dias) : '',
    })
    setEditandoDescontos(false)
    setEditando(true)
  }

  async function salvar() {
    if (!dados) return
    setSalvando(true)
    try {
      const body: Record<string, unknown> = { earner }
      if (dados.podeEditarColaborador) {
        body.salarioFixo = Number(form.salarioFixo.replace(/\./g, '').replace(',', '.')) || 0
        body.dependentes = Number(form.dependentes) || 0
        body.vaVrDia = Number(form.vaVrDia.replace(/\./g, '').replace(',', '.')) || 0
        body.diasTrabalhados = { period: dados.previa.period, dias: form.diasTrabalhados.trim() === '' ? null : Number(form.diasTrabalhados) }
      }
      if (dados.podeConfigurarLoja) {
        body.feriadosExtras = form.feriados.split(/[\s,;]+/).filter(Boolean)
        body.dsrAtivo = form.dsrAtivo
        body.dsrBase = form.dsrBase
        body.diaPagamento = Number(form.diaPagamento) || 30
      }
      const res = await fetch('/api/commissions/folha-previa', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!j.success) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      setEditando(false)
      recarregar()
      onSalvo?.()
    } finally { setSalvando(false) }
  }

  async function salvarDescontos(body: Record<string, unknown>): Promise<string | null> {
    const res = await fetch('/api/commissions/folha-previa', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ earner, ...body }) })
    const j = await res.json()
    if (!j.success) return j.error ?? 'Não foi possível salvar.'
    setEditandoDescontos(false)
    recarregar()
    onSalvo?.()
    return null
  }

  const p = dados?.previa
  const mesPagamento = p?.pagamentoEm.slice(0, 7) ?? ''
  const linha = (rotulo: React.ReactNode, valor: number, opts?: { neg?: boolean; forte?: boolean; detalhe?: React.ReactNode }) => (
    <div className={cn('flex items-start justify-between gap-3 py-1.5', opts?.forte && 'border-t border-gray-200 pt-2')}>
      <div>
        <p className={cn('text-sm', opts?.forte ? 'font-semibold text-gray-900' : 'text-gray-700')}>{rotulo}</p>
        {opts?.detalhe && <p className="text-xs text-gray-400">{opts.detalhe}</p>}
      </div>
      <p className={cn('whitespace-nowrap tabular-nums text-sm', opts?.neg && 'text-red-600', opts?.forte && 'font-bold text-gray-900')}>
        {opts?.neg ? '− ' : ''}{fmt(valor)}
      </p>
    </div>
  )

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock size={18} className="text-brand-600" />
          <div>
            <h2 className="text-sm font-semibold text-gray-900">
              Prévia do pagamento{p ? ` — ${diaTxt(p.pagamentoEm)}` : ''}
            </h2>
            <p className="text-xs text-gray-500">
              {p ? `Comissões faturadas em ${mesTxt(p.period)}${dados?.colaborador.nome ? ` · ${dados.colaborador.nome}` : ''}` : 'Comissões do mês + DSR, pagas no dia 30 do mês seguinte'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input type="month" value={mes || p?.period || ''} onChange={(e) => { setLoading(true); setEditandoDescontos(descontosAbertos); setMesEscolhido(e.target.value) }} className="input w-auto text-xs" title="Mês trabalhado (faturamento)" />
          {dados?.podeEditarColaborador && !editandoDescontos && (
            <button onClick={() => { setEditando(false); setEditandoDescontos(true) }} className="btn-secondary text-xs" title="Consignado, adiantamento, plano de saúde, vales e horas extras">
              <MinusCircle size={13} /> Cadastrar descontos
            </button>
          )}
          {dados && (dados.podeEditarColaborador || dados.podeConfigurarLoja) && !editando && (
            <button onClick={abrirEdicao} className="btn-secondary text-xs" title="Salário fixo, dependentes e feriados">
              <Pencil size={13} /> Ajustar
            </button>
          )}
        </div>
      </div>

      {erro && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{erro}</p>}

      {editando && dados && (
        <div className="mt-3 space-y-3 rounded-lg border border-brand-100 bg-brand-50/40 p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-700">Dados da prévia</p>
            <button onClick={() => setEditando(false)} className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
          </div>
          {dados.podeEditarColaborador && (
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs text-gray-600">Salário fixo (R$)
                <input className="input mt-1" inputMode="decimal" value={form.salarioFixo} onChange={(e) => setForm({ ...form, salarioFixo: e.target.value })} placeholder="2.000,00" />
              </label>
              <label className="text-xs text-gray-600">Dependentes no IR
                <input className="input mt-1" type="number" min={0} max={20} value={form.dependentes} onChange={(e) => setForm({ ...form, dependentes: e.target.value })} />
              </label>
              <label className="text-xs text-gray-600">VA/VR por dia trabalhado (R$)
                <input className="input mt-1" inputMode="decimal" value={form.vaVrDia} onChange={(e) => setForm({ ...form, vaVrDia: e.target.value })} placeholder="38,00" />
              </label>
              <label className="text-xs text-gray-600">Dias trabalhados em {p ? mesTxt(p.period) : 'neste mês'}
                <input className="input mt-1" type="number" min={0} max={31} value={form.diasTrabalhados} onChange={(e) => setForm({ ...form, diasTrabalhados: e.target.value })} placeholder={dados.mes ? `${dados.mes.vaVr.diasPadrao} (dias úteis)` : ''} />
              </label>
            </div>
          )}
          {dados.podeConfigurarLoja && (
            <div className="space-y-2">
              <label className="block text-xs text-gray-600">Feriados estaduais e municipais (DD/MM todo ano ou DD/MM/AAAA)
                <input className="input mt-1" value={form.feriados} onChange={(e) => setForm({ ...form, feriados: e.target.value })} placeholder="25/01, 09/07" />
              </label>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-gray-600">
                  <input type="checkbox" checked={form.dsrAtivo} onChange={(e) => setForm({ ...form, dsrAtivo: e.target.checked })} /> Pagar DSR sobre comissões
                </label>
                <label className="flex items-center gap-2 text-xs text-gray-600">Calendário do DSR
                  <select className="input w-auto" value={form.dsrBase} onChange={(e) => setForm({ ...form, dsrBase: e.target.value as DsrBase })}>
                    <option value="PAGAMENTO">Mês do pagamento (Unidas)</option>
                    <option value="TRABALHADO">Mês trabalhado</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-xs text-gray-600">Dia do pagamento
                  <input className="input w-16" type="number" min={1} max={31} value={form.diaPagamento} onChange={(e) => setForm({ ...form, diaPagamento: e.target.value })} />
                </label>
              </div>
            </div>
          )}
          <div className="flex justify-end">
            <button onClick={salvar} disabled={salvando} className="btn-primary text-xs">{salvando ? 'Salvando...' : 'Salvar'}</button>
          </div>
        </div>
      )}

      {descontosAbertos && dados && !dados.podeEditarColaborador && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">Só o próprio colaborador (com usuário no sistema) ou a gestão altera os descontos.</p>
      )}

      {editandoDescontos && dados?.podeEditarColaborador && p && (
        <DescontosFolhaEditor key={mesPagamento} mes={mesPagamento} descontos={dados.colaborador.descontos} horasExtras={dados.colaborador.horasExtras[mesPagamento] ?? 0}
          onSalvar={salvarDescontos} onFechar={() => setEditandoDescontos(false)} />
      )}

      {loading && !dados ? (
        <div className="mt-3 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-4 animate-pulse rounded bg-gray-100" />)}</div>
      ) : p && dados ? (
        <div className="mt-3">
          {!dados.colaborador.configurado && (
            <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
              Salário fixo ainda não informado{dados.podeEditarColaborador ? ' — clique em Ajustar.' : '.'}
            </p>
          )}
          {linha('Salário fixo', p.salarioFixo)}
          {linha('Comissões', p.comissoes, { detalhe: `${dados.lancamentos} lançamento(s) de ${mesTxt(p.period)}` })}
          {p.dsr && linha('DSR sobre comissões', p.dsr.valor, {
            detalhe: `${fmt(p.comissoes)} ÷ ${p.dsr.diasUteis} dias úteis de ${mesTxt(p.dsr.period)} × ${p.dsr.descansos} (${p.dsr.domingos} domingos${p.dsr.feriados.length ? ` + feriados ${p.dsr.feriados.map(diaCurto).join(', ')}` : ''})`,
          })}
          {p.horasExtras > 0 && linha('Horas extras', p.horasExtras)}
          {p.dsrHorasExtras > 0 && linha('DSR sobre horas extras', p.dsrHorasExtras)}
          {(p.outros ?? []).map((o) => <div key={o.rotulo}>{linha(o.rotulo, o.valor, { detalhe: 'Agregados do trimestre, pagos junto neste dia' })}</div>)}
          {linha('Bruto', p.bruto, { forte: true })}
          {linha('INSS', p.inss, { neg: true })}
          {linha('IRRF', p.irrf.valor, {
            neg: true,
            detalhe: `base ${fmt(p.irrf.base)} (${p.irrf.usouSimplificado ? 'desconto simplificado' : `INSS${dados.colaborador.dependentes ? ` + ${dados.colaborador.dependentes} dependente(s)` : ''}`}) · tabela ${fmt(p.irrf.tabela)}${p.irrf.redutor ? ` − redutor ${fmt(p.irrf.redutor)}` : ''}`,
          })}
          {p.descontos.length > 0 && linha('Líquido antes dos descontos', p.liquido, { forte: true })}
          {p.descontos.map((d) => <div key={d.id}>{linha(d.nome, d.valor, { neg: true, detalhe: d.de ? `parcela ${d.parcela} de ${d.de}` : undefined })}</div>)}
          <div className="mt-1 flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2">
            <p className="text-sm font-semibold text-brand-800">{p.descontos.length ? 'Líquido a receber' : 'Líquido estimado'}</p>
            <p className="text-lg font-bold tabular-nums text-brand-800">{fmt(p.aReceber)}</p>
          </div>
          <p className="mt-2 text-[11px] text-gray-400">
            Prévia com as tabelas de INSS e IR de {p.pagamentoEm.slice(0, 4)}. Horas extras e descontos entram só se cadastrados em Descontos; faltas não entram — confira com o holerite.
          </p>

          {dados.mes && (
            <div className="mt-4 border-t border-dashed border-gray-200 pt-3">
              <p className="text-sm font-semibold text-gray-900">Resumo do mês trabalhado — {mesTxt(p.period)}</p>
              <p className="mb-1 text-xs text-gray-500">Quanto {mesTxt(p.period)} rendeu, mesmo o que é pago em outra data.</p>
              {linha('Líquido do mês', dados.mes.resumo.liquido, { detalhe: `salário + comissões 0,8% + DSR − INSS − IRRF, sem horas extras nem descontos pessoais${(p.outros ?? []).length ? ' nem o trimestral de outro período' : ''}` })}
              {linha('Agregados do mês (trimestral)', dados.mes.agregados.total, {
                detalhe: dados.mes.agregados.fichas
                  ? `${dados.mes.agregados.fichas} ficha(s): ${Object.entries(dados.mes.agregados.porItem).map(([k, v]) => `${ITEM_TXT[k] ?? k} ${v.qtd}× ${fmt(v.valor)}`).join(' · ')} — pago em ${diaTxt(dados.mes.agregados.pagamentoEm)} (${dados.mes.agregados.trimestre}), valor bruto`
                  : `nenhuma ficha faturada no mês — trimestral pago em ${diaTxt(dados.mes.agregados.pagamentoEm)}`,
              })}
              {linha('VA/VR', dados.mes.vaVr.valor, {
                detalhe: dados.mes.vaVr.porDia
                  ? `${fmt(dados.mes.vaVr.porDia)} × ${dados.mes.vaVr.dias} dias ${dados.mes.vaVr.diasInformados ? 'trabalhados (informado)' : 'úteis (seg–sáb sem feriado)'} · benefício, fora do holerite`
                  : 'valor por dia não informado — clique em Ajustar',
              })}
              <div className="mt-1 flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2">
                <p className="text-sm font-semibold text-emerald-800">Total do mês</p>
                <p className="text-lg font-bold tabular-nums text-emerald-800">{fmt(dados.mes.resumo.total)}</p>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
