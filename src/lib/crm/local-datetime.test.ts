import { describe, expect, it } from 'vitest'
import { parseLocalDateTime } from '@/lib/crm/local-datetime'

describe('parseLocalDateTime', () => {
  it('sem fuso = horário de Brasília', () => {
    expect(parseLocalDateTime('2026-12-03T15:00')!.toISOString()).toBe('2026-12-03T18:00:00.000Z')
    expect(parseLocalDateTime('2026-12-03T15:00:30')!.toISOString()).toBe('2026-12-03T18:00:30.000Z')
  })
  it('com fuso ou ISO mantém; vazio/ruim = null', () => {
    expect(parseLocalDateTime('2026-12-03T18:00:00.000Z')!.toISOString()).toBe('2026-12-03T18:00:00.000Z')
    expect(parseLocalDateTime('')).toBe(null)
    expect(parseLocalDateTime('xx')).toBe(null)
  })
})
