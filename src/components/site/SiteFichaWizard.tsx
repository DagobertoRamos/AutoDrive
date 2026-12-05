'use client'

// =============================================================================
// Ficha cadastral do site, em etapas — exatamente o que o FANDI pede na análise:
//   1) Dados pessoais: sexo, estado civil, escolaridade, naturalidade, PEP,
//      documento (RG, órgão, UF, emissão), filiação e cônjuge (se casado).
//   2) Endereço: CEP (busca automática), número, complemento, tipo de
//      residência e "mora aqui desde".
//   3) Ocupação e renda: vínculo, profissão, ramo de atividade, renda e a
//      empresa (nome, telefone, admissão e endereço) quando é assalariado/empresário.
//   4) Referências: uma pessoal (nome, telefone, amigo/parente) e uma bancária
//      (banco, tipo de conta, agência, conta, cliente desde).
// Cada etapa é salva pelo link seguro (só completa o que está vazio; o que o
// cliente já informou antes aparece como "já informado"). Com tudo preenchido,
// a loja confere no F&I e dispara a análise no FANDI pela extensão.
// =============================================================================

import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, Lock, ShieldCheck } from 'lucide-react'
import { maskCEP, maskCPF, maskPhone } from '@/lib/masks'
import { isValidCPF } from '@/lib/br-docs/cpf'
import { moneyMask } from './lead-utils'
import { SiteDateInput } from './SiteDateInput'

type V = Record<string, string>

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']
const ORGAOS = ['SSP', 'DETRAN', 'PC', 'IIRGD', 'IFP', 'SDS', 'SESP', 'SEJUSP', 'DPF', 'MEX', 'OAB', 'CREA', 'CRM', 'OUTRO']
const BANCOS = ['Banco do Brasil', 'Bradesco', 'Itaú', 'Santander', 'Caixa Econômica Federal', 'Nubank', 'Inter', 'C6 Bank', 'BTG Pactual', 'Sicoob', 'Sicredi', 'Banrisul', 'Mercado Pago', 'PicPay', 'PagBank', 'Safra', 'Original', 'Outro']
const RAMOS = ['Comércio', 'Indústria', 'Prestação de serviços', 'Agropecuária', 'Serviço público']
const PAI_ND = 'NÃO DECLARADO'
const COM_CONJUGE = ['CASADO', 'UNIAO_ESTAVEL']

const opt = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }))
const SEXO = opt([['M', 'Masculino'], ['F', 'Feminino']])
const ESTADO_CIVIL = opt([['SOLTEIRO', 'Solteiro(a)'], ['CASADO', 'Casado(a)'], ['UNIAO_ESTAVEL', 'União estável'], ['DIVORCIADO', 'Divorciado(a)'], ['SEPARADO', 'Separado(a)'], ['VIUVO', 'Viúvo(a)']])
const ESCOLARIDADE = opt([['FUNDAMENTAL', 'Ensino fundamental'], ['MEDIO', 'Ensino médio'], ['SUPERIOR_INCOMPLETO', 'Superior incompleto'], ['SUPERIOR', 'Superior completo'], ['POS', 'Pós-graduação']])
const RESIDENCIA = opt([['PROPRIA', 'Própria quitada'], ['FINANCIADA', 'Própria financiada'], ['ALUGADA', 'Alugada'], ['FAMILIAR', 'Mora com a família']])
const OCUPACAO = opt([['CLT', 'Assalariado (CLT ou servidor)'], ['AUTONOMO', 'Autônomo / profissional liberal'], ['EMPRESARIO', 'Empresário / sócio'], ['APOSENTADO_PENSIONISTA', 'Aposentado / pensionista']])
const TIPO_CONTA = opt([['CORRENTE', 'Corrente'], ['POUPANCA', 'Poupança'], ['SALARIO', 'Salário']])

export const FICHA_STEPS = ['Dados pessoais', 'Endereço', 'Ocupação e renda', 'Referências'] as const

const digits = (s: string) => s.replace(/\D/g, '')
const maskCnpj = (s: string) => { const d = digits(s).slice(0, 14); return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2') }
const toNumber = (s: string) => Number(s.replace(/[^\d,]/g, '').replace(',', '.')) || 0
/** "2019-05" (input month) → meses até hoje. */
function monthsSince(ym: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym); if (!m) return null
  const now = new Date()
  const n = (now.getFullYear() - Number(m[1])) * 12 + (now.getMonth() + 1 - Number(m[2]))
  return n >= 0 ? n : null
}
const ymToBr = (ym: string) => { const m = /^(\d{4})-(\d{2})$/.exec(ym); return m ? `${m[2]}/${m[1]}` : '' }
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const today = () => new Date().toISOString().slice(0, 10)

