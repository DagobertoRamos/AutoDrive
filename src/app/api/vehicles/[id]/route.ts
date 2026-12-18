// =============================================================================
// /api/vehicles/[id] — Detalhes, edição e exclusão de veículo do estoque
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  getSessionUser,
  assertTenantId,
  tenantWhere,
  unauthorizedResponse,
  forbiddenResponse,
  createSafeAuditLog,
  assertUnitBelongsToTenant,
} from '@/lib/auth-guards'
import { handlePrismaError } from '@/lib/prisma-errors'
import { canAccessModule } from '@/lib/permissions'
import { assertModuleEnabled, canAccessModuleForUser } from '@/lib/tenant-modules'
import { feedOrigins } from '@/lib/site/feed-import'
import { mergeOrigin } from '@/lib/stock/origin-core'
import { syncIntake } from '@/lib/stock/intake'
import { notifyStockChanged, syncLive } from '@/lib/publications/service'
import { afterVehicleReturned } from '@/lib/evaluation/cancel-service'

const OPEN_DEAL_STATUSES = ['RASCUNHO', 'AGUARDANDO_LIBERACAO', 'LIBERADA', 'EM_ANDAMENTO', 'REABERTA']

// ── GET — Detalhes completos do veículo ───────────────────────────────────────

export async function GET(
  _req: NextRequest,
  ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!canAccessModule(user.role, 'stock.view')) return forbiddenResponse()
  { const gate = await assertModuleEnabled(user, 'stock.view'); if (gate) return gate }

  try {
    const tenantId = assertTenantId(user.tenantId, user.role)

    const vehicle = await prisma.vehicle.findFirst({
      where: {
        id: params.id,
        ...tenantWhere(user.role, tenantId),
      },
      include: {
        unit: { select: { id: true, name: true, city: true, state: true } },
        customer: { select: { id: true, name: true, phone: true, email: true, cpf: true } },
        photos: { orderBy: { order: 'asc' } },
        partnerStore: { select: { id: true, name: true, city: true, whatsapp: true } },
        stockPendencies: {
          include: {
            option: true,
            resolvedBy: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        evaluations: {
          orderBy: { createdAt: 'desc' },
          include: {
            evaluatedBy: { select: { id: true, name: true } },
            unit: { select: { id: true, name: true } },
          },
        },
        dealVehicles: {
          where: {
            deal: { status: { in: OPEN_DEAL_STATUSES as never } },
          },
          select: {
            dealId: true,
            role: true,
            deal: { select: { id: true, status: true, type: true, createdAt: true } },
          },
          take: 1,
        },
        _count: { select: { photos: true, stockPendencies: true, evaluations: true } },
      },
    })

    if (!vehicle) {
      return NextResponse.json(
        { success: false, error: 'Veículo não encontrado.' },
        { status: 404 },
      )
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vehicleAny = vehicle as any
    const openDeal = vehicleAny.dealVehicles?.[0]
    const data = {
      ...vehicleAny,
      origin: mergeOrigin((await feedOrigins(vehicleAny.tenantId, [vehicleAny.id]))[vehicleAny.id] ?? null, vehicleAny),
      hasOpenNegotiation: !!openDeal,
      openNegotiationId:  openDeal?.dealId ?? null,
    }

    return NextResponse.json({ success: true, data })
  } catch (err) {
    return handlePrismaError(err)
  }
}

// ── PATCH — Editar veículo ────────────────────────────────────────────────────

export async function PATCH(
  req: NextRequest,
  ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!(await canAccessModuleForUser(user, 'stock.manage'))) {
    return forbiddenResponse('Sem permissão para editar veículos.')
  }
  { const gate = await assertModuleEnabled(user, 'stock.view'); if (gate) return gate }

  try {
    const tenantId = assertTenantId(user.tenantId, user.role)

    // Verifica se o veículo pertence ao tenant
    const existing = await prisma.vehicle.findFirst({
      where: { id: params.id, ...tenantWhere(user.role, tenantId) },
    })
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Veículo não encontrado.' }, { status: 404 })
    }

    const body = await req.json()

    // Whitelist de campos editáveis
    const {
      plate, chassi, renavam,
      brand, model, version, year, modelYear, km, color, fuel, transmission, doors,
      vehicleType, conditionType, stockType, stockLocation, stockStatus,
      salePrice, purchasePrice, fipeValue,
      cautelarStatus, cautelarNumber, cautelarNotes,
      mainPhotoUrl, notes, unitId, active, exitDate, entryDate,
    } = body

    // Unidade informada precisa ser da mesma empresa do veículo
    const nextUnitId = typeof unitId === 'string' ? unitId.trim() : ''
    if (nextUnitId) {
      try { await assertUnitBelongsToTenant(nextUnitId, existing.tenantId, user.role) }
      catch (e) { return forbiddenResponse(e instanceof Error ? e.message : 'Unidade inválida.') }
    }

    const updated = await prisma.vehicle.update({
      where: { id: params.id },
      data: {
        ...(plate        != null && { plate:        plate?.trim()?.toUpperCase() || null }),
        ...(chassi       != null && { chassi:       chassi?.trim()?.toUpperCase() || null }),
        ...(renavam      != null && { renavam:      renavam?.trim() || null }),
        ...(brand        != null && { brand:        String(brand).trim() }),
        ...(model        != null && { model:        String(model).trim() }),
        ...(version      != null && { version:      version?.trim() || null }),
        ...(year         != null && { year:         Number(year) }),
        ...(modelYear    != null && { modelYear:    Number(modelYear) }),
        ...(km           != null && { km:           Number(km) }),
        ...(color        != null && { color:        color?.trim() || null }),
        ...(fuel         != null && { fuel:         fuel?.trim() || null }),
        ...(transmission != null && { transmission: transmission?.trim() || null }),
        ...(doors        != null && { doors:        Number(doors) }),
        ...(vehicleType  != null && { vehicleType }),
        ...(conditionType != null && { conditionType }),
        ...(stockType    != null && { stockType }),
        ...(stockLocation != null && { stockLocation }),
        ...(stockStatus  != null && { stockStatus }),
        ...(salePrice    != null && { salePrice }),
        ...(purchasePrice != null && { purchasePrice }),
        ...(fipeValue    != null && { fipeValue }),
        ...(cautelarStatus  != null && { cautelarStatus }),
        ...(cautelarNumber  != null && { cautelarNumber:  cautelarNumber?.trim()  || null }),
        ...(cautelarNotes   != null && { cautelarNotes:   cautelarNotes?.trim()   || null }),
        ...(mainPhotoUrl    != null && { mainPhotoUrl:    mainPhotoUrl?.trim()    || null }),
        ...(notes           != null && { notes:           notes?.trim()           || null }),
        ...(unitId          != null && { unitId:          unitId?.trim()          || null }),
        ...(active          != null && { active:          Boolean(active) }),
        ...(entryDate       != null && { entryDate: entryDate ? new Date(entryDate) : null }),
        ...(exitDate        != null && { exitDate:  exitDate  ? new Date(exitDate)  : null }),
      },
    })

    await createSafeAuditLog({
      userId:   user.id,
      tenantId,
      action:   'UPDATE',
      entity:   'Vehicle',
      entityId: params.id,
      userName: user.name,
      userRole: user.role,
    })

    // Esteira de entrada: cautelar mudou → portão de Perícia e status acompanham.
    if (existing.cautelarStatus !== updated.cautelarStatus) {
      const intake = await syncIntake(params.id, { id: user.id, name: user.name, role: user.role }).catch(() => null)
      if (intake?.nextStatus) updated.stockStatus = intake.nextStatus as typeof updated.stockStatus
    }

    // Central de Publicações: mudou a situação no estoque → anúncios acompanham.
    if (existing.stockStatus !== updated.stockStatus || existing.active !== updated.active) {
      notifyStockChanged(existing.tenantId, [params.id], { id: user.id, name: user.name })
    }
    // Carro devolvido/cancelado no estoque → a avaliação dele vira CANCELADA (e vai para o lead).
    if (existing.tenantId && existing.stockStatus !== updated.stockStatus && ['DEVOLVIDO', 'CANCELADO'].includes(String(updated.stockStatus))) {
      await afterVehicleReturned(existing.tenantId, params.id, String(updated.stockStatus), { id: user.id, name: user.name ?? null, role: user.role })
        .catch((e) => console.error('[vehicles] cancelar avaliação', e instanceof Error ? e.message : e))
    }
    // Ficha corrigida (modelo, versão, ano, km…) → anúncios publicados são atualizados.
    const CONTENT = ['brand', 'model', 'version', 'year', 'modelYear', 'km', 'color', 'fuel', 'transmission', 'doors', 'plate'] as const
    if (CONTENT.some((k) => String(existing[k] ?? '') !== String(updated[k] ?? ''))) {
      if (existing.tenantId) await syncLive(existing.tenantId, params.id, { id: user.id, name: user.name }).catch((e) => console.error('[vehicles] syncLive', e instanceof Error ? e.message : e))
    }

    return NextResponse.json({ success: true, data: updated })
  } catch (err) {
    return handlePrismaError(err)
  }
}

