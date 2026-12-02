// =============================================================================
// Leads da Unidas Seminovos → AutoDrive — parte que fala com o banco.
//
// Identidade do lead: source = 'UNIDAS' + metadata.unidasLeadId (o código do
// CRM da Unidas). Não passa pela distribuição/Mesa SDR: o lead já tem dono na
// Unidas — é o vendedor que abriu a ficha.
//
// Autenticação: o mesmo token de integração por tenant que a extensão já usa
// (header x-autoconf-token → SystemSetting t:<tenantId>:autoconf_token).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { assignLeadNumber } from '@/lib/crm/lead-number'
import { closeOpenLeadSlas } from '@/lib/marketing/distribution'
import {
  type ContactResult, type MessageTemplate, type NextStep, type UnidasLeadSnapshot,
  buildCrmRecord, mapUnidasStage, nextStep, renderTemplate, sanitizeTemplates, CONTACT_RESULTS,
} from '@/lib/integrations/unidas-crm-core'

export const UNIDAS_SOURCE = 'UNIDAS'
export const UNIDAS_AUTHOR_ID = 'integration:unidas'
const TEMPLATES_KEY = (tenantId: string) => `t:${tenantId}:unidas_templates`
const SELLER_KEY = (tenantId: string) => `t:${tenantId}:unidas_seller_email`

export async function getTemplates(tenantId: string): Promise<MessageTemplate[]> {
  const row = await prisma.systemSetting.findFirst({ where: { key: TEMPLATES_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  if (!row?.value) return sanitizeTemplates(null)
  try { return sanitizeTemplates(JSON.parse(row.value)) } catch { return sanitizeTemplates(null) }
}

/** Usuário do tenant dono dos leads da Unidas (e-mail configurado), se houver. */
async function resolveOwnerUserId(tenantId: string, sellerEmail?: string | null): Promise<{ id: string; name: string; unitId: string | null } | null> {
  let email = sellerEmail?.trim().toLowerCase() || null
  if (!email) {
    const row = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } }).catch(() => null)
    email = row?.value?.trim().toLowerCase() || null
  }
  if (!email) return null
  return prisma.user.findFirst({ where: { tenantId, email: { equals: email, mode: 'insensitive' } }, select: { id: true, name: true, unitId: true } }).catch(() => null)
}

export async function findUnidasLead(tenantId: string, unidasId: string) {
  return prisma.marketingLead.findFirst({
    where: { tenantId, source: UNIDAS_SOURCE, deletedAt: null, metadata: { path: ['unidasLeadId'], equals: unidasId } as never },
    select: { id: true, leadNumber: true, status: true, metadata: true, assignedToUserId: true },
  })
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** Só as chaves com valor: uma leitura parcial (lista) não apaga o que a ficha completa trouxe. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>
}

type Owner = Awaited<ReturnType<typeof resolveOwnerUserId>>

/**
 * Cria ou atualiza o lead a partir do retrato da ficha (ou de uma linha da
 * lista "Gerenciar Leads"). `partial` = leitura da lista: não mexe em
 * "veiculoVendido" e não apaga campos que a lista não mostra.
 */
