// =============================================================================
// /api/goals/mensal — metas mensais em grade (loja, unidade, cargo e vendedor × produto)
//   GET: linhas e valores atuais · PUT: { changes: [{ scope, id, type, target }] }
// A meta do vendedor vence a do cargo. Meta mensal é recorrente. Alvo vazio ou zero desativa a meta (não apaga).
// =============================================================================

import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Goal, UserRole } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSessionUser, unauthorizedResponse, forbiddenResponse, createSafeAuditLog } from '@/lib/auth-guards'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { canManageGoalsFor } from '@/lib/goals/service'
import { spParts } from '@/lib/sales/periods-core'

const TYPES = ['SALES_EXCHANGE', 'TRADE_IN', 'PURCHASE', 'CONSIGNMENT', 'DOCUMENTATION', 'EXTENDED_WARRANTY', 'PAYMENT_INSURANCE', 'CAR_INSURANCE'] as const

const ROLES = [['VENDEDOR', 'Todos os vendedores'], ['VENDEDOR_LIDER', 'Todos os líderes']] as const

const bodySchema = z.object({
  changes: z.array(z.object({
    scope: z.enum(['USER', 'ROLE', 'UNIT', 'TENANT']),
    id: z.string().nullable(),
    type: z.enum(TYPES),
    target: z.number().min(0, 'Alvo não pode ser negativo.').max(99_999, 'Alvo muito alto.').nullable(),
  })).min(1).max(500),
})

async function gate() {
  const user = await getSessionUser()
  if (!user) return { res: unauthorizedResponse() }
  const off = await assertModuleEnabled(user, 'goals')
  if (off) return { res: off }
  if (!(await canManageGoalsFor(user))) return { res: forbiddenResponse('Você não tem acesso para configurar metas.') }
  if (!user.tenantId) return { res: forbiddenResponse('Selecione uma loja.') }
  return { user, tenantId: user.tenantId }
}

const load = (tenantId: string) => Promise.all([
  prisma.seller.findMany({ where: { active: true, unit: { tenantId } }, select: { userId: true, fullName: true, shortName: true, unit: { select: { name: true } }, user: { select: { role: true } } }, orderBy: { fullName: 'asc' } }),
  prisma.unit.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  prisma.goal.findMany({ where: { tenantId, period: 'MONTHLY', status: 'ATIVA', active: true, scope: { in: ['USER', 'ROLE', 'UNIT', 'TENANT'] }, type: { in: [...TYPES] } }, orderBy: { createdAt: 'desc' } }),
])

const same = (g: Goal, scope: string, id: string | null, type: string) =>
  g.scope === scope && g.type === type && (scope === 'TENANT' || (scope === 'UNIT' ? g.unitId : scope === 'ROLE' ? g.targetRole : g.userId) === id)

export async function GET() {
  const g = await gate()
  if ('res' in g) return g.res
  try {
    const [sellers, units, goals] = await load(g.tenantId)
    const values = (scope: string, id: string | null) => Object.fromEntries(TYPES.map((t) => {
      const goal = goals.find((x) => same(x, scope, id, t))
      return [t, goal ? Number(goal.targetValue) : null]
    }))
    return NextResponse.json({
      success: true,
      data: {
        rows: [
          { scope: 'TENANT', id: null, name: 'Loja inteira', sub: null, values: values('TENANT', null) },
          ...units.map((u) => ({ scope: 'UNIT', id: u.id, name: u.name, sub: 'Unidade', values: values('UNIT', u.id) })),
          ...ROLES.filter(([r]) => sellers.some((s) => s.user?.role === r)).map(([r, name]) => ({ scope: 'ROLE', id: r, name, sub: null, values: values('ROLE', r) })),
          ...sellers.map((s) => ({ scope: 'USER', id: s.userId, name: s.shortName || s.fullName, sub: s.unit?.name ?? null, values: values('USER', s.userId), inherited: s.user?.role ? values('ROLE', s.user.role) : undefined })),
        ],
      },
    })
  } catch (err) {
    console.error('[goals/mensal]', err)
    return NextResponse.json({ success: false, error: 'Não foi possível carregar as metas.' }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  const g = await gate()
  if ('res' in g) return g.res
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.errors[0]?.message ?? 'Dados inválidos.' }, { status: 400 })
  try {
    const { user, tenantId } = g
    const [sellers, units, goals] = await load(tenantId)
    const users = new Set(sellers.map((s) => s.userId)), unitIds = new Set(units.map((u) => u.id))
    // Só vendedor e unidade desta loja.
    for (const c of parsed.data.changes) {
      if ((c.scope === 'USER' && !users.has(c.id ?? '')) || (c.scope === 'UNIT' && !unitIds.has(c.id ?? '')) || (c.scope === 'ROLE' && !ROLES.some(([r]) => r === c.id))) {
        return NextResponse.json({ success: false, error: 'Vendedor ou unidade não encontrado.' }, { status: 400 })
      }
    }
    const { y, m } = spParts(new Date())
    const startDate = new Date(Date.UTC(y, m, 1, 12))
    await prisma.$transaction(parsed.data.changes.flatMap((c) => {
      const current = goals.filter((x) => same(x, c.scope, c.id, c.type))
      if (!c.target) return current.map((x) => prisma.goal.update({ where: { id: x.id }, data: { status: 'INATIVA', active: false, updatedBy: user.id } }))
      if (current.length) return [prisma.goal.update({ where: { id: current[0].id }, data: { targetValue: c.target, updatedBy: user.id } })]
      return [prisma.goal.create({
        data: {
          tenantId, type: c.type, scope: c.scope, period: 'MONTHLY', targetValue: c.target, startDate, endDate: new Date('2099-12-31T23:59:59.999Z'),
          userId: c.scope === 'USER' ? c.id : null, unitId: c.scope === 'UNIT' ? c.id : null,
          targetRole: c.scope === 'ROLE' ? (c.id as UserRole) : null, createdBy: user.id,
        },
      })]
    }))
    await createSafeAuditLog({ userId: user.id, tenantId, action: 'UPDATE', entity: 'Goal', entityId: 'mensal', userName: user.name, userRole: user.role })
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[goals/mensal]', err)
    return NextResponse.json({ success: false, error: 'Não foi possível salvar as metas.' }, { status: 500 })
  }
}
