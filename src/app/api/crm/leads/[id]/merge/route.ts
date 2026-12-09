// =============================================================================
// POST /api/crm/leads/[id]/merge — Unifica o lead [id] (principal) com um
// lead secundário. O secundário é marcado DISCARDED + metadata.mergedInto.
// Todas as tarefas, interações, tags e deals do secundário migram para o
// principal. Auditado. Gate: crm.lead.merge.
// Body: { secondaryLeadId, reason }
// =============================================================================

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { handlePrismaError } from '@/lib/prisma-errors'
import { canAccessModuleForUser } from '@/lib/tenant-modules'
import { resolveCrmScope } from '@/lib/crm/shared'

export const dynamic = 'force-dynamic'

// Aceita o número do lead (118 / #118) ou o ID interno.
async function findLeadByRef(tenantId: string, ref: string) {
  const clean = ref.trim().replace(/^#/, '')
  if (/^\d{1,9}$/.test(clean)) {
    const byNumber = await prisma.marketingLead.findFirst({ where: { tenantId, leadNumber: Number(clean) } })
    if (byNumber) return byNumber
  }
  return prisma.marketingLead.findFirst({ where: { id: clean, tenantId } })
}

export async function POST(req: Request, ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  const { id: primaryRef } = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm.lead.merge')) return forbiddenResponse('Sem permissão para unificar leads.')
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))

  try {
    const b = await req.json().catch(() => ({}))
    const secondaryRef = String(b?.secondaryLeadId ?? '').trim()
    const reason       = String(b?.reason ?? '').trim()
    if (!secondaryRef) return NextResponse.json({ success: false, error: 'Informe o lead secundário (número ou ID).' }, { status: 400 })
    if (!reason)       return NextResponse.json({ success: false, error: 'Informe o motivo da unificação.' }, { status: 400 })

    const [primary, secondary] = await Promise.all([
      prisma.marketingLead.findFirst({ where: { id: primaryRef, tenantId } }),
      findLeadByRef(tenantId, secondaryRef),
    ])
    if (!primary)   return NextResponse.json({ success: false, error: 'Lead principal não encontrado.' }, { status: 404 })
    if (!secondary) return NextResponse.json({ success: false, error: `Lead secundário "${secondaryRef}" não encontrado nesta loja.` }, { status: 404 })
    const primaryId = primary.id
    const secondaryId = secondary.id
    if (primaryId === secondaryId) return NextResponse.json({ success: false, error: 'Lead principal e secundário são o mesmo.' }, { status: 400 })
    const secMeta = (secondary.metadata && typeof secondary.metadata === 'object') ? secondary.metadata as Record<string,unknown> : {}
    if (secMeta.mergedInto) return NextResponse.json({ success: false, error: 'O lead secundário já foi unificado anteriormente.' }, { status: 409 })
    const primMeta = (primary.metadata && typeof primary.metadata === 'object') ? primary.metadata as Record<string,unknown> : {}
    if (primMeta.mergedInto) return NextResponse.json({ success: false, error: 'Este lead já foi unificado em outro; abra o lead principal para unificar.' }, { status: 409 })

    const scope = await resolveCrmScope(user)
    if (!scope) return forbiddenResponse('Sem acesso aos leads.')

    const secNumber = (secondary as { leadNumber?: number | null }).leadNumber
    const secLabel = secNumber ? `#${secNumber}` : `#${secondaryId.slice(-8)}`
    const now = new Date()
    // Em Postgres um erro dentro da transação aborta tudo (um .catch não
    // salva) — então nada aqui pode violar unique: conflitos são resolvidos
    // antes, e as operações rodam em sequência.
    await prisma.$transaction(async (tx) => {
      await tx.marketingLeadTask.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })

      // Etiquetas (unique leadId+tagId).
      const primTagIds = new Set((await tx.crmLeadTag.findMany({ where: { leadId: primaryId }, select: { tagId: true } })).map(t => t.tagId))
      const secTags = await tx.crmLeadTag.findMany({ where: { leadId: secondaryId }, select: { tagId: true } })
      for (const t of secTags) {
        if (primTagIds.has(t.tagId)) continue
        await tx.crmLeadTag.create({ data: { tenantId, leadId: primaryId, tagId: t.tagId, createdByUserId: user.id } })
        primTagIds.add(t.tagId)
      }
      await tx.crmLeadTag.deleteMany({ where: { leadId: secondaryId } })

      // Satélites sem unique.
      await tx.crmLeadInteraction.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })
      await tx.crmLeadVisit.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })
      await tx.crmLeadSummary.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })
      await tx.conversation.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })
      await tx.telephonyCall.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })
      await tx.financeProposal.updateMany({ where: { leadId: secondaryId }, data: { leadId: primaryId } })

      // Veículos de interesse (unique leadId+vehicleId): o mesmo carro nos dois
      // leads fica só no principal.
      const primVehIds = new Set((await tx.crmLeadVehicle.findMany({ where: { leadId: primaryId, vehicleId: { not: null } }, select: { vehicleId: true } })).map(v => v.vehicleId as string))
      const secVeh = await tx.crmLeadVehicle.findMany({ where: { leadId: secondaryId }, select: { id: true, vehicleId: true } })
      const vehMove = secVeh.filter(v => !v.vehicleId || !primVehIds.has(v.vehicleId)).map(v => v.id)
      if (vehMove.length) await tx.crmLeadVehicle.updateMany({ where: { id: { in: vehMove } }, data: { leadId: primaryId, isPrimary: false } })
      await tx.crmLeadVehicle.deleteMany({ where: { leadId: secondaryId } })

      // Avaliações (unique leadId+evaluationId).
      const primEvalIds = new Set((await tx.crmLeadEvaluation.findMany({ where: { leadId: primaryId }, select: { evaluationId: true } })).map(e => e.evaluationId))
      const secEval = await tx.crmLeadEvaluation.findMany({ where: { leadId: secondaryId }, select: { id: true, evaluationId: true } })
      const evalMove = secEval.filter(e => !primEvalIds.has(e.evaluationId)).map(e => e.id)
      if (evalMove.length) await tx.crmLeadEvaluation.updateMany({ where: { id: { in: evalMove } }, data: { leadId: primaryId } })
      await tx.crmLeadEvaluation.deleteMany({ where: { leadId: secondaryId } })

      // Negociações (unique leadId+dealId).
      const primDealIds = new Set((await tx.crmLeadDeal.findMany({ where: { leadId: primaryId }, select: { dealId: true } })).map(d => d.dealId))
      const secDeals = await tx.crmLeadDeal.findMany({ where: { leadId: secondaryId }, select: { dealId: true } })
      for (const d of secDeals) {
        if (primDealIds.has(d.dealId)) continue
        await tx.crmLeadDeal.create({ data: { tenantId, leadId: primaryId, dealId: d.dealId, isPrimary: false, linkedByUserId: user.id } })
        primDealIds.add(d.dealId)
      }
      await tx.crmLeadDeal.deleteMany({ where: { leadId: secondaryId } })

      // Candidatos a merge.
      await tx.crmMergeCandidate.updateMany({ where: { OR: [{ leadId: secondaryId }, { matchedLeadId: secondaryId }], status: 'PENDING' }, data: { status: 'MERGED', resolvedByUserId: user.id, resolvedAt: now } })

      // Marca o secundário como unificado.
      await tx.marketingLead.update({ where: { id: secondaryId }, data: {
        status: 'DISCARDED' as never,
        metadata: { ...secMeta, mergedInto: primaryId, mergedAt: now.toISOString(), mergedBy: user.id, mergeReason: reason, originalLeadNumber: secNumber ?? null } as never,
      }})
      await tx.crmLeadInteraction.create({ data: { tenantId, leadId: primaryId, type: 'NOTE', result: 'MERGED', summary: `Lead ${secLabel} unificado neste lead — ${reason}`, authorId: user.id, authorName: user.name, occurredAt: now }})
    }, { timeout: 30_000, maxWait: 10_000 })

    await createSafeAuditLog({ userId: user.id, tenantId, action: 'MERGE', entity: 'MarketingLead', entityId: primaryId, userName: user.name, userRole: user.role, afterData: { secondaryId, secondaryNumber: secNumber ?? null, reason } })
    return NextResponse.json({ success: true, data: { primaryId, secondaryId, mergedAt: now } })
  } catch (err) { console.error('[crm/merge]', err); return handlePrismaError(err) }
}

