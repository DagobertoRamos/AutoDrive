'use client'

// =============================================================================
// Simulador de financiamento do site (F&I) — formulário progressivo.
//   1) Valor do veículo, entrada e prazo → parcela estimada (se a loja ativou).
//   2) Nome, CPF, nascimento, celular e e-mail + autorização de consulta ao SCR
//      (obrigatória) e Cadastro Positivo → ficha + lead no CRM.
//   3) Ficha cadastral em 3 etapas (SiteFichaWizard) com tudo o que o FANDI
//      pede: dados pessoais e RG, endereço e residência, ocupação/renda/empresa
//      e referências pessoal e bancária. Salva no AutoDrive; a loja confere e
//      dispara a análise no FANDI. Link seguro para continuar depois.
//      Estimativa nunca é aprovação: quem aprova é o banco.
// Visual do site da loja (SiteFormKit), sem iframe.
// =============================================================================

import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgePercent, CheckCircle2, ChevronDown, Info, MessageCircle, ShieldCheck, TrendingDown } from 'lucide-react'
import { Chips, FormCard, Section, onMoney, onPhone } from './SiteFormKit'
import { maskCPF } from '@/lib/masks'
import { FinStepper, SiteFichaWizard } from './SiteFichaWizard'
import { SiteDateInput } from './SiteDateInput'
import { availableTerms, DEFAULT_RATE_TABLE, simulateWith, vehicleAge, type RateTable, type SimResult } from '@/lib/finance/fi/rate-table-core'

/** Financiamento só para maiores de 18: último nascimento aceito. */
const adultMax = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export interface SiteSimResult { status: string; headline: string; detail: string; pending: number; quotes: { bank: string; installments: number; installmentValue: number; rateMonthly: number | null }[] }
export interface SimVehicle { id: string; label: string; price: number | null; /** Marca, modelo, versão e ano — para a busca. */ search?: string; /** Ano do modelo — política de idade da tabela de taxas. */ modelYear?: number | null }

