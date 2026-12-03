'use client'
// =============================================================================
// Acompanhamento dos leads da Unidas que o sistema tirou do atraso (botão
// "Colocar leads em dia" da extensão). Na Ficha Única eles já estão em dia
// (Ligação amanhã 20:00), mas o vendedor ainda precisa falar com o cliente.
// "Feito" tira da lista aqui e na extensão.
//   <UnidasEmDiaCard />              → lista (tela de Leads); some se vazia
//   <UnidasEmDiaCard leadId="..." /> → aviso só deste lead (ficha do lead)
// =============================================================================
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronUp, Loader2, Timer } from 'lucide-react'
import { WhatsAppPhone } from '@/components/crm/WhatsAppPhone'

interface Item {
  leadId: string; leadNumber: number | null; cliente: string; telefone: string | null
  unidasId: string | null; etapa: string | null; veiculo: string | null
  desde: string; agendadoPara: string | null; vezes: number
}

const fmt = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}

export function UnidasEmDiaCard({ leadId, onChange }: { leadId?: string; onChange?: () => void }) {
  const [itens, setItens] = useState<Item[] | null>(null)
  const [aberto, setAberto] = useState(false)
  const [salvando, setSalvando] = useState<string | null>(null)
  const [obs, setObs] = useState<Record<string, string>>({})
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    fetch('/api/crm/unidas-em-dia', { credentials: 'include' })
      .then((r) => r.json())
      .then((b) => { if (vivo) setItens(b?.success ? (b.data as Item[]) : []) })
      .catch(() => { if (vivo) setItens([]) })
    return () => { vivo = false }
  }, [])

  const feito = async (id: string) => {
    setSalvando(id); setErro(null)
    try {
      const r = await fetch('/api/crm/unidas-em-dia', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId: id, observacao: obs[id] || null }),
      })
      const b = await r.json().catch(() => ({}))
      if (!r.ok || !b?.success) throw new Error(b?.error || 'Falha ao salvar.')
      setItens((xs) => (xs ?? []).filter((x) => x.leadId !== id))
      onChange?.()
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha ao salvar.') } finally { setSalvando(null) }
  }

  if (!itens) return null
  const lista = leadId ? itens.filter((x) => x.leadId === leadId) : itens
  if (!lista.length) return null

  if (leadId) {
    const it = lista[0]
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700/60 dark:bg-amber-950/30">
        <div className="flex flex-wrap items-center gap-2">
          <Timer size={15} className="text-amber-600" />
          <span className="font-semibold text-amber-900 dark:text-amber-200">Tirado do atraso pelo sistema em {fmt(it.desde)}</span>
          <span className="text-xs text-amber-800/80 dark:text-amber-300/80">Ligação agendada na Ficha Única: {fmt(it.agendadoPara)}. Fale com o cliente e marque como feito.</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input value={obs[it.leadId] ?? ''} onChange={(e) => setObs((o) => ({ ...o, [it.leadId]: e.target.value }))}
            placeholder="Observação (opcional)" className="input h-8 min-w-[200px] flex-1 text-xs" />
          <button onClick={() => void feito(it.leadId)} disabled={salvando === it.leadId} className="btn-primary h-8 text-xs">
            {salvando === it.leadId ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}Feito, sair do acompanhamento
          </button>
        </div>
        {erro && <p className="mt-1 text-xs text-red-600">{erro}</p>}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-950/30">
      <button onClick={() => setAberto((v) => !v)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
        <Timer size={15} className="text-amber-600" />
        <span className="text-sm font-semibold text-amber-900 dark:text-amber-200">Acompanhar: {lista.length} lead{lista.length > 1 ? 's' : ''} da Unidas tirado{lista.length > 1 ? 's' : ''} do atraso pelo sistema</span>
        <span className="flex-1" />
        {aberto ? <ChevronUp size={15} className="text-amber-700" /> : <ChevronDown size={15} className="text-amber-700" />}
      </button>
      {aberto && (
        <ul className="divide-y divide-amber-200 border-t border-amber-200 dark:divide-amber-800/50 dark:border-amber-800/50">
          {lista.map((it) => (
            <li key={it.leadId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
              <Link href={`/crm/leads/${it.leadId}`} className="min-w-[140px] font-semibold text-gray-900 hover:underline dark:text-white">
                {it.cliente || 'Cliente'}{it.leadNumber ? <span className="ml-1 font-normal text-gray-500">#{it.leadNumber}</span> : null}
              </Link>
              <WhatsAppPhone phone={it.telefone} iconSize={11} />
              <span className="text-gray-600 dark:text-gray-400">Ligação na Ficha Única: {fmt(it.agendadoPara)}</span>
              {it.vezes > 1 && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-900">{it.vezes}ª vez</span>}
              <span className="flex-1" />
              <input value={obs[it.leadId] ?? ''} onChange={(e) => setObs((o) => ({ ...o, [it.leadId]: e.target.value }))}
                placeholder="Observação (opcional)" className="input h-7 w-44 text-xs" />
              <button onClick={() => void feito(it.leadId)} disabled={salvando === it.leadId} className="btn-primary h-7 text-xs">
                {salvando === it.leadId ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}Feito
              </button>
            </li>
          ))}
        </ul>
      )}
      {erro && <p className="px-3 pb-2 text-xs text-red-600">{erro}</p>}
    </div>
  )
}
