// Preferências do dashboard de vendas por colaborador (SystemSetting, sem coluna nova).
import { prisma } from '@/lib/prisma'
import { SALES_METRICS, type SalesMetric } from './metrics-core'
import { isCarPeriod, isComparison, type CarPeriod } from './periods-core'

export interface SalesPrefs { carros: CarPeriod; comparar: string; ocultos: SalesMetric[] }

const KEY = (tenantId: string, userId: string) => `t:${tenantId}:dashboard_vendas:${userId}`

export function normalizePrefs(raw: unknown): SalesPrefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    carros: isCarPeriod(o.carros) ? o.carros : '12m',
    comparar: isComparison(o.comparar) ? o.comparar : 'mes',
    ocultos: Array.isArray(o.ocultos) ? SALES_METRICS.filter((m) => m !== 'vendas' && (o.ocultos as unknown[]).includes(m)) : [],
  }
}

export async function getSalesPrefs(tenantId: string, userId: string): Promise<SalesPrefs> {
  const row = await prisma.systemSetting.findUnique({ where: { key: KEY(tenantId, userId) }, select: { value: true } }).catch(() => null)
  try { return normalizePrefs(row?.value ? JSON.parse(row.value) : null) } catch { return normalizePrefs(null) }
}

export async function saveSalesPrefs(tenantId: string, userId: string, raw: unknown): Promise<SalesPrefs> {
  const prefs = normalizePrefs(raw)
  const key = KEY(tenantId, userId), value = JSON.stringify(prefs)
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value, tenantId, group: 'dashboard', description: 'Dashboard de vendas: preferências do colaborador' } })
  return prefs
}