const toNumber = (s: string) => Number(s.replace(/[^\d,]/g, '').replace(',', '.')) || 0
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtInput = (n: number | null) => (n ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
const brl0 = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const pctYear = (r: number | null) => (r == null ? '' : `${(r * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% a.a.`)
const pct = (r: number) => `${(r * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}% a.m.`
/** Etapas da ficha (stepper): Veículo, Seus dados, Pessoais, Endereço, Renda. */
const TOTAL_STEPS = 5

function utm() {
  if (typeof window === 'undefined') return {}
  const q = new URLSearchParams(window.location.search)
  return { pageUrl: window.location.href.slice(0, 400), utmSource: q.get('utm_source') ?? undefined, utmMedium: q.get('utm_medium') ?? undefined, utmCampaign: q.get('utm_campaign') ?? undefined, referrer: document.referrer || undefined }
}

export function SiteFinanceSimulator({ simulateUrl, vehicles, preselected, privacyHref, whatsappHref, rates = DEFAULT_RATE_TABLE }: { simulateUrl: string; vehicles: SimVehicle[]; preselected?: string; privacyHref: string; whatsappHref?: string; rates?: RateTable }) {
  const initial = vehicles.find((v) => v.id === preselected || v.label === preselected) ?? null
  const [vehicleId, setVehicleId] = useState(initial?.id ?? '')
  const [value, setValue] = useState(fmtInput(initial?.price ?? null))
  const [down, setDown] = useState('')
  const [term, setTerm] = useState('48x')
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ protocol: string | null; code: string | null; portalUrl: string; portalToken: string | null; simulation: SiteSimResult | null } | null>(null)
  const [fichaOk, setFichaOk] = useState(false)
  const [fichaStep, setFichaStep] = useState(0)
  const chosen = vehicles.find((v) => v.id === vehicleId) ?? null
  const modelYear = chosen?.modelYear ?? null
  const allowed = useMemo(() => availableTerms(rates, vehicleAge(modelYear)), [rates, modelYear])
  const offered = allowed.length ? allowed : rates.rates.filter((r) => r.active).map((r) => r.installments).sort((a, b) => a - b)
  const termN = offered.includes(Number(term.replace('x', ''))) ? Number(term.replace('x', '')) : (offered.includes(48) ? 48 : offered[offered.length - 1] ?? 48)

  const values = useMemo(() => ({ vehicleId: vehicleId || undefined, vehicleValue: toNumber(value), downPayment: toNumber(down), installments: termN }), [vehicleId, value, down, termN])

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch(simulateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) throw new Error(json?.error ?? 'Não foi possível enviar agora.')
    return json.data
  }

  const goValues = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setSending(true)
    try {
      await post({ step: 'valores', ...values })
      setStep(2)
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

  const layout = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (step === 1) return
    const el = layout.current
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [step])
  const sim = (n: number, downPayment = values.downPayment) => simulateWith(rates, { vehicleValue: values.vehicleValue, downPayment, installments: n, modelYear })
  const sims = allowed.map((n) => sim(n))
  const current = sims.find((x) => x.installments === values.installments) ?? sim(values.installments)
  const doneSteps = step === 2 ? 1 : 2 + fichaStep
  const withSim = (card: React.ReactNode) => (
    <div className={`fin-layout fin-layout-sim${rates.site.enabled ? '' : ' no-sim'}`} ref={layout}>
      {rates.site.enabled && <div className="fin-sim-col">
        <SimPanel rates={rates} vehicle={chosen?.label ?? null} sims={sims} current={current} outOfPolicy={allowed.length === 0} editable={step === 2} remaining={Math.max(0, TOTAL_STEPS - doneSteps)} done={fichaOk}
          better={(extra) => sim(current.installments, values.downPayment + extra)}
          onTerm={(n) => setTerm(`${n}x`)} onDown={(v) => setDown(fmtInput(v))} />
      </div>}
      {card}
    </div>
  )

  const head = { eyebrow: 'Simulação de financiamento', title: chosen ? chosen.label : 'Simule seu financiamento', subtitle: 'Sem compromisso. A aprovação é feita pelo banco.' }

  if (step === 3 && done) {
    const wa = whatsappHref ? `${whatsappHref.split('?')[0]}?text=${encodeURIComponent(`Olá! Fiz uma simulação de financiamento pelo site${done.protocol ? ` (protocolo ${done.protocol})` : ''}.`)}` : ''
    return withSim(
      <FormCard {...head}>
        <div className="fin-flow">
          <FinStepper current={2 + fichaStep} />
          {!fichaOk && (
            <div className="fin-received">
              <CheckCircle2 size={22} aria-hidden="true" />
              <div>
                <strong>Simulação recebida{done.protocol ? ` · protocolo ${done.protocol}` : ''}</strong>
                <span>Agora complete sua ficha: são os dados que os bancos exigem para aprovar o crédito e liberar a sua proposta real.</span>
              </div>
            </div>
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
    return withSim(
      <FormCard {...head}>
        <div className="fin-flow"><FinStepper current={1} /></div>
        <form key="identificacao" className="vlead-form" method="post" onSubmit={goIdentity}>
          <p className="vlead-lead">Sua simulação está pronta. Informe seus dados para levarmos a proposta aos bancos parceiros e buscar a melhor condição para o seu CPF.</p>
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
    <div className="fin-layout fin-layout-solo" ref={layout}>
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
          <Chips name="installments" label="Prazo" options={offered.map((n) => `${n}x`)} value={`${termN}x`} onChange={setTerm} />
        </Section>
        <button className="button vlead-submit" disabled={sending}>{sending ? 'Calculando...' : 'Simular parcelas'}</button>
        {error && <p className="form-status error" role="alert">{error}</p>}
      </form>
    </FormCard>
    </div>
  )
}

/** Mais entrada → parcela menor: sugere o próximo degrau "redondo". */
function downStep(financedBase: number) {
  if (financedBase <= 0) return 0
  if (financedBase > 80000) return 10000
  if (financedBase > 30000) return 5000
  return 2000
}

/**
 * Painel da simulação (à esquerda nas etapas 2–5). Mostra só a ESTIMATIVA da
 * loja — nunca é aprovação — com o que segura o cliente no funil: parcela em
 * destaque, troca de prazo, atalho de entrada maior, quanto falta para a
 * proposta real e a promessa (verdadeira) de pedir taxa especial após aprovar.
 */
function SimPanel({ rates, vehicle, sims, current, outOfPolicy, editable, remaining, done, better: betterFor, onTerm, onDown }: {
  rates: RateTable; vehicle: string | null; sims: SimResult[]; current: SimResult; outOfPolicy: boolean; editable: boolean; remaining: number; done: boolean
  better: (extraDown: number) => SimResult; onTerm: (n: number) => void; onDown: (v: number) => void
}) {
  const [open, setOpen] = useState(false)
  const stepDown = downStep(current.base)
  const better = rates.site.showDownTip && stepDown && current.downPayment + stepDown < current.vehicleValue ? betterFor(stepDown) : null
  const progress = Math.round(((TOTAL_STEPS - remaining) / TOTAL_STEPS) * 100)
  const progressBox = (
    <div className="fin-sim-progress">
      <div className="fin-sim-bar"><span style={{ width: `${progress}%` }} /></div>
      <span>{done ? 'Ficha completa! Nossa equipe já vai levar sua proposta aos bancos.' : remaining <= 1 ? 'Última etapa para receber a proposta real dos bancos.' : `Faltam ${remaining} etapas para receber a proposta real dos bancos.`}</span>
    </div>
  )
  if (current.base <= 0) return <aside className="fin-sim"><p className="fin-sim-empty">Informe o valor do veículo para ver a simulação.</p></aside>
  if (outOfPolicy) {
    return (
      <aside className="fin-sim" aria-label="Sua simulação">
        <div className="fin-sim-head"><small>Sua simulação</small>{vehicle && <span className="fin-sim-car">{vehicle}</span>}</div>
        <div className="fin-sim-main"><span className="fin-sim-label">Condição sob consulta</span><strong className="fin-sim-value" style={{ fontSize: '1.25rem' }}>Analisamos caso a caso</strong><span className="fin-sim-sub">Para este ano de veículo, as condições dependem do banco. Complete a ficha que levamos sua proposta.</span></div>
        {progressBox}
      </aside>
    )
  }
  return (
    <aside className="fin-sim" aria-label="Sua simulação">
      <div className="fin-sim-head">
        <small>Sua simulação</small>
        {vehicle && <span className="fin-sim-car">{vehicle}</span>}
      </div>
      <div className="fin-sim-main">
        <span className="fin-sim-label">Parcela estimada</span>
        <strong className="fin-sim-value"><em>{current.installments}x de</em> {brl(current.installmentValue)}</strong>
        <span className="fin-sim-sub">Entrada de {brl(current.downPayment)} · taxa de referência {pct(current.rate)}</span>
      </div>

      <div className="fin-sim-terms" role={editable ? 'radiogroup' : undefined} aria-label="Outros prazos">
        {sims.map((x) => {
          const on = x.installments === current.installments
          return editable
            ? <button type="button" key={x.installments} role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => onTerm(x.installments)}><b>{x.installments}x</b><span>{brl0(x.installmentValue)}</span></button>
            : <div key={x.installments} className={on ? 'on' : ''}><b>{x.installments}x</b><span>{brl0(x.installmentValue)}</span></div>
        })}
      </div>

      {editable && better && (
        <button type="button" className="fin-sim-tip" onClick={() => onDown(current.downPayment + stepDown)}>
          <TrendingDown size={18} aria-hidden="true" />
          <span>Com <b>{brl(stepDown)}</b> a mais de entrada, a parcela cai para <b>{brl(better.installmentValue)}</b>. <u>Aplicar</u></span>
        </button>
      )}

      {current.issues.length > 0 && <p className="fin-sim-issue">{current.issues.join(' ')}</p>}

      {rates.site.showSpecialRate && (
        <div className="fin-sim-perk">
          <BadgePercent size={18} aria-hidden="true" />
          <span><b>Aprovou? A gente negocia por você.</b> Depois da aprovação podemos solicitar ao banco uma <b>taxa especial</b> para melhorar a sua parcela.</span>
        </div>
      )}

      {progressBox}

      <button type="button" className="fin-sim-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        Como chegamos nesse valor <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <dl className="fin-sim-detail">
          <div><dt>Valor do veículo</dt><dd>{brl(current.vehicleValue)}</dd></div>
          <div><dt>Entrada</dt><dd>− {brl(current.downPayment)}</dd></div>
          {current.prestamista > 0 && <div><dt>Seguro prestamista ({rates.prestamista.pct.toLocaleString('pt-BR')}%, opcional)</dt><dd>{brl(current.prestamista)}</dd></div>}
          {current.feeItems.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{brl(f.amount)}</dd></div>)}
          {current.iof > 0 && <div><dt>IOF estimado</dt><dd>{brl(current.iof)}</dd></div>}
          <div className="tot"><dt>Valor financiado</dt><dd>{brl(current.financed)}</dd></div>
          <div><dt>Taxa de referência</dt><dd>{pct(current.rate)}</dd></div>
          {current.cetMonthly != null && <div><dt>CET estimado</dt><dd>{pct(current.cetMonthly)} · {pctYear(current.cetYearly)}</dd></div>}
        </dl>
      )}

      <div className="fin-sim-warn">
        <Info size={16} aria-hidden="true" />
        <p><b>É apenas uma simulação, para você ter ideia da parcela.</b> A taxa varia entre os bancos e conforme o seu CPF, a entrada e a quantidade de parcelas, então os valores podem mudar — para mais ou para menos — depois da análise e aprovação.{rates.site.disclaimer ? ` ${rates.site.disclaimer}` : ''}</p>
      </div>
      <p className="fin-sim-safe"><ShieldCheck size={14} aria-hidden="true" />Simular não tem custo nem compromisso.</p>
    </aside>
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
