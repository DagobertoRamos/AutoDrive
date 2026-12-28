import { CLOSED_LEAD_STATUSES } from '@/lib/crm/lead-follow-up-core'
import { NextResponse } from 'next/server'
import { getSessionUser, unauthorizedResponse, forbiddenResponse } from '@/lib/auth-guards'
import { prisma } from '@/lib/prisma'
import { getGoalPeriod } from '@/lib/goals/service'
import { queueDate } from '@/lib/seller-queue/queue'

import { PendencyStatus } from '@prisma/client'

// Statuses
const OPEN_PENDENCIES: PendencyStatus[] = ['ABERTA', 'EM_ANDAMENTO', 'AGUARDANDO_RESPOSTA', 'REATIVADA', 'VENCIDA']
const CLOSED_PENDENCIES: PendencyStatus[] = ['FINALIZADA', 'CANCELADA']

function getTodayRangeTz(now: Date) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = formatter.formatToParts(now)
  const partMap = Object.fromEntries(parts.map(p => [p.type, p.value]))
  const year = parseInt(partMap.year, 10)
  const month = parseInt(partMap.month, 10)
  const day = parseInt(partMap.day, 10)

  const start = new Date(Date.UTC(year, month - 1, day, 3, 0, 0, 0))
  const end = new Date(Date.UTC(year, month - 1, day, 26, 59, 59, 999))
  return { start, end }
}

