// =============================================================================
// Lead sem responsável → quem interage assume.
//
// Regras do Beto (04/12/2026):
//   - Botão "Assumir lead" na ficha do lead.
//   - Qualquer interação (registrar contato, tarefa, visita, temperatura, mudar
//     etapa) num lead SEM responsável já torna quem interagiu o responsável.
//   - Ao assumir: avisa o vendedor ("agora você é responsável"), o gerente de SDR
//     (gestores com a Mesa SDR liberada), o gerente da unidade e o administrador.
// Nunca troca um responsável que já existe — para isso existe "Transferir".
// =============================================================================

import { prisma } from '@/lib/prisma'
import { canAccessModuleForUser } from '@/lib/tenant-modules'
import { notifyMany } from '@/services/notification.service'

const LEADERSHIP = ['GERENTE_GERAL', 'GERENTE', 'VENDEDOR_LIDER']
/** Gestão/financeiro olhando o lead não vira dono sem querer (eles usam "Assumir" ou "Transferir"). */
const NO_AUTO_CLAIM = new Set(['MASTER', 'ADM', 'GERENTE_GERAL', 'GERENTE_ADMINISTRATIVO', 'GERENTE', 'FINANCEIRO'])

export interface ClaimUser { id: string; name?: string | null; role?: string | null; tenantId?: string | null }
export interface ClaimResult { claimed: boolean; leadName: string | null }

/**
 * Assume o lead se ele estiver sem responsável. Atômico: só grava se ainda estiver
 * vazio (dois vendedores clicando ao mesmo tempo → só o primeiro fica).
 */
export async function claimLeadIfUnassigned(p: { tenantId: string; leadId: string; user: ClaimUser; via: 'ASSUMIR' | 'INTERACAO' }): Promise<ClaimResult> {
  if (!p.user?.id || p.user.role === 'MASTER') return { claimed: false, leadName: null }
  if (p.via === 'INTERACAO' && NO_AUTO_CLAIM.has(String(p.user.role))) return { claimed: false, leadName: null }
  const res = await prisma.marketingLead.updateMany({
    where: { id: p.leadId, tenantId: p.tenantId, assignedToUserId: null },
    data: { assignedToUserId: p.user.id },
  })
  if (res.count === 0) return { claimed: false, leadName: null }
  const lead = await prisma.marketingLead.findUnique({ where: { id: p.leadId }, select: { name: true, phone: true, unitId: true, leadNumber: true } })
  const leadName = lead?.name ?? lead?.phone ?? null
  const now = new Date()
  const motivo = p.via === 'ASSUMIR' ? 'Assumiu o lead' : 'Assumiu ao interagir (lead estava sem responsável)'
  await prisma.marketingLeadAssignment.create({
    data: { tenantId: p.tenantId, leadId: p.leadId, assignedToUserId: p.user.id, assignedByUserId: p.user.id, mode: 'SHARK_TANK', status: 'ACCEPTED', reason: motivo, respondedAt: now },
  }).catch(() => {})
  await prisma.crmLeadInteraction.create({
    data: { tenantId: p.tenantId, leadId: p.leadId, type: 'NOTE', channel: 'CRM', result: 'ASSUMIU', summary: `${p.user.name ?? 'Vendedor'} assumiu o lead. ${motivo}.`, authorId: p.user.id, authorName: p.user.name ?? null, occurredAt: now },
  }).catch(() => {})
  await avisar({ tenantId: p.tenantId, leadId: p.leadId, unitId: lead?.unitId ?? null, user: p.user, leadName, leadNumber: lead?.leadNumber ?? null, via: p.via }).catch((e) => console.error('[crm/claim] aviso falhou', e instanceof Error ? e.message : e))
  return { claimed: true, leadName }
}

async function avisar(a: { tenantId: string; leadId: string; unitId: string | null; user: ClaimUser; leadName: string | null; leadNumber: number | null; via: 'ASSUMIR' | 'INTERACAO' }) {
  const quem = a.user.name ?? 'Um vendedor'
  const lead = `${a.leadNumber ? `#${a.leadNumber} ` : ''}${a.leadName ?? 'sem nome'}`
  const actionUrl = `/crm/leads/${a.leadId}`
  const metadata = { entityType: 'MarketingLead', entityId: a.leadId, module: 'crm', kind: 'lead_assumido' }

  // 1) O vendedor: agora ele é o responsável.
  await notifyMany({
    userIds: [a.user.id], tenantId: a.tenantId, type: 'INFO',
    title: 'Você agora é responsável por um lead',
    message: `O lead ${lead} estava sem responsável e agora é seu${a.via === 'INTERACAO' ? ' (você interagiu com ele)' : ''}. Faça o próximo contato e mantenha o lead atualizado.`,
    actionUrl, metadata, channels: ['APP_WEB', 'WHATSAPP'],
  })

  // 2) Gestão: administrador, gerente da unidade e gerente de SDR.
  const staff = await prisma.user.findMany({
    where: { tenantId: a.tenantId, status: 'ATIVO', id: { not: a.user.id }, role: { in: ['ADM', ...LEADERSHIP] as never[] } },
    select: { id: true, role: true, unitId: true, tenantId: true },
  })
  const alvo = new Set<string>()
  for (const u of staff) {
    if (u.role === 'ADM') { alvo.add(u.id); continue }
    // Gerente da unidade do lead (sem unidade no lead: gerentes de todas).
    if ((u.role === 'GERENTE' || u.role === 'GERENTE_GERAL') && (!a.unitId || !u.unitId || u.unitId === a.unitId)) { alvo.add(u.id); continue }
    // Gerente de SDR: gestor com a Mesa SDR liberada.
    if (await canAccessModuleForUser({ id: u.id, role: u.role, tenantId: u.tenantId }, 'marketing.sdr').catch(() => false)) alvo.add(u.id)
  }
  if (!alvo.size) return
  await notifyMany({
    userIds: [...alvo], tenantId: a.tenantId, type: 'INFO',
    title: 'Lead sem responsável foi assumido',
    message: `${quem} assumiu o lead ${lead}${a.via === 'INTERACAO' ? ' ao interagir com ele' : ''}.`,
    actionUrl, metadata, channels: ['APP_WEB', 'WHATSAPP'],
  })
}
