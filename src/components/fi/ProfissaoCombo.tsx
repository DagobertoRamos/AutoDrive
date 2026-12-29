'use client'

// =============================================================================
// Menu de profissões com busca — as MESMAS opções do campo "Cargo" do FANDI.
// Só aceita opção da lista: o texto digitado serve para procurar. Usado na
// ficha do site (classes .fin-combo) e no cadastro do F&I (visual do sistema).
// =============================================================================

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { FANDI_CARGOS, buscarCargos, fandiCargo } from '@/lib/integrations/fandi-options'

const TEMAS = {
  site: { wrap: 'fin-combo', icon: 'fin-combo-icon', list: 'fin-combo-list', item: 'fin-combo-item', active: 'active', empty: 'fin-combo-empty' },
  sistema: {
    wrap: 'relative', icon: 'pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400',
    list: 'absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg',
    item: 'cursor-pointer px-3 py-2 text-sm text-gray-800', active: 'bg-brand-50', empty: 'px-3 py-2 text-sm text-gray-500',
  },
} as const

export function ProfissaoCombo({ id, value, onChange, tema = 'sistema', className = '', disabled }: {
  id?: string; value: string; onChange: (v: string) => void; tema?: keyof typeof TEMAS; className?: string; disabled?: boolean
}) {
  const t = TEMAS[tema]
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [pos, setPos] = useState(0)
  const lista = useRef<HTMLUListElement>(null)
  const opcoes = useMemo(() => buscarCargos(q), [q])
  const foraDaLista = !!value && !fandiCargo(value)

  useEffect(() => { if (open) lista.current?.children[pos]?.scrollIntoView({ block: 'nearest' }) }, [open, pos])

  const abrir = () => { if (disabled || open) return; setQ(''); setPos(Math.max(0, FANDI_CARGOS.indexOf(value))); setOpen(true) }
  const fechar = () => { setOpen(false); setQ('') }
  const escolher = (v: string) => { onChange(v); fechar() }

  return (
    <div className={t.wrap}>
      <input
        id={id} type="text" role="combobox" aria-label="Profissão" aria-autocomplete="list" aria-expanded={open} aria-controls={`${uid}-l`}
        aria-activedescendant={open && opcoes[pos] ? `${uid}-${pos}` : undefined}
        className={className} disabled={disabled} autoComplete="off" spellCheck={false}
        value={open ? q : value} placeholder={open && value ? value : 'Selecione ou digite para buscar'}
        onFocus={abrir} onClick={abrir} onBlur={fechar}
        onChange={(e) => { setQ(e.target.value); setPos(0); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (open) setPos((p) => Math.min(p + 1, opcoes.length - 1)); else abrir() }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setPos((p) => Math.max(p - 1, 0)) }
          else if (e.key === 'Enter' && open) { e.preventDefault(); if (opcoes[pos]) escolher(opcoes[pos]) }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); fechar() }
        }}
      />
      <ChevronDown size={16} className={t.icon} aria-hidden="true" />
      {open && (
        // mousedown sem perder o foco do campo: senão o blur fecha a lista antes do clique.
        <ul ref={lista} id={`${uid}-l`} role="listbox" aria-label="Profissões" className={t.list} onMouseDown={(e) => e.preventDefault()}>
          {opcoes.map((o, i) => (
            <li key={o} id={`${uid}-${i}`} role="option" aria-selected={o === value} className={`${t.item} ${i === pos ? t.active : ''}`} onMouseMove={() => { if (i !== pos) setPos(i) }} onClick={() => escolher(o)}>{o}</li>
          ))}
          {!opcoes.length && <li className={t.empty}>Nenhuma profissão encontrada. Tente outra palavra.</li>}
        </ul>
      )}
      {foraDaLista && !open && tema === 'sistema' && <p className="mt-0.5 text-xs text-amber-700">Fora da lista do FANDI. Escolha uma opção.</p>}
    </div>
  )
}
