// =============================================================================
// /api/sellers/[id] — Atualizar e excluir vendedor
//
// Isolamento: Seller não tem tenantId direto.
// Segurança verificada via seller.unit.tenantId antes de qualquer escrita.
// =============================================================================

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { userIdentityConflict } from '@/lib/users/unique'
import {
  getSessionUser,
  unauthorizedResponse,
  forbiddenResponse,
  hasRole,
  MANAGEMENT_ROLES,
  assertUnitBelongsToTenant,
} from '@/lib/auth-guards'
import { handlePrismaError } from '@/lib/prisma-errors'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import type { UserRole } from '@prisma/client'
import { canActOn } from '@/lib/role-hierarchy'
import { identityLockError } from '@/lib/identity-lock'

// ── Verificar se seller pertence ao tenant do usuário ────────────────────────

async function getSeller(id: string, tenantId: string | null, role: string) {
  if (role === 'MASTER') {
    return prisma.seller.findUnique({ where: { id } })
  }
  // Para roles normais, verifica via unidade
  return prisma.seller.findFirst({
    where: { id, unit: { tenantId: tenantId! } },
  })
}

// ── PATCH — Atualizar vendedor ───────────────────────────────────────────────

export async function PATCH(req: Request, ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  { const gate = await assertModuleEnabled(user, 'registrations.sellers'); if (gate) return gate }
  if (!hasRole(user.role, MANAGEMENT_ROLES)) return forbiddenResponse()

  try {
    const existing = await getSeller(params.id, user.tenantId, user.role)
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Vendedor não encontrado.' },
        { status: 404 },
      )
    }

    // Hierarquia: só age sobre colaborador ABAIXO de si (ou sobre o próprio
    // cadastro). Vale para qualquer alteração, inclusive e-mail (login).
    const targetUser = await prisma.user.findUnique({
      where:  { id: existing.userId },
      select: { id: true, role: true },
    })
    const isSelf = existing.userId === user.id
    if (!isSelf && !canActOn(user.role, targetUser?.role ?? null)) {
      return forbiddenResponse('Você não pode editar colaborador com cargo igual ou superior ao seu.')
    }

    const body = await req.json()
    const { fullName, shortName, cpf, whatsapp, email, unitId, cargo, active, receivesCharge, positionId } = body
    { const lockErr = identityLockError(user.role, existing as unknown as Record<string, unknown>, body); if (lockErr) return NextResponse.json({ success: false, error: lockErr }, { status: 403 }) }

    if (unitId !== undefined && unitId !== null && unitId !== '') {
      await assertUnitBelongsToTenant(String(unitId), user.tenantId, user.role)
    }

    // Valida positionId (se fornecido) e captura o baseRole do cargo.
    let positionUpdate: string | null | undefined = undefined
    let positionBaseRole: string | null = null
    if (positionId !== undefined) {
      if (positionId === null || positionId === '') {
        positionUpdate = null
      } else {
        const pos = await prisma.position.findUnique({
          where:  { id: String(positionId) },
          select: { id: true, tenantId: true, baseRole: true },
        })
        if (!pos || (pos.tenantId !== null && user.role !== 'MASTER' && pos.tenantId !== user.tenantId)) {
          return NextResponse.json(
            { success: false, error: 'Cargo inválido para este tenant.' },
            { status: 400 },
          )
        }
        positionUpdate = pos.id
        positionBaseRole = pos.baseRole ?? null
      }
    }
    // O cargo/role acompanham a POSIÇÃO escolhida (mesma regra do cadastro). Sem
    // isso, mudar alguém para "Vendedor Líder" na edição NÃO o tornava líder —
    // permissões e escalonamento olham user.role/seller.cargo, não a posição.
    // MASTER nunca é atribuído por aqui (igual ao CREATE).
    const derivedRole: UserRole | null = (positionBaseRole && positionBaseRole !== 'MASTER')
      ? (positionBaseRole as UserRole)
      : null
    // Anti-escalonamento: o novo papel precisa ficar abaixo do de quem edita
    // (manter o papel atual do alvo é permitido, ex.: salvar o próprio cadastro).
    if (derivedRole && derivedRole !== targetUser?.role && !canActOn(user.role, derivedRole)) {
      return forbiddenResponse('Você não pode atribuir cargo igual ou superior ao seu.')
    }

    if (email !== undefined && existing.userId &&
        String(email).toLowerCase().trim() !== String(existing.email ?? '').toLowerCase().trim()) {
      const conflict = await userIdentityConflict({ email }, existing.userId)
      if (conflict) return NextResponse.json({ success: false, error: conflict }, { status: 409 })
    }

    const seller = await prisma.seller.update({
      where: { id: params.id },
      data: {
        fullName:       fullName       !== undefined ? String(fullName).trim()       : undefined,
        shortName:      shortName      !== undefined ? (shortName ? String(shortName).trim() : null) : undefined,
        cpf:            cpf            !== undefined ? (cpf ? String(cpf).replace(/\D/g, '') : null) : undefined,
        whatsapp:       whatsapp       !== undefined ? String(whatsapp).replace(/\D/g, '')           : undefined,
        email:          email          !== undefined ? String(email).toLowerCase().trim()             : undefined,
        unitId:         unitId         !== undefined ? String(unitId)                                 : undefined,
        cargo:          derivedRole ?? (cargo !== undefined ? String(cargo) : undefined),
        active:         active         !== undefined ? Boolean(active)                                : undefined,
        receivesCharge: receivesCharge !== undefined ? Boolean(receivesCharge)                        : undefined,
        positionId:     positionUpdate,
      },
    })

    // Propaga nome/e-mail e o PAPEL (derivado do cargo) para o User vinculado.
    // O e-mail só vai para o login quando foi DE FATO alterado no formulário: o
    // cadastro do vendedor pode guardar um e-mail diferente do login, e salvar
    // outra coisa (ex.: permissões) não pode trocar o login sem ninguém pedir.
    const emailChanged = email !== undefined &&
      String(email).toLowerCase().trim() !== String(existing.email ?? '').toLowerCase().trim()
    if (fullName !== undefined || emailChanged || derivedRole) {
      await prisma.user.update({
        where: { id: existing.userId },
        data: {
          ...(fullName !== undefined && { name:  String(fullName).trim()               }),
          ...(emailChanged           && { email: String(email).toLowerCase().trim()    }),
          ...(derivedRole            && { role:  derivedRole                            }),
        },
      })
    }

    return NextResponse.json({ success: true, data: seller })
  } catch (err) {
    return handlePrismaError(err)
  }
}

// ── PUT — alias de PATCH (compatibilidade com frontend) ─────────────────────

export { PATCH as PUT }

// ── DELETE — Excluir vendedor ────────────────────────────────────────────────

export async function DELETE(req: Request, ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  { const gate = await assertModuleEnabled(user, 'registrations.sellers'); if (gate) return gate }
  if (!hasRole(user.role, MANAGEMENT_ROLES)) return forbiddenResponse()

  try {
    const existing = await getSeller(params.id, user.tenantId, user.role)
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Vendedor não encontrado.' },
        { status: 404 },
      )
    }

    // Hierarquia: só exclui colaborador ABAIXO de si (nunca o próprio cadastro).
    const targetUser = await prisma.user.findUnique({
      where:  { id: existing.userId },
      select: { role: true },
    })
    if (existing.userId === user.id || !canActOn(user.role, targetUser?.role ?? null)) {
      return forbiddenResponse('Você não pode excluir colaborador com cargo igual ou superior ao seu.')
    }

    await prisma.seller.delete({ where: { id: params.id } })

    return NextResponse.json({ success: true, message: 'Vendedor removido.' })
  } catch (err) {
    return handlePrismaError(err)
  }
}
