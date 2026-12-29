'use client'

// =============================================================================
// FichaColaborador — pagamentos de um colaborador (/comissoes/colaborador e o
// Meu Extrato do próprio vendedor).
// Resumo (prévia do dia 30 + mês trabalhado), Extrato (comissões por mês),
// Descontos (consignado, adiantamento, saúde, vales e horas extras),
// Trimestral (agregados, só vendedor) e Histórico (pagamentos feitos).
// Gestão abre qualquer um pela lista; o colaborador, só a própria.
// =============================================================================

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import PreviaPagamentoCard from './PreviaPagamentoCard'
import TrimestralView from './TrimestralView'
import ExtratoDetalheModal, { type ExtratoEntry } from '@/components/comissoes/ExtratoDetalheModal'
import ExtratoBancario from './ExtratoBancario'

export type Aba = 'resumo' | 'extrato' | 'descontos' | 'trimestral' | 'historico'
interface Pagamento { data: string; comissoes: number; folha: number; total: number; itens: Array<{ rotulo: string; valor: number }> }
interface Dados {
  colaborador: { earner: string; nome: string; cargo: string | null; desligado: boolean; temVendedor: boolean }
  aPagar: { valor: number; pagamentoEm: string; period: string } | null
  ultimoPago: Pagamento | null
  meses: Array<{ period: string; total: number; lancamentos: number; status: string; pagoEm: string | null }>
  pagamentos: Pagamento[]
  proprio: boolean
}

