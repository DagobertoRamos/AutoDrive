// =============================================================================
// /api/marketing/sdr/leads/[id]/convert — converter um lead (qualificado → venda).
// POST : marketing.sdr (o responsável atual) OU marketing.leads.distribute (gestor).
// Marca CONVERTED, vincula a negociação (dealId, se houver) e audita.
// NÃO cria/aprova venda automaticamente — apenas registra a conversão do lead.
// =============================================================================

import { leadUpdated } from '@/lib/crm/lead-touch'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { canAccessModule } from '@/lib/permissions'
import { resolveActingTenant, actingTenantError } from '@/lib/marketing/acting-tenant'
import { handlePrismaError } from '@/lib/prisma-errors'
import { zodErrorResponse, ownsTenant } from '@/lib/finance/finance-service'
import { convertLeadSchema } from '@/lib/validators/marketing'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { closeOpenLeadSlas } from '@/lib/marketing/distribution'
import { onDealLinkedToLead } from '@/lib/evaluation/cancel-service'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!canAccessModule(user.role, 'marketing.sdr')) return forbiddenResponse('Sem acesso à Mesa SDR.')
  { const gate = await assertModuleEnabled(user, 'marketing.sdr'); if (gate) return gate }
  const tid = await resolveActingTenant(user, req)
  if (!tid) return forbiddenResponse(actingTenantError(user))
  const { id } = await params
  try {
    const lead = await prisma.marketingLead.findUnique({ where: { id }, select: { id: true, tenantId: true, assignedToUserId: true } })
    if (!lead) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
    if (!ownsTenant(user.role, user.tenantId, lead.tenantId)) return forbiddenResponse('Lead de outro tenant.')

    const isManager = canAccessModule(user.role, 'marketing.leads.distribute')
    if (lead.assignedToUserId !== user.id && !isManager) {
      return forbiddenResponse('Apenas o responsável atual ou a gestão pode converter este lead.')
    }

    const d = convertLeadSchema.parse(await req.json().catch(() => ({})))
    await prisma.$transaction(async (tx) => {
      await closeOpenLeadSlas(tx, id)
      await tx.marketingLead.update({
        where: { id },
        data: { status: 'CONVERTED', convertedAt: new Date(), convertedDealId: d.dealId ?? null, ...(d.notes ? { notes: d.notes } : {}) },
      })
      await tx.marketingLeadAssignment.create({
        data: { tenantId: tid, leadId: id, assignedToUserId: lead.assignedToUserId, assignedByUserId: user.id, mode: 'MANUAL', status: 'CONVERTED', reason: d.notes ?? null, respondedAt: new Date() },
      })
    })
    // Sync veículos da negociação → lead (best-effort).
    if (d.dealId) await onDealLinkedToLead({ tenantId: tid, leadId: id, dealId: d.dealId, actor: { id: user.id, name: user.name ?? null, role: user.role } }).catch(() => {})
    await leadUpdated({ tenantId: tid, leadId: id, userId: user.id })
    await createSafeAuditLog({ userId: user.id, tenantId: tid, action: 'CONVERT', entity: 'MarketingLead', entityId: id, userName: user.name, userRole: user.role })
    return NextResponse.json({ success: true })
  } catch (err) {
    if (err instanceof ZodError) return zodErrorResponse(err)
    return handlePrismaError(err)
  }
}
