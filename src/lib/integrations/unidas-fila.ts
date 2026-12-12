// =============================================================================
// AutoDrive → Ficha Única: fila de ações por lead (metadata.unidasFila).
// Só leads de origem UNIDAS. A extensão lê a fila, executa na Ficha Única e
// devolve o resultado. Depois de 5 falhas a ação sai da fila e o vendedor é
// avisado (sino/app/push) para fazer à mão.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import {
  type UnidasAcao, acaoDeEncerramento, acaoDeInteracao, acaoDeTarefa, acaoDeVisita, aplicarResultado, contatoDoTipo, parseFila,
} from '@/lib/integrations/unidas-fila-core'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

async function leadUnidas(tenantId: string, leadId: string) {
  const l = await prisma.marketingLead.findFirst({ where: { id: leadId, tenantId, deletedAt: null }, select: { id: true, name: true, source: true, metadata: true, assignedToUserId: true } })
  const meta = obj(l?.metadata)
  // lead da Unidas, ou lead do AutoDrive esperando entrar na Ficha Única (a fila
  // acumula e roda assim que o código da Unidas voltar)
  const daUnidas = l?.source === 'UNIDAS' && typeof meta.unidasLeadId === 'string' && !!meta.unidasLeadId
  return l && (daUnidas || meta.unidasTemCriar === true) ? { ...l, meta } : null
}

async function empurrar(tenantId: string, leadId: string, acao: UnidasAcao | null) {
  if (!acao) return
  const l = await leadUnidas(tenantId, leadId)
  if (!l) return
  const fila = [...parseFila(l.meta.unidasFila), acao]
  await prisma.marketingLead.update({ where: { id: l.id }, data: { metadata: { ...l.meta, unidasFila: fila, unidasTemFila: true } as unknown as Prisma.InputJsonValue } })
}

/** Ganchos chamados pelas rotas do CRM — nunca derrubam a operação do usuário. */
export async function enfileirarInteracao(tenantId: string, leadId: string, i: { type: string; summary?: string | null; nextAction?: string | null; nextActionAt?: Date | null }) {
  try { await empurrar(tenantId, leadId, acaoDeInteracao(i, new Date())) } catch (e) { console.error('[unidas-fila] interação', e) }
}

export async function enfileirarTarefa(tenantId: string, leadId: string, t: { type?: string | null; title: string; notes?: string | null; dueAt?: Date | null }) {
  try {
    const now = new Date()
    const ultima = await prisma.crmLeadInteraction.findFirst({
      where: { tenantId, leadId, occurredAt: { gte: new Date(now.getTime() - 12 * 3600_000) } }, orderBy: { occurredAt: 'desc' }, select: { type: true },
    })
    await empurrar(tenantId, leadId, acaoDeTarefa(t, contatoDoTipo(ultima?.type), now))
  } catch (e) { console.error('[unidas-fila] tarefa', e) }
}

export async function enfileirarVisita(tenantId: string, leadId: string, v: { scheduledAt: Date; objective?: string | null; notes?: string | null; vehicleRef?: string | null }) {
  try { await empurrar(tenantId, leadId, acaoDeVisita(v, new Date())) } catch (e) { console.error('[unidas-fila] visita', e) }
}

/** Informação nova num lead que já está na Ficha Única (ex.: cadastrado de novo no AutoDrive). */
export async function enfileirarComentario(tenantId: string, leadId: string, texto: string) {
  const t = texto.replace(/\s+/g, ' ').trim().slice(0, 480)
  if (!t) return
  try {
    const now = new Date()
    await empurrar(tenantId, leadId, { id: `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 7)}`, criadoEm: now.toISOString(), origem: 'INTERACAO', contato: null, agendar: null, comentario: t, tentativas: 0, ultimoErro: null })
  } catch (e) { console.error('[unidas-fila] comentário', e) }
}

/** Lead perdido/desqualificado/reciclado no AutoDrive → finaliza na Ficha Única. */
export async function enfileirarEncerramento(tenantId: string, leadId: string, e: { outcome: string; reason?: string | null; note?: string | null }) {
  try {
    // carro e tentativas entram no resumo que vai para a Ficha Única
    const l = await leadUnidas(tenantId, leadId)
    const veiculo = typeof l?.meta.veiculo === 'string' ? l.meta.veiculo : null
    const tentativas = Number(l?.meta.tentativasSemResposta ?? 0) || 0
    await empurrar(tenantId, leadId, acaoDeEncerramento({ ...e, veiculo, tentativas }, new Date()))
  } catch (err) { console.error('[unidas-fila] encerramento', err) }
}

/** Para a extensão: todas as ações pendentes do tenant, mais antigas primeiro. */
export async function listarFila(tenantId: string) {
  const leads = await prisma.marketingLead.findMany({
    where: { tenantId, source: 'UNIDAS', deletedAt: null, metadata: { path: ['unidasTemFila'], equals: true } as never },
    select: { id: true, name: true, metadata: true }, take: 100,
  })
  const itens = leads.flatMap((l) => {
    const meta = obj(l.metadata)
    return parseFila(meta.unidasFila).map((acao) => ({ unidasId: String(meta.unidasLeadId ?? ''), leadId: l.id, cliente: l.name, acao }))
  }).filter((x) => x.unidasId)
  return itens.sort((a, b) => a.acao.criadoEm.localeCompare(b.acao.criadoEm))
}

export async function registrarResultado(tenantId: string, leadId: string, acaoId: string, ok: boolean, erro: string | null) {
  const l = await leadUnidas(tenantId, leadId)
  if (!l) return null
  const r = aplicarResultado(parseFila(l.meta.unidasFila), acaoId, ok, erro)
  await prisma.marketingLead.update({ where: { id: l.id }, data: { metadata: { ...l.meta, unidasFila: r.fila, unidasTemFila: r.fila.length > 0 } as unknown as Prisma.InputJsonValue } })
  if (r.desistiu && l.assignedToUserId) {
    await notify({
      userId: l.assignedToUserId, tenantId, type: 'ERRO_INTEGRACAO',
      title: 'Não consegui atualizar a Ficha Única',
      message: `Lead ${l.name} (Unidas ${String(l.meta.unidasLeadId)}): ${r.desistiu.ultimoErro ?? 'falha ao salvar'}. Faça essa atualização à mão na Ficha Única.`,
      actionUrl: `/crm/leads/${l.id}`, metadata: { origem: 'unidas_fila', acaoId }, channels: ['APP_WEB', 'APP_MOBILE', 'PUSH'],
    }).catch(() => {})
  }
  return { restantes: r.fila.length, desistiu: !!r.desistiu }
}
