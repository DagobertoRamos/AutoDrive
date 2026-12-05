// Campo de data do site — núcleo PURO (testado).
// O cliente digita "dd/mm/aaaa" (ou "mm/aaaa") e o formulário recebe ISO
// ("aaaa-mm-dd" / "aaaa-mm"), o mesmo formato do <input type="date|month">.

export type DateMode = 'day' | 'month'

const pad = (n: number) => String(n).padStart(2, '0')
export const daysInMonth = (y: number, m: number) => new Date(y, m, 0).getDate() // m: 1–12

export function todayIsoLocal(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** ISO → texto do campo. */
export function isoToBr(iso: string, mode: DateMode): string {
  if (mode === 'month') { const m = /^(\d{4})-(\d{2})/.exec(iso ?? ''); return m ? `${m[2]}/${m[1]}` : '' }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

/** Máscara enquanto digita. Também aceita colar "1990-05-12" ou "12.05.1990". */
export function maskDate(raw: string, mode: DateMode): string {
  const s = String(raw ?? '').trim()
  const iso = mode === 'month' ? /^(\d{4})-(\d{2})$/.exec(s) : /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (iso) return isoToBr(s, mode)
  // "1/5/1990" → completa o zero à esquerda de dia/mês digitados com separador
  const parts = s.split(/[^\d]+/).filter(Boolean)
  let d: string
  if (parts.length > 1) {
    const want = mode === 'month' ? [2, 4] : [2, 2, 4]
    d = parts.slice(0, want.length).map((p, i) => (i < want.length - 1 && p.length === 1 ? `0${p}` : p.slice(0, want[i]))).join('')
  } else d = s.replace(/\D/g, '')
  d = d.slice(0, mode === 'month' ? 6 : 8)
  if (mode === 'month') return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d
  if (d.length > 4) return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`
  if (d.length > 2) return `${d.slice(0, 2)}/${d.slice(2)}`
  return d
}

/** Texto → ISO. '' = incompleto/vazio; null = completo mas não existe (31/02, mês 13…). */
export function brToIso(text: string, mode: DateMode): string | null {
  if (mode === 'month') {
    const m = /^(\d{2})\/(\d{4})$/.exec(text ?? '')
    if (!m) return ''
    const mo = +m[1], y = +m[2]
    return mo >= 1 && mo <= 12 && y >= 1900 && y <= 2100 ? `${m[2]}-${m[1]}` : null
  }
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text ?? '')
  if (!m) return ''
  const d = +m[1], mo = +m[2], y = +m[3]
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null
  return `${m[3]}-${m[2]}-${m[1]}`
}

/** Mensagem quando a data está fora do intervalo permitido (ou '' se ok). */
export function rangeError(iso: string, mode: DateMode, min?: string, max?: string, today = todayIsoLocal()): string {
  if (!iso) return ''
  const cut = (x: string) => (mode === 'month' ? x.slice(0, 7) : x.slice(0, 10))
  const now = cut(today)
  if (max && iso > cut(max)) return cut(max) === now ? 'A data não pode ser no futuro.' : `Use uma data até ${isoToBr(cut(max), mode)}.`
  if (min && iso < cut(min)) return cut(min) === now ? 'Escolha hoje ou uma data futura.' : `Use uma data a partir de ${isoToBr(cut(min), mode)}.`
  return ''
}

/** Células do mês (null = espaço antes do dia 1), semana começando no domingo. */
export function monthGrid(y: number, m: number): (number | null)[] {
  const first = new Date(y, m - 1, 1).getDay()
  const cells: (number | null)[] = Array.from({ length: first }, () => null)
  for (let d = 1; d <= daysInMonth(y, m); d++) cells.push(d)
  return cells
}

export const isoOf = (y: number, m: number, d?: number) => (d == null ? `${y}-${pad(m)}` : `${y}-${pad(m)}-${pad(d)}`)
