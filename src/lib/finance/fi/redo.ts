// =============================================================================
// F&I — "Subir nova ficha com este cliente": a partir de uma ficha encerrada
// (ou cancelando a atual na hora), abre outra já com cliente, co-comprador,
// veículo, valores, negociação, lead e vendedor. O cadastro da pessoa é o mesmo
// (FinanceProponent), então nada precisa ser digitado de novo.
// Documentos já enviados podem ir JUNTO: são TRANSFERIDOS (não copiados) — o
// mesmo arquivo nunca fica em duas fichas, e a limpeza de documentos da ficha
// encerrada não apaga o que a ficha nova usa.
// =============================================================================

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { addTimeline, reflectOnCrm } from './events'
import { cancelProposal, FiError, nextFiCode, type Actor } from './orchestrator'

export const CLOSED_STATUSES = ['CANCELADA', 'RECUSADA', 'EXPIRADA'] as const
const isClosed = (s: string) => (CLOSED_STATUSES as readonly string[]).includes(s)

const metaOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {}) as Record<string, unknown>

/** Ligação entre a ficha refeita e a nova (originMeta.refeita). */
export interface RedoLink { fromId?: string; fromCode?: string | null; toId?: string; toCode?: string | null }
export function redoLinkOf(originMeta: unknown): RedoLink {
  const r = metaOf(originMeta).refeita
  if (!r || typeof r !== 'object') return {}
  const o = r as Record<string, unknown>
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined)
  return { fromId: s('fromId'), fromCode: s('fromCode') ?? null, toId: s('toId'), toCode: s('toCode') ?? null }
}

/** Estado interno da ficha antiga que NÃO vai para a nova (links, avisos, formalização…). */
const META_INTERNAL = ['acompanhamento', 'acompanhar', 'portalTokenHashes', 'formalizacao', 'stalledAlertAt', 'refeita']
/** Respostas do cliente e origem (CNH, manter entrada, campanha…) seguem para a nova ficha. */
export function carryMeta(originMeta: unknown): Record<string, unknown> {
  const m = metaOf(originMeta)
  for (const k of META_INTERNAL) delete m[k]
  return m
}

export interface RedoInput {
  /** Obrigatório quando a ficha ainda está aberta: ela é cancelada antes. */
  cancelReason?: string | null
  /** Levar os documentos já enviados para a nova ficha. */
  moveDocuments: boolean
  /** Permite cancelar (capacidade cancelarProposta, conferida na rota). */
  canCancel: boolean
}

export async function redoProposal(oldId: string, input: RedoInput, actor: Actor): Promise<{ id: string; code: string | null; movedDocuments: number }> {
  let old = await prisma.financeProposal.findUniqueOrThrow({ where: { id: oldId } })
  if (!old.tenantId) throw new FiError('Ficha sem loja.', 409)
  const tenantId = old.tenantId

  const already = redoLinkOf(old.originMeta).toId
  if (already) {
    const exists = await prisma.financeProposal.findUnique({ where: { id: already }, select: { id: true, code: true, status: true } })
    if (exists && !isClosed(exists.status)) throw new FiError(`Esta ficha já foi refeita na ${exists.code ?? 'nova ficha'}.`, 409, 'JA_REFEITA', { id: exists.id })
  }

  if (!isClosed(old.status)) {
    if (old.fundingStatus === 'PAGO' || old.fundingStatus === 'PAGO_PARCIAL') throw new FiError('O banco já pagou esta ficha: não dá para refazer.', 409)
    if (!input.canCancel) throw new FiError('Seu perfil não pode cancelar fichas. Peça a um gestor.', 403)
    const reason = input.cancelReason?.trim() ?? ''
    if (reason.length < 3) throw new FiError('Informe o motivo do cancelamento.', 422)
    await cancelProposal(oldId, reason, actor)
    old = await prisma.financeProposal.findUniqueOrThrow({ where: { id: oldId } })
  }

  const amount = old.amountRequested ?? (old.vehicleValue != null ? new Prisma.Decimal(Math.max(0, Number(old.vehicleValue) - Number(old.downPayment ?? 0))) : null)
  const result = await prisma.$transaction(async (tx) => {
    const code = await nextFiCode(tx, tenantId)
    const created = await tx.financeProposal.create({
      data: {
        tenantId, code, proponentId: old.proponentId, coProponentId: old.coProponentId, sellerId: old.sellerId,
        dealId: old.dealId, vehicleId: old.vehicleId, leadId: old.leadId, customerId: old.customerId,
        vehicle: old.vehicle, vehicleValue: old.vehicleValue, amountRequested: amount, downPayment: old.downPayment, installments: old.installments,
        status: 'SIMULACAO', origin: old.origin ?? 'INTERNO', createdById: actor.id,
        notes: `Refeita a partir da ficha ${old.code ?? ''}`.trim(),
        originMeta: { ...carryMeta(old.originMeta), refeita: { fromId: old.id, fromCode: old.code } } as Prisma.InputJsonValue,
      },
    })
    let moved = 0
    if (input.moveDocuments) {
      const r = await tx.financeProposalDocument.updateMany({
        where: { proposalId: old.id, status: { not: 'REPROVADO' }, OR: [{ storageKey: { not: null } }, { fileUrl: { not: null } }] },
        data: { proposalId: created.id, submissionId: null, retainUntil: null },
      })
      moved = r.count
    }
    await tx.financeProposal.update({ where: { id: old.id }, data: { originMeta: { ...metaOf(old.originMeta), refeita: { ...metaOf(metaOf(old.originMeta).refeita), toId: created.id, toCode: code } } as Prisma.InputJsonValue } })
    const docs = moved ? ` ${moved} documento(s) foram levados junto.` : ''
    await addTimeline(tx, { tenantId, proposalId: created.id, type: 'SYSTEM', source: 'MANUAL', actorId: actor.id, message: `Ficha criada a partir da ${old.code ?? 'ficha anterior'}, com os dados do cliente.${docs}` })
    await addTimeline(tx, { tenantId, proposalId: old.id, type: 'SYSTEM', source: 'MANUAL', actorId: actor.id, message: `Nova ficha ${code} aberta com os dados deste cliente.${docs}` })
    return { id: created.id, code: created.code, movedDocuments: moved }
  })
  await createSafeAuditLog({ userId: actor.id, tenantId, action: 'CREATE', entity: 'FinanceProposal', entityId: result.id, userName: actor.name ?? null, userRole: actor.role, afterData: { refeitaDe: old.code } })
  if (old.leadId) await reflectOnCrm(result.id, 'FICHA_PREENCHIDA', `Nova ficha ${result.code ?? ''} (refeita)`)
  return result
}
