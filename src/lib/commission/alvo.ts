// =============================================================================
// commission/alvo.ts — De QUEM é a consulta de comissão (prévia, trimestral).
// earner = s:<sellerId> | m:<managerId> | u:<userId>; sem earner = o próprio.
// Ver outro colaborador: só quem vê o extrato da loja toda.
// =============================================================================

import { NextResponse } from 'next/server'
import { getServerAuthSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canAccessModule } from '@/lib/permissions'
import { assertModuleEnabled } from '@/lib/tenant-modules'

export const VE_TODOS = new Set(['MASTER', 'ADM', 'GERENTE_GERAL', 'FINANCEIRO'])

export type Alvo = { userId: string | null; sellerId: string | null; managerId: string | null; nome: string }

export async function resolverAlvo(tenantId: string, earner: string | null, me: { id: string; name?: string | null }): Promise<Alvo | null> {
  if (!earner || earner === `u:${me.id}`) {
    const u = await prisma.user.findUnique({ where: { id: me.id }, select: { name: true, seller: { select: { id: true } }, manager: { select: { id: true } } } })
    return { userId: me.id, sellerId: u?.seller?.id ?? null, managerId: u?.manager?.id ?? null, nome: u?.name ?? me.name ?? '' }
  }
  const [tipo, id] = [earner.slice(0, 2), earner.slice(2)]
  if (!id) return null
  if (tipo === 's:') {
    const s = await prisma.seller.findFirst({ where: { id, unit: { tenantId } }, select: { id: true, userId: true, fullName: true } })
    return s ? { userId: s.userId, sellerId: s.id, managerId: null, nome: s.fullName } : null
  }
  if (tipo === 'm:') {
    const m = await prisma.manager.findFirst({ where: { id, unit: { tenantId } }, select: { id: true, userId: true, fullName: true } })
    return m ? { userId: m.userId, sellerId: null, managerId: m.id, nome: m.fullName } : null
  }
  if (tipo === 'u:') {
    const u = await prisma.user.findFirst({ where: { id, tenantId }, select: { id: true, name: true, seller: { select: { id: true } }, manager: { select: { id: true } } } })
    return u ? { userId: u.id, sellerId: u.seller?.id ?? null, managerId: u.manager?.id ?? null, nome: u.name } : null
  }
  return null
}

export function ehProprio(alvo: Alvo, meId: string) { return alvo.userId === meId }

export async function contextoComissao(earner: string | null) {
  const session = await getServerAuthSession()
  if (!session?.user) return { erro: NextResponse.json({ success: false, error: 'Não autenticado' }, { status: 401 }) }
  const user = session.user
  if (!canAccessModule(user.role, 'commissions')) return { erro: NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 }) }
  const gate = await assertModuleEnabled(user, 'commissions'); if (gate) return { erro: gate }
  const tenantId = user.tenantId
  if (!tenantId) return { erro: NextResponse.json({ success: false, error: 'Escolha uma loja para ver a prévia.' }, { status: 400 }) }
  const alvo = await resolverAlvo(tenantId, earner, user)
  if (!alvo) return { erro: NextResponse.json({ success: false, error: 'Colaborador não encontrado.' }, { status: 404 }) }
  if (!ehProprio(alvo, user.id) && !VE_TODOS.has(user.role)) return { erro: NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 }) }
  const podeConfigurar = canAccessModule(user.role, 'commissions.rules')
  return { user, tenantId, alvo, podeConfigurar }
}

