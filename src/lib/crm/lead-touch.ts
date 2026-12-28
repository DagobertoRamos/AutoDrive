import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AUTO_FOLLOW_UP_NOTE, AUTO_FOLLOW_UP_TITLE, planFollowUp } from './lead-follow-up-core'

export interface LeadUpdatedInput {
  tenantId: string
  leadId: string
  /** Quem atualizou: fica com o retorno se o lead não tiver responsável. */
  userId?: string | null
  /** Passou para outra pessoa: sai do atraso, mas o novo responsável ainda precisa atender (sem selo "em dia"). */
  handoff?: boolean
  now?: Date
}

/**
 * Chamar DEPOIS de toda ação de uma pessoa no lead (e depois das automações, e
 * ANTES do resgate do SDR). Tira o lead do atraso e garante o próximo contato;
 * regras em lead-follow-up-core. Sincronização automática nunca chama.
 * Best-effort: nunca derruba a operação do usuário.
 */
export async function leadUpdated({ tenantId, leadId, userId, handoff, now = new Date() }: LeadUpdatedInput): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const patch = JSON.stringify({ [handoff ? 'handoffAt' : 'lastUpdateAt']: now.toISOString() })
      // UPDATE primeiro: trava a linha do lead, então dois cliques seguidos não criam dois retornos.
      const n = await tx.$executeRaw(Prisma.sql`
        UPDATE marketing_leads
        SET metadata = (CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) || ${patch}::jsonb
        WHERE id = ${leadId} AND "tenantId" = ${tenantId} AND "deletedAt" IS NULL`)
      if (!n) return
      const lead = await tx.marketingLead.update({ where: { id: leadId }, data: { lastContactAt: now }, select: { status: true, assignedToUserId: true } })
      // Prazo de atendimento cumprido (breachedAt continua guardando se estourou).
      await tx.marketingLeadSla.updateMany({ where: { leadId, status: { in: ['PENDING', 'BREACHED', 'ESCALATED'] } }, data: { status: 'MET' } })

      const [tasks, visits] = await Promise.all([
        tx.marketingLeadTask.findMany({ where: { tenantId, leadId, status: 'PENDING' }, orderBy: { dueAt: 'asc' }, select: { id: true, dueAt: true, notes: true } }),
        tx.crmLeadVisit.count({ where: { tenantId, leadId, status: { in: ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] }, scheduledAt: { gt: now } } }),
      ])
      const plan = planFollowUp({ status: lead.status, tasks, hasFutureVisit: visits > 0, now })
      if (plan.done.length) await tx.marketingLeadTask.updateMany({ where: { id: { in: plan.done } }, data: { status: 'DONE', completedAt: now } })
      if (plan.cancel.length) await tx.marketingLeadTask.updateMany({ where: { id: { in: plan.cancel } }, data: { status: 'CANCELED' } })
      if (!plan.dueAt) return
      const assignedToUserId = lead.assignedToUserId ?? userId ?? null
      if (plan.move) await tx.marketingLeadTask.update({ where: { id: plan.move }, data: { dueAt: plan.dueAt, assignedToUserId } })
      else await tx.marketingLeadTask.create({ data: {
        tenantId, leadId, assignedToUserId, type: 'FOLLOW_UP', status: 'PENDING',
        title: AUTO_FOLLOW_UP_TITLE, notes: AUTO_FOLLOW_UP_NOTE, dueAt: plan.dueAt, createdById: userId ?? null,
      } })
    })
  } catch (e) { console.error('[crm] atualização do lead', e) }
}
