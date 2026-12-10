// =============================================================================
// commission/promocoes-recalc.ts — Recalcula as comissões PREVISTAS das fichas
// Unidas faturadas (quando muda a regra, uma promoção ou a marcação de TP).
// PAGO/APROVADO/AJUSTADO ficam como estão.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { recalculateNegotiationCommissions } from '@/lib/commission-generator'
import { COMMISSION_ELIGIBLE_DEAL_STATUSES } from '@/lib/commission/status'
import { faturamentoDaFicha, type FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'
import { diaSP } from './promocoes-service'

export async function recalcularFichasUnidas(
  tenantId: string,
  triggeredBy: string,
  filtro: { janela?: { de: string; ate: string } | null; dealIds?: string[] } = {},
): Promise<number> {
  const deals = await prisma.deal.findMany({
    where: { tenantId, source: 'UNIDAS', status: { in: COMMISSION_ELIGIBLE_DEAL_STATUSES }, ...(filtro.dealIds ? { id: { in: filtro.dealIds } } : {}) },
    select: { id: true, sourceSectionHashes: true },
  })
  let n = 0
  for (const d of deals) {
    const fat = faturamentoDaFicha((d.sourceSectionHashes as { unidas?: { ficha?: FichaVenda } } | null)?.unidas?.ficha ?? null)
    if (!fat.faturada || !fat.em) continue
    if (filtro.janela) { const dia = diaSP(fat.em); if (dia < filtro.janela.de || dia > filtro.janela.ate) continue }
    await recalculateNegotiationCommissions({ dealId: d.id, tenantId, triggeredBy }).catch(() => null)
    n++
  }
  return n
}
