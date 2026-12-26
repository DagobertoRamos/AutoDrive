'use client'

// Metas do mês em grade: loja, unidades e vendedores × produto. Vazio = sem meta.

import { useCallback, useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { cn } from '@/lib/utils'
import { HelpHint } from '@/components/ui/help-hint'

const COLS = [
  ['SALES_EXCHANGE', 'Vendas'], ['TRADE_IN', 'Trocas'], ['PURCHASE', 'Compras'], ['CONSIGNMENT', 'Consig.'],
  ['DOCUMENTATION', 'Docs'], ['EXTENDED_WARRANTY', 'Garantias'], ['PAYMENT_INSURANCE', 'SPF'], ['CAR_INSURANCE', 'Seg. carro'],
] as const
interface Row { scope: string; id: string | null; name: string; sub: string | null; values: Record<string, number | null>; /** Meta do cargo, usada quando o vendedor não tem a dele. */ inherited?: Record<string, number | null> }
const keyOf = (r: Row, type: string) => `${r.scope}|${r.id ?? ''}|${type}`

export function MonthlyGoalsGrid({ onSaved }: { onSaved: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const json = await (await fetch('/api/goals/mensal', { cache: 'no-store' })).json()
      if (!json.success) throw new Error(json.error)
      setRows(json.data.rows)
    } catch (e) { setMsg({ ok: false, text: (e instanceof Error && e.message) || 'Não foi possível carregar as metas.' }) }
  }, [])
  useEffect(() => { load() }, [load])

  const changes = (rows ?? []).flatMap((r) => COLS.flatMap(([type]) => {
    const v = edits[keyOf(r, type)]
    if (v === undefined) return []
    const target = v.trim() === '' ? null : Number(v)
    return target === r.values[type] ? [] : [{ scope: r.scope, id: r.id, type, target }]
  }))

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const res = await fetch('/api/goals/mensal', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error)
      await load()
      setEdits({})
      setMsg({ ok: true, text: 'Metas salvas.' })
      onSaved()
    } catch (e) { setMsg({ ok: false, text: (e instanceof Error && e.message) || 'Não foi possível salvar.' }) } finally { setSaving(false) }
  }

  return (
    <section className="card min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-gray-900">Metas do mês <HelpHint text="Valem todo mês até serem alteradas e aparecem no dashboard de cada vendedor. A meta do vendedor vence a de “Todos os vendedores” (número claro no campo vazio)." /></h2>
        <div className="flex items-center gap-3">
          {msg && <span role="status" className={cn('text-sm', msg.ok ? 'text-emerald-700' : 'text-red-700')}>{msg.text}</span>}
          <button type="button" onClick={save} disabled={saving || changes.length === 0} className="btn-primary py-2 disabled:opacity-50"><Save size={15} />{saving ? 'Salvando...' : 'Salvar metas'}</button>
        </div>
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 z-20 bg-gray-50">
            <tr className="text-xs font-semibold text-gray-600">
              <th className="sticky left-0 z-10 bg-gray-50 px-5 py-2.5 text-left">Quem</th>
              {COLS.map(([t, l]) => <th key={t} className="whitespace-nowrap px-2 py-2.5 text-center">{l}</th>)}
            </tr>
          </thead>
          <tbody>
            {!rows ? (
              <tr><td colSpan={9} className="px-5 py-10 text-center text-gray-500">{msg ? '—' : 'Carregando...'}</td></tr>
            ) : rows.map((r) => (
              <tr key={`${r.scope}${r.id}`} className={cn('border-t border-gray-100', r.scope !== 'USER' && 'bg-gray-50/60')}>
                <td className={cn('sticky left-0 max-w-[11rem] px-5 py-1.5 sm:max-w-none', r.scope === 'USER' ? 'bg-white' : 'bg-gray-50')}>
                  <p className="truncate font-medium text-gray-900">{r.name}</p>
                  {r.sub && <p className="truncate text-xs text-gray-500">{r.sub}</p>}
                </td>
                {COLS.map(([type, label]) => {
                  const k = keyOf(r, type)
                  return (
                    <td key={type} className="px-2 py-1.5 text-center">
                      <input
                        type="number" min={0} max={99999} step={1} inputMode="numeric" aria-label={`${label} de ${r.name}`} placeholder={r.inherited?.[type]?.toString() ?? ''}
                        className="input mx-auto w-16 px-2 py-1.5 text-center tabular-nums placeholder:text-gray-400"
                        value={edits[k] ?? (r.values[type] ?? '')} onChange={(e) => setEdits({ ...edits, [k]: e.target.value })}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
