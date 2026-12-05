// =============================================================================
// /api/settings/financing/settings/[key] — configs genéricas do F&I da loja.
//   GET : financing.config — retorna a config (ou o default da chave)
//   PUT : financing.config — valida (por chave) e salva (upsert), auditado
// Chaves: required_documents | permissions | bank_required_fields | lgpd | site_simulation | acompanhamento.
// =============================================================================

import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { canAccessModule } from '@/lib/permissions'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { handlePrismaError } from '@/lib/prisma-errors'
import { zodErrorResponse } from '@/lib/finance/finance-service'
import { FI_SETTING_KEYS, isFiSettingKey } from '@/lib/finance/settings'
import { assertModuleEnabled } from '@/lib/tenant-modules'

type Ctx = { params: Promise<{ key: string }> }
const badKey = () => NextResponse.json({ success: false, error: 'Configuração desconhecida.' }, { status: 404 })

export async function GET(req: Request, { params }: Ctx) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!canAccessModule(user.role, 'financing.config')) return forbiddenResponse('Sem acesso às configurações de F&I.')
  { const gate = await assertModuleEnabled(user, 'financing.config'); if (gate) return gate }
  const tid = await resolveActingTenant(user, req)
  if (!tid) return forbiddenResponse(actingTenantError(user))
  const { key } = await params
  if (!isFiSettingKey(key)) return badKey()

  try {
    const tenantId = tid
    const row = await prisma.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key } } })
    const spec = FI_SETTING_KEYS[key]
    // Aplica o schema sobre o valor salvo (preenche defaults de campos novos).
    const parsed = spec.schema.safeParse(row?.value ?? spec.default)
    return NextResponse.json({ success: true, data: parsed.success ? parsed.data : spec.default })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!canAccessModule(user.role, 'financing.config')) return forbiddenResponse('Sem permissão para alterar configurações de F&I.')
  { const gate = await assertModuleEnabled(user, 'financing.config'); if (gate) return gate }
  const tid = await resolveActingTenant(user, req)
  if (!tid) return forbiddenResponse(actingTenantError(user))
  const { key } = await params
  if (!isFiSettingKey(key)) return badKey()

  try {
    const tenantId = tid
    // Quem decide as permissões do F&I é a direção da loja.
    if (key === 'permissions' && !['MASTER', 'ADM', 'GERENTE_GERAL'].includes(user.role)) return forbiddenResponse('Só a administração ou a gerência geral altera as permissões do F&I.')
    const spec = FI_SETTING_KEYS[key]
    const value = spec.schema.parse(await req.json())
    if (key === 'bank_required_fields') {
      const ids = Object.keys(value as Record<string, unknown>)
      const owned = ids.length ? await prisma.financeBank.count({ where: { tenantId, id: { in: ids } } }) : 0
      if (owned !== ids.length) return NextResponse.json({ success: false, error: 'Algum banco não pertence a esta loja.' }, { status: 400 })
    }
    await prisma.financeTenantSetting.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: { value, updatedById: user.id },
      create: { tenantId, key, value, updatedById: user.id },
    })
    await createSafeAuditLog({ userId: user.id, tenantId, action: 'UPDATE', entity: 'FinanceTenantSetting', entityId: key, userName: user.name, userRole: user.role })
    return NextResponse.json({ success: true, data: value })
  } catch (err) {
    if (err instanceof ZodError) return zodErrorResponse(err)
    return handlePrismaError(err)
  }
}
