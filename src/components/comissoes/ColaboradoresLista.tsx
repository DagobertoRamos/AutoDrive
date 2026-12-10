'use client'

// =============================================================================
// ColaboradoresLista — visão da gestão (quem vê a loja toda) dos pagamentos dos
// colaboradores: nome, cargo, valor do próximo pagamento (dia 30) ou, para o
// desligado, o último pago. Clicar abre a ficha do colaborador (resumo, extrato,
// trimestral, histórico). GET /api/commissions/colaboradores.
// =============================================================================

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Pagamento { data: string; total: number }
interface Linha {
  earner: string; userId: string | null; nome: string; cargo: string | null; desligado: boolean
  aPagar: { valor: number; pagamentoEm: string; period: string } | null
  ultimoPago: Pagamento | null
  provisao?: { total: number; fichas: number }
}
interface Dados { colaboradores: Linha[]; total: number; provisao?: number; pagamentoEm: string | null; period: string; meuUserId: string }

const fmt = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const mesTxt = (p: string) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}` }

export default function ColaboradoresLista({ aba, titulo }: { aba?: 'resumo' | 'extrato' | 'trimestral' | 'historico'; titulo?: string }) {
  const router = useRouter()
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [verDesligados, setVerDesligados] = useState(false)

  useEffect(() => {
    let vivo = true
    fetch('/api/commissions/colaboradores', { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => { if (vivo) { if (j.success) setDados(j.data); else setErro(j.error ?? 'Não foi possível carregar os colaboradores.') } })
      .catch(() => { if (vivo) setErro('Não foi possível carregar os colaboradores.') })
    return () => { vivo = false }
  }, [])

  const linhas = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (dados?.colaboradores ?? []).filter((l) => (verDesligados || !l.desligado) && (!t || l.nome.toLowerCase().includes(t) || (l.cargo ?? '').toLowerCase().includes(t)))
  }, [dados, q, verDesligados])
  const desligados = (dados?.colaboradores ?? []).filter((l) => l.desligado).length

  const abrir = (l: Linha) => router.push(`/comissoes/colaborador?earner=${encodeURIComponent(l.earner)}${aba ? `&aba=${aba}` : ''}`)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {titulo && <p className="text-sm font-semibold text-gray-800">{titulo}</p>}
          <p className="text-xs text-gray-500">
            {dados?.pagamentoEm ? <>Próximo pagamento em <b>{dia(dados.pagamentoEm)}</b> (mês trabalhado: {mesTxt(dados.period)}) · total <b className="text-brand-700">{fmt(dados.total)}</b>{(dados.provisao ?? 0) > 0 && <> · provisão (não faturadas) <b className="text-amber-700">{fmt(dados.provisao!)}</b></>}</> : 'Carregando…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {desligados > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={verDesligados} onChange={(e) => setVerDesligados(e.target.checked)} /> Mostrar desligados ({desligados})
            </label>
          )}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar colaborador" className="input w-56" />
        </div>
      </div>

      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              <th className="px-4 py-3 text-left">Colaborador</th>
              <th className="px-4 py-3 text-right">A pagar</th>
              <th className="hidden px-4 py-3 text-right md:table-cell">Provisão</th>
              <th className="hidden px-4 py-3 text-right sm:table-cell">Último pago</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!dados && !erro ? (
              Array.from({ length: 3 }).map((_, i) => <tr key={i}>{Array.from({ length: 5 }).map((__, j) => <td key={j} className="px-4 py-3"><div className="h-4 animate-pulse rounded bg-gray-200" /></td>)}</tr>)
            ) : linhas.length === 0 ? (
              <tr><td colSpan={5} className="py-12 text-center text-sm text-gray-400"><Users size={28} strokeWidth={1} className="mx-auto mb-2 text-gray-300" />Nenhum colaborador.</td></tr>
            ) : linhas.map((l) => (
              <tr key={l.earner} onClick={() => abrir(l)} className="cursor-pointer hover:bg-brand-50/50" title="Abrir extrato, resumo e histórico">
                <td className="px-4 py-3">
                  <p className="font-medium text-gray-900">
                    {l.nome}
                    {l.userId === dados?.meuUserId && <span className="ml-1.5 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-gray-500">você</span>}
                    {l.desligado && <span className="ml-1.5 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-600">desligado</span>}
                  </p>
                  <p className="text-xs text-gray-500">{l.cargo ?? '—'}</p>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {l.desligado ? (
                    <>
                      <p className="font-semibold tabular-nums text-gray-700">{l.ultimoPago ? fmt(l.ultimoPago.total) : '—'}</p>
                      <p className="text-xs text-gray-500">{l.ultimoPago ? `último pago em ${dia(l.ultimoPago.data)}` : 'nenhum pagamento registrado'}</p>
                    </>
                  ) : (
                    <>
                      <p className={cn('font-bold tabular-nums', (l.aPagar?.valor ?? 0) > 0 ? 'text-brand-700' : 'text-gray-400')}>{fmt(l.aPagar?.valor ?? 0)}</p>
                      <p className="text-xs text-gray-500">{l.aPagar ? `em ${dia(l.aPagar.pagamentoEm)}` : '—'}</p>
                    </>
                  )}
                </td>
                <td className="hidden whitespace-nowrap px-4 py-3 text-right md:table-cell">
                  {l.provisao && l.provisao.total > 0 ? (
                    <><p className="tabular-nums text-amber-700">{fmt(l.provisao.total)}</p><p className="text-xs text-gray-500">{l.provisao.fichas} ficha(s) não faturada(s)</p></>
                  ) : <span className="text-gray-300">—</span>}
                </td>
                <td className="hidden whitespace-nowrap px-4 py-3 text-right sm:table-cell">
                  {l.ultimoPago ? (
                    <><p className="tabular-nums text-gray-700">{fmt(l.ultimoPago.total)}</p><p className="text-xs text-gray-500">{dia(l.ultimoPago.data)}</p></>
                  ) : <span className="text-gray-300">—</span>}
                </td>
                <td className="pr-3 text-gray-300"><ChevronRight size={16} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-gray-400">A pagar = prévia do próximo dia de pagamento (salário + comissões + DSR + trimestral do dia − INSS − IRRF). Provisão = fichas ainda não faturadas (comissão + agregados se faturassem hoje); entram no extrato no faturamento. Desligado mostra o último valor pago.</p>
    </div>
  )
}
