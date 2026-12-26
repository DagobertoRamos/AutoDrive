'use client'

// Configurações do dashboard (de cada colaborador): período dos carros vendidos,
// comparativo que abre primeiro e quais cards aparecem.

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { METRIC_LABEL, SALES_METRICS } from '@/lib/sales/metrics-core'
import { CAR_PERIODS, COMPARISONS, type CarPeriod } from '@/lib/sales/periods-core'
import type { SalesPrefs } from '@/lib/sales/prefs'

export function SalesSettings({ prefs, onClose, onSaved }: { prefs: SalesPrefs; onClose: () => void; onSaved: (p: SalesPrefs) => void }) {
  const [form, setForm] = useState(prefs)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const save = async () => {
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/dashboard/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error)
      onSaved(json.data)
    } catch (e) {
      setError((e instanceof Error && e.message) || 'Não foi possível salvar.')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Configurar dashboard">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-900">Configurar dashboard</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="space-y-4 px-5 py-4">
          <label className="block text-sm font-medium text-gray-700">
            Carros vendidos
            <select className="input mt-1.5" value={form.carros} onChange={(e) => setForm({ ...form, carros: e.target.value as CarPeriod })}>
              {CAR_PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Comparativo padrão
            <select className="input mt-1.5" value={form.comparar} onChange={(e) => setForm({ ...form, comparar: e.target.value })}>
              {COMPARISONS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          <fieldset>
            <legend className="text-sm font-medium text-gray-700">Cards visíveis</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {SALES_METRICS.filter((m) => m !== 'vendas').map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox" className="h-4 w-4 accent-brand-700" checked={!form.ocultos.includes(m)}
                    onChange={(e) => setForm({ ...form, ocultos: e.target.checked ? form.ocultos.filter((x) => x !== m) : [...form.ocultos, m] })}
                  />
                  {METRIC_LABEL[m]}
                </label>
              ))}
            </div>
          </fieldset>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-3 border-t border-gray-100 px-5 py-4">
          <button type="button" onClick={onClose} className="btn-secondary">Cancelar</button>
          <button type="button" onClick={save} disabled={saving} className="btn-primary">{saving ? 'Salvando...' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  )
}
