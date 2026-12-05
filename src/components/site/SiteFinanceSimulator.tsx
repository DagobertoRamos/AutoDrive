'use client'

// =============================================================================
// Simulador de financiamento do site (F&I) — formulário progressivo.
//   1) Valor do veículo, entrada e prazo → parcela estimada (se a loja ativou).
//   2) Nome, CPF, nascimento, celular e e-mail + autorização de consulta ao SCR
//      (obrigatória) e Cadastro Positivo → ficha + lead no CRM.
//   3) Ficha cadastral em 4 etapas (SiteFichaWizard) com tudo o que o FANDI
//      pede: dados pessoais e RG, endereço e residência, ocupação/renda/empresa
//      e referências pessoal e bancária. Salva no AutoDrive; a loja confere e
//      dispara a análise no FANDI. Link seguro para continuar depois.
//      Estimativa nunca é aprovação: quem aprova é o banco.
// Visual do site da loja (SiteFormKit), sem iframe.
// =============================================================================

import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, MessageCircle } from 'lucide-react'
import { Chips, FormCard, Section, onMoney, onPhone } from './SiteFormKit'
import { maskCPF } from '@/lib/masks'
import { FinStepper, SiteFichaWizard } from './SiteFichaWizard'
import { SiteDateInput } from './SiteDateInput'

/** Financiamento só para maiores de 18: último nascimento aceito. */
const adultMax = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export interface SiteSimResult { status: string; headline: string; detail: string; pending: number; quotes: { bank: string; installments: number; installmentValue: number; rateMonthly: number | null }[] }
export interface SimVehicle { id: string; label: string; price: number | null; /** Marca, modelo, versão e ano — para a busca. */ search?: string }
interface Estimate { installments: number; installmentValue: number }

