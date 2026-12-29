// =============================================================================
// Porta única dos relatórios: sessão, permissão da ÁREA (cargo + exceção do
// colaborador), módulo "Relatórios" e área ligados na loja, e a loja da sessão.
// O recorte (vendedor, unidade, loja) é feito por cada relatório.
// =============================================================================

import type { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { forbiddenResponse, getSessionUser, unauthorizedResponse, type SessionUser } from '@/lib/auth-guards'
import { actingTenantError, resolveActingTenant } from '@/lib/acting-tenant'
import { assertModuleEnabled, canAccessModuleForUser } from '@/lib/tenant-modules'
import type { Module } from '@/lib/permissions'

export type ReportGate = { error: NextResponse } | { error?: undefined; user: SessionUser; tenantId: string; store: string }

export async function reportGuard(req: Request, module: Module): Promise<ReportGate> {
  const user = await getSessionUser()
  if (!user) return { error: unauthorizedResponse() }
  if (!await canAccessModuleForUser(user, module)) return { error: forbiddenResponse('Sem acesso a este relatório.') }
  for (const m of ['logs', module]) {
    const gate = await assertModuleEnabled(user, m)
    if (gate) return { error: gate }
  }
  const tenantId = await resolveActingTenant(user, req) ?? user.tenantId
  if (!tenantId) return { error: forbiddenResponse(actingTenantError(user)) }
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, nomeFantasia: true } })
  return { user, tenantId, store: t?.nomeFantasia || t?.name || '' }
}
