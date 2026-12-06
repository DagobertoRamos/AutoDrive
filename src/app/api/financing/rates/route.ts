// =============================================================================
// /api/financing/rates — Tabela de taxas e simulação da loja (F&I).
//   GET : tabela atual + quem pode editar + histórico de versões
//   PUT : { table, restoreOf? } — valida, salva nova versão e audita
// Permissão: ver = gestão (financing.config) ou quem edita; editar = capacidade
// 'configurarTaxas' das Permissões do F&I ou liberação individual.
// =============================================================================

import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { canAccessModule } from '@/lib/permissions'
import { handlePrismaError } from '@/lib/prisma-errors'
import { zodErrorResponse } from '@/lib/finance/finance-service'
import { rateTableSchema, diffSummary } from '@/lib/finance/fi/rate-table-core'
import { loadRateHistory, loadRateTable, rateAccess, saveRateTable } from '@/lib/finance/fi/rate-table'

export const dynamic = 'force-dynamic'

async function guard(req: Request) {
  const user = await getSessionUser()
  if (!user) return { res: unauthorizedResponse() } as const
  const gate = await assertModuleEnabled(user, 'financing')
  if (gate) return { res: gate } as const
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return { res: forbiddenResponse(actingTenantError(user)) } as const
  const access = await rateAccess(user, tenantId)
  return { user, tenantId, access } as const
}

export async function GET(req: Request) {
  const g = await guard(req)
  if ('res' in g) return g.res
  // Simulador interno (Simular): qualquer um do F&I lê só a tabela, sem histórico.
  if (new URL(req.url).searchParams.get('uso') === 'simulador') {
    if (!canAccessModule(g.user.role, 'financing')) return forbiddenResponse('Sem acesso ao F&I.')
    const cur = await loadRateTable(g.tenantId)
    return NextResponse.json({ success: true, data: { table: cur.table, saved: cur.saved } })
  }
  if (!g.access.canView) return forbiddenResponse('Sem acesso às taxas do F&I.')
  try {
    const [cur, history] = await Promise.all([loadRateTable(g.tenantId), loadRateHistory(g.tenantId)])
    const by = cur.updatedById ? await prisma.user.findUnique({ where: { id: cur.updatedById }, select: { name: true } }) : null
    return NextResponse.json({
      success: true,
      data: {
        table: cur.table, saved: cur.saved, updatedAt: cur.updatedAt, updatedBy: by?.name ?? null,
        canEdit: g.access.canEdit,
        history: history.map((h) => ({ id: h.id, at: h.at, byName: h.byName, summary: h.summary })),
      },
    })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function PUT(req: Request) {
  const g = await guard(req)
  if ('res' in g) return g.res
  if (!g.access.canEdit) return forbiddenResponse('Seu perfil não pode alterar as taxas do F&I. Peça à administração para liberar em Permissões do F&I.')
  try {
    const body = (await req.json().catch(() => ({}))) as { table?: unknown; restoreOf?: string }
    const before = await loadRateTable(g.tenantId)
    let table
    let summary
    if (body.restoreOf) {
      const v = (await loadRateHistory(g.tenantId)).find((h) => h.id === body.restoreOf)
      if (!v) return NextResponse.json({ success: false, error: 'Versão não encontrada.' }, { status: 404 })
      table = rateTableSchema.parse(v.value)
      summary = `Restaurada a versão de ${new Date(v.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`
    } else {
      table = rateTableSchema.parse(body.table)
      summary = diffSummary(before.saved ? before.table : null, table)
    }
    const version = await saveRateTable(g.tenantId, g.user, table, summary)
    await createSafeAuditLog({ userId: g.user.id, tenantId: g.tenantId, action: 'UPDATE', entity: 'FinanceRateTable', entityId: version.id, userName: g.user.name, userRole: g.user.role, beforeData: before.saved ? before.table : null, afterData: { summary, table } })
    return NextResponse.json({ success: true, data: { table, version: { id: version.id, at: version.at, byName: version.byName, summary } } })
  } catch (err) {
    if (err instanceof ZodError) return zodErrorResponse(err)
    return handlePrismaError(err)
  }
}