interface Api { base: string }
async function call(api: Api, init?: RequestInit, qs = '') {
  try {
    const res = await fetch(`${api.base}${qs}`, { cache: 'no-store', ...init })
    const json = await res.json().catch(() => null)
    return { ok: res.ok && json?.success !== false, json }
  } catch { return { ok: false, json: null } }
}

export function SiteFichaWizard({ token, onStep, onComplete }: { token: string; onStep?: (i: number) => void; onComplete?: () => void }) {
  const api = useMemo<Api>(() => ({ base: `/api/site/fi-portal/${encodeURIComponent(token)}/dados` }), [token])
  const [loading, setLoading] = useState(true)
  const [fatal, setFatal] = useState('')
  const [locked, setLocked] = useState<Set<string>>(new Set())
  const [v, setV] = useState<V>({ nacionalidade: 'Brasileira', pep: 'NAO', refRelacao: 'AMIGO', bancoTipo: 'CORRENTE' })
  const [step, setStep] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const [cepBusy, setCepBusy] = useState<string | null>(null) // 'res' | 'emp' | 'cnpj'
  const [done, setDone] = useState(false)

  useEffect(() => {
    let live = true
    void call(api).then((r) => {
      if (!live) return
      setLoading(false)
      if (!r.ok) { setFatal(r.json?.error ?? 'Não foi possível abrir sua ficha. Use o link seguro para continuar.'); return }
      setLocked(new Set<string>(r.json?.data?.filled ?? []))
      const pub = (r.json?.data?.values ?? {}) as Record<string, unknown>
      setV((cur) => ({ ...cur, ...Object.fromEntries(Object.entries(pub).filter(([, x]) => typeof x === 'string' && x).map(([k, x]) => [k, String(x)])) }))
    })
    return () => { live = false }
  }, [api])

  useEffect(() => { onStep?.(done ? FICHA_STEPS.length : step) }, [step, done, onStep])

  const set = (k: string, x: string) => { setV((cur) => ({ ...cur, [k]: x })); setErrors((e) => (e[k] ? { ...e, [k]: '' } : e)); setMsg('') }
  const has = (k: string) => locked.has(k)
  const occ = v.occupation ?? ''
  const casado = COM_CONJUGE.includes(v.estadoCivil ?? '')
  const comEmpresa = occ === 'CLT' || occ === 'EMPRESARIO'

  const lookupCep = async (which: 'res' | 'emp', raw: string) => {
    const cep = digits(raw); if (cep.length !== 8) return
    setCepBusy(which)
    const r = await call(api, undefined, `?cep=${cep}`)
    setCepBusy(null)
    const d = r.ok ? r.json?.data : null
    if (!d) { setErrors((e) => ({ ...e, [which === 'res' ? 'cep' : 'empresaCep']: 'CEP não encontrado. Preencha o endereço.' })); return }
    const p = which === 'res'
      ? { logradouro: d.logradouro, bairro: d.bairro, cidade: d.cidade, estado: d.estado }
      : { empresaLogradouro: d.logradouro, empresaBairro: d.bairro, empresaCidade: d.cidade, empresaEstado: d.estado }
    setV((cur) => ({ ...cur, ...Object.fromEntries(Object.entries(p).filter(([k, x]) => x && !locked.has(k))) }))
  }

  /** Empresário: CNPJ na Receita → nome, telefone, endereço da empresa e "sócio desde" (abertura), só no que está vazio. */
  const lookupCnpj = async (raw: string) => {
    const cnpj = digits(raw); if (cnpj.length !== 14) return
    setCepBusy('cnpj')
    const r = await call(api, undefined, `?cnpj=${cnpj}`)
    setCepBusy(null)
    const d = r.ok ? r.json?.data : null
    if (!d) { setErrors((e) => ({ ...e, empresaCnpj: 'CNPJ não encontrado na Receita. Preencha os dados da empresa.' })); return }
    const p: Record<string, string | null | undefined> = {
      empresaNome: d.razaoSocial || d.nomeFantasia, empresaTelefone: d.telefone ? String(d.telefone).replace(/\D/g, '').slice(0, 11) : null,
      empresaCep: d.cep, empresaLogradouro: d.logradouro, empresaNumero: d.numero, empresaComplemento: d.complemento,
      empresaBairro: d.bairro, empresaCidade: d.cidade, empresaEstado: d.estado, dataAdmissao: d.dataAbertura ? String(d.dataAbertura).slice(0, 10) : null,
    }
    setV((cur) => ({ ...cur, ...Object.fromEntries(Object.entries(p).filter(([k, x]) => x && !locked.has(k) && !String(cur[k] ?? '').trim()) as [string, string][]) }))
  }

  // ── O que cada etapa exige (o mesmo que o FANDI) ─────────────────────────────
  const required = (i: number): string[] => {
    if (i === 0) return ['sexo', 'possuiCnh', 'estadoCivil', 'escolaridade', 'naturalidade', 'naturalidadeUf', 'rg', 'rgOrgao', 'rgUf', 'rgDataEmissao', 'nomeMae', 'nomePai', ...(casado ? ['conjugeNome', 'conjugeCpf', 'conjugeDataNascimento'] : [])]
    if (i === 1) return ['cep', 'logradouro', 'numero', 'bairro', 'cidade', 'estado', 'tipoResidencia', 'moraDesde', ...(['ALUGADA', 'FINANCIADA'].includes(v.tipoResidencia ?? '') ? ['valorAluguel'] : [])]
    if (i === 2) {
      const base = ['occupation', 'profissao', 'atividade', 'renda']
      if (occ === 'APOSENTADO_PENSIONISTA') base.push('numeroBeneficio')
      if (comEmpresa) base.push('empresaNome', 'empresaTelefone', 'empresaCep', 'empresaLogradouro', 'empresaNumero', 'empresaBairro', 'empresaCidade', 'empresaEstado')
      if (occ === 'CLT') base.push('dataAdmissao')
      if (occ === 'EMPRESARIO') base.push('empresaCnpj', 'participacaoEmpresa', 'dataAdmissao')
      return base
    }
    return [
      ...(has('referencias') ? [] : ['refNome', 'refTelefone', 'refRelacao']),
      ...(has('referenciasBancarias') ? [] : ['bancoNome', 'bancoTipo', 'bancoAgencia', 'bancoConta', 'bancoDesde']),
    ]
  }

  /** Campo da etapa → chave da ficha (o que vai para o servidor). */
  const LOCK_OF: Record<string, string> = { moraDesde: 'tempoResidenciaMeses' }
  const isLocked = (k: string) => has(LOCK_OF[k] ?? k)

  const validate = (i: number): Record<string, string> => {
    const e: Record<string, string> = {}
    for (const k of required(i)) if (!isLocked(k) && !String(v[k] ?? '').trim()) e[k] = 'Obrigatório'
    const cpfOk = (k: string) => { if (v[k] && !isLocked(k) && !isValidCPF(digits(v[k]))) e[k] = 'CPF inválido' }
    const fone = (k: string) => { if (v[k] && !isLocked(k) && digits(v[k]).length < 10) e[k] = 'Telefone com DDD' }
    const cep = (k: string) => { if (v[k] && !isLocked(k) && digits(v[k]).length !== 8) e[k] = 'CEP com 8 números' }
    if (i === 0) { cpfOk('conjugeCpf'); if (v.rgDataEmissao && v.rgDataEmissao > today()) e.rgDataEmissao = 'Data no futuro' }
    if (i === 1) { cep('cep'); if (v.moraDesde && v.moraDesde > thisMonth()) e.moraDesde = 'Data no futuro' }
    if (i === 2) {
      fone('empresaTelefone'); cep('empresaCep')
      if (v.renda && !isLocked('renda') && toNumber(v.renda) <= 0) e.renda = 'Informe a renda mensal'
      if (v.dataAdmissao && v.dataAdmissao > today()) e.dataAdmissao = 'Data no futuro'
      if (v.empresaCnpj && !isLocked('empresaCnpj') && digits(v.empresaCnpj).length !== 14) e.empresaCnpj = 'CNPJ com 14 números'
    }
    if (i === 3) { fone('refTelefone'); if (v.bancoDesde && v.bancoDesde > thisMonth()) e.bancoDesde = 'Data no futuro' }
    return e
  }

  const payload = (i: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    const put = (k: string, x: unknown) => { if (!locked.has(k) && x !== '' && x != null) out[k] = x }
    if (i === 0) {
      put('possuiCnh', v.possuiCnh)
      for (const k of ['sexo', 'estadoCivil', 'escolaridade', 'naturalidade', 'naturalidadeUf', 'pep', 'rgOrgao', 'rgUf', 'rgDataEmissao', 'nomeMae', 'nomePai']) put(k, v[k]?.trim())
      put('nacionalidade', v.nacionalidade?.trim() || 'Brasileira')
      put('rg', v.rg?.trim().toUpperCase())
      if (casado) { put('conjugeNome', v.conjugeNome?.trim()); put('conjugeCpf', digits(v.conjugeCpf ?? '')); put('conjugeDataNascimento', v.conjugeDataNascimento) }
    } else if (i === 1) {
      put('cep', digits(v.cep ?? '')); for (const k of ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'tipoResidencia']) put(k, v[k]?.trim())
      put('tempoResidenciaMeses', monthsSince(v.moraDesde ?? ''))
      if (['ALUGADA', 'FINANCIADA'].includes(v.tipoResidencia ?? '')) put('valorAluguel', toNumber(v.valorAluguel ?? ''))
    } else if (i === 2) {
      put('occupation', occ); put('profissao', v.profissao?.trim()); put('atividade', v.atividade); put('renda', toNumber(v.renda ?? ''))
      if (occ === 'CLT' || occ === 'AUTONOMO') put('cargo', v.profissao?.trim())
      if (occ === 'APOSENTADO_PENSIONISTA') put('numeroBeneficio', v.numeroBeneficio?.trim())
      if (comEmpresa) {
        put('empresaNome', v.empresaNome?.trim()); put('empresaTelefone', digits(v.empresaTelefone ?? '')); put('empresaCep', digits(v.empresaCep ?? ''))
        for (const k of ['empresaLogradouro', 'empresaNumero', 'empresaComplemento', 'empresaBairro', 'empresaCidade', 'empresaEstado']) put(k, v[k]?.trim())
      }
      if (occ === 'CLT') put('dataAdmissao', v.dataAdmissao)
      if (occ === 'EMPRESARIO') { put('empresaCnpj', digits(v.empresaCnpj ?? '')); put('participacaoEmpresa', v.participacaoEmpresa); put('dataAdmissao', v.dataAdmissao) }
    } else {
      const refs = [{ nome: v.refNome, telefone: digits(v.refTelefone ?? ''), relacao: v.refRelacao === 'PARENTE' ? 'Parente' : 'Amigo' }]
      if (v.ref2Nome?.trim() && digits(v.ref2Telefone ?? '').length >= 10) refs.push({ nome: v.ref2Nome, telefone: digits(v.ref2Telefone ?? ''), relacao: v.ref2Relacao === 'PARENTE' ? 'Parente' : 'Amigo' })
      if (!has('referencias')) put('referencias', refs.filter((r) => r.nome?.trim()))
      const banco = v.bancoNome === 'Outro' ? v.bancoOutro?.trim() : v.bancoNome
      if (!has('referenciasBancarias')) put('referenciasBancarias', [{ banco, tipo: v.bancoTipo, agencia: v.bancoAgencia?.trim(), conta: v.bancoConta?.trim(), desde: ymToBr(v.bancoDesde ?? '') }])
    }
    return out
  }

  const next = async () => {
    const e = validate(step)
    if (step === 3 && v.bancoNome === 'Outro' && !v.bancoOutro?.trim() && !has('referenciasBancarias')) e.bancoOutro = 'Informe o banco'
    setErrors(e)
    if (Object.keys(e).length) { setMsg('Preencha os campos destacados.'); focusFirst(Object.keys(e)[0]); return }
    const fields = payload(step)
    if (Object.keys(fields).length) {
      setSaving(true)
      const r = await call(api, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) })
      setSaving(false)
      if (!r.ok) {
        const fe = (r.json?.fieldErrors ?? {}) as Record<string, string>
        const back: Record<string, string> = { tempoResidenciaMeses: 'moraDesde' }
        setErrors(Object.fromEntries(Object.entries(fe).map(([k, m]) => [back[k] ?? k, m])))
        setMsg(r.json?.error ?? 'Não foi possível salvar agora. Tente de novo.')
        return
      }
      setLocked((cur) => new Set([...cur, ...Object.keys(fields)]))
    }
    setMsg('')
    if (step < FICHA_STEPS.length - 1) { setStep(step + 1); scrollTop() } else { setDone(true); onComplete?.(); scrollTop() }
  }

  if (loading) return <div className="fin-ficha-loading"><Loader2 size={22} className="spin" aria-hidden="true" /> Abrindo sua ficha…</div>
  if (fatal) return <p className="form-status error" role="alert">{fatal}</p>
  if (done) {
    return (
      <div className="vlead-done fin-ficha-done">
        <CheckCircle2 size={52} aria-hidden="true" />
        <h2>Ficha completa!</h2>
        <p>Recebemos todos os dados que os bancos pedem. Nossa equipe confere e envia sua proposta para análise de crédito — você recebe o retorno pelo WhatsApp.</p>
      </div>
    )
  }

  // ── Peças ───────────────────────────────────────────────────────────────────
  const fp = (k: string) => ({ id: `ff-${k}`, req: required(step).includes(k) && !isLocked(k), locked: isLocked(k), err: errors[k] })
  const txt = (k: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => <input value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)} maxLength={120} {...extra} />
  // Data: digita (dd/mm/aaaa) ou escolhe no calendário; grava ISO como antes.
  const date = (k: string, label: string, mode: 'day' | 'month' = 'day', openAt?: string) => (
    <SiteDateInput id={`fi-${k}`} label={label} mode={mode} value={v[k] ?? ''} onChange={(x) => set(k, x)} min="1900-01-01" max={mode === 'month' ? thisMonth() : today()} openAt={openAt} quietRange />
  )
  const yearsAgo = (n: number) => `${new Date().getFullYear() - n}-01-01`
  const sel = (k: string, options: { value: string; label: string }[], placeholder = 'Selecione') => (
    <select value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">{placeholder}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  )
  const chips = (k: string, options: { value: string; label: string }[]) => (
    <div className="vlead-chips" role="radiogroup">
      {options.map((o) => <label key={o.value} className={v[k] === o.value ? 'active' : ''}><input type="radio" name={`ch-${k}`} checked={v[k] === o.value} onChange={() => set(k, o.value)} />{o.label}</label>)}
    </div>
  )
  const uf = (k: string) => sel(k, UFS.map((u) => ({ value: u, label: u })), 'UF')
  const cepInput = (k: string, which: 'res' | 'emp') => (
    <span className="fin-cep">
      <input inputMode="numeric" placeholder="00000-000" value={maskCEP(v[k] ?? '')} onChange={(e) => { const d = digits(e.target.value).slice(0, 8); set(k, d); if (d.length === 8) void lookupCep(which, d) }} />
      {cepBusy === which && <Loader2 size={16} className="spin" aria-hidden="true" />}
    </span>
  )
  const money = (k: string) => <input inputMode="numeric" placeholder="R$ 0,00" value={v[k] ?? ''} onChange={(e) => set(k, moneyMask(e.target.value))} />
  const phone = (k: string) => <input inputMode="tel" placeholder="(11) 90000-0000" value={maskPhone(v[k] ?? '')} onChange={(e) => set(k, digits(e.target.value).slice(0, 11))} />

  const body = () => {
    if (step === 0) return (
      <>
        <fieldset><legend>Sobre você</legend>
          <Field {...fp('sexo')} label="Sexo">{chips('sexo', SEXO)}</Field>
          <Field {...fp('possuiCnh')} label="Possui CNH (carteira de motorista)?">{chips('possuiCnh', opt([['SIM', 'Sim'], ['NAO', 'Não']]))}</Field>
          <Field {...fp('estadoCivil')} label="Estado civil">{sel('estadoCivil', ESTADO_CIVIL)}</Field>
          <Field {...fp('escolaridade')} label="Escolaridade">{sel('escolaridade', ESCOLARIDADE)}</Field>
          <Field {...fp('nacionalidade')} label="Nacionalidade">{txt('nacionalidade')}</Field>
          <Field {...fp('naturalidade')} label="Cidade onde nasceu">{txt('naturalidade', { autoComplete: 'off' })}</Field>
          <Field {...fp('naturalidadeUf')} label="UF onde nasceu">{uf('naturalidadeUf')}</Field>
          <Field {...fp('pep')} label="Pessoa politicamente exposta?" full hint="Quem exerce ou exerceu cargo público relevante nos últimos 5 anos, ou é parente próximo de quem exerce.">{chips('pep', opt([['NAO', 'Não'], ['SIM', 'Sim']]))}</Field>
        </fieldset>
        <fieldset><legend>Documento de identidade (RG)</legend>
          <Field {...fp('rg')} label="Número do RG">{txt('rg', { autoComplete: 'off', maxLength: 20 })}</Field>
          <Field {...fp('rgOrgao')} label="Órgão emissor">{sel('rgOrgao', ORGAOS.map((o) => ({ value: o, label: o })))}</Field>
          <Field {...fp('rgUf')} label="UF do RG">{uf('rgUf')}</Field>
          <Field {...fp('rgDataEmissao')} label="Data de emissão">{date('rgDataEmissao', 'Data de emissão do RG')}</Field>
        </fieldset>
        <fieldset><legend>Filiação</legend>
          <Field {...fp('nomeMae')} label="Nome completo da mãe" full>{txt('nomeMae', { autoComplete: 'off' })}</Field>
          <Field {...fp('nomePai')} label="Nome completo do pai" full>
            <input value={v.nomePai === PAI_ND ? '' : v.nomePai ?? ''} disabled={v.nomePai === PAI_ND} placeholder={v.nomePai === PAI_ND ? 'Não declarado' : ''} onChange={(e) => set('nomePai', e.target.value)} maxLength={120} />
            <span className="fin-inline-check"><input type="checkbox" checked={v.nomePai === PAI_ND} onChange={(e) => set('nomePai', e.target.checked ? PAI_ND : '')} /> Não declarado no documento</span>
          </Field>
        </fieldset>
        {casado && (
          <fieldset><legend>Cônjuge</legend>
            <Field {...fp('conjugeNome')} label="Nome completo" full>{txt('conjugeNome', { autoComplete: 'off' })}</Field>
            <Field {...fp('conjugeCpf')} label="CPF">{<input inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" value={maskCPF(v.conjugeCpf ?? '')} onChange={(e) => set('conjugeCpf', digits(e.target.value).slice(0, 11))} />}</Field>
            <Field {...fp('conjugeDataNascimento')} label="Data de nascimento">{date('conjugeDataNascimento', 'Nascimento do cônjuge', 'day', yearsAgo(35))}</Field>
          </fieldset>
        )}
      </>
    )
    if (step === 1) return (
      <>
        <fieldset><legend>Endereço residencial</legend>
          <Field {...fp('cep')} label="CEP" hint="O endereço é preenchido pelo CEP.">{cepInput('cep', 'res')}</Field>
          <Field {...fp('numero')} label="Número">{txt('numero', { maxLength: 12, inputMode: 'numeric' })}</Field>
          <Field {...fp('logradouro')} label="Rua / avenida" full>{txt('logradouro')}</Field>
          <Field {...fp('complemento')} label="Complemento" hint="Casa, apto, bloco… (opcional)">{txt('complemento', { maxLength: 60 })}</Field>
          <Field {...fp('bairro')} label="Bairro">{txt('bairro')}</Field>
          <Field {...fp('cidade')} label="Cidade">{txt('cidade')}</Field>
          <Field {...fp('estado')} label="UF">{uf('estado')}</Field>
        </fieldset>
        <fieldset><legend>Sua residência</legend>
          <Field {...fp('tipoResidencia')} label="A residência é" full>{chips('tipoResidencia', RESIDENCIA)}</Field>
          <Field {...fp('moraDesde')} label="Mora aqui desde" hint="Mês e ano.">{date('moraDesde', 'Mora aqui desde', 'month')}</Field>
          {['ALUGADA', 'FINANCIADA'].includes(v.tipoResidencia ?? '') && <Field {...fp('valorAluguel')} label={v.tipoResidencia === 'ALUGADA' ? 'Valor do aluguel' : 'Valor da prestação'}>{money('valorAluguel')}</Field>}
        </fieldset>
      </>
    )
    if (step === 2) return (
      <>
        <fieldset><legend>Ocupação</legend>
          <Field {...fp('occupation')} label="Você é" full>{chips('occupation', OCUPACAO)}</Field>
          <Field {...fp('profissao')} label={occ === 'APOSENTADO_PENSIONISTA' ? 'Profissão (antes de aposentar)' : 'Profissão / cargo'}>{txt('profissao', { placeholder: 'Ex.: Vendedor, Motorista' })}</Field>
          <Field {...fp('renda')} label="Renda bruta mensal">{money('renda')}</Field>
          <Field {...fp('atividade')} label="Ramo de atividade" full>{chips('atividade', RAMOS.map((r) => ({ value: r, label: r })))}</Field>
          {occ === 'APOSENTADO_PENSIONISTA' && <Field {...fp('numeroBeneficio')} label="Número do benefício (INSS)">{txt('numeroBeneficio', { inputMode: 'numeric', maxLength: 20 })}</Field>}
        </fieldset>
        {comEmpresa && (
          <fieldset><legend>{occ === 'EMPRESARIO' ? 'Sua empresa' : 'Empresa onde trabalha'}</legend>
            {occ === 'EMPRESARIO' && <Field {...fp('empresaCnpj')} label="CNPJ da empresa" hint="Buscamos os dados da empresa na Receita.">{<span className="fin-cep"><input inputMode="numeric" placeholder="00.000.000/0000-00" value={maskCnpj(v.empresaCnpj ?? '')} onChange={(e) => { const d = digits(e.target.value).slice(0, 14); set('empresaCnpj', d); if (d.length === 14) void lookupCnpj(d) }} />{cepBusy === 'cnpj' && <Loader2 size={16} className="spin" aria-hidden="true" />}</span>}</Field>}
            <Field {...fp('empresaNome')} label={occ === 'EMPRESARIO' ? 'Razão social' : 'Nome da empresa'} full>{txt('empresaNome')}</Field>
            {occ === 'EMPRESARIO' && <Field {...fp('participacaoEmpresa')} label="Participação (%)">{txt('participacaoEmpresa', { inputMode: 'decimal', maxLength: 6, placeholder: '100' })}</Field>}
            <Field {...fp('empresaTelefone')} label="Telefone da empresa">{phone('empresaTelefone')}</Field>
            <Field {...fp('dataAdmissao')} label={occ === 'EMPRESARIO' ? 'Sócio desde' : 'Data de admissão'} hint={occ === 'EMPRESARIO' ? 'Data em que entrou na sociedade (vem a abertura da empresa).' : undefined}>{date('dataAdmissao', occ === 'EMPRESARIO' ? 'Sócio desde' : 'Data de admissão')}</Field>
            <Field {...fp('empresaCep')} label="CEP da empresa">{cepInput('empresaCep', 'emp')}</Field>
            <Field {...fp('empresaNumero')} label="Número">{txt('empresaNumero', { maxLength: 12 })}</Field>
            <Field {...fp('empresaLogradouro')} label="Rua / avenida" full>{txt('empresaLogradouro')}</Field>
            <Field {...fp('empresaComplemento')} label="Complemento">{txt('empresaComplemento', { maxLength: 60 })}</Field>
            <Field {...fp('empresaBairro')} label="Bairro">{txt('empresaBairro')}</Field>
            <Field {...fp('empresaCidade')} label="Cidade">{txt('empresaCidade')}</Field>
            <Field {...fp('empresaEstado')} label="UF">{uf('empresaEstado')}</Field>
          </fieldset>
        )}
      </>
    )
    return (
      <>
        <fieldset><legend>Referência pessoal</legend>
          {has('referencias') ? <Field {...fp('referencias')} label="Referências pessoais" full><span /></Field> : (
            <>
              <Field {...fp('refNome')} label="Nome completo" full>{txt('refNome', { autoComplete: 'off' })}</Field>
              <Field {...fp('refTelefone')} label="Telefone">{phone('refTelefone')}</Field>
              <Field {...fp('refRelacao')} label="Relação">{chips('refRelacao', opt([['AMIGO', 'Amigo'], ['PARENTE', 'Parente']]))}</Field>
              <details className="vlead-full fin-more"><summary>Adicionar outra referência (opcional)</summary>
                <div className="fin-more-grid">
                  <label>Nome<input value={v.ref2Nome ?? ''} onChange={(e) => set('ref2Nome', e.target.value)} maxLength={120} /></label>
                  <label>Telefone<input inputMode="tel" value={maskPhone(v.ref2Telefone ?? '')} onChange={(e) => set('ref2Telefone', digits(e.target.value).slice(0, 11))} /></label>
                  <label>Relação<select value={v.ref2Relacao ?? 'AMIGO'} onChange={(e) => set('ref2Relacao', e.target.value)}><option value="AMIGO">Amigo</option><option value="PARENTE">Parente</option></select></label>
                </div>
              </details>
            </>
          )}
        </fieldset>
        <fieldset><legend>Referência bancária</legend>
          {has('referenciasBancarias') ? <Field {...fp('referenciasBancarias')} label="Conta bancária" full><span /></Field> : (
            <>
              <Field {...fp('bancoNome')} label="Banco">{sel('bancoNome', BANCOS.map((b) => ({ value: b, label: b })))}</Field>
              {v.bancoNome === 'Outro' ? <Field {...fp('bancoOutro')} label="Qual banco?">{txt('bancoOutro')}</Field> : <Field {...fp('bancoTipo')} label="Tipo de conta">{sel('bancoTipo', TIPO_CONTA)}</Field>}
              {v.bancoNome === 'Outro' && <Field {...fp('bancoTipo')} label="Tipo de conta">{sel('bancoTipo', TIPO_CONTA)}</Field>}
              <Field {...fp('bancoAgencia')} label="Agência" hint="Com dígito, se houver (ex.: 0111-2)">{txt('bancoAgencia', { maxLength: 10, autoComplete: 'off' })}</Field>
              <Field {...fp('bancoConta')} label="Conta" hint="Com dígito (ex.: 109368-1)">{txt('bancoConta', { maxLength: 16, autoComplete: 'off' })}</Field>
              <Field {...fp('bancoDesde')} label="Cliente desde" hint="Mês e ano de abertura da conta.">{date('bancoDesde', 'Cliente do banco desde', 'month')}</Field>
            </>
          )}
        </fieldset>
        <p className="fin-secure"><ShieldCheck size={16} aria-hidden="true" />Seus dados vão só para a análise de crédito, com a sua autorização de consulta ao SCR.</p>
      </>
    )
  }

  return (
    <div className="vlead-form fin-ficha">
      <div className="pe-step-head">
        <span>Ficha cadastral · etapa {step + 1} de {FICHA_STEPS.length}</span>
        <div className="pe-progress"><span style={{ width: `${((step + 1) / FICHA_STEPS.length) * 100}%` }} /></div>
      </div>
      <h2>{FICHA_STEPS[step]}</h2>
      {body()}
      {msg && <p className="form-status error" role="alert">{msg}</p>}
      <div className="fin-actions">
        {step > 0 && <button type="button" className="button button-outline" onClick={() => { setStep(step - 1); setErrors({}); setMsg(''); scrollTop() }}><ChevronLeft size={18} aria-hidden="true" />Voltar</button>}
        <button type="button" className="button" disabled={saving} onClick={() => void next()}>
          {saving ? <><Loader2 size={18} className="spin" aria-hidden="true" />Salvando…</> : step < FICHA_STEPS.length - 1 ? <>Continuar<ChevronRight size={18} aria-hidden="true" /></> : <>Concluir ficha<CheckCircle2 size={18} aria-hidden="true" /></>}
        </button>
      </div>
    </div>
  )
}

function scrollTop() { if (typeof window !== 'undefined') document.querySelector('.fin-flow')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
function focusFirst(k: string) {
  if (typeof window === 'undefined') return
  const el = document.getElementById(`ff-${k}`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el?.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true })
}

/** Linha de etapas do fluxo inteiro (simulação + ficha), no topo do cartão. */
export function FinStepper({ current }: { current: number }) {
  const steps = ['Veículo', 'Seus dados', ...FICHA_STEPS.map((s) => s.replace('Ocupação e renda', 'Renda').replace('Dados pessoais', 'Pessoais'))]
  return (
    <ol className="fin-steps" aria-label="Etapas">
      {steps.map((s, i) => (
        <li key={s} className={i < current ? 'ok' : i === current ? 'current' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="dot">{i < current ? <CheckCircle2 size={14} aria-hidden="true" /> : i + 1}</span>
          <span className="lbl">{s}</span>
        </li>
      ))}
    </ol>
  )
}

function Field({ id, label, req, locked, err, hint, full, children }: { id: string; label: string; req: boolean; locked: boolean; err?: string; hint?: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={`fin-field${full ? ' vlead-full' : ''}${err ? ' fin-has-err' : ''}`} id={id}>
      <span className="fin-label">{label}{req ? ' *' : ''}</span>
      {locked ? <span className="fin-locked"><Lock size={14} aria-hidden="true" />Já informado</span> : children}
      {err ? <small className="fin-err" role="alert">{err}</small> : hint ? <small className="fin-hint">{hint}</small> : null}
    </div>
  )
}