export async function upsertUnidasLead(tenantId: string, s: UnidasLeadSnapshot, sellerEmail?: string | null, opts: { partial?: boolean; owner?: Owner } = {}) {
  const owner = opts.owner !== undefined ? opts.owner : await resolveOwnerUserId(tenantId, sellerEmail)
  const existing = await findUnidasLead(tenantId, s.unidasId)
  const status = s.etapa ? mapUnidasStage(s.etapa) : undefined
  const unidas = compact({
    unidasLeadId: s.unidasId,
    externalLeadId: s.unidasId,
    origin: 'UNIDAS_CRM',
    url: s.url,
    etapa: s.etapa,
    midia: s.midia,
    veiculo: s.veiculo,
    valorAnunciado: s.valorAnunciado,
    veiculoVendido: opts.partial ? null : s.veiculoVendido,
    responsavel: s.responsavel,
    loja: s.loja,
    financiar: s.financiar,
    troca: s.troca,
    syncedAt: new Date().toISOString(),
  })
  const base = compact({
    name: s.nome,
    phone: s.telefone,
    email: s.email,
    status,
    assignedToUserId: owner?.id,
    unitId: owner?.unitId,
  })

  let leadId: string
  let created = false
  if (existing) {
    const meta = asObj(existing.metadata)
    await prisma.marketingLead.update({
      where: { id: existing.id },
      data: { ...base, metadata: { ...meta, ...unidas, tentativasSemResposta: meta.tentativasSemResposta ?? 0 } as Prisma.InputJsonValue },
    })
    leadId = existing.id
  } else {
    const lead = await prisma.marketingLead.create({
      data: {
        tenantId,
        source: UNIDAS_SOURCE,
        name: s.nome,
        ...base,
        status: status ?? 'ASSIGNED',
        createdById: owner?.id ?? null,
        notes: `Lead do CRM da Unidas Seminovos nº ${s.unidasId}${s.midia ? ` (mídia: ${s.midia})` : ''}.`,
        metadata: { ...unidas, tentativasSemResposta: 0 } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    leadId = lead.id
    created = true
  }
  const leadNumber = await assignLeadNumber(leadId, tenantId)
  return { leadId, leadNumber, created, assigned: !!owner }
}

/** Importação em lote (lista "Gerenciar Leads"). Um erro numa linha não para as outras. */
export async function upsertUnidasLeadsBulk(tenantId: string, leads: UnidasLeadSnapshot[], sellerEmail?: string | null) {
  const owner = await resolveOwnerUserId(tenantId, sellerEmail)
  let created = 0, updated = 0
  const failed: string[] = []
  for (const l of leads) {
    try {
      const r = await upsertUnidasLead(tenantId, l, sellerEmail, { partial: true, owner })
      if (r.created) created++
      else updated++
    } catch (e) {
      console.error('[unidas/bulk]', l.unidasId, e)
      failed.push(l.unidasId)
    }
  }
  return { created, updated, failed, assignedTo: owner?.name ?? null }
}

export async function leadState(tenantId: string, leadId: string) {
  const [lead, tasks, interactions] = await Promise.all([
    prisma.marketingLead.findUnique({ where: { id: leadId }, select: { id: true, leadNumber: true, status: true, lastContactAt: true, metadata: true } }),
    prisma.marketingLeadTask.findMany({ where: { tenantId, leadId, status: 'PENDING' }, orderBy: { dueAt: 'asc' }, take: 5, select: { id: true, title: true, type: true, dueAt: true, notes: true } }),
    prisma.crmLeadInteraction.findMany({ where: { tenantId, leadId }, orderBy: { occurredAt: 'desc' }, take: 5, select: { type: true, result: true, summary: true, occurredAt: true } }),
  ])
  const meta = asObj(lead?.metadata)
  return {
    leadId,
    leadNumber: lead?.leadNumber ?? null,
    status: lead?.status ?? null,
    lastContactAt: lead?.lastContactAt ?? null,
    tentativasSemResposta: Number(meta.tentativasSemResposta ?? 0) || 0,
    tasks,
    interactions,
  }
}

export interface ContactInput {
  unidasId: string
  result: ContactResult
  templateId?: string | null
  message?: string | null
  observacao?: string | null
  visitaEm?: Date | null
  vendedor?: string | null
}

/**
 * Registra um contato: interação no histórico, fecha tarefas pendentes do lead,
 * cria a próxima tarefa da cadência e devolve o texto para o CRM da Unidas.
 */
export async function recordUnidasContact(tenantId: string, i: ContactInput, now = new Date()) {
  const lead = await findUnidasLead(tenantId, i.unidasId)
  if (!lead) return null
  const meta = asObj(lead.metadata)
  const semResposta = i.result === 'WHATSAPP_ENVIADO' || i.result === 'LIGACAO_SEM_RESPOSTA'
  const tentativas = Number(meta.tentativasSemResposta ?? 0) || 0
  const next: NextStep | null = nextStep(i.result, semResposta ? tentativas : 0, now, i.visitaEm ?? null)
  const templates = await getTemplates(tenantId)
  const tpl = i.templateId ? templates.find((t) => t.id === i.templateId) ?? null : null
  const snapshot = {
    veiculo: typeof meta.veiculo === 'string' ? meta.veiculo : null,
    valorAnunciado: typeof meta.valorAnunciado === 'number' ? meta.valorAnunciado : null,
    veiculoVendido: meta.veiculoVendido === true,
  }
  const record = buildCrmRecord({ now, result: i.result, templateTitle: tpl?.title ?? null, snapshot, observacao: i.observacao, next })

  const status = i.result === 'SEM_INTERESSE' ? 'LOST'
    : !next && semResposta ? 'RECYCLED'
    : i.result === 'VISITA_AGENDADA' || i.result === 'PROPOSTA_ENVIADA' ? 'QUALIFIED'
    : undefined

  await prisma.$transaction(async (tx) => {
    await tx.crmLeadInteraction.create({ data: {
      tenantId, leadId: lead.id,
      type: i.result === 'LIGACAO_SEM_RESPOSTA' ? 'NO_CONTACT' : i.result === 'VISITA_AGENDADA' ? 'VISIT' : i.result === 'PROPOSTA_ENVIADA' ? 'PROPOSAL' : 'WHATSAPP',
      channel: i.result === 'LIGACAO_SEM_RESPOSTA' ? 'CALL' : 'WHATSAPP',
      result: i.result,
      summary: [record, i.message ? `Mensagem enviada:\n${i.message.slice(0, 2000)}` : null].filter(Boolean).join('\n\n'),
      nextAction: next?.title ?? null,
      nextActionAt: next?.dueAt ?? null,
      nextActionUserId: lead.assignedToUserId,
      discussedVehicle: snapshot.veiculo,
      authorId: lead.assignedToUserId ?? UNIDAS_AUTHOR_ID,
      authorName: i.vendedor?.slice(0, 120) || 'Extensão Unidas',
      occurredAt: now,
    } })
    await tx.marketingLeadTask.updateMany({
      where: { tenantId, leadId: lead.id, status: 'PENDING' },
      data: { status: 'DONE', completedAt: now },
    })
    if (next) {
      await tx.marketingLeadTask.create({ data: {
        tenantId, leadId: lead.id, assignedToUserId: lead.assignedToUserId,
        type: next.type, title: next.title, dueAt: next.dueAt,
        notes: next.templateId ? `Modelo sugerido: ${next.templateId}` : null,
        createdById: lead.assignedToUserId,
      } })
    }
    await tx.marketingLead.update({
      where: { id: lead.id },
      data: {
        lastContactAt: now,
        ...(status ? { status } : {}),
        ...(i.result === 'SEM_INTERESSE' ? { lostReason: 'Sem interesse (CRM Unidas)' } : {}),
        metadata: { ...meta, tentativasSemResposta: semResposta ? tentativas + 1 : 0, ultimoResultado: i.result } as Prisma.InputJsonValue,
      },
    })
  })
  if (i.result !== 'LIGACAO_SEM_RESPOSTA') await closeOpenLeadSlas(prisma, lead.id).catch(() => {})

  return { record, next, resultLabel: CONTACT_RESULTS[i.result] }
}

/** Agenda do vendedor: tarefas pendentes dos leads da Unidas, atrasadas primeiro. */
export async function unidasAgenda(tenantId: string, now = new Date()) {
  const tasks = await prisma.marketingLeadTask.findMany({
    where: { tenantId, status: 'PENDING', lead: { source: UNIDAS_SOURCE, deletedAt: null } },
    orderBy: { dueAt: 'asc' },
    take: 100,
    select: { id: true, title: true, type: true, dueAt: true, lead: { select: { name: true, leadNumber: true, metadata: true } } },
  })
  const fimDoDia = new Date(now.getTime() + 24 * 3600_000)
  return tasks.map((t) => {
    const meta = asObj(t.lead?.metadata)
    const due = t.dueAt ?? now
    return {
      id: t.id,
      title: t.title,
      type: t.type,
      dueAt: due,
      atrasado: due.getTime() < now.getTime(),
      hoje: due.getTime() <= fimDoDia.getTime(),
      cliente: t.lead?.name ?? '',
      unidasId: typeof meta.unidasLeadId === 'string' ? meta.unidasLeadId : null,
      url: typeof meta.url === 'string' ? meta.url : null,
      veiculo: typeof meta.veiculo === 'string' ? meta.veiculo : null,
    }
  })
}

export function renderForLead(tpl: MessageTemplate, s: Pick<UnidasLeadSnapshot, 'nome' | 'veiculo' | 'valorAnunciado'>, extra: { vendedor?: string | null; loja?: string | null; visita?: string | null }, now = new Date()) {
  return renderTemplate(tpl.body, { nome: s.nome, veiculo: s.veiculo, valor: s.valorAnunciado, now, ...extra })
}
