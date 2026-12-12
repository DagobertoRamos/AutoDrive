// =============================================================================
// GET   /api/evaluations/[id] — Detalhe completo (cabeçalho + items + services + attachments)
// PATCH /api/evaluations/[id] — Atualiza campos da avaliação
// =============================================================================

import { fipeByCode } from '@/lib/evaluation/fipe-resolve'
import { NextRequest, NextResponse } from 'next/server'
import { getServerAuthSession } from '@/lib/auth'
import { handlePrismaError }    from '@/lib/prisma-errors'
import { prisma }               from '@/lib/prisma'
import { loadEvaluationContext, recalcTotals } from '@/lib/evaluation/service'
import {
  canViewEvaluation, canEditEvaluation, canEditPricing, canViewPricing,
  isOwnerWhilePending, OWNER_PENDING_FIELDS,
  PRICING_FIELDS,
} from '@/lib/evaluation/permissions'

export async function GET(
  _req: NextRequest,
  ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const session = await getServerAuthSession()
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  try {
    const ctx = await loadEvaluationContext(params.id)
    if (!ctx) return NextResponse.json({ error: 'Avaliação não encontrada' }, { status: 404 })

    const user = { id: session.user.id, role: session.user.role, tenantId: session.user.tenantId }
    if (!canViewEvaluation(user, ctx))
      return NextResponse.json({ error: 'Acesso negado' }, { status: 403 })

    const ev = await prisma.vehicleEvaluation.findUnique({ where: { id: params.id } })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items: any[] = await (prisma as any).evaluationItem.findMany({
      where:   { evaluationId: params.id },
      orderBy: [{ section: 'asc' }, { name: 'asc' }],
    }).catch(() => [])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const services: any[] = await (prisma as any).evaluationService.findMany({
      where:   { evaluationId: params.id },
      orderBy: { createdAt: 'asc' },
    }).catch(() => [])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const attachments: any[] = await (prisma as any).evaluationAttachment.findMany({
      where:   { evaluationId: params.id },
      orderBy: { createdAt: 'desc' },
    }).catch(() => [])

    // Mascara pricing para quem não pode visualizar
    const showPricing = ev ? canViewPricing(user, {
      status: ev.status ?? 'DRAFT',
      tenantId: ev.tenantId,
      unitId: ev.unitId,
      evaluatorId: ev.evaluatedById,
      result: ev.result,
      releasedAt: ev.releasedAt,
    }) : false
    const safeEv = ev ? { ...ev } as Record<string, unknown> : ev
    if (safeEv && !showPricing) {
      for (const f of PRICING_FIELDS) safeEv[f] = null
      safeEv.evaluatorFeedback = null
    }

    return NextResponse.json({
      data: { ...(safeEv as object), items, services, attachments, _pricingHidden: !showPricing },
    })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  ctxArg: { params: { id: string } | Promise<{ id: string }> }) {
  /* ASYNC_PARAMS_FIXED */ const params = await Promise.resolve(ctxArg.params)
  const session = await getServerAuthSession()
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  try {
    const ctx = await loadEvaluationContext(params.id)
    if (!ctx) return NextResponse.json({ error: 'Avaliação não encontrada' }, { status: 404 })

    const user = { id: session.user.id, role: session.user.role, tenantId: session.user.tenantId }
    const fullEdit = canEditEvaluation(user, ctx)
    // Dono com a avaliação aguardando aprovação: só observações.
    const ownerPending = !fullEdit && isOwnerWhilePending(user, ctx)
    if (!fullEdit && !ownerPending)
      return NextResponse.json({ error: 'Sem permissão para editar nesta avaliação' }, { status: 403 })

    const body = await req.json()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = {}
    const allowed = [
      'plate', 'brand', 'model', 'version', 'manufactureYear', 'modelYear',
      'km', 'color', 'fuel', 'transmission', 'chassi', 'renavam',
      'vehicleType', 'conditionType', 'fipeCode', 'fipeReferenceMonth',
      'fipeValue', 'evaluatedValue', 'desiredValue', 'minimumValue',
      'suggestedSalePrice', 'evaluationNotes', 'ownerName', 'ownerCpf',
      'ownerPhone', 'ownerEmail', 'cautelarStatus', 'cautelarNumber',
      'cautelarNotes', 'pendencyNotes', 'estimatedDays',
      'evaluatorFeedback', 'testDriveDone',
      // status fica de fora: transições só pelos endpoints próprios (finish/release/...)
    ]
    const pricingSet = new Set<string>([...PRICING_FIELDS, 'fipeValue'])  // FIPE: todos veem, só gerência digita
    const canPrice = canEditPricing(user)
    const ownerFields = new Set<string>(OWNER_PENDING_FIELDS as readonly string[])
    for (const key of allowed) {
      if (!(key in body)) continue
      if (ownerPending && !ownerFields.has(key)) continue
      // Bloqueia VENDEDOR/etc de tocar em pricing pelo PATCH genérico
      if (pricingSet.has(key) && !canPrice) continue
      data[key] = body[key]
    }

    // Quem não precifica não grava valor FIPE, mas ao trocar o código FIPE o
    // servidor busca o valor oficial (FIPE é referência para quem avalia).
    if (!canPrice && typeof data.fipeCode === 'string' && data.fipeCode.trim()) {
      const atual = await prisma.vehicleEvaluation.findUnique({ where: { id: params.id }, select: { vehicleType: true, modelYear: true, manufactureYear: true, fuel: true } })
      const ano = Number(data.modelYear ?? atual?.modelYear ?? data.manufactureYear ?? atual?.manufactureYear) || null
      const f = await fipeByCode({ vehicleType: data.vehicleType ?? atual?.vehicleType, fipeCode: data.fipeCode, modelYear: ano, fuel: data.fuel ?? atual?.fuel }).catch(() => null)
      if (f) { data.fipeValue = f.fipeValue; if (f.month) data.fipeReferenceMonth = f.month }
    }

    // O vendedor atribuído fica guardado nas observações ([ASSIGNED_SELLER]);
    // reescrever as observações não pode apagá-lo.
    if (typeof data.evaluationNotes === 'string' || data.evaluationNotes === null) {
      const atual = await prisma.vehicleEvaluation.findUnique({ where: { id: params.id }, select: { evaluationNotes: true } })
      const marca = (atual?.evaluationNotes ?? '').match(/^\s*\[ASSIGNED_SELLER\]\s*\S+/m)?.[0]?.trim()
      const novo = String(data.evaluationNotes ?? '')
      if (marca && !/\[ASSIGNED_SELLER\]/.test(novo)) {
        data.evaluationNotes = novo.trim() ? `${marca}\n${novo.trim()}` : marca
      }
    }
    if (ownerPending && Object.keys(data).length === 0)
      return NextResponse.json({ error: 'Aguardando aprovação: só dá para alterar as observações.' }, { status: 403 })

    // Coerções numéricas com guard anti-NaN
    const safeNumber = (v: unknown): number | null => {
      if (v == null || v === '') return null
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    for (const key of ['manufactureYear', 'modelYear', 'km', 'estimatedDays']) {
      if (key in data) data[key] = safeNumber(data[key])
    }
    for (const key of ['fipeValue', 'evaluatedValue', 'desiredValue', 'minimumValue', 'suggestedSalePrice']) {
      if (key in data) data[key] = safeNumber(data[key])
    }

    const updated = await prisma.vehicleEvaluation.update({
      where: { id: params.id },
      data,
    })

    // Recalcular total (caso services tenham sido alterados em paralelo)
    void recalcTotals(params.id)

    await prisma.auditLog.create({
      data: {
        userId:   session.user.id,
        tenantId: session.user.tenantId ?? null,
        action:   'UPDATE',
        entity:   'VehicleEvaluation',
        entityId: params.id,
        userName: session.user.name,
        userRole: session.user.role,
        status:   'SUCCESS',
      },
    }).catch(() => {})

    return NextResponse.json({ data: updated })
  } catch (err) {
    return handlePrismaError(err)
  }
}
