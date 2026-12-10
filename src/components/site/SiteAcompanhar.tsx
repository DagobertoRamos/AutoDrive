'use client'

// =============================================================================
// Site › Financiamento › "Acompanhe seu financiamento".
// CPF + data de nascimento → andamento da ficha (sem dados pessoais).
// Aprovado: "vamos entrar em contato". Reprovado: indicar outra pessoa.
// Pendências: enviar documentos (foto/PDF) e as informações que faltam.
// =============================================================================

import { useEffect, useState } from 'react'
import { SiteDateInput } from './SiteDateInput'
import { todayIsoLocal } from '@/lib/site/date-input-core'
import { CheckCircle2, Clock, FileUp, Loader2, PartyPopper, Search, ShieldCheck, UserPlus, XCircle } from 'lucide-react'

interface StatusView {
  store: string
  code: string | null
  situacao: 'ANALISE' | 'PENDENTE' | 'PRE_APROVADO' | 'APROVADO' | 'REPROVADO' | 'CONTRATO' | 'CONCLUIDO' | 'ENCERRADO' | 'PREPARANDO'
  titulo: string
  mensagem: string
  progress: { reached: number; current: number | null; refused?: number | null }
  documentos: { id: string; type: string; label: string; canUpload: boolean }[]
  informacoes: { key: string; label: string }[]
  signUrl: string | null
  podeIndicar: boolean
}

const ETAPAS = ['Análise', 'Pré-aprovado', 'Aprovação', 'Contrato', 'Finalizado']
const maskCpf = (v: string) => v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
const maskFone = (v: string) => { const d = v.replace(/\D/g, '').slice(0, 11); return d.length <= 10 ? d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2') : d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2') }

async function post<T>(url: string, body: unknown): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => null)
    return r.ok && j?.success ? { ok: true, data: j.data } : { ok: false, error: j?.error ?? 'Não foi possível agora. Tente de novo.' }
  } catch { return { ok: false, error: 'Sem conexão. Tente de novo.' } }
}

