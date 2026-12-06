'use client'

// =============================================================================
// Ficha › Acompanhamento FANDI — o que o robô leu no monitor do FANDI:
// situação, coligadas (uma por banco), histórico e mensagens. Quando o robô não
// consegue achar a ficha com certeza, a loja informa o código da operação aqui.
// =============================================================================

import { useState } from 'react'
import { Bot, ChevronDown, ChevronUp, Link2, RefreshCw } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { Alert, api, brlOrDash, btnSecondary } from './ui'

interface Op { id: number; banco?: string | null; situacao?: string | null; grupo?: string | null; parcela?: number | null; prazo?: number | null; entrada?: number | null; financiado?: number | null; alteradoEm?: string | null }
interface Monitor {
  operacaoId?: number | null; lidoEm?: string | null; situacao?: string | null; banco?: string | null; texto?: string | null; statusFandi?: string | null
  faturada?: boolean; lider?: Op | null; coligadas?: Op[]; aprovacao?: { banco?: string | null; parcela?: number | null; prazo?: number | null; taxa?: number | null; validadeDias?: number | null; contrato?: string | null } | null
  historico?: { em?: string | null; situacao?: string | null; etapa?: string | null; usuario?: string | null }[]
  mensagens?: { id: number; em?: string | null; de?: string | null; texto?: string | null }[]
  aviso?: string | null; candidatos?: number[]
}

const haQuanto = (iso: string | null | undefined) => {
  if (!iso) return ''
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return 'agora há pouco'
  if (min < 60) return `há ${min} min`
  const h = Math.round(min / 60)
  return h < 24 ? `há ${h} h` : `em ${new Date(iso).toLocaleDateString('pt-BR')}`
}
const corGrupo = (g?: string | null, s?: string | null) => {
  if (/ORIGINAL/i.test(s ?? '')) return 'bg-gray-100 text-gray-600'
  switch ((g ?? '').toUpperCase()) {
    case 'AP': case 'FT': return 'bg-emerald-100 text-emerald-800'
    case 'R': return 'bg-red-100 text-red-700'
    case 'C': return 'bg-gray-200 text-gray-700'
    case 'F': return 'bg-sky-100 text-sky-800'
    default: return /RECUS/i.test(s ?? '') ? 'bg-red-100 text-red-700' : /APROV|PAGO/i.test(s ?? '') ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
  }
}

