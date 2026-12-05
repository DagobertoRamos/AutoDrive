'use client'

// Campo de data do site: o cliente DIGITA (dd/mm/aaaa, barras automáticas) ou
// toca no calendário — mês e ano em listas (chega em 1985 com dois toques, sem
// voltar mês a mês). No celular o calendário abre como painel grande embaixo.
// Substitui <input type="date|month"> (no computador é ruim de digitar e o
// "month" nem existe no Safari/Firefox). Valor de entrada/saída em ISO.
import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { brToIso, isoOf, isoToBr, maskDate, monthGrid, rangeError, todayIsoLocal, type DateMode } from '@/lib/site/date-input-core'

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']

interface Props {
  /** ISO (aaaa-mm-dd ou aaaa-mm). Sem `value` o campo se controla sozinho (use `name`). */
  value?: string
  defaultValue?: string
  onChange?: (iso: string) => void
  mode?: DateMode
  /** Para formulários com FormData: vai num <input type="hidden"> em ISO. */
  name?: string
  required?: boolean
  min?: string
  max?: string
  /** Mês em que o calendário abre quando o campo está vazio (ISO). Ex.: nascimento → ~30 anos atrás. */
  openAt?: string
  /** Não mostra a mensagem de "fora do intervalo" (o formulário já valida). */
  quietRange?: boolean
  /** Mensagem própria quando passa do `max` (ex.: "exige maior de 18 anos"). */
  maxMessage?: string
  id?: string
  autoComplete?: string
  disabled?: boolean
  label?: string
}

