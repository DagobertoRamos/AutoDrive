// =============================================================================
// Data/hora vinda de <input type="datetime-local"> chega sem fuso
// ("2026-12-03T15:00"). O servidor roda em UTC e leria como 15:00 UTC
// (= 12:00 em Brasília). Sem fuso explícito, interpreta como horário de
// Brasília (UTC-3, sem horário de verão desde 2019).
// =============================================================================
const SEM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/

export function parseLocalDateTime(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null
  const s = String(v).trim()
  const d = new Date(SEM_FUSO.test(s) ? `${s}${s.length === 16 ? ':00' : ''}-03:00` : s)
  return Number.isNaN(d.getTime()) ? null : d
}
