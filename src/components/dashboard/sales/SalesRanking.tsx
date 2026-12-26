'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight, Trophy } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SalesDashboard } from '@/lib/sales/dashboard'

const MEDAL = ['bg-amber-100 text-amber-800', 'bg-slate-200 text-slate-800', 'bg-orange-100 text-orange-800']
const TOP = 8

export function SalesRanking({ data }: { data: NonNullable<SalesDashboard['ranking']> }) {
  const [all, setAll] = useState(false)
  const best = data.rows[0]?.vendas ?? 0
  const top = all ? data.rows : data.rows.slice(0, TOP)
  const me = data.rows.find((r) => r.isMe)
  const rows = me && !top.includes(me) ? [...top, me] : top

  return (
    <section className="card flex min-w-0 flex-col p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><Trophy size={18} className="text-amber-500" />Ranking de vendas</h2>
        <Link href="/ranking/geral" className="flex items-center gap-0.5 text-xs font-semibold text-brand-700 hover:underline">Por pontos <ChevronRight size={12} /></Link>
      </div>
      <p className="mt-0.5 text-xs text-gray-500">{data.label}</p>
      {data.rows.length === 0 || best === 0 ? (
        <p className="flex flex-1 items-center justify-center py-10 text-sm text-gray-500">Nenhuma venda no período.</p>
      ) : (
        <ol className="mt-3 space-y-1">
          {rows.map((r) => (
            <li key={r.sellerId} className={cn('flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm', r.isMe && 'bg-brand-50 ring-1 ring-brand-200')}>
              <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums', (r.vendas > 0 && MEDAL[r.pos - 1]) || 'bg-gray-100 text-gray-600')}>{r.pos}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={cn('truncate text-gray-800', r.isMe && 'font-semibold text-gray-900')}>{r.name}{r.isMe && ' (você)'}</span>
                  <span className="shrink-0 tabular-nums text-gray-900">
                    <strong>{r.vendas}</strong>
                    {r.prev != null && <span className="ml-1.5 text-xs text-gray-500" title={`Até o mesmo ponto de ${data.prevLabel}`}>antes {r.prev}</span>}
                  </span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-gray-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(r.vendas / best) * 100}%` }} /></div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {best > 0 && data.rows.length > TOP && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 self-start text-xs font-semibold text-brand-700 hover:underline">{all ? 'Mostrar menos' : `Ver todos (${data.rows.length})`}</button>
      )}
    </section>
  )
}
