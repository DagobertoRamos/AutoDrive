// POST /api/crm/leads/[id]/assume — o vendedor assume um lead SEM responsável.
// Lead que já tem responsável: use "Transferir" (gestão ou o próprio dono).
import { leadUpdated } from '@/lib/crm/lead-touch'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { handlePrismaError } from '@/lib/prisma-errors'
import { canAccessLeadByScope, resolveCrmScope } from '@/lib/crm/shared'
import { claimLeadIfUnassigned } from '@/lib/crm/lead-claim'
import { closeOpenLeadSlas } from '@/lib/marketing/distribution'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))
  try {
    const lead = await prisma.marketingLead.findFirst({ where: { id, tenantId }, select: { id: true, assignedToUserId: true, unitId: true } })
    if (!lead) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
    if (lead.assignedToUserId === user.id) return NextResponse.json({ success: true, data: { claimed: false, already: true } })
    if (lead.assignedToUserId) return NextResponse.json({ success: false, error: 'Este lead já tem responsável. Peça a transferência ao responsável ou ao gerente.' }, { status: 409 })
    const scope = await resolveCrmScope(user)
    if (!scope || !canAccessLeadByScope(scope, user, lead)) return forbiddenResponse('Sem acesso a este lead.')
    const r = await claimLeadIfUnassigned({ tenantId, leadId: id, user, via: 'ASSUMIR' })
    if (!r.claimed) return NextResponse.json({ success: false, error: 'Outro vendedor assumiu este lead agora há pouco.' }, { status: 409 })
    await closeOpenLeadSlas(prisma, id).catch(() => {})
    await leadUpdated({ tenantId, leadId: id, userId: user.id })
    await createSafeAuditLog({ userId: user.id, tenantId, action: 'ASSUME', entity: 'MarketingLead', entityId: id, userName: user.name, userRole: user.role })
    return NextResponse.json({ success: true, data: { claimed: true } })
  } catch (err) { return handlePrismaError(err) }
}