const toNumber = (s: string) => Number(s.replace(/[^\d,]/g, '').replace(',', '.')) || 0
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtInput = (n: number | null) => (n ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
const TERMS = ['24x', '36x', '48x', '60x']

function utm() {
  if (typeof window === 'undefined') return {}
  const q = new URLSearchParams(window.location.search)
  return { pageUrl: window.location.href.slice(0, 400), utmSource: q.get('utm_source') ?? undefined, utmMedium: q.get('utm_medium') ?? undefined, utmCampaign: q.get('utm_campaign') ?? undefined, referrer: document.referrer || undefined }
}

export function SiteFinanceSimulator({ simulateUrl, vehicles, preselected, privacyHref, whatsappHref }: { simulateUrl: string; vehicles: SimVehicle[]; preselected?: string; privacyHref: string; whatsappHref?: string }) {
  const initial = vehicles.find((v) => v.id === preselected || v.label === preselected) ?? null
  const [vehicleId, setVehicleId] = useState(initial?.id ?? '')
  const [value, setValue] = useState(fmtInput(initial?.price ?? null))
  const [down, setDown] = useState('')
  const [term, setTerm] = useState('48x')
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [estimate, setEstimate] = useState<Estimate[] | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ protocol: string | null; code: string | null; portalUrl: string; portalToken: string | null; simulation: SiteSimResult | null } | null>(null)
  const [fichaOk, setFichaOk] = useState(false)
  const [fichaStep, setFichaStep] = useState(0)
  const chosen = vehicles.find((v) => v.id === vehicleId) ?? null

  const values = useMemo(() => ({ vehicleId: vehicleId || undefined, vehicleValue: toNumber(value), downPayment: toNumber(down), installments: Number(term.replace('x', '')) }), [vehicleId, value, down, term])

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch(simulateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) throw new Error(json?.error ?? 'Não foi possível enviar agora.')
    return json.data
  }

  const goValues = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setSending(true)
    try {
      const d = await post({ step: 'valores', ...values })
      setEstimate(d.estimate); setNote(d.estimateNote); setStep(2)
    } catch (err) { setError((err as Error).message) } finally { setSending(false) }
  }

  const goIdentity = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setError(''); setSending(true)
    const f = new FormData(e.currentTarget)
    try {
      const d = await post({
        step: 'identificacao', ...values, ...utm(),
        name: f.get('name'), cpf: f.get('cpf'), birthDate: f.get('birthDate'), phone: f.get('phone'), email: f.get('email'),
        consent: f.get('consent') === 'yes', consentScr: f.get('consentScr') === 'yes', cadastroPositivo: f.get('cadastroPositivo') === 'yes',
        website: f.get('website') || undefined,
      })
      setDone({ protocol: d.protocol, code: d.code, portalUrl: d.portalUrl, portalToken: d.portalToken ?? null, simulation: d.simulation ?? null }); setStep(3)
    } catch (err) { setError((err as Error).message) } finally { setSending(false) }
  }

  const head = { eyebrow: 'Simulação de financiamento', title: chosen ? chosen.label : 'Simule seu financiamento', subtitle: 'Sem compromisso. A aprovação é feita pelo banco.' }

  if (step === 3 && done) {
    const wa = whatsappHref ? `${whatsappHref.split('?')[0]}?text=${encodeURIComponent(`Olá! Fiz uma simulação de financiamento pelo site${done.protocol ? ` (protocolo ${done.protocol})` : ''}.`)}` : ''
    return (
      <FormCard {...head}>
        <div className="fin-flow">
          <FinStepper current={2 + fichaStep} />
          {!fichaOk && (
            <div className="fin-received">
              <CheckCircle2 size={22} aria-hidden="true" />
              <div>
                <strong>{done.simulation?.headline ?? 'Simulação recebida'}{done.protocol ? ` · protocolo ${done.protocol}` : ''}</strong>
                <span>{done.simulation?.quotes.length ? 'Veja as parcelas abaixo. ' : ''}Agora complete sua ficha: são os dados que os bancos exigem para aprovar o crédito.</span>
              </div>
            </div>
          )}
          {done.simulation && done.simulation.quotes.length > 0 && !fichaOk && (
            <ul className="fin-quotes">
              {done.simulation.quotes.map((q) => <li key={q.bank}><span>{q.bank}</span><b>{q.installments}x de {brl(q.installmentValue)}</b></li>)}
            </ul>
          )}
          {done.portalToken
            ? <SiteFichaWizard token={done.portalToken} onStep={setFichaStep} onComplete={() => setFichaOk(true)} />
            : <p className="vlead-lead">Complete sua ficha pelo link seguro abaixo.</p>}
          <div className="fin-after">
            <a className="button button-outline" href={done.portalUrl}>{fichaOk ? 'Acompanhar minha ficha' : 'Continuar depois (link seguro)'}</a>
            {wa && <a className="button button-outline" href={wa} target="_blank" rel="noreferrer"><MessageCircle size={18} aria-hidden="true" />Falar no WhatsApp</a>}
          </div>
        </div>
      </FormCard>
    )
  }

  if (step === 2) {
    return (
      <FormCard {...head}>
        <div className="fin-flow"><FinStepper current={1} /></div>
        <form key="identificacao" className="vlead-form" method="post" onSubmit={goIdentity}>
          {estimate && estimate.length > 0 ? (
            <Section legend="Parcelas estimadas">
              <ul className="vlead-full" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
                {estimate.map((e) => <li key={e.installments} style={{ display: 'flex', justifyContent: 'space-between', fontWeight: e.installments === values.installments ? 700 : 400 }}><span>{e.installments}x</span><span>{brl(e.installmentValue)}</span></li>)}
              </ul>
              {note && <p className="vlead-full" style={{ fontSize: 12, opacity: .75 }}>{note}</p>}
            </Section>
          ) : (
            <p className="vlead-lead">Financiando {brl(Math.max(0, values.vehicleValue - values.downPayment))} em {values.installments}x. Para ver as condições dos bancos, informe seus dados.</p>
          )}
          <Section legend="Seus dados">
            <label className="vlead-full">Nome completo *<input name="name" required minLength={5} maxLength={120} autoComplete="name" /></label>
            <label>CPF *<input name="cpf" autoComplete="off" required inputMode="numeric" maxLength={14} placeholder="000.000.000-00" onInput={(e) => { e.currentTarget.value = maskCPF(e.currentTarget.value) }} /></label>
            <label>Data de nascimento *<SiteDateInput name="birthDate" required label="Data de nascimento" autoComplete="bday" min="1900-01-01" max={adultMax()} maxMessage="O financiamento exige maior de 18 anos." openAt={`${new Date().getFullYear() - 30}-01-01`} /></label>
            <label>Celular (WhatsApp) *<input name="phone" required inputMode="tel" autoComplete="tel" maxLength={16} placeholder="(11) 90000-0000" onInput={onPhone} /></label>
            <label>E-mail *<input name="email" type="email" required maxLength={160} autoComplete="email" /></label>
          </Section>
          <div style={{ position: 'absolute', left: '-9999px' }} aria-hidden="true"><label>Site<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
          <label className="consent vlead-full"><input name="consent" type="checkbox" value="yes" required /> <span>Autorizo o uso destes dados para a simulação e a análise de crédito pelos bancos parceiros e li a <a href={privacyHref} target="_blank" rel="noreferrer">Política de Privacidade</a>.</span></label>
          <label className="consent vlead-full"><input name="consentScr" type="checkbox" value="yes" required /> <span>Autorizo a consulta de eventuais informações a meu respeito mantidas no Sistema de Informações de Crédito (SCR) organizado pelo Banco Central do Brasil. *</span></label>
          <label className="consent vlead-full"><input name="cadastroPositivo" type="checkbox" value="yes" /> <span>Desejo aderir ao Cadastro Positivo.</span></label>
          <button className="button vlead-submit" disabled={sending}>{sending ? 'Enviando...' : 'Continuar para a ficha'}</button>
          <button type="button" className="button button-outline vlead-submit" onClick={() => setStep(1)}>Voltar</button>
          {error && <p className="form-status error" role="alert">{error}</p>}
        </form>
      </FormCard>
    )
  }

  return (
    <FormCard {...head}>
      <div className="fin-flow"><FinStepper current={0} /></div>
      <form key="valores" className="vlead-form" method="post" onSubmit={goValues}>
        <Section legend="Veículo">
          <VehiclePicker vehicles={vehicles} value={chosen} onChange={(v) => { setVehicleId(v?.id ?? ''); if (v?.price) setValue(fmtInput(v.price)) }} />
        </Section>
        <Section legend="Valores">
          <label>Valor do veículo *<input required inputMode="numeric" placeholder="R$ 0,00" value={value} onChange={(e) => { onMoney(e); setValue(e.currentTarget.value) }} /></label>
          <label>Entrada<input inputMode="numeric" placeholder="R$ 0,00" value={down} onChange={(e) => { onMoney(e); setDown(e.currentTarget.value) }} />
            {values.vehicleValue > 0 && <small className="fin-hint">Recomendado: a partir de {brl(Math.ceil(values.vehicleValue * 0.2))} (20%).</small>}</label>
          <Chips name="installments" label="Prazo" options={TERMS} value={term} onChange={setTerm} />
        </Section>
        <button className="button vlead-submit" disabled={sending}>{sending ? 'Calculando...' : 'Simular parcelas'}</button>
        {error && <p className="form-status error" role="alert">{error}</p>}
      </form>
    </FormCard>
  )
}