export function SiteDateInput({ value, defaultValue = '', onChange, mode = 'day', name, required, min, max, openAt, quietRange, maxMessage, id, autoComplete = 'off', disabled, label }: Props) {
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue)
  const iso = controlled ? value : inner
  const [text, setText] = useState(() => isoToBr(iso, mode))
  const [touched, setTouched] = useState(false)
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popId = useId()

  // Valor mudou por fora (ex.: data de abertura vinda do CNPJ) → atualiza o texto
  // (ajuste durante o render, padrão do React para "estado derivado de prop").
  const [seen, setSeen] = useState(iso)
  if (seen !== iso) {
    setSeen(iso)
    if ((brToIso(text, mode) || '') !== (iso || '')) setText(isoToBr(iso, mode))
  }

  const emit = (next: string) => { if (!controlled) setInner(next); onChange?.(next) }

  const parsed = brToIso(text, mode)
  const complete = text.length === (mode === 'month' ? 7 : 10)
  const invalidMsg = parsed === null ? 'Data inválida. Confira dia, mês e ano.' : ''
  const rangeMsg = parsed ? (maxMessage && max && parsed > max.slice(0, mode === 'month' ? 7 : 10) ? maxMessage : rangeError(parsed, mode, min, max)) : ''
  const msg = invalidMsg || (quietRange ? '' : rangeMsg) || (touched && text && !complete ? (mode === 'month' ? 'Complete mês e ano (mm/aaaa).' : 'Complete a data (dd/mm/aaaa).') : '')
  const blocking = invalidMsg || rangeMsg || (text && !complete ? 'incompleta' : '')

  // Validação nativa (formulários com required/FormData não enviam data errada).
  useEffect(() => { inputRef.current?.setCustomValidity(blocking ? (invalidMsg || rangeMsg || 'Complete a data.') : '') }, [blocking, invalidMsg, rangeMsg])

  const onType = (raw: string) => {
    const t = maskDate(raw, mode)
    setText(t)
    const p = brToIso(t, mode)
    emit(p || '')
  }

  // ── calendário ─────────────────────────────────────────────────────────────
  const today = todayIsoLocal()
  const nowY = +today.slice(0, 4)
  const minY = min ? +min.slice(0, 4) : nowY - 100
  const maxY = max ? +max.slice(0, 4) : nowY + 5
  const start = () => {
    const base = parsed || iso || openAt || (max && max < today ? max : today)
    let y = +base.slice(0, 4), m = +base.slice(5, 7) || 1
    if (y < minY) { y = minY; m = 1 } else if (y > maxY) { y = maxY; m = 12 }
    return { y, m }
  }
  const [view, setView] = useState(start)
  const toggle = () => { if (!open) setView(start()); setOpen((o) => !o) }
  const close = (focusBtn = true) => { setOpen(false); if (focusBtn) btnRef.current?.focus() }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const pick = (nextIso: string) => { setText(isoToBr(nextIso, mode)); setTouched(true); emit(nextIso); close(false); inputRef.current?.focus() }
  const out = (x: string) => (min && x < (mode === 'month' ? min.slice(0, 7) : min.slice(0, 10))) || (max && x > (mode === 'month' ? max.slice(0, 7) : max.slice(0, 10)))
  const shift = (delta: number) => setView((v) => {
    if (mode === 'month') return { ...v, y: Math.min(maxY, Math.max(minY, v.y + delta)) }
    let m = v.m + delta, y = v.y
    if (m < 1) { m = 12; y-- } else if (m > 12) { m = 1; y++ }
    return y < minY || y > maxY ? v : { y, m }
  })
  const canPrev = mode === 'month' ? view.y > minY : view.y > minY || view.m > 1
  const canNext = mode === 'month' ? view.y < maxY : view.y < maxY || view.m < 12
  const years: number[] = []
  for (let y = maxY; y >= minY; y--) years.push(y)
  const selected = parsed || ''

  return (
    <div className={`sdi${open ? ' sdi-open' : ''}`} ref={wrap}>
      <div className="sdi-field">
        <input ref={inputRef} id={id} className="sdi-text" type="text" inputMode="numeric" autoComplete={autoComplete} disabled={disabled} required={required}
          placeholder={mode === 'month' ? 'mm/aaaa' : 'dd/mm/aaaa'} maxLength={mode === 'month' ? 7 : 10} value={text} aria-invalid={msg ? true : undefined}
          onChange={(e) => onType(e.target.value)} onBlur={() => setTouched(true)} />
        <button ref={btnRef} type="button" className="sdi-btn" disabled={disabled} onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popId : undefined}
          aria-label={`Abrir calendário${label ? ` — ${label}` : ''}`} title="Escolher no calendário">
          <CalendarDays size={20} aria-hidden="true" />
        </button>
      </div>
      {name && <input type="hidden" name={name} value={selected} />}
      {msg && <small className="sdi-err" role="alert">{msg}</small>}
      {open && (
        <>
          <div className="sdi-backdrop" aria-hidden="true" onClick={(e) => { e.preventDefault(); setOpen(false) }} />
          {/* Dentro de <label>: toque em área vazia não pode "ativar" o label (abriria o teclado). */}
          <div className="sdi-pop" id={popId} role="dialog" aria-label={label ? `Calendário — ${label}` : 'Calendário'}
            onClick={(e) => { if (!(e.target as Element).closest('button, select')) e.preventDefault() }}>
            {label && <p className="sdi-title">{label}</p>}
            <div className="sdi-head">
              <button type="button" className="sdi-nav" onClick={() => shift(-1)} disabled={!canPrev} aria-label={mode === 'month' ? 'Ano anterior' : 'Mês anterior'}><ChevronLeft size={18} aria-hidden="true" /></button>
              {mode === 'day' && (
                <select className="sdi-sel" aria-label="Mês" value={view.m} onChange={(e) => setView((v) => ({ ...v, m: +e.target.value }))}>
                  {MESES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
                </select>
              )}
              <select className="sdi-sel sdi-year" aria-label="Ano" value={view.y} onChange={(e) => setView((v) => ({ ...v, y: +e.target.value }))}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <button type="button" className="sdi-nav" onClick={() => shift(1)} disabled={!canNext} aria-label={mode === 'month' ? 'Próximo ano' : 'Próximo mês'}><ChevronRight size={18} aria-hidden="true" /></button>
            </div>
            {mode === 'day' ? (
              <>
                <div className="sdi-week" aria-hidden="true">{SEMANA.map((d, i) => <span key={i}>{d}</span>)}</div>
                <div className="sdi-grid">
                  {monthGrid(view.y, view.m).map((d, i) => {
                    if (d == null) return <span key={`e${i}`} />
                    const x = isoOf(view.y, view.m, d)
                    return (
                      <button key={x} type="button" className={`sdi-day${x === selected ? ' sel' : ''}${x === today ? ' today' : ''}`} disabled={!!out(x)}
                        aria-pressed={x === selected} aria-label={`${d} de ${MESES[view.m - 1]} de ${view.y}`} onClick={() => pick(x)}>{d}</button>
                    )
                  })}
                </div>
              </>
            ) : (
              <div className="sdi-grid sdi-months">
                {MESES.map((n, i) => {
                  const x = isoOf(view.y, i + 1)
                  return <button key={x} type="button" className={`sdi-day${x === selected ? ' sel' : ''}`} disabled={!!out(x)} aria-pressed={x === selected} aria-label={`${n} de ${view.y}`} onClick={() => pick(x)}>{n.slice(0, 3)}</button>
                })}
              </div>
            )}
            <div className="sdi-foot">
              {text ? <button type="button" className="sdi-link" onClick={() => { setText(''); emit(''); close(false); inputRef.current?.focus() }}>Limpar</button> : <span />}
              <button type="button" className="sdi-link sdi-close" onClick={() => close()}>Fechar</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
