// "Possui CNH?" — pergunta do FANDI. Fica no originMeta da ficha (sem coluna nova):
//   SIM | NAO | null (não respondido) — resposta do cliente, mostrada no AutoDrive.
//   Para o FANDI vai SEMPRE "Sim" (regra do Beto, 04/12/2026).
import type { Prisma } from '@prisma/client'

export type PossuiCnh = 'SIM' | 'NAO'
export function cnhOf(meta: unknown): PossuiCnh | null {
  const v = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).possuiCnh : null
  return v === 'SIM' || v === 'NAO' ? v : null
}
export function parseCnh(v: unknown): PossuiCnh | null {
  const t = String(v ?? '').trim().toUpperCase()
  if (['SIM', 'S', 'TRUE', '1'].includes(t)) return 'SIM'
  if (['NAO', 'NÃO', 'N', 'FALSE', '0'].includes(t)) return 'NAO'
  return null
}
export function withCnh(meta: unknown, v: PossuiCnh): Prisma.InputJsonValue {
  const base = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}
  return { ...base, possuiCnh: v } as Prisma.InputJsonValue
}

/** "Manter valor de entrada" (abaixo de 20%) — também no originMeta da ficha. */
export function manterEntradaOf(meta: unknown): boolean {
  return !!(meta && typeof meta === 'object' && (meta as Record<string, unknown>).manterEntrada === true)
}
export function withManterEntrada(meta: unknown, v: boolean): Prisma.InputJsonValue {
  const base = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}
  return { ...base, manterEntrada: v } as Prisma.InputJsonValue
}
