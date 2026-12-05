// =============================================================================
// /api/settings/financing/acompanhamento — apoio da tela "Avisos ao cliente".
//   GET  : de qual e-mail os avisos saem (sem segredos) — pronto ou não.
//   POST : envia um exemplo do aviso para o e-mail de quem está logado.
// O liga/desliga fica em /api/settings/financing/settings/acompanhamento.
// RBAC: financing.config.
// =============================================================================

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse } from '@/lib/auth-guards'
import { canAccessModule } from '@/lib/permissions'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { describeSender } from '@/lib/mailer'
import { sendTrackerSample } from '@/lib/finance/fi/tracker'

async function guard(req: Request) {
  const user = await getSessionUser()
  if (!user) return { res: unauthorizedResponse() } as const
  if (!canAccessModule(user.role, 'financing.config')) return { res: forbiddenResponse('Sem acesso às configurações de F&I.') } as const
  const gate = await assertModuleEnabled(user, 'financing.config')
  if (gate) return { res: gate } as const
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return { res: forbiddenResponse(actingTenantError(user)) } as const
  return { user, tenantId } as const
}

export async function GET(req: Request) {
  const g = await guard(req)
  if ('res' in g) return g.res
  const sender = await describeSender({ tenantId: g.tenantId, purpose: 'TRANSACTIONAL' }).catch(() => ({ configured: false, fromEmail: null, scope: null }))
  return NextResponse.json({ success: true, data: { sender, myEmail: g.user.email ?? null } })
}

export async function POST(req: Request) {
  const g = await guard(req)
  if ('res' in g) return g.res
  // Freio simples: no máximo 1 exemplo por minuto por usuário.
  const key = `t:${g.tenantId}:fi:acomp:sample:${g.user.id}`
  const last = await prisma.systemSetting.findFirst({ where: { key }, select: { id: true, value: true } }).catch(() => null)
  if (last?.value && Date.now() - Date.parse(last.value) < 60_000) return NextResponse.json({ success: false, error: 'Aguarde um minuto para enviar outro exemplo.' }, { status: 429 })
  const now = new Date().toISOString()
  if (last) await prisma.systemSetting.update({ where: { id: last.id }, data: { value: now } }).catch(() => {})
  else await prisma.systemSetting.create({ data: { key, value: now, tenantId: g.tenantId, group: 'financing', description: 'F&I — último exemplo do aviso ao cliente' } }).catch(() => {})

  const r = await sendTrackerSample(g.tenantId, g.user.email ?? '', (g.user.name ?? '').trim().split(/\s+/)[0] ?? '')
  if (!r.ok) return NextResponse.json({ success: false, error: r.error ?? 'Não foi possível enviar.' }, { status: 502 })
  return NextResponse.json({ success: true, data: { to: g.user.email } })
}
