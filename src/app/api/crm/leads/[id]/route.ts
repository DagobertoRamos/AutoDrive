import { enfileirarEncerramento } from '@/lib/integrations/unidas-fila'
import { searchedVehicleFromMeta } from '@/lib/crm/reply-library'
import { NextResponse } from 'next/server'
import { markLeadUpdated } from '@/lib/crm/lead-touch'
import { isFinalized } from '@/lib/finance/fi/finalized-core'
import { prisma } from '@/lib/prisma'
import { ensureLeadOriginVehicle } from '@/lib/crm/lead-vehicles'
import { createSafeAuditLog, forbiddenResponse, getSessionUser, unauthorizedResponse } from '@/lib/auth-guards'
import { resolveActingTenant, actingTenantError } from '@/lib/acting-tenant'
import { handlePrismaError } from '@/lib/prisma-errors'
import { assertModuleEnabled, canAccessModuleForUser } from '@/lib/tenant-modules'
import { canAccessLeadByScope, resolveCrmScope } from '@/lib/crm/shared'
import { readTemperature } from '@/lib/crm/config'
import { fieldLabels, loadCrmSettings, missingLeadFields, readLeadType } from '@/lib/crm/settings'
import { fireAutomations } from '@/lib/crm/automations'
import { validateStageTransition } from '@/lib/crm/transitions'
import { clearsReturn, unseenReturn } from '@/lib/crm/lead-return'
import { isMaterialized, loadPipelines, loadPlacement, planLeadMove, resolveLeadPipeline, resolveLeadStage, savePlacement, type MovePlan } from '@/lib/crm/pipelines'
import { identityLockError } from '@/lib/identity-lock'
import { rescueLostLeadToSdr } from '@/lib/crm/sdr-rescue'
import { claimLeadIfUnassigned } from '@/lib/crm/lead-claim'

/** Situação da atribuição no histórico (em português). */
const ASSIGNMENT_LABEL: Record<string, string> = {
  ASSIGNED: 'Lead atribuído', ACCEPTED: 'Atribuição aceita', REFUSED: 'Atribuição recusada',
  REDISTRIBUTED: 'Lead redistribuído', EXPIRED: 'Atribuição expirou (sem resposta)', CONVERTED: 'Lead convertido',
}

