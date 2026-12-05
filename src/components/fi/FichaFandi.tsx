'use client'

// =============================================================================
// Ficha › Editar operação (trocar o carro do estoque, valor, entrada, prazo) e
// Ficha › Disparar análise no FANDI (cada disparo abre uma análise NOVA).
// =============================================================================

import { useEffect, useRef, useState } from 'react'
import { Bot, Car, Monitor, Search, Send } from 'lucide-react'
import type { ProposalView } from '@/lib/finance/fi/read-model'
import { Alert, api, brlOrDash, btnPrimary, btnSecondary, Modal } from './ui'

interface StockCar { id: string; brand: string | null; model: string | null; version: string | null; year: number | null; modelYear: number | null; plate: string | null; km: number | null; color: string | null; salePrice: number | string | null; stockStatus: string | null }
const PRAZOS = [12, 18, 24, 30, 36, 42, 48, 54, 60]
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20'

const carTitle = (c: StockCar) => [c.brand, c.model, c.version].filter(Boolean).join(' ') + (c.year || c.modelYear ? ` ${c.year ?? ''}/${c.modelYear ?? ''}` : '')
const toNum = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0 }
const moneyIn = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const maskMoney = (raw: string) => { const d = raw.replace(/\D/g, ''); if (!d) return ''; return (Number(d) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
const newKey = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/** Editar operação: carro (busca no estoque), valor, entrada, prazo e observações. */
export function EditOperationModal({ view, onClose, onDone }: { view: ProposalView; onClose: () => void; onDone: () => void }) {
  const [car, setCar] = useState<{ id: string | null; title: string | null }>({ id: view.vehicle.vehicleId ?? null, title: view.vehicle.description ?? null })
  const [q, setQ] = useState('')
  const [results, setResults] = useState<StockCar[]>([])
  const [searching, setSearching] = useState(false)
  const [value, setValue] = useState(moneyIn(view.terms.vehicleValue))
  const [down, setDown] = useState(moneyIn(view.terms.downPayment))
  const [inst, setInst] = useState<number>(view.terms.installments ?? 48)
  const [manter, setManter] = useState<boolean>(!!view.manterEntrada)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const onSearch = (text: string) => {
    setQ(text)
    if (timer.current) clearTimeout(timer.current)
    if (text.trim().length < 2) { setResults([]); setSearching(false); return }
    setSearching(true)
    timer.current = setTimeout(async () => {
      const r = await api<StockCar[]>(`/api/vehicles?search=${encodeURIComponent(text.trim())}&limit=8`)
      setSearching(false)
      setResults(r.ok && Array.isArray(r.data) ? r.data : [])
    }, 300)
  }

  const vv = toNum(value), dp = toNum(down)
  const financed = Math.max(0, vv - dp)
  const pct = vv > 0 ? Math.round((dp / vv) * 100) : 0

  const save = async () => {
    setError(null)
    if (!car.id && !car.title) { setError('Escolha o carro.'); return }
    if (vv <= 0) { setError('Informe o valor do veículo.'); return }
    if (dp > vv) { setError('A entrada não pode ser maior que o valor do veículo.'); return }
    setSaving(true)
    const r = await api(`/api/financing/proposals/${view.id}`, {
      method: 'PATCH',
      body: { vehicleId: car.id, vehicle: car.title, vehicleValue: vv, downPayment: dp, amountRequested: financed, installments: inst, ...(manter !== !!view.manterEntrada ? { manterEntrada: manter } : {}), revision: view.revision },
    })
    setSaving(false)
    if (!r.ok) { setError(r.error); return }
    onDone(); onClose()
  }

  return (
    <Modal title="Editar operação" onClose={onClose} wide footer={<>
      <button className={btnSecondary} onClick={onClose}>Cancelar</button>
      <button className={btnPrimary} disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar'}</button>
    </>}>
      <div className="space-y-4 text-sm">
        <div>
          <p className="mb-1 text-xs font-semibold text-gray-600">Carro</p>
          <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
            <Car size={16} className="shrink-0 text-gray-500" />
            <span className="truncate font-medium text-gray-900">{car.title || 'Nenhum carro escolhido'}</span>
          </div>
          <div className="relative mt-2">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className={`${input} pl-9`} placeholder="Trocar carro: busque no estoque por modelo, placa ou ano" value={q} onChange={(e) => onSearch(e.target.value)} />
          </div>
          {(searching || results.length > 0) && (
            <ul className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {searching && <li className="px-3 py-2 text-xs text-gray-500">Buscando…</li>}
              {results.map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-gray-50" onClick={() => {
                    const t = carTitle(c)
                    setCar({ id: c.id, title: t }); setQ(''); setResults([])
                    const price = c.salePrice != null ? Number(c.salePrice) : null
                    if (price) { setValue(moneyIn(price)); if (!manter && (!down || toNum(down) < price * 0.2)) setDown(moneyIn(Math.ceil(price * 0.2))) }
                  }}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-gray-900">{carTitle(c)}</span>
                      <span className="block text-xs text-gray-500">{[c.plate, c.km != null ? `${c.km.toLocaleString('pt-BR')} km` : null, c.color, c.stockStatus].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{brlOrDash(c.salePrice != null ? Number(c.salePrice) : null)}</span>
                  </button>
                </li>
              ))}
              {!searching && !results.length && <li className="px-3 py-2 text-xs text-gray-500">Nenhum carro encontrado.</li>}
            </ul>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Valor do veículo</span><input className={input} inputMode="numeric" value={value} onChange={(e) => setValue(maskMoney(e.target.value))} placeholder="0,00" /></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Entrada <span className={pct < 20 ? 'text-amber-700' : 'text-gray-400'}>({pct}%)</span></span><input className={input} inputMode="numeric" value={down} onChange={(e) => setDown(maskMoney(e.target.value))} placeholder="0,00" /></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-gray-600">Prazo</span>
            <select className={input} value={inst} onChange={(e) => setInst(Number(e.target.value))}>
              {[...new Set([...PRAZOS, inst])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}x</option>)}
            </select>
          </label>
        </div>
        <p className="text-xs text-gray-600">Valor financiado: <b>{brlOrDash(financed)}</b>{pct < 20 && vv > 0 && !manter ? ' · no FANDI a entrada é enquadrada em 20% quando for menor.' : ''}</p>
        {pct < 20 && vv > 0 && dp > 0 && <ManterEntradaBox checked={manter} onChange={setManter} entrada={dp} pct={pct} />}
        {view.banks.length > 0 && <Alert tone="info">As análises já enviadas ficam no histórico com as condições antigas. Para analisar com as novas, use <b>Disparar análise no FANDI</b> — abre uma análise nova.</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  )
}

interface RoboStatus { online: boolean; vistoEm: string | null; maquina: string | null; ocupado: boolean; naFila: number; versao: string | null }

/** Situação do robô FANDI (extensão no PC da loja), atualizada a cada 10 s. */
function useRoboStatus(ativo = true) {
  const [st, setSt] = useState<RoboStatus | null>(null)
  useEffect(() => {
    if (!ativo) return
    let vivo = true
    const ler = async () => { const r = await api<RoboStatus>('/api/financing/fandi/robo'); if (vivo && r.ok && r.data) setSt(r.data) }
    void ler()
    const t = setInterval(ler, 10000)
    return () => { vivo = false; clearInterval(t) }
  }, [ativo])
  return st
}

const haQuanto = (iso: string | null) => {
  if (!iso) return 'nunca'
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `há ${s}s`
  if (s < 3600) return `há ${Math.round(s / 60)} min`
  if (s < 86400) return `há ${Math.round(s / 3600)} h`
  return `há ${Math.round(s / 86400)} dia(s)`
}

function RoboLinha({ st }: { st: RoboStatus | null }) {
  if (!st) return <span className="text-gray-400">verificando o robô…</span>
  return st.online
    ? <span className="text-green-700"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-green-500" />Robô online{st.maquina ? ` — ${st.maquina}` : ''}{st.ocupado ? ' · enviando outra ficha' : ''}{st.naFila ? ` · ${st.naFila} na fila` : ''}</span>
    : <span className="text-amber-700"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-500" />Robô offline (visto {haQuanto(st.vistoEm)}). A ficha fica na fila e sai assim que o PC do robô ligar o Chrome.</span>
}

/** Faixa na ficha: a análise está na fila / sendo enviada pelo robô (a ficha se atualiza sozinha). */
export function FandiRoboBanner({ view }: { view: ProposalView }) {
  const b = view.banks.find((x) => (x.bankName ?? '').toUpperCase().includes('FANDI'))
  const robo = (b?.current.terms as { robo?: { estado?: string; maquina?: string | null; pedidoEm?: string; pegoEm?: string | null } } | null)?.robo
  const pendente = !!robo && b?.current.active && (robo.estado === 'AGUARDANDO' || robo.estado === 'EXECUTANDO')
  const st = useRoboStatus(!!pendente)
  if (!pendente || !robo) return null
  return (
    <Alert tone="info">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Bot size={15} />
        {robo.estado === 'EXECUTANDO'
          ? <b>O robô{robo.maquina ? ` (${robo.maquina})` : ''} está preenchendo e enviando no FANDI — começou {haQuanto(robo.pegoEm ?? null)}.</b>
          : <b>Análise na fila do robô FANDI — pedida {haQuanto(robo.pedidoEm ?? null)}.</b>}
        <span className="text-xs"><RoboLinha st={st} /></span>
      </span>
    </Alert>
  )
}

/** Disparar análise no FANDI: escolhe o estoque, confirma a autorização e abre o FANDI. */
export function FandiDispatchModal({ view, onClose, onDone }: { view: ProposalView; onClose: () => void; onDone: () => void }) {
  const [estoque, setEstoque] = useState<'RAC' | 'FLEET'>('RAC')
  const [consent, setConsent] = useState(false)
  const [manter, setManter] = useState<boolean>(!!view.manterEntrada)
  const vv0 = view.terms.vehicleValue ?? 0, dp0 = view.terms.downPayment ?? 0
  const pct0 = vv0 > 0 ? Math.round((dp0 / vv0) * 100) : 0
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [key] = useState(newKey)
  // Robô = a extensão do PC da loja faz (funciona de qualquer lugar, até do celular). Aqui = abre o FANDI neste navegador.
  const [onde, setOnde] = useState<'robo' | 'aqui'>('robo')
  const robo = useRoboStatus()
  const openFandi = view.banks.find((b) => b.current.active && (b.bankName ?? '').toUpperCase().includes('FANDI') && ['ENVIADA', 'EM_ANALISE', 'PENDENTE', 'PRE_APROVADA', 'APROVADA'].includes(b.current.status))

  const go = async () => {
    setError(null); setMissing([])
    if (!consent) { setError('Confirme que o cliente autorizou a análise de crédito.'); return }
    // Abre a aba já no clique (o navegador bloqueia janelas abertas depois de uma espera).
    const win = onde === 'aqui' ? window.open('about:blank', '_blank') : null
    setBusy(true)
    const r = await api<{ url: string; version: number; replaced: number }>(`/api/financing/proposals/${view.id}/fandi`, { method: 'POST', body: { estoque, idempotencyKey: key, consent, manterEntrada: manter, remoto: onde === 'robo' } })
    setBusy(false)
    if (!r.ok || !r.data) {
      win?.close()
      setError(r.error)
      const det = (r.json?.details ?? null) as { common?: { label?: string }[] } | null
      if (det?.common?.length) setMissing(det.common.map((f) => f.label ?? '').filter(Boolean))
      return
    }
    if (onde === 'aqui') {
      if (win) win.location.href = r.data.url
      else window.open(r.data.url, '_blank')
    }
    onDone(); onClose()
  }

  return (
    <Modal title="Disparar análise no FANDI" onClose={onClose} footer={<>
      <button className={btnSecondary} onClick={onClose}>Cancelar</button>
      <button className={btnPrimary} disabled={busy} onClick={go}><Send size={15} />{busy ? (onde === 'robo' ? 'Enviando ao robô…' : 'Abrindo…') : (onde === 'robo' ? 'Mandar para o robô' : 'Abrir FANDI e enviar')}</button>
    </>}>
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-3 text-xs">
          <div className="col-span-2"><dt className="text-gray-500">Carro</dt><dd className="font-medium text-gray-900">{view.vehicle.description ?? '—'}</dd></div>
          <div><dt className="text-gray-500">Valor</dt><dd className="font-medium">{brlOrDash(view.terms.vehicleValue)}</dd></div>
          <div><dt className="text-gray-500">Entrada</dt><dd className="font-medium">{brlOrDash(view.terms.downPayment)}</dd></div>
          <div><dt className="text-gray-500">Prazo</dt><dd className="font-medium">{view.terms.installments ? `${view.terms.installments}x` : '—'}</dd></div>
          <div><dt className="text-gray-500">Financiado</dt><dd className="font-medium">{brlOrDash(view.terms.amount)}</dd></div>
        </dl>
        <div>
          <p className="mb-1 text-xs font-semibold text-gray-600">Estoque / faturamento do carro</p>
          <div className="flex gap-2">
            {([['RAC', 'Estoque Unidas (RAC)'], ['FLEET', 'Estoque Ouro Verde (FLEET)']] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setEstoque(k)} aria-pressed={estoque === k} className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${estoque === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>{label}</button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-gray-600">Quem envia</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setOnde('robo')} aria-pressed={onde === 'robo'} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${onde === 'robo' ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}><Bot size={14} />Robô (PC da loja)</button>
            <button type="button" onClick={() => setOnde('aqui')} aria-pressed={onde === 'aqui'} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${onde === 'aqui' ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}><Monitor size={14} />Neste computador</button>
          </div>
          <p className="mt-1.5 text-xs">{onde === 'robo' ? <RoboLinha st={robo} /> : <span className="text-gray-500">Só funciona se este navegador tiver a extensão do AutoDrive e estiver logado no FANDI.</span>}</p>
        </div>
        {vv0 > 0 && dp0 > 0 && pct0 < 20 && <ManterEntradaBox checked={manter} onChange={setManter} entrada={dp0} pct={pct0} />}
        {openFandi && <Alert tone="warning">Já existe uma análise no FANDI ({openFandi.current.meta.label.toLowerCase()}). Ao continuar, ela fica no histórico como substituída e o FANDI recebe uma análise <b>nova</b> com as condições atuais.</Alert>}
        <label className="flex items-start gap-2 text-xs text-gray-700">
          <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          O cliente autorizou a consulta e o envio dos dados para análise de crédito (SCR / Cadastro Positivo).
        </label>
        <p className="text-xs text-gray-500">{onde === 'robo' ? 'A ficha vai para a fila; a extensão do PC da loja abre o FANDI, preenche o cadastro, o veículo e o prazo e envia. O resultado volta sozinho para esta ficha.' : 'O FANDI abre em outra aba e a extensão do AutoDrive preenche o cadastro, o veículo e o prazo e envia. O resultado volta para esta ficha.'}</p>
        {error && <Alert tone="danger">{error}{missing.length ? <><br />Faltam: {missing.join(', ')}.</> : null}</Alert>}
      </div>
    </Modal>
  )
}

/** "Manter valor de entrada": entrada abaixo de 20% vai ao FANDI como está no campo. */
function ManterEntradaBox({ checked, onChange, entrada, pct }: { checked: boolean; onChange: (v: boolean) => void; entrada: number; pct: number }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${checked ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-gray-200 bg-white text-gray-700'}`}>
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><b>Manter valor de entrada</b> — enviar ao FANDI a entrada de <b>{brlOrDash(entrada)}</b> ({pct}%), sem subir para 20%.</span>
    </label>
  )
}
