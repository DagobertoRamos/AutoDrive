// =============================================================================
// "Colocar leads em dia" — parte que fala com o banco.
// Lista de acompanhamento = leads UNIDAS com metadata.unidasEmDia.status
// PENDENTE. Ver as regras em unidas-em-dia-core.ts.
// =============================================================================

import { leadUpdated } from '@/lib/crm/lead-touch'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { formatBrl, type UnidasLeadSnapshot } from '@/lib/integrations/unidas-crm-core'
import { UNIDAS_SOURCE, etapaDoLead, findUnidasLead, getTemplates, mensagensEnviadas, upsertUnidasLead } from '@/lib/integrations/unidas-crm'
import { marcarEmDia, parseEmDia, resolverEmDia } from '@/lib/integrations/unidas-em-dia-core'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const txt = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export interface ItemEmDia { unidasId: string; nome?: string | null; telefone?: string | null; etapa?: string | null; midia?: string | null }

/** A extensão tirou estes leads do atraso na Ficha Única: entram no acompanhamento. */
export async function registrarEmDia(tenantId: string, itens: ItemEmDia[], agendadoPara: unknown, sellerEmail?: string | null, now = new Date()) {
  let marcados = 0
  for (const it of itens.slice(0, 300)) {
    const unidasId = String(it?.unidasId ?? '').replace(/\D/g, '')
    if (!unidasId) continue
    let lead = await findUnidasLead(tenantId, unidasId)
    if (!lead && txt(it.nome)) {
      const s: UnidasLeadSnapshot = {
        unidasId, nome: txt(it.nome)!, telefone: txt(it.telefone, 40), email: null, midia: txt(it.midia, 80), veiculo: null, valorAnunciado: null,
        veiculoVendido: false, etapa: txt(it.etapa, 80), responsavel: null, loja: null, financiar: null, troca: null,
        url: `https://vendaseminovos.unidas.com.br/crm/lead/${unidasId}`,
      }
      await upsertUnidasLead(tenantId, s, sellerEmail, { partial: true }).catch((e) => console.error('[unidas/em-dia] criar lead', e))
      lead = await findUnidasLead(tenantId, unidasId)
    }
    if (!lead) continue
    const meta = obj(lead.metadata)
    await prisma.marketingLead.update({ where: { id: lead.id }, data: { metadata: {
      ...meta,
      unidasEmDia: marcarEmDia(meta.unidasEmDia, agendadoPara, now),
      precisaFicha: true, // relê a ficha: o 👎 e o agendamento novo entram no histórico
    } as unknown as Prisma.InputJsonValue } })
    marcados++
  }
  return { marcados }
}

/** Lista de acompanhamento (mais antigos primeiro). */
export async function listarEmDia(tenantId: string, podeVer?: (l: { assignedToUserId: string | null; unitId: string | null }) => boolean) {
  const todos = await prisma.marketingLead.findMany({
    where: { tenantId, source: UNIDAS_SOURCE, deletedAt: null, metadata: { path: ['unidasEmDia', 'status'], equals: 'PENDENTE' } as never },
    select: { id: true, leadNumber: true, name: true, phone: true, metadata: true, assignedToUserId: true, unitId: true },
    take: 300,
  })
  const leads = podeVer ? todos.filter(podeVer) : todos
  const [enviadas, templates] = await Promise.all([mensagensEnviadas(tenantId, leads), getTemplates(tenantId)])
  return leads.map((l) => {
    const meta = obj(l.metadata)
    const mensagem = etapaDoLead(meta, enviadas.get(l.id) ?? [])
    const e = parseEmDia(meta.unidasEmDia)!
    return {
      leadId: l.id,
      leadNumber: l.leadNumber,
      cliente: l.name ?? '',
      telefone: l.phone ?? null,
      unidasId: typeof meta.unidasLeadId === 'string' ? meta.unidasLeadId : null,
      url: typeof meta.url === 'string' ? meta.url : null,
      etapa: typeof meta.etapa === 'string' ? meta.etapa : null,
      veiculo: typeof meta.veiculo === 'string' ? meta.veiculo : null,
      desde: e.desde,
      agendadoPara: e.agendadoPara,
      vezes: e.vezes,
      valorAnunciado: typeof meta.valorAnunciado === 'number' ? `R$ ${formatBrl(meta.valorAnunciado)}` : null,
      // mensagem da vez (a etapa não muda por ter sido colocado em dia)
      mensagem: { ...mensagem, corpo: templates.find((t) => t.id === mensagem.templateId)?.body ?? null },
    }
  }).filter((x) => x.desde).sort((a, b) => a.desde.localeCompare(b.desde))
}

/**
 * Vendedor fez o contato: sai do acompanhamento (extensão e AutoDrive) e fica
 * uma nota no histórico do lead. Não mexe na Ficha Única.
 */
export async function concluirEmDia(tenantId: string, ref: { leadId?: string | null; unidasId?: string | null }, autor: { id: string; name: string | null }, observacao?: string | null, now = new Date()) {
  const lead = ref.leadId
    ? await prisma.marketingLead.findFirst({ where: { id: ref.leadId, tenantId, source: UNIDAS_SOURCE, deletedAt: null }, select: { id: true, metadata: true } })
    : ref.unidasId ? await findUnidasLead(tenantId, String(ref.unidasId).replace(/\D/g, '')) : null
  if (!lead) return { ok: false as const, erro: 'Lead não encontrado.' }
  const meta = obj(lead.metadata)
  const novo = resolverEmDia(meta.unidasEmDia, autor.name, observacao ?? null, now)
  if (!novo) return { ok: true as const, jaEstava: true }
  await prisma.marketingLead.update({ where: { id: lead.id }, data: { metadata: { ...meta, unidasEmDia: novo } as unknown as Prisma.InputJsonValue } })
  await prisma.crmLeadInteraction.create({ data: {
    tenantId, leadId: lead.id, type: 'NOTE', channel: 'UNIDAS', result: 'CONTACT_MADE',
    summary: `Contato feito com o cliente: saiu do acompanhamento de leads tirados do atraso.${novo.observacao ? ` ${novo.observacao}` : ''}`,
    authorId: autor.id, authorName: autor.name ?? 'Vendedor', occurredAt: now,
  } }).catch((e) => console.error('[unidas/em-dia] nota', e))
  await leadUpdated({ tenantId, leadId: lead.id, userId: autor.id, now })
  return { ok: true as const, jaEstava: false }
}