export function SiteAcompanhar({ site, whatsappHref }: { site: string; whatsappHref: string | null }) {
  const [cpf, setCpf] = useState('')
  const [nasc, setNasc] = useState('')
  const [hp, setHp] = useState('')
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [view, setView] = useState<StatusView | null>(null)

  const carregar = async (t: string) => {
    const r = await fetch(`/api/site/fi-portal/${encodeURIComponent(t)}/status`, { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
    if (r?.success) { setView(r.data as StatusView); return true }
    setToken(null); setView(null); setErro(r?.error ?? 'Não foi possível abrir o andamento.')
    return false
  }

  // Atualiza sozinho a cada minuto enquanto a tela estiver aberta.
  useEffect(() => {
    if (!token) return
    const t = setInterval(() => { void carregar(token) }, 60_000)
    return () => clearInterval(t)
  }, [token])

  const consultar = async (e: React.FormEvent) => {
    e.preventDefault()
    setErro('')
    if (cpf.replace(/\D/g, '').length !== 11) { setErro('Informe o CPF completo.'); return }
    const iso = nasc
    if (!iso) { setErro('Informe a data de nascimento (dd/mm/aaaa).'); return }
    setBusy(true)
    const r = await post<{ token: string }>(`/api/site/${encodeURIComponent(site)}/fi/acompanhar`, { cpf, nascimento: iso, website: hp })
    if (!r.ok || !r.data) { setBusy(false); setErro(r.error ?? ''); return }
    setToken(r.data.token)
    await carregar(r.data.token)
    setBusy(false)
  }

  if (!token || !view) {
    return (
      <form className="vlead-form acp-card" onSubmit={consultar} noValidate>
        <div className="acp-head"><Search size={22} aria-hidden="true" /><div><h2>Acompanhe seu financiamento</h2><p>Digite o CPF e a data de nascimento de quem fez a ficha.</p></div></div>
        <div className="acp-grid">
          <label className="fin-field"><span className="fin-label">CPF</span><input inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} /></label>
          <div className="fin-field"><label className="fin-label" htmlFor="acp-nasc">Data de nascimento</label><SiteDateInput id="acp-nasc" label="Data de nascimento" autoComplete="bday" value={nasc} onChange={setNasc} min="1900-01-01" max={todayIsoLocal()} openAt={`${new Date().getFullYear() - 30}-01-01`} /></div>
        </div>
        <input className="acp-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} />
        {erro && <p className="form-status error" role="alert">{erro}</p>}
        <button type="submit" className="button acp-go" disabled={busy}>{busy ? <><Loader2 size={18} className="spin" aria-hidden="true" />Consultando…</> : 'Avançar'}</button>
        <p className="fin-secure"><ShieldCheck size={16} aria-hidden="true" />Mostramos só o andamento da análise. Nenhum dado pessoal aparece nesta tela.</p>
      </form>
    )
  }

  return <Andamento view={view} token={token} whatsappHref={whatsappHref} onReload={() => carregar(token)} onSair={() => { setToken(null); setView(null); setCpf(''); setNasc('') }} />
}

function Andamento({ view, token, whatsappHref, onReload, onSair }: { view: StatusView; token: string; whatsappHref: string | null; onReload: () => Promise<boolean>; onSair: () => void }) {
  const tone = view.situacao === 'APROVADO' || view.situacao === 'PRE_APROVADO' || view.situacao === 'CONCLUIDO' ? 'ok' : view.situacao === 'REPROVADO' || view.situacao === 'ENCERRADO' ? 'bad' : view.situacao === 'PENDENTE' ? 'warn' : 'info'
  const Icon = tone === 'ok' ? PartyPopper : tone === 'bad' ? XCircle : tone === 'warn' ? FileUp : Clock
  const { reached, current } = view.progress
  const parou = view.situacao === 'REPROVADO' ? view.progress.refused ?? null : null
  return (
    <div className="vlead-form acp-card">
      <ol className="fin-steps acp-steps" aria-label="Andamento">
        {ETAPAS.map((s, i) => i === parou ? (
          <li key={s}>
            <span className="dot" style={{ background: '#dc2626', borderColor: '#dc2626', color: '#fff' }}><XCircle size={14} aria-hidden="true" /></span>
            <span className="lbl" style={{ color: '#b91c1c', fontWeight: 600 }}>Recusada</span>
          </li>
        ) : (
          <li key={s} className={i <= reached ? 'ok' : i === current ? 'current' : ''} aria-current={i === current ? 'step' : undefined}>
            <span className="dot">{i <= reached ? <CheckCircle2 size={14} aria-hidden="true" /> : i + 1}</span>
            <span className="lbl">{s}{i === current ? <em> em andamento</em> : null}</span>
          </li>
        ))}
      </ol>

      <div className={`acp-status acp-${tone}`}>
        <Icon size={26} aria-hidden="true" />
        <div><strong>{view.titulo}</strong><p>{view.mensagem}</p></div>
      </div>

      {view.signUrl && <a className="button" href={view.signUrl} target="_blank" rel="noopener noreferrer">Assinar o contrato</a>}

      {view.situacao === 'PENDENTE' && <Pendencias view={view} token={token} onReload={onReload} />}
      {view.podeIndicar && <Indicar token={token} />}

      <div className="acp-foot">
        {view.code && <span>Protocolo {view.code}</span>}
        <span className="acp-actions">
          {whatsappHref && <a className="button button-outline" href={whatsappHref} target="_blank" rel="noopener noreferrer">Falar com a equipe</a>}
          <button type="button" className="button button-outline" onClick={onSair}>Sair</button>
        </span>
      </div>
    </div>
  )
}

function Pendencias({ view, token, onReload }: { view: StatusView; token: string; onReload: () => Promise<boolean> }) {
  const [valores, setValores] = useState<Record<string, string>>({})
  const [obs, setObs] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)

  const enviarDoc = async (docId: string, file: File | undefined) => {
    if (!file) return
    setBusy(docId); setMsg(null)
    const fd = new FormData(); fd.append('file', file)
    const r = await fetch(`/api/site/fi-portal/${encodeURIComponent(token)}/documents/${encodeURIComponent(docId)}`, { method: 'POST', body: fd }).then((x) => x.json()).catch(() => null)
    setBusy(null)
    if (!r?.success) { setMsg({ ok: false, t: r?.error ?? 'Não foi possível enviar o arquivo.' }); return }
    setMsg({ ok: true, t: 'Documento recebido! Obrigado.' })
    await onReload()
  }
  const enviarInfo = async () => {
    const itens = view.informacoes.map((i) => ({ label: i.label, valor: (valores[i.key] ?? '').trim() })).filter((x) => x.valor)
    if (!itens.length && !obs.trim()) { setMsg({ ok: false, t: 'Preencha o que falta antes de enviar.' }); return }
    setBusy('info'); setMsg(null)
    const r = await post(`/api/site/fi-portal/${encodeURIComponent(token)}/mensagem`, { tipo: 'PENDENCIA', itens, texto: obs })
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, t: r.error ?? '' }); return }
    setValores({}); setObs('')
    setMsg({ ok: true, t: 'Recebemos! Nossa equipe vai conferir e seguir com a análise.' })
  }

  return (
    <div className="acp-pend">
      {view.documentos.length > 0 && (
        <div className="acp-block">
          <h3>Documentos que faltam</h3>
          <ul className="acp-docs">
            {view.documentos.map((d) => (
              <li key={d.id}>
                <span><b>{d.type}</b><small>{d.label}</small></span>
                <label className="button button-outline acp-up">
                  {busy === d.id ? <><Loader2 size={16} className="spin" aria-hidden="true" />Enviando…</> : <><FileUp size={16} aria-hidden="true" />Enviar foto ou PDF</>}
                  <input type="file" accept="image/*,application/pdf" capture="environment" hidden disabled={!!busy} onChange={(e) => void enviarDoc(d.id, e.target.files?.[0])} />
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="acp-block">
        <h3>{view.informacoes.length ? 'Informações que faltam' : 'Quer mandar alguma informação?'}</h3>
        {view.informacoes.map((i) => (
          <label key={i.key} className="fin-field"><span className="fin-label">{i.label}</span><input value={valores[i.key] ?? ''} onChange={(e) => setValores({ ...valores, [i.key]: e.target.value })} maxLength={400} /></label>
        ))}
        <label className="fin-field"><span className="fin-label">Observação (opcional)</span><textarea rows={3} value={obs} onChange={(e) => setObs(e.target.value)} maxLength={800} placeholder="Escreva aqui o que o banco pediu ou alguma dúvida" /></label>
        <button type="button" className="button" disabled={busy === 'info'} onClick={() => void enviarInfo()}>{busy === 'info' ? <><Loader2 size={18} className="spin" aria-hidden="true" />Enviando…</> : 'Enviar informações'}</button>
      </div>
      {msg && <p className={`form-status${msg.ok ? '' : ' error'}`} role="status">{msg.t}</p>}
    </div>
  )
}

function Indicar({ token }: { token: string }) {
  const [nome, setNome] = useState('')
  const [cel, setCel] = useState('')
  const [parentesco, setParentesco] = useState('')
  const [ok, setOk] = useState(false)
  const [aut, setAut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState('')
  if (ok) return <div className="acp-status acp-ok"><CheckCircle2 size={24} aria-hidden="true" /><div><strong>Indicação recebida!</strong><p>Nossa equipe vai entrar em contato com {nome.split(' ')[0]} para fazer a análise.</p></div></div>
  const enviar = async () => {
    setErro(''); setBusy(true)
    const r = await post(`/api/site/fi-portal/${encodeURIComponent(token)}/mensagem`, { tipo: 'INDICACAO', nome, celular: cel, parentesco, autorizado: aut })
    setBusy(false)
    if (!r.ok) { setErro(r.error ?? ''); return }
    setOk(true)
  }
  return (
    <div className="acp-block">
      <h3><UserPlus size={18} aria-hidden="true" /> Indicar outra pessoa para financiar</h3>
      <div className="acp-grid">
        <label className="fin-field"><span className="fin-label">Nome completo</span><input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} /></label>
        <label className="fin-field"><span className="fin-label">Celular (WhatsApp)</span><input inputMode="numeric" value={cel} onChange={(e) => setCel(maskFone(e.target.value))} placeholder="(11) 90000-0000" /></label>
        <label className="fin-field"><span className="fin-label">Parentesco (opcional)</span>
          <select value={parentesco} onChange={(e) => setParentesco(e.target.value)}>
            <option value="">—</option>{['Cônjuge', 'Pai', 'Mãe', 'Filho(a)', 'Irmão(ã)', 'Outro familiar', 'Amigo(a)'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
      </div>
      <label className="fin-inline-check"><input type="checkbox" checked={aut} onChange={(e) => setAut(e.target.checked)} /> A pessoa sabe e autorizou o contato da loja.</label>
      {erro && <p className="form-status error" role="alert">{erro}</p>}
      <button type="button" className="button" disabled={busy} onClick={() => void enviar()}>{busy ? <><Loader2 size={18} className="spin" aria-hidden="true" />Enviando…</> : 'Enviar indicação'}</button>
    </div>
  )
}