export function FandiMonitorPanel({ view, canEdit, onDone }: { view: ProposalView; canEdit: boolean; onDone: () => void }) {
  const b = view.banks.find((x) => (x.bankName ?? '').toUpperCase().includes('FANDI'))
  const a = b?.current
  const fandiEnviado = !!(a?.terms as { fandi?: { enviado?: boolean } } | null)?.fandi?.enviado
  const m = ((a?.terms as { fandiMonitor?: Monitor } | null)?.fandiMonitor ?? null)
  const [aberto, setAberto] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [pedido, setPedido] = useState(false)
  const falhou = a?.status === 'FALHA_ENVIO'
  if (!a || (!m && !fandiEnviado && !falhou)) return null
  const verValores = a.offer !== null // sem permissão de ver resultado, não mostra parcelas

  const vincular = async (op: string) => {
    setErro(null); setBusy(true)
    const r = await api(`/api/financing/proposals/${view.id}/fandi/vincular`, { method: 'POST', body: { submissionId: a.id, operacaoId: op } })
    setBusy(false)
    if (!r.ok) { setErro(r.error); return }
    setCodigo(''); onDone()
  }

  const conferir = async () => {
    setErro(null); setBusy(true)
    const r = await api('/api/financing/fandi/robo', { method: 'POST', body: {} })
    setBusy(false)
    if (!r.ok) { setErro(r.error); return }
    setPedido(true)
  }

  const ops = [...(m?.lider ? [m.lider] : []), ...(m?.coligadas ?? []).filter((c) => c.id !== m?.lider?.id)]
  const msgs = [...(m?.mensagens ?? [])].sort((x, y) => y.id - x.id)
  const hist = [...(m?.historico ?? [])].reverse()

  return (
    <section className="rounded-xl border border-gray-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900"><Bot size={15} className="text-brand-600" />Acompanhamento FANDI</h2>
        <span className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
          <span>
            {m?.operacaoId ? <>Operação <b className="text-gray-700">{m.operacaoId}</b> · </> : null}
            {m?.lidoEm ? `lido pelo robô ${haQuanto(m.lidoEm)}` : 'aguardando a primeira leitura do robô (a cada 1 min)'}
          </span>
          {canEdit && <button className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline disabled:opacity-50" disabled={busy || pedido} onClick={conferir}><RefreshCw size={12} />{pedido ? 'Pedido enviado' : 'Conferir no FANDI agora'}</button>}
        </span>
      </header>
      <div className="space-y-3 p-4">
        {m?.aviso && <Alert tone="warning">{m.aviso}{m.candidatos?.length ? <> Fichas encontradas: {m.candidatos.map((c, i) => (
          <button key={c} disabled={busy || !canEdit} onClick={() => vincular(String(c))} className="ml-1 font-semibold text-brand-700 underline disabled:no-underline disabled:opacity-60">{c}{i < m.candidatos!.length - 1 ? ',' : ''}</button>
        ))}</> : null}</Alert>}
        {erro && <Alert tone="danger">{erro}</Alert>}
        {pedido && <Alert tone="info">O robô vai ler o monitor do FANDI em até 1 minuto (quando estiver livre). Atualize a página em seguida.</Alert>}
        {falhou && !m?.texto && <p className="text-xs text-gray-600">O envio foi dado como falho{a.error ? ` (${a.error})` : ''}. O robô confere no monitor do FANDI se a ficha entrou mesmo assim; se entrou, a análise volta a valer sozinha.</p>}

        {m?.texto && (
          <p className="text-sm text-gray-800"><b>{m.texto}</b>
            {verValores && m.aprovacao?.taxa ? <span className="text-gray-500"> · taxa {m.aprovacao.taxa.toLocaleString('pt-BR')}% a.m.</span> : null}
            {m.aprovacao?.validadeDias ? <span className="text-gray-500"> · aprovação vale {m.aprovacao.validadeDias} dias</span> : null}
          </p>
        )}

        {ops.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-gray-500"><tr><th className="py-1 pr-3 font-medium">Banco</th><th className="py-1 pr-3 font-medium">Situação</th>{verValores && <th className="py-1 pr-3 font-medium">Parcela</th>}<th className="py-1 font-medium">Operação</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {ops.map((o) => (
                  <tr key={o.id}>
                    <td className="py-1.5 pr-3 font-medium text-gray-800">{o.banco || '—'}</td>
                    <td className="py-1.5 pr-3"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${corGrupo(o.grupo, o.situacao)}`}>{o.situacao || '—'}</span></td>
                    {verValores && <td className="py-1.5 pr-3 text-gray-700">{o.parcela ? `${o.prazo ? `${o.prazo}x ` : ''}${brlOrDash(o.parcela)}` : '—'}</td>}
                    <td className="py-1.5 text-gray-500">{o.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(msgs.length > 0 || hist.length > 0) && (
          <div>
            <button className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => setAberto((x) => !x)}>
              {aberto ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{aberto ? 'Esconder' : 'Ver'} mensagens ({msgs.length}) e histórico ({hist.length})
            </button>
            {aberto && (
              <div className="mt-2 grid gap-3 md:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-semibold text-gray-600">Mensagens</p>
                  {msgs.length ? <ul className="space-y-1.5">{msgs.map((x) => (
                    <li key={x.id} className="rounded-lg bg-gray-50 px-2.5 py-1.5 text-xs"><span className="text-gray-500">{x.em} · {x.de}</span><p className="text-gray-800">{x.texto}</p></li>
                  ))}</ul> : <p className="text-xs text-gray-500">Nenhuma.</p>}
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold text-gray-600">Histórico de situações</p>
                  {hist.length ? <ul className="space-y-1">{hist.map((x, i) => (
                    <li key={i} className="text-xs text-gray-700"><span className="text-gray-500">{x.em}</span> — <b>{x.situacao}</b>{x.etapa && x.etapa !== x.situacao ? ` (${x.etapa})` : ''}{x.usuario ? <span className="text-gray-500"> · {x.usuario}</span> : null}</li>
                  ))}</ul> : <p className="text-xs text-gray-500">Nenhum.</p>}
                </div>
              </div>
            )}
          </div>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-xs text-gray-600">
            <Link2 size={13} />{m?.operacaoId ? 'Ficha errada? Informe o código certo da operação no FANDI:' : 'Já sabe o código da operação no FANDI? Informe para o robô acompanhar:'}
            <input value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 9))} placeholder="ex.: 4590129" inputMode="numeric" className="w-28 rounded-lg border border-gray-300 px-2 py-1 text-xs" />
            <button className={btnSecondary} disabled={busy || codigo.length < 6} onClick={() => vincular(codigo)}>Vincular</button>
          </div>
        )}
      </div>
    </section>
  )
}