// ── DELETE — Desativar veículo (soft delete) ──────────────────────────────────

export async function DELETE(
  _req: NextRequest,
  ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!(await canAccessModuleForUser(user, 'stock.manage'))) {
    return forbiddenResponse('Sem permissão para remover veículos.')
  }
  { const gate = await assertModuleEnabled(user, 'stock.view'); if (gate) return gate }

  try {
    const tenantId = assertTenantId(user.tenantId, user.role)

    const existing = await prisma.vehicle.findFirst({
      where: { id: params.id, ...tenantWhere(user.role, tenantId) },
      include: {
        dealVehicles: {
          where: { deal: { status: { in: ['RASCUNHO', 'AGUARDANDO_LIBERACAO', 'LIBERADA', 'EM_ANDAMENTO', 'REABERTA'] } } },
          take: 1,
        },
      },
    })

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Veículo não encontrado.' }, { status: 404 })
    }

    if (existing.dealVehicles.length > 0) {
      return NextResponse.json(
        { success: false, error: 'Este veículo está vinculado a uma negociação em aberto e não pode ser removido.' },
        { status: 409 },
      )
    }

    // Soft delete — preserva histórico
    await prisma.vehicle.update({
      where: { id: params.id },
      data:  { active: false },
    })

    await createSafeAuditLog({
      userId:   user.id,
      tenantId,
      action:   'DELETE',
      entity:   'Vehicle',
      entityId: params.id,
      userName: user.name,
      userRole: user.role,
    })

    notifyStockChanged(tenantId, [params.id], { id: user.id, name: user.name })

    return NextResponse.json({ success: true, message: 'Veículo removido do estoque.' })
  } catch (err) {
    return handlePrismaError(err)
  }
}
