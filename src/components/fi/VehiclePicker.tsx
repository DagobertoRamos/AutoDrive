'use client'

// =============================================================================
// Carro da ficha F&I: busca em todo o cadastro da loja (inclusive carro fora do
// site, vendido ou inativo) e, se não achar, cadastro manual no AutoDrive.
// =============================================================================

import { useRef, useState } from 'react'
import { Car, Plus, Search } from 'lucide-react'
import { Alert, api, brlOrDash, btnPrimary, btnSecondary } from './ui'

export interface PickedCar { id: string; title: string; salePrice: number | null }
interface CarRow { id: string; brand: string | null; model: string | null; version: string | null; year: number | null; modelYear: number | null; plate: string | null; km: number | null; color: string | null; salePrice: number | null; stockStatus: string | null; active: boolean; reused?: boolean }

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20'
export const carTitle = (c: Pick<CarRow, 'brand' | 'model' | 'version' | 'year' | 'modelYear'>) =>
  [c.brand, c.model, c.version].filter(Boolean).join(' ') + (c.year || c.modelYear ? ` ${c.year ?? ''}/${c.modelYear ?? ''}` : '')
const STATUS: Record<string, string> = { DISPONIVEL: 'No estoque', EM_PROMOCAO: 'Em promoção', VENDIDO: 'Vendido', RESERVADO: 'Reservado', EM_NEGOCIACAO: 'Em negociação', BLOQUEADO: 'Bloqueado', EM_SERVICO: 'Em serviço' }
const digits = (s: string) => s.replace(/\D/g, '')
const maskMoney = (raw: string) => { const d = digits(raw); if (!d) return ''; return (Number(d) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
const moneyNum = (s: string) => (s ? Number(digits(s)) / 100 : null)

function toPicked(c: CarRow): PickedCar { return { id: c.id, title: carTitle(c), salePrice: c.salePrice } }

export function VehiclePicker({ current, onPick, proposalCode }: { current: string | null; onPick: (c: PickedCar) => void; proposalCode?: string | null }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<CarRow[]>([])
  const [searching, setSearching] = useState(false)
  const [manual, setManual] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const onSearch = (text: string) => {
    setQ(text)
    if (timer.current) clearTimeout(timer.current)
    if (text.trim().length < 2) { setResults([]); setSearching(false); return }
    setSearching(true)
    timer.current = setTimeout(async () => {
      const r = await api<CarRow[]>(`/api/financing/vehicles?search=${encodeURIComponent(text.trim())}`)
      setSearching(false)
      setResults(r.ok && Array.isArray(r.data) ? r.data : [])
    }, 300)
  }

  return (
    <div>
      <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
        <Car size={16} className="shrink-0 text-gray-500" />
        <span className="truncate font-medium text-gray-900">{current || 'Nenhum carro escolhido'}</span>
      </div>
      {!manual && (
        <>
          <div className="relative mt-2">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className={`${input} pl-9`} placeholder="Buscar carro por modelo, placa ou ano (inclui fora do site)" value={q} onChange={(e) => onSearch(e.target.value)} />
          </div>
          {(searching || results.length > 0 || q.trim().length >= 2) && (
            <ul className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white text-sm">
              {searching && <li className="px-3 py-2 text-xs text-gray-500">Buscando…</li>}
              {results.map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-gray-50" onClick={() => { onPick(toPicked(c)); setQ(''); setResults([]) }}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-gray-900">{carTitle(c)}</span>
                      <span className="block text-xs text-gray-500">{[c.plate, c.km != null ? `${c.km.toLocaleString('pt-BR')} km` : null, c.color, c.active ? (c.stockStatus ? STATUS[c.stockStatus] ?? c.stockStatus : null) : 'Inativo / fora do site'].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{brlOrDash(c.salePrice)}</span>
                  </button>
                </li>
              ))}
              {!searching && !results.length && q.trim().length >= 2 && <li className="px-3 py-2 text-xs text-gray-500">Nenhum carro encontrado.</li>}
            </ul>
          )}
          <button type="button" onClick={() => setManual(true)} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline"><Plus size={15} />Cadastrar carro manualmente</button>
        </>
      )}
      {manual && <ManualCarForm proposalCode={proposalCode} onCancel={() => setManual(false)} onSaved={(c) => { onPick(c); setManual(false); setQ(''); setResults([]) }} />}
    </div>
  )
}

function ManualCarForm({ onCancel, onSaved, proposalCode }: { onCancel: () => void; onSaved: (c: PickedCar) => void; proposalCode?: string | null }) {
  const [f, setF] = useState({ brand: '', model: '', version: '', year: '', modelYear: '', plate: '', km: '', color: '', salePrice: '' })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }))

  const save = async () => {
    setErr(null)
    if (!f.brand.trim() || !f.model.trim()) { setErr('Informe marca e modelo.'); return }
    const year = f.year ? Number(digits(f.year)) : null
    const modelYear = f.modelYear ? Number(digits(f.modelYear)) : null
    setBusy(true)
    const r = await api<CarRow>('/api/financing/vehicles', {
      method: 'POST',
      body: {
        brand: f.brand, model: f.model, version: f.version || null, year, modelYear,
        plate: f.plate || null, km: f.km ? Number(digits(f.km)) : null, color: f.color || null,
        salePrice: moneyNum(f.salePrice), proposalCode: proposalCode ?? null,
      },
    })
    setBusy(false)
    if (!r.ok || !r.data) { setErr(r.error); return }
    onSaved(toPicked(r.data))
  }

  return (
    <div className="mt-2 space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3 text-sm">
      <p className="text-xs text-gray-600">O carro fica cadastrado no AutoDrive como <b>reservado, fora do estoque</b> — não vai para o site nem para os anúncios.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Marca *</span><input className={input} value={f.brand} onChange={set('brand')} placeholder="Ex.: Toyota" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Modelo *</span><input className={input} value={f.model} onChange={set('model')} placeholder="Ex.: Corolla" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Versão</span><input className={input} value={f.version} onChange={set('version')} placeholder="Ex.: XEi 2.0" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Ano fabricação</span><input className={input} inputMode="numeric" maxLength={4} value={f.year} onChange={set('year')} placeholder="2022" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Ano modelo</span><input className={input} inputMode="numeric" maxLength={4} value={f.modelYear} onChange={set('modelYear')} placeholder="2023" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Placa</span><input className={input} value={f.plate} onChange={(e) => setF((s) => ({ ...s, plate: e.target.value.toUpperCase() }))} maxLength={8} placeholder="ABC1D23" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">KM</span><input className={input} inputMode="numeric" value={f.km} onChange={set('km')} placeholder="45000" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Cor</span><input className={input} value={f.color} onChange={set('color')} placeholder="Prata" /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Valor de venda</span><input className={input} inputMode="numeric" value={f.salePrice} onChange={(e) => setF((s) => ({ ...s, salePrice: maskMoney(e.target.value) }))} placeholder="0,00" /></label>
      </div>
      {err && <Alert tone="danger">{err}</Alert>}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnSecondary} onClick={onCancel}>Voltar para a busca</button>
        <button type="button" className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Cadastrando…' : 'Cadastrar e usar na ficha'}</button>
      </div>
    </div>
  )
}
