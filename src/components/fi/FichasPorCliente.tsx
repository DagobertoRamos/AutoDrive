'use client'

// =============================================================================
// Relatório F&I — "Fichas × clientes": quantas fichas passaram no período e
// quantas são do MESMO CPF/CNPJ (alteração = ficha refeita; ou ficha nova para
// quem já tinha). Texto corrido + cartões + linha do tempo + lista de clientes.
// Dados: /api/reports/financing → porCliente.
// =============================================================================

import { useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronRight, Copy, Info, UserRound, CalendarRange } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { RelatorioClientes } from '@/lib/finance/fi/report-clientes-core'

const STATUS_LABEL: Record<string, string> = { SIMULACAO: 'Rascunho', PREENCHENDO: 'Preenchendo', ENVIADA: 'Enviada', EM_ANALISE: 'Em análise', PRE_APROVADA: 'Pré-aprovada', APROVADA: 'Aprovada', RECUSADA: 'Recusada', EXPIRADA: 'Expirada', CANCELADA: 'Cancelada' }
const GRAN_LABEL = { dia: 'por dia', semana: 'por semana (segunda a domingo)', mes: 'por mês' } as const

const pl = (n: number, um: string, varios: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`
const dataBR = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
const dataHoraBR = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const ymdBR = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`

export function FichasPorCliente({ data, loading, periodoLabel, from, to }: { data: RelatorioClientes | null; loading: boolean; periodoLabel: string; from: string; to: string }) {
  const [aberto, setAberto] = useState<string | null>(null)
  const r = data
  const quando = from && to ? (from === to ? `em ${ymdBR(from)}` : `de ${ymdBR(from)} a ${ymdBR(to)}`) : from ? `desde ${ymdBR(from)}` : to ? `até ${ymdBR(to)}` : 'em todo o histórico'
  const pctUnicos = r && r.totalFichas ? Math.round((r.clientesUnicos / r.totalFichas) * 100) : 0
  const serieMax = r ? Math.max(1, ...r.serie.map((s) => s.fichas)) : 1

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800"><UserRound size={15} className="text-brand-600" />Fichas × clientes (mesmo CPF)</div>
        <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600"><CalendarRange size={12} />{from || to ? `${periodoLabel} · ${quando}` : periodoLabel}</span>
      </div>

      {loading && !r ? <p className="px-4 py-8 text-center text-sm text-gray-400">Carregando...</p> : !r || r.totalFichas === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-gray-400">Nenhuma ficha {quando}.</p>
      ) : (
        <div className="space-y-5 p-4">
          {/* Resumo em texto corrido */}
          <div className="rounded-lg border border-brand-100 bg-brand-50/50 p-4 text-sm leading-relaxed text-gray-800">
            <p>
              {quando.charAt(0).toUpperCase() + quando.slice(1)} passaram <b>{pl(r.totalFichas, 'ficha', 'fichas')}</b> no total,
              {' '}de <b>{pl(r.clientesUnicos, 'cliente diferente', 'clientes diferentes')}</b> (CPFs/CNPJs distintos).
            </p>
            {r.fichasRepetidas > 0 ? (
              <p className="mt-1.5">
                Dessas, <b>{pl(r.fichasRepetidas, 'ficha é repetida', 'fichas são repetidas')}</b> — ou seja, do mesmo CPF de um cliente que já tinha ficha no período.
                {' '}Isso aconteceu com <b>{pl(r.clientesComRepeticao, 'cliente', 'clientes')}</b>, que somam {pl(r.fichasDeClientesRepetidos, 'ficha', 'fichas')} contando a primeira de cada um.
              </p>
            ) : <p className="mt-1.5">Nenhum cliente teve mais de uma ficha: <b>cada ficha é de um CPF diferente</b>.</p>}
            {r.fichasRepetidas > 0 && (
              <ul className="mt-2 list-inside list-disc space-y-0.5 text-gray-700">
                {r.refeitas > 0 && <li><b>{pl(r.refeitas, 'alteração', 'alterações')}</b> (ficha refeita pelo botão &quot;Subir nova ficha com este cliente&quot;, normalmente para mudar banco, entrada, prazo ou veículo);</li>}
                {r.novasDoMesmoCliente > 0 && <li><b>{pl(r.novasDoMesmoCliente, 'ficha nova', 'fichas novas')}</b> aberta{r.novasDoMesmoCliente === 1 ? '' : 's'} do zero para um cliente que já tinha ficha.</li>}
              </ul>
            )}
            <p className="mt-2 text-xs text-gray-500">Na prática: o número que mostra <b>quantas pessoas</b> foram atendidas é {r.clientesUnicos.toLocaleString('pt-BR')}; o número que mostra <b>quanto trabalho</b> de ficha houve é {r.totalFichas.toLocaleString('pt-BR')}.</p>
          </div>

          {/* Cartões */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card label="Fichas no total" value={r.totalFichas} hint="Todas as fichas criadas no período, de qualquer situação." cls="border-gray-200 bg-white text-gray-900" />
            <Card label="Clientes diferentes" value={r.clientesUnicos} hint="Cada CPF (ou CNPJ) conta uma vez só." cls="border-blue-200 bg-blue-50 text-blue-700" />
            <Card label="Fichas repetidas" value={r.fichasRepetidas} hint="Fichas além da primeira de cada cliente (mesmo CPF)." cls="border-amber-200 bg-amber-50 text-amber-700" />
            <Card label="Clientes com 2+ fichas" value={r.clientesComRepeticao} hint="Quantas pessoas tiveram mais de uma ficha." cls="border-purple-200 bg-purple-50 text-purple-700" />
          </div>

          {/* Barra de proporção */}
          <div>
            <div className="mb-1 flex justify-between text-xs text-gray-500"><span>{pctUnicos}% das fichas são de clientes diferentes</span><span>{100 - pctUnicos}% repetidas</span></div>
            <div className="flex h-3 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full bg-blue-500" style={{ width: `${pctUnicos}%` }} />
              {r.refeitas > 0 && <div className="h-full bg-amber-400" style={{ width: `${(r.refeitas / r.totalFichas) * 100}%` }} title="Alterações (refeitas)" />}
              {r.novasDoMesmoCliente > 0 && <div className="h-full bg-amber-600" style={{ width: `${(r.novasDoMesmoCliente / r.totalFichas) * 100}%` }} title="Fichas novas do mesmo cliente" />}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-gray-500">
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-blue-500" />1ª ficha de cada cliente</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-amber-400" />Alterações (refeitas)</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-amber-600" />Ficha nova do mesmo cliente</span>
            </div>
            {r.semDocumento > 0 && <p className="mt-2 flex items-start gap-1 text-xs text-gray-500"><Info size={12} className="mt-0.5 shrink-0" />{pl(r.semDocumento, 'ficha está', 'fichas estão')} sem CPF/CNPJ preenchido; nelas o cliente é identificado pelo cadastro.</p>}
          </div>

          {/* Linha do tempo */}
          {r.serie.length > 1 && (
            <div>
              <p className="mb-1 text-sm font-semibold text-gray-800">Como as fichas se distribuíram ({GRAN_LABEL[r.granularidade]})</p>
              <p className="mb-2 text-xs text-gray-500">Em cada linha o cliente conta uma vez naquela data. Se o mesmo CPF voltou em {r.granularidade === 'mes' ? 'outro mês' : r.granularidade === 'semana' ? 'outra semana' : 'outro dia'}, ele aparece nas duas linhas — por isso a soma da coluna &quot;Clientes&quot; pode ser maior que o total de clientes diferentes do período.</p>
              <div className="max-h-80 overflow-auto rounded-lg border border-gray-100">
                <table className="min-w-full divide-y divide-gray-100 text-sm">
                  <thead className="sticky top-0 bg-gray-50"><tr>{['Período', 'Fichas', 'Clientes', 'Repetidas', ''].map((h, i) => (<th key={i} className={cn('px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500', i === 0 ? 'text-left' : 'text-right', i === 4 && 'w-1/3')}>{h}</th>))}</tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {r.serie.map((s) => (
                      <tr key={s.chave} className={cn(s.fichas === 0 && 'text-gray-400')}>
                        <td className="whitespace-nowrap px-3 py-1.5 text-gray-700">{s.rotulo}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{s.fichas}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-blue-700">{s.clientes}</td>
                        <td className={cn('px-3 py-1.5 text-right tabular-nums', s.repetidas > 0 ? 'font-semibold text-amber-700' : '')}>{s.repetidas}</td>
                        <td className="px-3 py-1.5">
                          <div className="flex h-2.5 overflow-hidden rounded bg-gray-100" style={{ width: `${(s.fichas / serieMax) * 100}%` }}>
                            <div className="h-full bg-blue-500" style={{ width: s.fichas ? `${(s.clientes / s.fichas) * 100}%` : 0 }} />
                            <div className="h-full bg-amber-500" style={{ width: s.fichas ? `${(s.repetidas / s.fichas) * 100}%` : 0 }} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Clientes com mais de uma ficha */}
          {r.repetidos.length > 0 && (
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-gray-800"><Copy size={14} className="text-amber-600" />Clientes com mais de uma ficha</p>
              <p className="mb-2 text-xs text-gray-500">Clique no cliente para ver as fichas dele. O CPF aparece mascarado (LGPD).</p>
              <div className="divide-y divide-gray-100 rounded-lg border border-gray-100">
                {r.repetidos.map((c) => {
                  const open = aberto === c.chave
                  return (
                    <div key={c.chave}>
                      <button type="button" onClick={() => setAberto(open ? null : c.chave)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50">
                        {open ? <ChevronDown size={14} className="shrink-0 text-gray-400" /> : <ChevronRight size={14} className="shrink-0 text-gray-400" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900">{c.nome}</span>
                          <span className="block text-[11px] text-gray-500">{c.tipoDocumento === 'SEM_DOCUMENTO' ? c.documento : `${c.tipoDocumento} ${c.documento}`} · de {dataBR(c.primeira)} a {dataBR(c.ultima)}</span>
                        </span>
                        <span className="shrink-0 text-right text-xs text-gray-600">
                          <b className="text-sm text-amber-700">{c.fichas} fichas</b>
                          <span className="block text-[11px] text-gray-500">{c.refeitas > 0 ? pl(c.refeitas, 'alteração', 'alterações') : 'sem alteração'}{c.fichas - 1 - c.refeitas > 0 ? ` · ${pl(c.fichas - 1 - c.refeitas, 'nova', 'novas')}` : ''}</span>
                        </span>
                      </button>
                      {open && (
                        <ol className="space-y-1 bg-gray-50/60 px-10 pb-3 pt-1 text-xs">
                          {c.lista.map((f, i) => (
                            <li key={f.id} className="flex flex-wrap items-center gap-2">
                              <span className="w-12 text-gray-400">{i === 0 ? '1ª' : `${i + 1}ª`}</span>
                              <Link href={`/financiamento/fichas/${f.id}`} className="font-medium text-brand-700 hover:underline">{f.code ?? 'ficha'}</Link>
                              <span className="text-gray-500">{dataHoraBR(f.createdAt)}</span>
                              <span className="rounded bg-white px-1.5 py-0.5 text-gray-600 ring-1 ring-gray-200">{STATUS_LABEL[f.status] ?? f.status}</span>
                              {i === 0 ? <span className="text-gray-400">original</span> : f.refeita ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">alteração (refeita)</span> : <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700 ring-1 ring-amber-200">ficha nova do mesmo CPF</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function Card({ label, value, hint, cls }: { label: string; value: number; hint: string; cls: string }) {
  return (
    <div className={cn('rounded-xl border p-3.5', cls)}>
      <p className="text-xs font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value.toLocaleString('pt-BR')}</p>
      <p className="mt-0.5 text-[11px] leading-snug opacity-75">{hint}</p>
    </div>
  )
}
