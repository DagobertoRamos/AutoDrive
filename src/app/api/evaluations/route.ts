// =============================================================================
// GET  /api/evaluations         — Listar avaliações (filtros por tenant/unit/status)
// POST /api/evaluations         — Criar nova avaliação (DRAFT). Opcionalmente
//                                  faz seed dos itens predefinidos do catálogo.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { getServerAuthSession } from '@/lib/auth'
import { requireModule }        from '@/lib/permissions'
import { handlePrismaError }    from '@/lib/prisma-errors'
import { linkNewEvaluationToDealLeads } from '@/lib/evaluation/cancel-service'
import { prisma }               from '@/lib/prisma'
import { ITEMS, type SectionKey } from '@/lib/evaluation/catalog'
import { assertModuleEnabled } from '@/lib/tenant-modules'
import { canEditPricing, canViewPricing, PRICING_FIELDS } from '@/lib/evaluation/permissions'
import { fipeByCode } from '@/lib/evaluation/fipe-resolve'

export async function GET(req: NextRequest) {
  const session = await getServerAuthSession()
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  try { requireModule(session.user.role, 'stock.evaluate') }
  catch { return NextResponse.json({ error: 'Sem permissão' }, { status: 403 }) }
  { const gate = await assertModuleEnabled(session.user, 'stock.evaluate'); if (gate) return gate }

  try {
    const { searchParams } = req.nextUrl
    const status   = searchParams.get('status')   ?? ''
    const unitId   = searchParams.get('unitId')   ?? ''
    const negotId  = searchParams.get('negotiationId') ?? ''
    const search   = searchParams.get('search')   ?? ''
    const page     = Math.max(1, Number(searchParams.get('page') ?? 1))
    const take     = 50

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {}
    if (session.user.tenantId) where.tenantId = session.user.tenantId
    if (status)  where.status = status
    if (unitId)  where.unitId = unitId
    if (negotId) where.negotiationId = negotId

    if (search) {
      where.OR = [
        { plate:     { contains: search, mode: 'insensitive' } },
        { brand:     { contains: search, mode: 'insensitive' } },
        { model:     { contains: search, mode: 'insensitive' } },
        { ownerName: { contains: search, mode: 'insensitive' } },
      ]
    }

    const [rows, total] = await Promise.all([
      prisma.vehicleEvaluation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip:    (page - 1) * take,
        take,
        select: {
          id: true, status: true, plate: true, brand: true, model: true,
          modelYear: true, km: true, fipeValue: true, evaluatedValue: true,
          suggestedSalePrice: true, totalExpenses: true,
          ownerName: true, unitId: true, evaluatedById: true,
          negotiationId: true, createdAt: true, updatedAt: true,
          result: true,
          version: true, manufactureYear: true, color: true, ownerPhone: true,
          customerDecision: true, vehicleId: true, stockType: true,
          tenantId: true, releasedAt: true,
        },
      }),
      prisma.vehicleEvaluation.count({ where }),
    ])

    // Carrega fotos em paralelo (só imagens, primeira como capa + count)
    // Usa raw findMany na tabela de attachments (relação 1-N sem back-ref no
    // schema do VehicleEvaluation).
    const evalIds = rows.map((r) => r.id)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const photos: any[] = evalIds.length
      ? await (prisma as any).evaluationAttachment.findMany({
          where:   { evaluationId: { in: evalIds }, fileType: 'image' },
          orderBy: { createdAt: 'asc' },
          select:  { id: true, evaluationId: true, publicUrl: true, fileName: true, section: true, category: true },
        })
      : []

    const photosByEval = new Map<string, typeof photos>()
    for (const p of photos) {
      if (!photosByEval.has(p.evaluationId)) photosByEval.set(p.evaluationId, [])
      photosByEval.get(p.evaluationId)!.push(p)
    }

    const user = { id: session.user.id, role: session.user.role, tenantId: session.user.tenantId }
    const data = rows.map((r) => {
      const all = photosByEval.get(r.id) ?? []
      // Mesma regra do GET [id]: vendedor só vê valores após a liberação
      const safe = { ...r } as Record<string, unknown>
      const showPricing = canViewPricing(user, {
        status: r.status ?? 'DRAFT', tenantId: r.tenantId, unitId: r.unitId,
        evaluatorId: r.evaluatedById, result: r.result, releasedAt: r.releasedAt,
      })
      if (!showPricing) for (const f of PRICING_FIELDS) if (f in safe) safe[f] = null
      return {
        ...safe,
        coverPhotoUrl: all[0]?.publicUrl ?? null,
        photoCount:    all.length,
        photos:        all.map((p) => ({
          id: p.id, url: p.publicUrl, fileName: p.fileName, section: p.section, category: p.category,
        })),
      }
    })

    return NextResponse.json({
      data,
      pagination: { page, total, totalPages: Math.ceil(total / take), limit: take },
    })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerAuthSession()
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  try { requireModule(session.user.role, 'stock.evaluate') }
  catch { return NextResponse.json({ error: 'Sem permissão' }, { status: 403 }) }
  { const gate = await assertModuleEnabled(session.user, 'stock.evaluate'); if (gate) return gate }

  try {
    const body = await req.json()
    const {
      plate, brand, model, version, manufactureYear, modelYear, km,
      color, fuel, transmission, chassi, renavam, vehicleType, conditionType,
      fipeCode, fipeReferenceMonth, fipeValue, evaluatedValue, desiredValue,
      minimumValue, suggestedSalePrice, evaluationNotes,
      ownerName, ownerCpf, ownerPhone, ownerEmail,
      unitId, negotiationId, vehicleId,
      seedItems,  // boolean — se true, cria os itens predefinidos do catálogo
    } = body

    // Valida unit pertence ao tenant
    let resolvedUnitId: string | null = session.user.unitId ?? null
    if (unitId && typeof unitId === 'string') {
      const u = await prisma.unit.findFirst({
        where:  { id: unitId, tenantId: session.user.tenantId ?? undefined },
        select: { id: true },
      })
      if (u) resolvedUnitId = u.id
    }

    // Veículo vinculado precisa ser do mesmo tenant
    let resolvedVehicleId: string | null = null
    if (vehicleId && typeof vehicleId === 'string') {
      const v = await prisma.vehicle.findFirst({
        where:  { id: vehicleId, tenantId: session.user.tenantId ?? undefined },
        select: { id: true },
      })
      if (!v) return NextResponse.json({ error: 'Veículo não encontrado' }, { status: 404 })
      resolvedVehicleId = v.id
    }

    const safeNum = (v: unknown): number | null => {
      if (v == null || v === '') return null
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    // Precificação só por gerência+ (mesma regra do PATCH)
    const canPrice = canEditPricing({ id: session.user.id, role: session.user.role, tenantId: session.user.tenantId })
    const priceNum = (v: unknown): number | null => (canPrice ? safeNum(v) : null)
    // FIPE é referência para todos que avaliam (o cliente pergunta). Quem não
    // precifica não manda o valor: o servidor busca o oficial pelo código FIPE.
    const fipeOficial = !canPrice && fipeCode
      ? await fipeByCode({ vehicleType, fipeCode, modelYear: safeNum(modelYear) ?? safeNum(manufactureYear), fuel }).catch(() => null)
      : null
    const ev = await prisma.vehicleEvaluation.create({
      data: {
        tenantId:        session.user.tenantId ?? null,
        unitId:          resolvedUnitId,
        vehicleId:       resolvedVehicleId,
        plate:           plate?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null,
        brand:           brand ?? null,
        model:           model ?? null,
        version:         version ?? null,
        manufactureYear: safeNum(manufactureYear),
        modelYear:       safeNum(modelYear),
        km:              safeNum(km),
        color:           color ?? null,
        fuel:            fuel  ?? null,
        transmission:    transmission ?? null,
        chassi:          chassi  ?? null,
        renavam:         renavam ?? null,
        vehicleType:     vehicleType   ?? null,
        conditionType:   conditionType ?? null,
        fipeCode:           fipeCode ?? null,
        fipeReferenceMonth: fipeOficial?.month || (fipeReferenceMonth ?? null),
        fipeValue:          canPrice ? safeNum(fipeValue) : (fipeOficial?.fipeValue ?? null),
        evaluatedValue:     priceNum(evaluatedValue),
        desiredValue:       priceNum(desiredValue),
        minimumValue:       priceNum(minimumValue),
        suggestedSalePrice: priceNum(suggestedSalePrice),
        evaluationNotes:    evaluationNotes    ?? null,
        ownerName:          ownerName  ?? null,
        ownerCpf:           ownerCpf   ?? null,
        ownerPhone:         ownerPhone ?? null,
        ownerEmail:         ownerEmail ?? null,
        evaluatedById:      session.user.id,
        evaluatedAt:        new Date(),
        result:             'PENDENTE',
        // Novos campos:
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        status:             'DRAFT' as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        totalExpenses:      0 as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        negotiationId:      negotiationId ?? null as any,
      },
    })

    // Seed dos itens canônicos de checklist (apenas seções de inspeção)
    if (seedItems) {
      const sections: SectionKey[] = ['INTERIOR', 'FRENTE', 'DIREITA', 'TRASEIRA', 'ESQUERDA', 'TEST_DRIVE']
      const rows = sections.flatMap((sec) =>
        ITEMS[sec].map((it) => ({
          tenantId:     session.user.tenantId ?? null,
          evaluationId: ev.id,
          section:      sec,
          catalogKey:   it.key,
          name:         it.name,
          status:       'PENDING',
          totalExpenses: 0,
        })),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (prisma as any).evaluationItem.createMany({ data: rows }).catch(() => {})
    }

    // Avaliação aberta dentro de uma negociação: vai para os leads dela.
    if (negotiationId && session.user.tenantId) {
      await linkNewEvaluationToDealLeads({ tenantId: session.user.tenantId, evaluationId: ev.id, dealId: String(negotiationId), plate: ev.plate, actor: { id: session.user.id, name: session.user.name ?? null, role: session.user.role } }).catch(() => {})
    }

    await prisma.auditLog.create({
      data: {
        userId:   session.user.id,
        tenantId: session.user.tenantId ?? null,
        action:   'CREATE',
        entity:   'VehicleEvaluation',
        entityId: ev.id,
        userName: session.user.name,
        userRole: session.user.role,
        status:   'SUCCESS',
      },
    }).catch(() => {})

    return NextResponse.json({ data: ev }, { status: 201 })
  } catch (err) {
    return handlePrismaError(err)
  }
}