export async function GET(req: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  // O DashboardRouter manda VENDEDOR e VENDEDOR_LIDER para o dashboard do vendedor;
  // a API precisa aceitar os dois (antes recusava o líder → 403 → dashboard não carregava).
  const SELLER_ROLES = new Set(['VENDEDOR', 'VENDEDOR_LIDER', 'MASTER'])
  if (!SELLER_ROLES.has(user.role)) {
    return forbiddenResponse('Apenas vendedores podem acessar este dashboard.')
  }

  const tenantId = user.tenantId
  if (!tenantId) return forbiddenResponse('Tenant não identificado na sessão.')

  try {
    const seller = await prisma.seller.findUnique({
      where: { userId: user.id },
      include: { unit: true },
    })

    const unitId = user.unitId ?? seller?.unitId ?? null
    const sellerIdForDeals = seller?.id ?? null

    const now = new Date()
    const today = getTodayRangeTz(now)
    const { startsAt: start, endsAt: end } = getGoalPeriod({ frequency: 'monthly', referenceDate: now })

    // 1. CARREGAR FILA DE ATENDIMENTO
    let activeEntry = null
    let totalWaiting = 0
    if (user.id) {
      const qDate = queueDate(now)
      activeEntry = await prisma.sellerQueueEntry.findFirst({
        where: {
          sellerId: user.id,
          queue: { date: qDate, tenantId, unitId: unitId ?? undefined },
          status: { not: 'LEFT' },
        },
        include: {
          queue: true,
        },
      })

      if (activeEntry?.queueId) {
        totalWaiting = await prisma.sellerQueueEntry.count({
          where: {
            queueId: activeEntry.queueId,
            status: { in: ['WAITING', 'NEXT'] },
          },
        })
      }
    }

    // 3. CARREGAR PENDÊNCIAS
    const pendencyBaseFilter = {
      tenantId,
      OR: [{ responsibleId: sellerIdForDeals ?? 'no-seller' }, { assignedUserId: user.id }],
    }

    const [criticalCount, overdueCount, dueTodayCount] = await Promise.all([
      prisma.pendency.count({
        where: {
          ...pendencyBaseFilter,
          status: { in: OPEN_PENDENCIES },
          // AND: o OR de criticidade não pode sobrescrever o OR de "dono" do filtro base
          AND: [{ OR: [{ priority: 'URGENTE' }, { severity: 'CRITICAL' }] }],
        },
      }),
      prisma.pendency.count({
        where: {
          ...pendencyBaseFilter,
          status: { notIn: CLOSED_PENDENCIES },
          AND: [{ OR: [{ status: 'VENCIDA' }, { dueDate: { lt: now } }, { slaDeadline: { lt: now } }] }],
        },
      }),
      prisma.pendency.count({
        where: {
          ...pendencyBaseFilter,
          status: { in: OPEN_PENDENCIES },
          dueDate: { gte: today.start, lte: today.end },
        },
      }),
    ])

    const nextUrgent = await prisma.pendency.findFirst({
      where: {
        ...pendencyBaseFilter,
        status: { in: OPEN_PENDENCIES },
      },
      orderBy: [
        { priority: 'desc' },
        { dueDate: 'asc' },
      ],
      select: {
        id: true,
        type: true,
        description: true,
        priority: true,
        severity: true,
        dueDate: true,
        customerName: true,
        negotiation: true,
      },
    })

    // 4. CARREGAR LEADS
    const baseLeadFilter = {
      tenantId,
      OR: [{ assignedToUserId: user.id }, { claimedByUserId: user.id }],
    }

    const [leadsNovos, leadsEmAtendimento, leadsSemContato, leadsConvertidos, leadsPerdidos] = await Promise.all([
      prisma.marketingLead.count({ where: { ...baseLeadFilter, status: 'NEW' } }),
      prisma.marketingLead.count({ where: { ...baseLeadFilter, status: 'WORKING' } }),
      prisma.marketingLead.count({ where: { ...baseLeadFilter, status: 'ASSIGNED' } }),
      prisma.marketingLead.count({ where: { ...baseLeadFilter, status: 'CONVERTED', convertedAt: { gte: start, lte: end } } }),
      prisma.marketingLead.count({ where: { ...baseLeadFilter, status: 'LOST', updatedAt: { gte: start, lte: end } } }),
    ])

    const leadsRetornoHoje = await prisma.marketingLeadTask.count({
      where: {
        tenantId,
        assignedToUserId: user.id,
        status: 'PENDING',
        dueAt: { gte: today.start, lte: today.end },
        NOT: { lead: { status: { in: [...CLOSED_LEAD_STATUSES] } } },
      },
    })

    const leadsAtrasados = await prisma.marketingLeadTask.count({
      where: {
        tenantId,
        assignedToUserId: user.id,
        status: 'PENDING',
        dueAt: { lt: now },
        NOT: { lead: { status: { in: [...CLOSED_LEAD_STATUSES] } } },
      },
    })

    // 5. CARREGAR HISTÓRICO DA FILA (Últimos atendimentos)
    const monthAttendances = await prisma.sellerQueueAttendance.findMany({
      where: {
        tenantId,
        sellerId: user.id,
        calledAt: { gte: start, lte: end },
      },
      orderBy: { calledAt: 'desc' },
    })

    const todayAttendances = monthAttendances.filter(a => a.calledAt >= today.start && a.calledAt <= today.end)
    const attendancesTodayCount = todayAttendances.length
    const attendancesMonthCount = monthAttendances.length

    const responseTimes = monthAttendances
      .map(a => {
        const time = a.acceptedAt
          ? a.acceptedAt.getTime() - a.calledAt.getTime()
          : (a.rejectedAt ? a.rejectedAt.getTime() - a.calledAt.getTime() : null)
        return time ? time / 1000 : null
      })
      .filter((t): t is number => t !== null)

    const averageResponseSeconds = responseTimes.length > 0
      ? Math.round(responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length)
      : null

    const totalFila = monthAttendances.filter(a => ['FINISHED', 'ACCEPTED', 'IN_ATTENDANCE', 'REJECTED', 'EXPIRED'].includes(a.status)).length
    const acceptedFila = monthAttendances.filter(a => ['FINISHED', 'ACCEPTED', 'IN_ATTENDANCE'].includes(a.status)).length
    const acceptanceRate = totalFila > 0 ? Math.round((acceptedFila / totalFila) * 100) : 100

    const recusas = monthAttendances.filter(a => a.status === 'REJECTED').length
    const passadas = monthAttendances.filter(a => a.status === 'EXPIRED').length

    const lastAttendances = monthAttendances.slice(0, 5).map(a => ({
      id: a.id,
      calledAt: a.calledAt,
      status: a.status,
      visitType: a.visitType,
      result: a.result,
      rejectReason: a.rejectReason,
      responseSeconds: a.acceptedAt
        ? Math.round((a.acceptedAt.getTime() - a.calledAt.getTime()) / 1000)
        : (a.rejectedAt ? Math.round((a.rejectedAt.getTime() - a.calledAt.getTime()) / 1000) : null),
    }))

    // Composição transparente do score de qualidade operacional (0 a 100)
    let qualityScore = 0
    qualityScore += acceptanceRate * 0.3 // 30% Fila - taxa de aceite
    if (averageResponseSeconds === null || averageResponseSeconds <= 10) qualityScore += 20 // 20% Fila - tempo de resposta rápido
    else if (averageResponseSeconds <= 20) qualityScore += 15
    else if (averageResponseSeconds <= 30) qualityScore += 10
    else if (averageResponseSeconds <= 60) qualityScore += 5

    if (criticalCount === 0) qualityScore += 20 // 20% Pendências em dia
    else if (criticalCount === 1) qualityScore += 10

    if (leadsAtrasados === 0) qualityScore += 20 // 20% Leads sem atraso
    else if (leadsAtrasados === 1) qualityScore += 15
    else if (leadsAtrasados === 2) qualityScore += 10

    const totalFinishedOrDropped = monthAttendances.filter(a => ['FINISHED', 'REJECTED', 'EXPIRED'].includes(a.status)).length
    const finishedOnly = monthAttendances.filter(a => a.status === 'FINISHED').length
    const finalizationRate = totalFinishedOrDropped > 0 ? (finishedOnly / totalFinishedOrDropped) * 100 : 100
    qualityScore += finalizationRate * 0.1 // 10% Fila - taxa de conclusão do atendimento

    qualityScore = Math.round(qualityScore)

    // Montar os dados finais
    const data = {
      seller: {
        id: user.id,
        name: user.name,
        unitName: seller?.unit?.name ?? 'Sem unidade',
        queueStatus: activeEntry?.status ?? 'LEFT',
        position: activeEntry?.position ?? null,
        totalWaiting,
      },
      pendingIssues: {
        criticalCount,
        overdueCount,
        dueTodayCount,
        nextUrgent,
      },
      leads: {
        newCount: leadsNovos,
        followUpTodayCount: leadsRetornoHoje,
        overdueCount: leadsAtrasados,
        activeCount: leadsEmAtendimento,
        semContatoCount: leadsSemContato,
        convertedThisMonth: leadsConvertidos,
        lostThisMonth: leadsPerdidos,
      },
      queueAttendances: {
        todayCount: attendancesTodayCount,
        monthCount: attendancesMonthCount,
        averageResponseSeconds,
        acceptanceRate,
        recusas,
        passadas,
        items: lastAttendances,
      },
      qualityScore,
    }

    return NextResponse.json({ success: true, data })
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro interno no servidor.' }, { status: 500 })
  }
}