const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const mesTxt = (p: string) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}` }
const STATUS_LABEL: Record<string, string> = { PREVISTO: 'Prevista', APROVADO: 'Liberada', PAGO: 'Paga', AJUSTADO: 'Ajustada' }
const STATUS_COLOR: Record<string, string> = { PREVISTO: 'bg-amber-100 text-amber-700', APROVADO: 'bg-blue-100 text-blue-700', PAGO: 'bg-green-100 text-green-700', AJUSTADO: 'bg-purple-100 text-purple-700' }

export default function FichaColaborador({ earner = '', abaInicial = 'extrato', voltar = true }: { earner?: string; abaInicial?: Aba; voltar?: boolean }) {
  const [aba, setAba] = useState<Aba>(abaInicial)
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [versao, setVersao] = useState(0)
  const [detalhe, setDetalhe] = useState<ExtratoEntry | null>(null)

  useEffect(() => {
    let vivo = true
    fetch(`/api/commissions/colaborador${earner ? `?earner=${encodeURIComponent(earner)}` : ''}`, { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => { if (vivo) { if (j.success) { setDados(j.data); setErro(null) } else setErro(j.error ?? 'Não foi possível abrir o colaborador.') } })
      .catch(() => { if (vivo) setErro('Não foi possível abrir o colaborador.') })
    return () => { vivo = false }
  }, [earner, versao])

  const c = dados?.colaborador
  const abas: Array<{ k: Aba; rotulo: string }> = [
    { k: 'extrato', rotulo: 'Extrato' },
    { k: 'resumo', rotulo: 'Resumo e prévia' },
    { k: 'descontos', rotulo: 'Descontos' },
    ...(c?.temVendedor ? [{ k: 'trimestral' as Aba, rotulo: 'Trimestral' }] : []),
    { k: 'historico', rotulo: 'Histórico de pagamentos' },
  ]
  const earnerAlvo = c?.earner ?? (earner || undefined)

  return (
    <div className="space-y-5">
      <div>
        {voltar && <Link href="/comissoes/extrato" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-brand-700"><ArrowLeft size={13} /> Colaboradores</Link>}
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {c?.nome ?? (erro ? 'Colaborador' : 'Carregando…')}
              {c?.desligado && <span className="ml-2 rounded bg-red-50 px-2 py-0.5 align-middle text-xs font-semibold uppercase text-red-600">desligado</span>}
            </h1>
            <p className="text-sm text-gray-500">{c?.cargo ?? ''}</p>
          </div>
          {dados && (
            <div className="flex flex-wrap gap-3">
              {!c?.desligado && (
                <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-right">
                  <p className="text-[11px] uppercase tracking-wide text-brand-700/70">A pagar{dados.aPagar ? ` em ${dia(dados.aPagar.pagamentoEm)}` : ''}</p>
                  <p className="text-lg font-bold tabular-nums text-brand-700">{fmt(dados.aPagar?.valor ?? 0)}</p>
                </div>
              )}
              <div className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-right">
                <p className="text-[11px] uppercase tracking-wide text-gray-500">Último pago{dados.ultimoPago ? ` em ${dia(dados.ultimoPago.data)}` : ''}</p>
                <p className="text-lg font-bold tabular-nums text-gray-800">{dados.ultimoPago ? fmt(dados.ultimoPago.total) : '—'}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}

      {dados && (
        <>
          <div className="flex gap-1 overflow-x-auto border-b border-gray-200">
            {abas.map((a) => (
              <button key={a.k} onClick={() => setAba(a.k)} className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', aba === a.k ? 'border-brand-600 text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-800')}>
                {a.rotulo}
              </button>
            ))}
          </div>

          {aba === 'resumo' && <PreviaPagamentoCard key="resumo" earner={earnerAlvo} onSalvo={() => setVersao((v) => v + 1)} />}

          {aba === 'descontos' && <PreviaPagamentoCard key="descontos" earner={earnerAlvo} descontosAbertos onSalvo={() => setVersao((v) => v + 1)} />}

          {aba === 'extrato' && <ExtratoBancario earner={earnerAlvo} />}

          {aba === 'extrato' && dados.meses.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card">
              <p className="border-b border-gray-100 px-4 py-2.5 text-sm font-semibold text-gray-800">Comissões por mês trabalhado <span className="font-normal text-gray-500">— clique para ver os lançamentos</span></p>
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50">
                  <tr className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <th className="px-4 py-3 text-left">Mês trabalhado</th>
                    <th className="px-4 py-3 text-right">Lançamentos</th>
                    <th className="px-4 py-3 text-right">Comissões</th>
                    <th className="px-4 py-3 text-left">Situação</th>
                    <th className="px-4 py-3 text-left">Pago em</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {dados.meses.length === 0 ? (
                    <tr><td colSpan={5} className="py-12 text-center text-sm text-gray-400">Nenhuma comissão registrada.</td></tr>
                  ) : dados.meses.map((m) => (
                    <tr key={m.period} className="cursor-pointer hover:bg-brand-50/50" title="Ver os lançamentos do mês"
                      onClick={() => setDetalhe({ sellerId: c!.earner, responsavel: c!.nome, period: m.period, baseValue: m.total, finalValue: m.total, status: m.status })}>
                      <td className="px-4 py-3 font-medium capitalize text-brand-700">{mesTxt(m.period)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-600">{m.lancamentos}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-gray-900">{fmt(m.total)}</td>
                      <td className="px-4 py-3"><span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_COLOR[m.status] ?? 'bg-gray-100 text-gray-600')}>{STATUS_LABEL[m.status] ?? m.status}</span></td>
                      <td className="px-4 py-3 text-xs text-gray-500">{dia(m.pagoEm)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {aba === 'trimestral' && c?.temVendedor && <TrimestralView earnerFixo={c.earner} />}

          {aba === 'historico' && (
            <div className="space-y-3">
              {dados.pagamentos.length === 0 ? (
                <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">Nenhum pagamento registrado ainda. Os pagamentos aparecem aqui quando a comissão é marcada como paga ou a folha é baixada no Financeiro.</p>
              ) : dados.pagamentos.map((p) => (
                <div key={p.data} className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-gray-900">Pago em {dia(p.data)}</p>
                    <p className="text-base font-bold tabular-nums text-gray-900">{fmt(p.total)}</p>
                  </div>
                  <div className="mt-2 space-y-1">
                    {p.itens.map((i) => (
                      <div key={i.rotulo} className="flex justify-between text-sm text-gray-600"><span>{i.rotulo}</span><span className="tabular-nums">{fmt(i.valor)}</span></div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {detalhe && <ExtratoDetalheModal entry={detalhe} onClose={() => setDetalhe(null)} onChanged={() => setVersao((v) => v + 1)} />}
    </div>
  )
}
