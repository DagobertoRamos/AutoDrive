// =============================================================================
// Importação automática da Ficha Única — estado no banco e avisos ao vendedor.
// Estado em SystemSetting t:<tenantId>:unidas_sync (JSON de SyncState).
// Aviso: sino do AutoDrive (site) + app + push, para o dono dos leads
// (e-mail salvo pela extensão em t:<tenantId>:unidas_seller_email).
// =============================================================================

import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import { cobrarLeadsDoTenant } from '@/lib/integrations/unidas-cobranca'
import { emHorarioDeTrabalho } from '@/lib/integrations/unidas-cobranca-core'
import {
  type Aviso, type SinalExtensao, type SyncState,
  aplicarSinal, parseState, verificarSilencio, TEXTO_AVISO,
} from '@/lib/integrations/unidas-sync-core'
import { type LeadAtrasadoIn, diffAtrasados, montarAvisosAtrasados, parseAtrasados } from '@/lib/integrations/unidas-atrasados-core'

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

/** Login automático da extensão: duas etapas (código), código manual, expirou ou senha recusada. */
export async function avisarLogin(tenantId: string, ev: { evento: string; codigo?: string; mensagem?: string }, sellerEmail?: string | null) {
  await lembrarVendedor(tenantId, sellerEmail)
  const row = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } })
  const email = row?.value?.trim().toLowerCase()
  if (!email) return { avisado: false }
  const user = await prisma.user.findFirst({ where: { tenantId, email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
  if (!user) return { avisado: false }
  const codigo = (ev.codigo ?? '').replace(/\D/g, '').slice(0, 4)
  const t = ev.evento === 'MFA'
    ? codigo
      ? { type: 'SISTEMA', title: `Ficha Única: confirme o login com o código ${codigo}`, message: `A Ficha Única pediu as duas etapas. Abra o Microsoft Authenticator no celular e confirme o login com o código ${codigo}.` }
      : { type: 'SISTEMA', title: 'Ficha Única: aprove o login', message: 'A Ficha Única pediu as duas etapas. Abra o Microsoft Authenticator no celular e aprove o login.' }
    : ev.evento === 'MFA_EXPIROU'
      ? { type: 'ERRO_INTEGRACAO', title: 'Ficha Única: login não aprovado', message: 'O pedido das duas etapas expirou sem aprovação. A extensão tenta de novo na próxima rodada (10 min).' }
      : ev.evento === 'CODIGO_MANUAL'
        ? { type: 'ERRO_INTEGRACAO', title: 'Ficha Única pediu código', message: 'A Microsoft pediu um código digitado (SMS/app). Entre na Ficha Única pelo PC para liberar.' }
        : ev.evento === 'RECUSADO'
          ? { type: 'ERRO_INTEGRACAO', title: 'Ficha Única: senha recusada', message: `A Microsoft recusou o login salvo na extensão${ev.mensagem ? ` (${ev.mensagem.slice(0, 120)})` : ''}. Salve a senha certa no popup da extensão → Leads Unidas.` }
          : null
  if (!t) return { avisado: false }
  await notify({
    userId: user.id, tenantId, type: t.type, title: t.title, message: t.message,
    actionUrl: '/crm/leads?source=UNIDAS', metadata: { origem: 'unidas_login', evento: ev.evento, codigo },
    channels: ['APP_WEB', 'APP_MOBILE', 'PUSH', 'WHATSAPP'],
  })
  return { avisado: true }
}

export async function registrarSinal(tenantId: string, sinal: SinalExtensao, sellerEmail?: string | null, now = new Date()) {
  await lembrarVendedor(tenantId, sellerEmail)
  const prev = await lerEstado(tenantId)
  const { next, aviso } = aplicarSinal(prev, sinal, now)
  await gravarEstado(tenantId, next)
  if (aviso) await avisar(tenantId, aviso)
  // a rodada acabou de importar: já cobra os leads sem atendimento (o cron também cobra a cada 5 min)
  const email = sellerEmail?.trim().toLowerCase() || (await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } }))?.value?.trim().toLowerCase()
  if (email && emHorarioDeTrabalho(now)) await cobrarLeadsDoTenant(tenantId, email, now).catch((e) => console.error('[unidas-cobranca]', e))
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

// ── Leads atrasados: a extensão manda a lista "Atrasados" a cada rodada ───────
const ATRASADOS_KEY = (tenantId: string) => `t:${tenantId}:unidas_atrasados`

/** Grava a lista atual e manda mensagem ao vendedor para cada lead que ficou atrasado agora. */
export async function registrarAtrasados(tenantId: string, leads: LeadAtrasadoIn[], sellerEmail?: string | null, now = new Date()) {
  await lembrarVendedor(tenantId, sellerEmail)
  const row = await prisma.systemSetting.findFirst({ where: { key: ATRASADOS_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  let prev = parseAtrasados(null)
  try { prev = parseAtrasados(row?.value ? JSON.parse(row.value) : null) } catch { /* estado corrompido: recomeça */ }
  const { next, novos } = diffAtrasados(prev, leads, now)
  const value = JSON.stringify(next)
  await prisma.systemSetting.upsert({ where: { key: ATRASADOS_KEY(tenantId) }, update: { value }, create: { key: ATRASADOS_KEY(tenantId), value, tenantId } })

  const avisos = montarAvisosAtrasados(novos)
  let avisados = 0
  if (avisos.length) {
    const sel = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } })
    const email = sel?.value?.trim().toLowerCase()
    const user = email ? await prisma.user.findFirst({ where: { tenantId, email: { equals: email, mode: 'insensitive' } }, select: { id: true } }) : null
    if (user) {
      for (const a of avisos) {
        // um lead só: abre direto a ficha dele no AutoDrive
        let actionUrl = '/crm/leads?source=UNIDAS'
        if (a.unidasIds.length === 1) {
          const lead = await prisma.marketingLead.findFirst({
            where: { tenantId, source: 'UNIDAS', deletedAt: null, metadata: { path: ['unidasLeadId'], equals: a.unidasIds[0] } as never },
            select: { id: true },
          }).catch(() => null)
          if (lead) actionUrl = `/crm/leads/${lead.id}`
        }
        await notify({
          userId: user.id, tenantId, type: 'INFO', title: a.title, message: a.message, actionUrl,
          metadata: { origem: 'unidas_atrasados', unidasIds: a.unidasIds.slice(0, 50) },
          channels: ['APP_WEB', 'APP_MOBILE', 'PUSH', 'WHATSAPP'],
        }).then(() => { avisados++ }).catch((e) => console.error('[unidas-atrasados] aviso falhou', e))
      }
    }
  }
  return { total: leads.length, novos: novos.length, avisados }
}
