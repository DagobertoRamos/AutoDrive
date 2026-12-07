'use client'

// Respostas prontas do vendedor (WhatsApp) e a "pergunta fatal" — a última
// tentativa que faz o cliente sumido responder. Cada mensagem já vem com nome,
// carro e vendedor preenchidos, pronta para copiar ou abrir no WhatsApp.
// Com onPick (ex.: Conversas), "Usar" joga o texto no campo de resposta.

import { useState } from 'react'
import { Check, Copy, MessageCircle, RefreshCw, Target } from 'lucide-react'
import { cn } from '@/lib/utils'
import { whatsappHref } from '@/lib/crm/whatsapp-link'
import { FATAL_QUESTIONS, REPLY_CATEGORIES, fillReply, type ReplyContext } from '@/lib/crm/reply-library'

function MessageActions({ text, phone, onPick }: { text: string; phone?: string | null; onPick?: (text: string) => void }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* sem permissão */ }
  }
  const wa = !onPick ? whatsappHref(phone, text) : null
  const btn = 'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium'
  return (
    <div className="flex shrink-0 items-center gap-1">
      {onPick && (
        <button type="button" onClick={() => onPick(text)} className={cn(btn, 'bg-brand-600 text-white hover:bg-brand-700')}>Usar</button>
      )}
      <button type="button" onClick={() => void copy()} className={cn(btn, 'border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:text-gray-300 dark:hover:bg-slate-700')} title="Copiar">
        {copied ? <Check size={11} /> : <Copy size={11} />}{copied ? 'Copiado' : 'Copiar'}
      </button>
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(btn, 'bg-emerald-600 text-white hover:bg-emerald-700')} title="Abrir no WhatsApp com a mensagem">
          <MessageCircle size={11} />WhatsApp
        </a>
      )}
    </div>
  )
}

/** Biblioteca de respostas por situação (primeiro contato, follow-up, objeções…). */
export function ReplyLibrary({ ctx, phone, onPick, className }: { ctx: ReplyContext; phone?: string | null; onPick?: (text: string) => void; className?: string }) {
  const [cat, setCat] = useState(REPLY_CATEGORIES[0].id)
  const current = REPLY_CATEGORIES.find((c) => c.id === cat) ?? REPLY_CATEGORIES[0]
  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap gap-1">
        {REPLY_CATEGORIES.map((c) => (
          <button key={c.id} type="button" onClick={() => setCat(c.id)}
            className={cn('rounded-full px-2.5 py-1 text-[11px] font-medium transition',
              c.id === cat ? 'bg-brand-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-slate-700 dark:text-gray-300 dark:hover:bg-slate-600')}>
            {c.label}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-gray-100 dark:divide-white/5">
        {current.templates.map((t) => {
          const text = fillReply(t.text, ctx)
          return (
            <li key={t.id} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-start sm:gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">{t.title}</p>
                <p className="whitespace-pre-wrap text-[12px] text-gray-700 dark:text-gray-200">{text}</p>
              </div>
              <MessageActions text={text} phone={phone} onPick={onPick} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Pergunta fatal: uma variação por vez, "Outra" troca o estilo. */
export function FatalQuestion({ ctx, phone, onPick, hint, className }: { ctx: ReplyContext; phone?: string | null; onPick?: (text: string) => void; hint?: string; className?: string }) {
  const [i, setI] = useState(0)
  const q = FATAL_QUESTIONS[i % FATAL_QUESTIONS.length]
  const text = fillReply(q.text, ctx)
  return (
    <div className={cn('rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/40 dark:bg-amber-950/20', className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
          <Target size={12} aria-hidden />Pergunta fatal <span className="font-normal text-amber-700/80 dark:text-amber-400/80">· {q.title}</span>
        </p>
        <button type="button" onClick={() => setI((n) => n + 1)} className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:underline dark:text-amber-400">
          <RefreshCw size={10} />Outra
        </button>
      </div>
      {hint && <p className="mb-1.5 text-[10px] text-amber-700/80 dark:text-amber-400/80">{hint}</p>}
      <p className="whitespace-pre-wrap text-[12px] text-gray-800 dark:text-gray-100">{text}</p>
      <div className="mt-2 flex justify-end"><MessageActions text={text} phone={phone} onPick={onPick} /></div>
    </div>
  )
}