const UPDATABLE_STATUSES = new Set(['NEW', 'ASSIGNED', 'WORKING', 'QUALIFIED', 'CONVERTED', 'LOST', 'DISCARDED', 'RECYCLED'])

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm')) return forbiddenResponse('Sem acesso ao CRM.')
  { const gate = await assertModuleEnabled(user, 'crm'); if (gate) return gate }
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))

  try {
    const { id } = await params
    const scope = await resolveCrmScope(user)
    if (!scope) return forbiddenResponse('Sem acesso aos leads do CRM.')

    const lead = await prisma.marketingLead.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        assignments: {
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: {
            id: true,
            assignedToUserId: true,
            assignedByUserId: true,
            mode: true,
            status: true,
            reason: true,
            respondedAt: true,
            createdAt: true,
          },
        },
        claims: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, userId: true, action: true, succeeded: true, createdAt: true },
        },
        slas: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, slaSeconds: true, deadline: true, status: true, breachedAt: true, createdAt: true },
        },
        tasks: {
          orderBy: [{ status: 'asc' }, { dueAt: 'asc' }, { createdAt: 'desc' }],
          take: 50,
          select: {
            id: true,
            assignedToUserId: true,
            type: true,
            title: true,
            status: true,
            dueAt: true,
            completedAt: true,
            notes: true,
            createdAt: true,
          },
        },
      },
    })
    if (!lead) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
    if (!canAccessLeadByScope(scope, user, lead)) return forbiddenResponse('Sem acesso a este lead.')
    // Responsável abriu o lead: o selo "Voltou a pedir" sai.
    if (unseenReturn(lead.metadata) && clearsReturn(lead, user.id)) {
      await prisma.marketingLead.update({ where: { id: lead.id }, data: { metadata: { ...(lead.metadata as Record<string, unknown>), returnSeenAt: new Date().toISOString() } as never } }).catch(() => {})
    }

    const userIds = [...new Set([
      lead.assignedToUserId,
      lead.createdById,
      ...lead.assignments.flatMap((item) => [item.assignedToUserId, item.assignedByUserId]),
      ...lead.claims.map((item) => item.userId),
      ...lead.tasks.map((item) => item.assignedToUserId),
    ].filter(Boolean) as string[])]

    const [users, unit, customer, vehicle, deal, attendance, tenantRow] = await Promise.all([
      userIds.length
        ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
      lead.unitId ? prisma.unit.findFirst({ where: { id: lead.unitId, tenantId }, select: { id: true, name: true } }) : Promise.resolve(null),
      lead.customerId ? prisma.customer.findFirst({ where: { id: lead.customerId, tenantId }, select: { id: true, name: true, phone: true, email: true } }) : Promise.resolve(null),
      lead.vehicleId ? prisma.vehicle.findFirst({ where: { id: lead.vehicleId, tenantId }, select: { id: true, plate: true, brand: true, model: true, modelYear: true } }) : Promise.resolve(null),
      lead.convertedDealId ? prisma.deal.findFirst({ where: { id: lead.convertedDealId, tenantId }, select: { id: true, dealNumber: true, status: true, type: true, createdAt: true } }) : Promise.resolve(null),
      prisma.sellerQueueAttendance.findFirst({
        where: { tenantId, leadId: lead.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, sellerId: true, status: true, result: true, calledAt: true, finishedAt: true, dealId: true },
      }),
      // Nome da loja para as respostas prontas ({loja}).
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }).catch(() => null),
    ])

    const userNames = new Map(users.map((item) => [item.id, item.name]))

    const [attendances, calls] = await Promise.all([
      prisma.sellerQueueAttendance.findMany({
        where: { tenantId, leadId: lead.id },
        orderBy: { calledAt: 'desc' },
        take: 20,
        select: {
          id: true,
          sellerId: true,
          status: true,
          result: true,
          type: true,
          visitType: true,
          calledAt: true,
          acceptedAt: true,
          finishedAt: true,
          dealId: true,
        },
      }),
      prisma.telephonyCall.findMany({
        where: {
          tenantId,
          OR: [
            { leadId: lead.id },
            ...(lead.customerId ? [{ customerId: lead.customerId }] : []),
          ],
        },
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        take: 20,
        select: {
          id: true,
          direction: true,
          status: true,
          fromNumber: true,
          toNumber: true,
          agentUserId: true,
          source: true,
          startedAt: true,
          answeredAt: true,
          endedAt: true,
          durationSec: true,
          createdAt: true,
          recording: { select: { id: true, status: true } },
        },
      }),
    ])

    for (const sellerId of attendances.map((item) => item.sellerId)) {
      if (sellerId && !userNames.has(sellerId)) {
        const seller = await prisma.user.findFirst({ where: { id: sellerId }, select: { id: true, name: true } })
        if (seller) userNames.set(seller.id, seller.name)
      }
    }
    for (const agentUserId of calls.map((item) => item.agentUserId).filter(Boolean) as string[]) {
      if (!userNames.has(agentUserId)) {
        const agent = await prisma.user.findFirst({ where: { id: agentUserId }, select: { id: true, name: true } })
        if (agent) userNames.set(agent.id, agent.name)
      }
    }

    const timeline = [
      ...calls.map((item) => ({
        id: `call-${item.id}`,
        at: item.startedAt ?? item.createdAt,
        type: 'CALL',
        title: `Chamada ${String(item.direction).toLowerCase()} ${String(item.status).toLowerCase()}`,
        detail: `${item.fromNumber ?? 'origem indefinida'} -> ${item.toNumber ?? 'destino indefinido'}${item.durationSec ? ` • ${item.durationSec}s` : ''}`,
        actorName: item.agentUserId ? userNames.get(item.agentUserId) ?? null : null,
        ownerName: null,
      })),
      ...attendances.map((item) => ({
        id: `attendance-${item.id}`,
        at: item.finishedAt ?? item.acceptedAt ?? item.calledAt,
        type: 'ATTENDANCE',
        title: `Atendimento ${String(item.status).toLowerCase()}`,
        detail: [item.type, item.visitType, item.result].filter(Boolean).join(' • ') || null,
        actorName: userNames.get(item.sellerId) ?? null,
        ownerName: null,
      })),
      ...lead.assignments.map((item) => ({
        id: `assignment-${item.id}`,
        at: item.respondedAt ?? item.createdAt,
        type: 'ASSIGNMENT',
        title: ASSIGNMENT_LABEL[item.status] ?? `Atribuição (${item.status.toLowerCase()})`,
        detail: item.reason ?? null,
        actorName: item.assignedByUserId ? userNames.get(item.assignedByUserId) ?? null : null,
        ownerName: item.assignedToUserId ? userNames.get(item.assignedToUserId) ?? null : null,
      })),
      ...lead.claims.map((item) => ({
        id: `claim-${item.id}`,
        at: item.createdAt,
        type: 'CLAIM',
        title: item.action === 'CLAIMED' ? 'Lead assumido' : item.action === 'LOST_RACE' ? 'Tentativa sem sucesso' : item.action,
        detail: item.succeeded ? 'Assunção concluída' : null,
        actorName: userNames.get(item.userId) ?? null,
        ownerName: null,
      })),
      ...lead.tasks.map((item) => ({
        id: `task-${item.id}`,
        at: item.completedAt ?? item.dueAt ?? item.createdAt,
        type: 'TASK',
        title: item.status === 'DONE' ? `Tarefa concluída: ${item.title}` : `Tarefa ${item.status.toLowerCase()}: ${item.title}`,
        detail: item.notes ?? null,
        actorName: item.assignedToUserId ? userNames.get(item.assignedToUserId) ?? null : null,
        ownerName: null,
      })),
      ...lead.slas.map((item) => ({
        id: `sla-${item.id}`,
        at: item.breachedAt ?? item.deadline,
        type: 'SLA',
        title: item.status === 'BREACHED' ? 'SLA estourado' : `SLA ${item.status.toLowerCase()}`,
        detail: `Prazo de ${item.slaSeconds} segundos`,
        actorName: null,
        ownerName: null,
      })),
      {
        id: `lead-${lead.id}`,
        at: lead.createdAt,
        type: 'LEAD',
        title: 'Lead criado',
        detail: lead.source ?? null,
        actorName: lead.createdById ? userNames.get(lead.createdById) ?? null : null,
        ownerName: lead.assignedToUserId ? userNames.get(lead.assignedToUserId) ?? null : null,
      },
    ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

    // F1: etiquetas + Workspace Fase A: próxima visita, leads de interesse (3),
    // resumo mais recente, deals vinculados — tudo em lote tolerante a migration.
    // Lead que chegou com carro do estoque: vira veículo de interesse.
    await ensureLeadOriginVehicle(tenantId, { id: lead.id, vehicleId: lead.vehicleId })
    const [appliedTags, availableTags, nextVisitArr, vehicleInterests, latestSummary, linkedDeals] = await Promise.all([
      prisma.crmLeadTag.findMany({ where: { leadId: lead.id }, select: { tag: { select: { id: true, name: true, color: true, active: true } } } }).catch(() => []),
      prisma.crmTag.findMany({ where: { tenantId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, color: true } }).catch(() => []),
      prisma.crmLeadVisit.findMany({ where: { tenantId, leadId: lead.id, status: { in: ['SCHEDULED','CONFIRMED'] }, scheduledAt: { gte: new Date() } }, orderBy: { scheduledAt: 'asc' }, take: 1 }).catch(() => []),
      prisma.crmLeadVehicle.findMany({ where: { tenantId, leadId: lead.id, removedAt: null }, orderBy: [{ isPrimary: 'desc' }, { addedAt: 'asc' }], take: 5 }).catch(() => []),
      prisma.crmLeadSummary.findFirst({ where: { tenantId, leadId: lead.id }, orderBy: { version: 'desc' } }).catch(() => null),
      prisma.crmLeadDeal.findMany({ where: { tenantId, leadId: lead.id }, orderBy: [{ isPrimary: 'desc' }, { linkedAt: 'desc' }] }).catch(() => []),
    ])
    const tags = appliedTags.filter((t) => t.tag).map((t) => ({ id: t.tag!.id, name: t.tag!.name, color: t.tag!.color }))
    // Negociações vinculadas com número, status e tipo (a tela mostrava só o id).
    const linkedDealRows = linkedDeals.length
      ? await prisma.deal.findMany({ where: { id: { in: linkedDeals.map((l) => l.dealId) }, tenantId }, select: { id: true, dealNumber: true, status: true, type: true } }).catch(() => [])
      : []
    const linkedDealMap = new Map(linkedDealRows.map((d) => [d.id, d]))
    // CRM Pipelines — funil/etapa efetivos do lead.
    const pipelines = await loadPipelines(tenantId)
    const placement = isMaterialized(pipelines) ? await loadPlacement(lead.id) : null
    const leadPipeline = resolveLeadPipeline(pipelines, placement?.pipelineId)
    const leadStage = leadPipeline ? resolveLeadStage(leadPipeline, lead.status, placement?.stageId) : null
    const nextVisit = nextVisitArr[0] ?? null

    // Ficha finalizada (banco pagou ou equipe marcou): vale por cima do último marco gravado.
    const fiProposalId = (lead.metadata as { fi?: { proposalId?: string } } | null)?.fi?.proposalId
    const fiRow = fiProposalId ? await prisma.financeProposal.findFirst({ where: { id: fiProposalId, tenantId: lead.tenantId }, select: { status: true, formalizationStatus: true, fundingStatus: true, originMeta: true } }) : null
    const fiFinalized = !!fiRow && isFinalized(fiRow)

    return NextResponse.json({
      success: true,
      data: {
        lead: {
          id: lead.id,
          name: lead.name,
          phone: lead.phone,
          email: lead.email,
          source: lead.source,
          status: lead.status,
          notes: lead.notes,
          lostReason: lead.lostReason,
          assignedToUserId: lead.assignedToUserId,
          assignedToUserName: lead.assignedToUserId ? userNames.get(lead.assignedToUserId) ?? null : null,
          unitId: lead.unitId,
          unitName: unit?.name ?? null,
          customerId: lead.customerId,
          vehicleId: lead.vehicleId,
          convertedDealId: lead.convertedDealId,
          lastContactAt: lead.lastContactAt,
          createdAt: lead.createdAt,
          updatedAt: lead.updatedAt,
          temperature: readTemperature(lead.metadata),
          leadType: readLeadType(lead.metadata),
          // Carro que o cliente pesquisou (texto do anúncio/canal) — reserva quando não virou veículo de interesse.
          searchedVehicle: searchedVehicleFromMeta(lead.metadata) || null,
          storeName: tenantRow?.name ?? null,
          // F&I: último marco do financiamento ("Crédito pré-aprovado", "Cliente precisa enviar documento"…).
          financing: (() => { const fi = (lead.metadata as { fi?: { proposalId?: string; code?: string; label?: string; milestone?: string } } | null)?.fi; return fi?.proposalId ? { proposalId: fi.proposalId, code: fi.code ?? null, label: fiFinalized ? 'Financiamento finalizado' : fi.label ?? null, milestone: fiFinalized ? 'FINALIZADA' : fi.milestone ?? null } : null })(),
          leadNumber: (lead as { leadNumber?: number | null }).leadNumber ?? null,
          pipelineId: leadPipeline?.id ?? null,
          pipelineName: leadPipeline?.name ?? null,
          stageId: leadStage?.id ?? null,
          stageName: leadStage?.name ?? null,
        },
        tags,
        availableTags,
        // Workspace 360° Fase A — dados adicionais em lote (tolerantes a migration pendente).
        workspace: {
          nextVisit,
          vehicleInterests,
          linkedDeals: linkedDeals.map((l) => ({ ...l, deal: linkedDealMap.get(l.dealId) ?? null })),
          latestSummary,
        },
        relations: { customer, vehicle, deal, attendance },
        attendances: attendances.map((item) => ({
          ...item,
          sellerName: userNames.get(item.sellerId) ?? item.sellerId,
        })),
        calls: calls.map((item) => ({
          ...item,
          agentUserName: item.agentUserId ? userNames.get(item.agentUserId) ?? null : null,
          hasRecording: !!item.recording,
          recordingStatus: item.recording?.status ?? null,
        })),
        tasks: lead.tasks.map((item) => ({
          ...item,
          assignedToUserName: item.assignedToUserId ? userNames.get(item.assignedToUserId) ?? null : null,
        })),
        timeline,
      },
    })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!await canAccessModuleForUser(user, 'crm')) return forbiddenResponse('Sem acesso ao CRM.')
  { const gate = await assertModuleEnabled(user, 'crm'); if (gate) return gate }
  const tenantId = await resolveActingTenant(user, req)
  if (!tenantId) return forbiddenResponse(actingTenantError(user))

  try {
    const { id } = await params
    const lead = await prisma.marketingLead.findFirst({ where: { id, tenantId, deletedAt: null } })
    if (!lead) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })

    const scope = await resolveCrmScope(user)
    if (!scope) return forbiddenResponse('Sem acesso aos leads do CRM.')
    if (!canAccessLeadByScope(scope, user, lead)) return forbiddenResponse('Sem acesso a este lead.')

    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    { const lockErr = identityLockError(user.role, lead as unknown as Record<string, unknown>, body, { email: 'email' }); if (lockErr) return NextResponse.json({ success: false, error: lockErr }, { status: 403 }) }
    const canEditUnit = await canAccessModuleForUser(user, 'crm.lead.edit.unit')
    const canTransfer = await canAccessModuleForUser(user, 'crm.lead.transfer')
    const canMarkLost = await canAccessModuleForUser(user, 'crm.lead.mark_lost')
    const canConvert = await canAccessModuleForUser(user, 'crm.lead.convert')
    let nextStatus = body.status ? String(body.status) : null

    // CRM Pipelines — o destino pode vir como (pipelineId, stageId) ou só como
    // status (fluxos legados: lista de leads etc.). Status-only vira a etapa do
    // funil atual que mapeia aquele status, quando existir.
    const targetPipelineId = body.pipelineId ? String(body.pipelineId) : null
    const targetStageId = body.stageId ? String(body.stageId) : null
    let move: Extract<MovePlan, { ok: true }> | null = null
    let pipelinesMaterialized = false
    if (targetPipelineId || targetStageId || (nextStatus && nextStatus !== lead.status)) {
      const pipelines = await loadPipelines(tenantId)
      pipelinesMaterialized = isMaterialized(pipelines)
      const placement = pipelinesMaterialized ? await loadPlacement(lead.id) : null
      let stageForStatus: string | null = null
      if (!targetPipelineId && !targetStageId && nextStatus) {
        const current = resolveLeadPipeline(pipelines, placement?.pipelineId)
        stageForStatus = current ? resolveLeadStage(current, nextStatus, null)?.id ?? null : null
      }
      if (targetPipelineId || targetStageId || stageForStatus) {
        const plan = planLeadMove({ pipelines, leadStatus: lead.status, placement, targetPipelineId, targetStageId: targetStageId ?? stageForStatus })
        if (!plan.ok) return NextResponse.json({ success: false, error: plan.error }, { status: plan.status })
        move = plan
        nextStatus = plan.toStage.statusCode
      }
    }

    const statusChanges = !!nextStatus && nextStatus !== lead.status
    if (statusChanges && nextStatus === 'LOST' && !canMarkLost) return forbiddenResponse('Sem permissão para marcar lead como perdido.')
    if (statusChanges && nextStatus === 'CONVERTED' && !canConvert) return forbiddenResponse('Sem permissão para converter lead.')
    if (nextStatus && !UPDATABLE_STATUSES.has(nextStatus)) {
      return NextResponse.json({ success: false, error: 'Status de lead inválido.' }, { status: 400 })
    }
    if (statusChanges && nextStatus === 'LOST' && !String(body.lostReason ?? '').trim()) {
      return NextResponse.json({ success: false, error: 'Informe o motivo da perda.' }, { status: 400 })
    }

    const updateData: Record<string, unknown> = {
      ...(body.name !== undefined ? { name: String(body.name || '').trim() || null } : {}),
      ...(body.phone !== undefined ? { phone: String(body.phone || '').trim() || null } : {}),
      ...(body.email !== undefined ? { email: String(body.email || '').trim() || null } : {}),
      ...(body.source !== undefined ? { source: String(body.source || '').trim() || null } : {}),
      ...(body.notes !== undefined ? { notes: String(body.notes || '').trim() || null } : {}),
      ...(nextStatus ? { status: nextStatus } : {}),
      ...(body.lostReason !== undefined ? { lostReason: String(body.lostReason || '').trim() || null } : {}),
      lastContactAt: body.registerContact ? new Date() : lead.lastContactAt,
    }

    if (body.assignedToUserId !== undefined) {
      const assignedToUserId = String(body.assignedToUserId || '').trim() || null
      if (!canTransfer && assignedToUserId !== user.id) return forbiddenResponse('Sem permissão para transferir lead.')
      updateData.assignedToUserId = assignedToUserId
    }
    // Tipo de lead (Fase A) — vive em metadata.leadType; '' limpa.
    if (body.leadType !== undefined) {
      const leadType = String(body.leadType || '').trim()
      if (leadType) {
        const settings = await loadCrmSettings(tenantId)
        if (!settings.leadTypes.some((t) => t.id === leadType && t.active)) {
          return NextResponse.json({ success: false, error: 'Tipo de lead inválido.' }, { status: 400 })
        }
      }
      const meta = lead.metadata && typeof lead.metadata === 'object' ? { ...(lead.metadata as Record<string, unknown>) } : {}
      if (leadType) meta.leadType = leadType
      else delete meta.leadType
      updateData.metadata = meta
    }
    if (body.unitId !== undefined && canEditUnit) {
      updateData.unitId = String(body.unitId || '').trim() || null
    }
    if (nextStatus === 'CONVERTED' && body.convertedDealId) {
      updateData.convertedDealId = String(body.convertedDealId)
      updateData.convertedAt = new Date()
    }

    // F3 — Kanban profissional: valida a TRANSIÇÃO de etapa (pular/retroceder +
    // campos obrigatórios da etapa de destino) ANTES de gravar. Servidor é
    // autoritativo — o Kanban não move o card visualmente se isto rejeitar.
    // Dentro do mesmo funil valem as regras de ordem; ao trocar de funil, só os
    // campos obrigatórios da etapa de chegada. Status sem etapa mapeada no funil
    // (ex.: "Perdido" num funil sem essa coluna) passa sem regra de etapa.
    if (move?.changesStage) {
      const stages = move.toPipeline.stages.map((s) => ({ ...s, code: s.id, displayName: s.name }))
      const effectiveLead = {
        name: (updateData.name as string | null | undefined) ?? lead.name,
        phone: (updateData.phone as string | null | undefined) ?? lead.phone,
        email: (updateData.email as string | null | undefined) ?? lead.email,
        vehicleId: lead.vehicleId,
        assignedToUserId: (updateData.assignedToUserId as string | null | undefined) ?? lead.assignedToUserId,
      }
      const fromCode = !move.changesPipeline && move.fromStage ? move.fromStage.id : '__outside__'
      const transition = validateStageTransition({ fromCode, toCode: move.toStage.id, stages, lead: effectiveLead })
      if (!transition.ok) {
        return NextResponse.json({ success: false, error: transition.reason, missingFields: transition.missingFields }, { status: 409 })
      }
    }

    // Campos obrigatórios para CONVERTER (Fase B).
    if (statusChanges && nextStatus === 'CONVERTED') {
      const settings = await loadCrmSettings(tenantId)
      const meta = (updateData.metadata ?? lead.metadata) as unknown
      const missing = missingLeadFields(settings.requiredFields.onConvert, {
        name: (updateData.name as string | null | undefined) ?? lead.name,
        phone: (updateData.phone as string | null | undefined) ?? lead.phone,
        email: (updateData.email as string | null | undefined) ?? lead.email,
        leadType: readLeadType(meta),
        vehicleId: lead.vehicleId,
        assignedToUserId: (updateData.assignedToUserId as string | null | undefined) ?? lead.assignedToUserId,
      })
      if (missing.length) {
        return NextResponse.json({ success: false, error: `Para converter, preencha: ${fieldLabels(missing)}.`, missingFields: missing }, { status: 409 })
      }
    }

    const updated = await prisma.marketingLead.update({ where: { id }, data: updateData })
    if (move?.changesStage && pipelinesMaterialized) {
      await savePlacement({ tenantId, leadId: id, pipelineId: move.toPipeline.id, stageId: move.toStage.id, stageChanged: true })
    }
    if (move?.changesStage || statusChanges) await markLeadUpdated(tenantId, id)
    // Passou para outra pessoa: o novo responsável ainda precisa atender.
    if (updated.assignedToUserId && updated.assignedToUserId !== lead.assignedToUserId && updated.assignedToUserId !== user.id) await markLeadUpdated(tenantId, id, 'handoffAt')
    if (move?.changesStage || statusChanges) await fireAutomations(tenantId, 'STAGE_ENTERED', id)
    if (body.assignedToUserId !== undefined || statusChanges) {
      await prisma.marketingLeadAssignment.create({
        data: {
          tenantId,
          leadId: updated.id,
          assignedToUserId: updated.assignedToUserId,
          assignedByUserId: user.id,
          mode: 'MANUAL',
          status: nextStatus === 'CONVERTED' ? 'CONVERTED' : nextStatus === 'LOST' ? 'REFUSED' : 'ASSIGNED',
          reason: nextStatus === 'LOST' ? String(body.lostReason || '').trim() || null : String(body.reason || '').trim() || null,
        },
      }).catch(() => {})
    }
    await createSafeAuditLog({ userId: user.id, tenantId, action: 'UPDATE', entity: 'MarketingLead', entityId: updated.id, userName: user.name, userRole: user.role })
    // lead da Unidas marcado como perdido/descartado/reciclado: finaliza também na Ficha Única
    if (statusChanges && nextStatus && ['LOST', 'DISCARDED', 'RECYCLED'].includes(nextStatus)) {
      await enfileirarEncerramento(tenantId, id, { outcome: nextStatus, reason: String(body.lostReason ?? '').trim() || null })
    }
    // Perdido + loja com Mesa SDR → volta para o resgate do SDR.
    const rescuedToSdr = statusChanges && nextStatus === 'LOST'
      ? await rescueLostLeadToSdr({ tenantId, leadId: id, reason: String(body.lostReason ?? ''), actor: { id: user.id, name: user.name } })
      : false
    // Lead sem responsável: quem mexeu assume (não quando a gestão tirou o responsável de propósito ou o lead foi perdido/resgatado).
    if (!('assignedToUserId' in body) && !rescuedToSdr && nextStatus !== 'LOST') {
      await claimLeadIfUnassigned({ tenantId, leadId: id, user, via: 'INTERACAO' }).catch(() => {})
    }
    return NextResponse.json({ success: true, data: updated, rescuedToSdr })
  } catch (err) {
    return handlePrismaError(err)
  }
}
