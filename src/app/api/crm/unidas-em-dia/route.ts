// =============================================================================
// /api/crm/unidas-em-dia — lista de acompanhamento no AutoDrive (sessão).
// GET: leads da Unidas que o sistema tirou do atraso e ainda esperam contato.
// POST { leadId, observacao? }: "Feito" — sai do acompanhamento.
// =============================================================================
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse } from '@/lib/auth-guards'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { canAccessModuleForUser } from '@/lib/tenant-modules'
import { canAccessLeadByScope, resolveCrmScope } from '@/lib/crm/shared'
import { concluirEmDia, listarEmDia } from '@/lib/integrations/unidas-em-dia'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm')) return forbiddenResponse('Sem acesso ao CRM.')
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))
  const scope = await resolveCrmScope(user)
  if (!scope) return NextResponse.json({ success: true, data: [] })
  try {
    return NextResponse.json({ success: true, data: await listarEmDia(tenantId, (l) => canAccessLeadByScope(scope, user, l)) })
  } catch (e) {
    console.error('[crm/unidas-em-dia] GET', e)
    return NextResponse.json({ success: false, error: 'Falha ao ler a lista.' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm')) return forbiddenResponse('Sem acesso ao CRM.')
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const leadId = typeof b?.leadId === 'string' ? b.leadId : ''
  if (!leadId) return NextResponse.json({ success: false, error: 'leadId é obrigatório.' }, { status: 400 })
  const lead = await prisma.marketingLead.findFirst({ where: { id: leadId, tenantId }, select: { assignedToUserId: true, unitId: true } })
  if (!lead) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
  const scope = await resolveCrmScope(user)
  if (!scope || !canAccessLeadByScope(scope, user, lead)) return forbiddenResponse('Sem acesso a este lead.')
  const r = await concluirEmDia(tenantId, { leadId }, { id: user.id, name: user.name }, typeof b?.observacao === 'string' ? b.observacao : null)
  if (!r.ok) return NextResponse.json({ success: false, error: r.erro }, { status: 404 })
  return NextResponse.json({ success: true, ...r })
}