// GET — preview do que será unificado (antes de confirmar).
export async function GET(req: Request, ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  const { id: primaryId } = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm.lead.merge')) return forbiddenResponse('Sem permissão.')
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))
  const secondaryRef = new URL(req.url).searchParams.get('secondaryLeadId')
  if (!secondaryRef) return NextResponse.json({ success: false, error: 'Informe secondaryLeadId.' }, { status: 400 })
  try {
    const secLead = await findLeadByRef(tenantId, secondaryRef)
    const secondaryId = secLead?.id ?? secondaryRef
    const [primary, secondary, tasks, interactions] = await Promise.all([
      prisma.marketingLead.findFirst({ where: { id: primaryId, tenantId }, select: { id: true, name: true, phone: true, email: true, status: true } }),
      prisma.marketingLead.findFirst({ where: { id: secondaryId, tenantId }, select: { id: true, name: true, phone: true, email: true, status: true, metadata: true } }),
      prisma.marketingLeadTask.count({ where: { leadId: secondaryId } }).catch(() => 0),
      prisma.crmLeadInteraction.count({ where: { leadId: secondaryId } }).catch(() => 0),
    ])
    if (!primary || !secondary) return NextResponse.json({ success: false, error: 'Um dos leads não foi encontrado.' }, { status: 404 })
    const secMeta = (secondary.metadata && typeof secondary.metadata === 'object') ? secondary.metadata as Record<string,unknown> : {}
    return NextResponse.json({ success: true, data: { primary, secondary, willMove: { tasks, interactions }, alreadyMerged: !!secMeta.mergedInto } })
  } catch (err) { return handlePrismaError(err) }
}
