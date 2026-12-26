// =============================================================================
// F&I — filtros de banco para "ficha finalizada" (ver finalized-core).
// A marca manual fica no JSON originMeta. Um NOT sobre caminho de JSON ausente
// dá NULL no Postgres e esconderia as fichas sem marca; por isso as poucas
// fichas marcadas à mão são lidas antes e entram por id.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isFinalized } from './finalized-core'

const CLOSED = ['CANCELADA', 'RECUSADA', 'EXPIRADA'] as const

export interface FinalizedWhere { is: Prisma.FinanceProposalWhereInput; not: Prisma.FinanceProposalWhereInput }

/** `is` = só as finalizadas; `not` = todas as outras. `base` limita a leitura (loja/escopo). */
export async function finalizedWhere(base: Prisma.FinanceProposalWhereInput): Promise<FinalizedWhere> {
  const marked = await prisma.financeProposal.findMany({
    where: {
      AND: [base, { status: { notIn: [...CLOSED] } }, {
        OR: [
          { originMeta: { path: ['acompanhamento', 'manual'], equals: 'FINALIZADO' } },
          { originMeta: { path: ['acompanhamento', 'autoAt'], equals: 'FINALIZADO' } },
        ],
      }],
    },
    select: { id: true, status: true, formalizationStatus: true, fundingStatus: true, originMeta: true },
  })
  const manual = marked.filter((p) => isFinalized(p)).map((p) => p.id)
  // Banco pagou, mas a equipe voltou a etapa à mão.
  const back = marked.filter((p) => !isFinalized(p)).map((p) => p.id)
  return {
    is: { status: { notIn: [...CLOSED] }, OR: [{ fundingStatus: 'PAGO', id: { notIn: back } }, { id: { in: manual } }] },
    not: { OR: [{ status: { in: [...CLOSED] } }, { fundingStatus: { not: 'PAGO' }, id: { notIn: manual } }, { id: { in: back } }] },
  }
}
