// Vínculo empregatício escolhido pelo cliente com as opções do FANDI. A natureza da
// ocupação do cadastro tem só 4 valores (enum do banco); o vínculo exato fica na ficha
// (originMeta.vinculo), como "Possui CNH", e só vale enquanto combina com a ocupação.
import type { Prisma } from '@prisma/client'
import { vinculoDef, type FandiVinculo } from '@/lib/integrations/fandi-options'

export function vinculoOf(meta: unknown, occupation: unknown): FandiVinculo | null {
  const d = vinculoDef(meta && typeof meta === 'object' ? (meta as Record<string, unknown>).vinculo : null)
  return d && d.occupation === occupation ? d.value : null
}
export function withVinculo(meta: unknown, v: FandiVinculo): Prisma.InputJsonValue {
  const base = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}
  return { ...base, vinculo: v } as Prisma.InputJsonValue
}
