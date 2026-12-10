'use client'

// =============================================================================
// Prévia do pagamento (Meu Extrato): comissões do mês trabalhado → pagas no dia
// 30 do mês seguinte com o salário fixo e o DSR, menos INSS e IRRF.
// =============================================================================

import { useEffect, useState } from 'react'
import { CalendarClock, Pencil, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Previa {
  period: string
  pagamentoEm: string
  salarioFixo: number
  comissoes: number
  dsr: { diasUteis: number; domingos: number; feriados: string[]; descansos: number; valor: number } | null
  outros?: Array<{ rotulo: string; valor: number }>
  bruto: number
  inss: number
  irrf: { base: number; deducao: number; usouSimplificado: boolean; tabela: number; redutor: number; valor: number }
  liquido: number
}
interface Dados {
  previa: Previa
  lancamentos: number
  colaborador: { nome: string; salarioFixo: number; dependentes: number; configurado: boolean }
  loja: { dsrAtivo: boolean; diaPagamento: number; feriadosExtras: string[] }
  podeEditarColaborador: boolean
  podeConfigurarLoja: boolean
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const mesTxt = (p: string) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}` }
const diaTxt = (iso: string) => iso.split('-').reverse().join('/')
const diaCurto = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7)

export default function PreviaPagamentoCard({ period, earner }: { period?: string; earner?: string }) {
  const [mesEscolhido, setMesEscolhido] = useState('')
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [editando, setEditando] = useState(false)
  const [form, setForm] = useState({ salarioFixo: '', dependentes: '', feriados: '', dsrAtivo: true, diaPagamento: '30' })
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
      diaPagamento: String(dados.loja.diaPagamento),
    })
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
      }
      if (dados.podeConfigurarLoja) {
        body.feriadosExtras = form.feriados.split(/[\s,;]+/).filter(Boolean)
        body.dsrAtivo = form.dsrAtivo
        body.diaPagamento = Number(form.diaPagamento) || 30
      }
      const res = await fetch('/api/commissions/folha-previa', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!j.success) { setErro(j.error ?? 'Não foi possível salvar.'); return }
      setEditando(false)
      recarregar()
    } finally { setSalvando(false) }
  }

  const p = dados?.previa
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
          <input type="month" value={mes || p?.period || ''} onChange={(e) => { setLoading(true); setMesEscolhido(e.target.value) }} className="input w-auto text-xs" title="Mês trabalhado (faturamento)" />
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
            detalhe: `${fmt(p.comissoes)} ÷ ${p.dsr.diasUteis} dias úteis × ${p.dsr.descansos} (${p.dsr.domingos} domingos${p.dsr.feriados.length ? ` + feriados ${p.dsr.feriados.map(diaCurto).join(', ')}` : ''})`,
          })}
          {(p.outros ?? []).map((o) => <div key={o.rotulo}>{linha(o.rotulo, o.valor, { detalhe: 'Agregados do trimestre, pagos junto neste dia' })}</div>)}
          {linha('Bruto', p.bruto, { forte: true })}
          {linha('INSS', p.inss, { neg: true })}
          {linha('IRRF', p.irrf.valor, {
            neg: true,
            detalhe: `base ${fmt(p.irrf.base)} (${p.irrf.usouSimplificado ? 'desconto simplificado' : `INSS${dados.colaborador.dependentes ? ` + ${dados.colaborador.dependentes} dependente(s)` : ''}`}) · tabela ${fmt(p.irrf.tabela)}${p.irrf.redutor ? ` − redutor ${fmt(p.irrf.redutor)}` : ''}`,
          })}
          <div className="mt-1 flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2">
            <p className="text-sm font-semibold text-brand-800">Líquido estimado</p>
            <p className="text-lg font-bold tabular-nums text-brand-800">{fmt(p.liquido)}</p>
          </div>
          <p className="mt-2 text-[11px] text-gray-400">
            Prévia com as tabelas de INSS e IR de {p.pagamentoEm.slice(0, 4)}. Vale-transporte, adiantamento e faltas não entram — confira com o holerite.
          </p>
        </div>
      ) : null}
    </div>
  )
}
