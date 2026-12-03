// =============================================================================
// Importação automática da Ficha Única — estado no banco e avisos ao vendedor.
// Estado em SystemSetting t:<tenantId>:unidas_sync (JSON de SyncState).
// Aviso: sino do AutoDrive (site) + app + push, para o dono dos leads
// (e-mail salvo pela extensão em t:<tenantId>:unidas_seller_email).
// =============================================================================

import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import {
  type Aviso, type SinalExtensao, type SyncState,
  aplicarSinal, parseState, verificarSilencio, TEXTO_AVISO,
} from '@/lib/integrations/unidas-sync-core'

const KEY = (tenantId: string) => `t:${tenantId}:unidas_sync`
const SELLER_KEY = (tenantId: string) => `t:${tenantId}:unidas_seller_email`
const PREFIX = 't:'
const SUFFIX = ':unidas_sync'

async function lerEstado(tenantId: string): Promise<SyncState> {
  const row = await prisma.systemSetting.findFirst({ where: { key: KEY(tenantId) }, select: { value: true } }).catch(() => null)
  try { return parseState(row?.value ? JSON.parse(row.value) : null) } catch { return parseState(null) }
}

async function gravarEstado(tenantId: string, s: SyncState) {
  const value = JSON.stringify(s)
  await prisma.systemSetting.upsert({ where: { key: KEY(tenantId) }, update: { value }, create: { key: KEY(tenantId), value, tenantId } })
}

/** Guarda o e-mail do vendedor dono (vem da extensão) para o watchdog saber quem avisar. */
export async function lembrarVendedor(tenantId: string, email: string | null | undefined) {
  const v = email?.trim().toLowerCase()
  if (!v) return
  await prisma.systemSetting.upsert({ where: { key: SELLER_KEY(tenantId) }, update: { value: v }, create: { key: SELLER_KEY(tenantId), value: v, tenantId } })
}

async function avisar(tenantId: string, aviso: Aviso) {
  const row = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } })
  const email = row?.value?.trim().toLowerCase()
  if (!email) return
  const user = await prisma.user.findFirst({ where: { tenantId, email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
  if (!user) return
  const t = TEXTO_AVISO[aviso]
  await notify({
    userId: user.id, tenantId, type: t.type, title: t.title, message: t.message,
    actionUrl: '/crm/leads?source=UNIDAS', metadata: { origem: 'unidas_sync', aviso },
    channels: ['APP_WEB', 'APP_MOBILE', 'PUSH'],
  }).catch((e) => console.error('[unidas-sync] aviso falhou', e))
}

export async function registrarSinal(tenantId: string, sinal: SinalExtensao, sellerEmail?: string | null, now = new Date()) {
  await lembrarVendedor(tenantId, sellerEmail)
  const prev = await lerEstado(tenantId)
  const { next, aviso } = aplicarSinal(prev, sinal, now)
  await gravarEstado(tenantId, next)
  if (aviso) await avisar(tenantId, aviso)
  return { estado: next.estado, aviso }
}

export async function estadoSync(tenantId: string) {
  return lerEstado(tenantId)
}

/** Cron: para cada tenant com importação automática, avisa se os sinais sumiram. */
export async function rodarWatchdog(now = new Date()) {
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: PREFIX, endsWith: SUFFIX } }, select: { key: true, value: true } })
  const out: { tenantId: string; aviso: Aviso | null }[] = []
  for (const r of rows) {
    const tenantId = r.key.slice(PREFIX.length, -SUFFIX.length)
    let prev: SyncState
    try { prev = parseState(JSON.parse(r.value ?? 'null')) } catch { continue }
    const d = verificarSilencio(prev, now)
    if (!d) continue
    await gravarEstado(tenantId, d.next)
    if (d.aviso) await avisar(tenantId, d.aviso)
    out.push({ tenantId, aviso: d.aviso })
  }
  return out
}
