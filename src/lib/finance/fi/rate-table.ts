// =============================================================================
// F&I — Tabela de taxas da loja (servidor): leitura, quem pode editar e
// histórico de versões (FinanceTenantSetting, sem migration).
//   'simulation_rates'          → tabela atual
//   'simulation_rates_history'  → últimas versões (quem, quando, o que mudou)
// Quem edita: MASTER; exceção individual do colaborador ('financing.rates' em
// UserModule: liberado/bloqueado) vence; senão a capacidade 'configurarTaxas'
// das Permissões do F&I. Quem só vê: gestão com 'financing.config'.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { canAccessModule } from '@/lib/permissions'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { parseRateTable, type RateTable } from './rate-table-core'

export const RATES_KEY = 'simulation_rates'
export const RATES_HISTORY_KEY = 'simulation_rates_history'
const HISTORY_MAX = 30

export interface RateVersion { id: string; at: string; byId: string; byName: string | null; summary: string; value: RateTable }

export async function loadRateTable(tenantId: string): Promise<{ table: RateTable; saved: boolean; updatedAt: Date | null; updatedById: string | null }> {
  const row = await prisma.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: RATES_KEY } } })
  return { table: parseRateTable(row?.value ?? null), saved: !!row, updatedAt: row?.updatedAt ?? null, updatedById: row?.updatedById ?? null }
}

export async function loadRateHistory(tenantId: string): Promise<RateVersion[]> {
  const row = await prisma.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: RATES_HISTORY_KEY } } })
  return Array.isArray(row?.value) ? (row.value as unknown as RateVersion[]) : []
}

export async function rateAccess(user: { id: string; role: string }, tenantId: string): Promise<{ canView: boolean; canEdit: boolean }> {
  if (user.role === 'MASTER') return { canView: true, canEdit: true }
  const own = await prisma.userModule.findUnique({ where: { userId_moduleKey: { userId: user.id, moduleKey: 'financing.rates' } }, select: { allowed: true } }).catch(() => null)
  const canEdit = own ? own.allowed : await isFiAllowed(tenantId, 'configurarTaxas', user.role)
  const canView = canEdit || canAccessModule(user.role, 'financing.config')
  return { canView, canEdit }
}

export async function saveRateTable(tenantId: string, user: { id: string; name?: string | null }, table: RateTable, summary: string): Promise<RateVersion> {
  const version: RateVersion = { id: `v${Date.now().toString(36)}`, at: new Date().toISOString(), byId: user.id, byName: user.name ?? null, summary, value: table }
  await prisma.$transaction(async (tx) => {
    await tx.financeTenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: RATES_KEY } },
      update: { value: table, updatedById: user.id },
      create: { tenantId, key: RATES_KEY, value: table, updatedById: user.id },
    })
    const h = await tx.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: RATES_HISTORY_KEY } } })
    const list = [version, ...(Array.isArray(h?.value) ? (h.value as unknown as RateVersion[]) : [])].slice(0, HISTORY_MAX)
    const value = JSON.parse(JSON.stringify(list))
    await tx.financeTenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: RATES_HISTORY_KEY } },
      update: { value, updatedById: user.id },
      create: { tenantId, key: RATES_HISTORY_KEY, value, updatedById: user.id },
    })
  })
  return version
}
