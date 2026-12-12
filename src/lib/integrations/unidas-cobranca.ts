// =============================================================================
// Leads da Unidas — cobrança até atender (parte que fala com o banco).
// Roda no cron (a cada 5 min) e no fim de cada rodada da extensão. Para cada
// lead da Unidas sem atendimento, manda o próximo degrau da escada ao vendedor
// dono (sino do site + app + push). Estado em SystemSetting t:<tenant>:unidas_cobranca.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import { COBRANCA_MAX_MIN, atendido, degrauDevido, emHorarioDeTrabalho, parseCobranca, textoCobranca } from '@/lib/integrations/unidas-cobranca-core'

const KEY = (tenantId: string) => `t:${tenantId}:unidas_cobranca`
const SELLER_PREFIX = 't:'
const SELLER_SUFFIX = ':unidas_seller_email'

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export async function cobrarLeadsDoTenant(tenantId: string, sellerEmail: string, now = new Date()) {
  const user = await prisma.user.findFirst({ where: { tenantId, email: { equals: sellerEmail, mode: 'insensitive' } }, select: { id: true } })
  if (!user) return { avisos: 0 }
  const desde = new Date(now.getTime() - (COBRANCA_MAX_MIN + 30) * 60_000)
  const leadsBrutos = await prisma.marketingLead.findMany({
    where: { tenantId, source: 'UNIDAS', deletedAt: null, createdAt: { gte: desde }, status: { in: ['NEW', 'ASSIGNED'] }, lastContactAt: null },
    select: { id: true, name: true, status: true, lastContactAt: true, createdAt: true, metadata: true },
    orderBy: { createdAt: 'asc' }, take: 200,
  })
  // lead que o próprio vendedor criou no AutoDrive e foi para a Ficha Única: não cobra "lead novo"
  const leads = leadsBrutos.filter((l) => !asObj(l.metadata).unidasCriadoPeloAutoDrive)
  const row = await prisma.systemSetting.findFirst({ where: { key: KEY(tenantId) }, select: { value: true } }).catch(() => null)
  let prev: Record<string, number> = {}
  try { prev = parseCobranca(row?.value ? JSON.parse(row.value) : null) } catch { /* recomeça */ }

  const next: Record<string, number> = {}
  let avisos = 0
  for (const l of leads) {
    if (atendido(l)) continue
    const enviados = prev[l.id] ?? 0
    next[l.id] = enviados
    const d = degrauDevido(l.createdAt, enviados, now)
    if (!d) continue
    const meta = asObj(l.metadata)
    const extra = [typeof meta.veiculo === 'string' ? meta.veiculo : null, typeof meta.midia === 'string' ? meta.midia : null].filter(Boolean).join(' · ') || null
    const t = textoCobranca(l.name || 'Cliente', d.minutos, extra)
    await notify({
      userId: user.id, tenantId, type: 'INFO', title: t.title, message: t.message, actionUrl: `/crm/leads/${l.id}`,
      metadata: { origem: 'unidas_cobranca', leadId: l.id, minutos: d.minutos },
      channels: ['APP_WEB', 'APP_MOBILE', 'PUSH'],
    }).then(() => { avisos++ }).catch((e) => console.error('[unidas-cobranca] aviso falhou', e))
    next[l.id] = d.degrau + 1
  }
  const value = JSON.stringify(next)
  if (value !== JSON.stringify(prev)) {
    await prisma.systemSetting.upsert({ where: { key: KEY(tenantId) }, update: { value }, create: { key: KEY(tenantId), value, tenantId } })
  }
  return { avisos }
}

/** Todos os tenants que usam a importação da Unidas (têm vendedor dono salvo). */
export async function rodarCobrancaLeads(now = new Date()) {
  if (!emHorarioDeTrabalho(now)) return []
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: SELLER_PREFIX, endsWith: SELLER_SUFFIX } }, select: { key: true, value: true } })
  const out: { tenantId: string; avisos: number }[] = []
  for (const r of rows) {
    const tenantId = r.key.slice(SELLER_PREFIX.length, -SELLER_SUFFIX.length)
    const email = r.value?.trim().toLowerCase()
    if (!tenantId || !email) continue
    try { out.push({ tenantId, ...(await cobrarLeadsDoTenant(tenantId, email, now)) }) } catch (e) { console.error('[unidas-cobranca]', tenantId, e) }
  }
  return out
}
