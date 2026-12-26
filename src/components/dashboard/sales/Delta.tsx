import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Diferença em unidades sobre o mesmo ponto do período anterior. */
export function Delta({ value, base, suffix }: { value: number; base: number; suffix?: string }) {
  const d = value - base
  const Icon = d > 0 ? ArrowUp : d < 0 ? ArrowDown : Minus
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs">
      <span className={cn('inline-flex items-center gap-0.5 font-semibold tabular-nums', d > 0 ? 'text-emerald-700' : d < 0 ? 'text-red-700' : 'text-gray-500')}>
        <Icon size={12} aria-hidden />{d > 0 ? `+${d}` : d}
      </span>
      {suffix && <span className="text-gray-500">{suffix}</span>}
    </span>
  )
}