const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Busca no estoque: digite modelo, fabricante ou ano; "Outro veículo" para carro fora do estoque. */
function VehiclePicker({ vehicles, value, onChange }: { vehicles: SimVehicle[]; value: SimVehicle | null; onChange: (v: SimVehicle | null) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [])

  const found = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean)
    if (!words.length) return vehicles.slice(0, 60)
    return vehicles.filter((v) => { const hay = fold(`${v.search ?? ''} ${v.label}`); return words.every((w) => hay.includes(w)) }).slice(0, 60)
  }, [q, vehicles])

  const pick = (v: SimVehicle | null) => { onChange(v); setQ(''); setOpen(false) }

  if (value) {
    return (
      <div className="vlead-full fin-picker-chosen">
        <span>{value.label}</span>
        <button type="button" onClick={() => pick(null)}>Trocar</button>
      </div>
    )
  }
  return (
    <div className="vlead-full fin-picker" ref={box}>
      <label>Carro do estoque
        <input
          value={q}
          placeholder="Digite o modelo ou o fabricante"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, found.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
            else if (e.key === 'Enter' && open && found[active]) { e.preventDefault(); pick(found[active]) }
            else if (e.key === 'Escape') setOpen(false)
          }}
        />
      </label>
      {open && (
        <div className="fin-picker-list" role="listbox">
          {found.map((v, i) => (
            <button type="button" key={v.id} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseEnter={() => setActive(i)} onClick={() => pick(v)}>{v.label}</button>
          ))}
          {!found.length && <p>Nenhum carro do estoque com esse nome.</p>}
          <button type="button" className="other" onClick={() => pick(null)}>Outro veículo (informar o valor)</button>
        </div>
      )}
    </div>
  )
}
