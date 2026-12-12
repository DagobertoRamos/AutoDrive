// =============================================================================
// Lead criado no AutoDrive → Ficha Única (parte que fala com o banco).
// Pedido em metadata.unidasCriar (+ unidasTemCriar p/ listar rápido). A extensão
// lê os pedidos, cria (ou acha pelo celular) o lead na Unidas e devolve o código;
// aí o lead vira UNIDAS (metadata.unidasLeadId) e a fila de sempre assume.
// Só vale para leads criados pelo vendedor dono da extensão (e-mail salvo no
// popup = t:<tenant>:unidas_seller_email): é a conta dele que está logada lá.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import {
  type DadosCriacaoUnidas, aplicarResultadoCriacao, comentarioLeadExistente, montarDadosCriacao, parsePedidoCriacao,
} from '@/lib/integrations/unidas-criar-core'

const SELLER_KEY = (tenantId: string) => `t:${tenantId}:unidas_seller_email`
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const json = (v: unknown) => v as Prisma.InputJsonValue

async function emailDoVendedorUnidas(tenantId: string): Promise<string | null> {
  const row = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  return row?.value?.trim().toLowerCase() || null
}

/** Monta os dados do formulário da Unidas a partir do lead do AutoDrive. */
async function dadosDoLead(tenantId: string, leadId: string): Promise<DadosCriacaoUnidas | null> {
  const l = await prisma.marketingLead.findFirst({
    where: { id: leadId, tenantId, deletedAt: null },
    select: { name: true, phone: true, email: true, source: true, notes: true, metadata: true, customerId: true, vehicleId: true },
  })
  if (!l) return null
  const meta = obj(l.metadata)
  const [cliente, veiculos] = await Promise.all([
    l.customerId ? prisma.customer.findFirst({ where: { id: l.customerId, tenantId }, select: { cpf: true, city: true, state: true } }).catch(() => null) : null,
    prisma.crmLeadVehicle.findMany({ where: { tenantId, leadId }, select: { brand: true, model: true, year: true, plate: true, role: true }, take: 6 }).catch(() => []),
  ])
  const nomeCarro = (v: { brand: string | null; model: string | null; year: number | null }) => [v.brand, v.model, v.year].filter(Boolean).join(' ')
  const interesse = veiculos.find((v) => v.role !== 'TROCA')
  const troca = veiculos.find((v) => v.role === 'TROCA')
  const tradeMeta = obj(meta.tradeIn)
  const leadType = String(meta.leadType ?? '')
  return montarDadosCriacao({
    name: l.name, phone: l.phone, email: l.email, source: l.source,
    cpf: (typeof meta.cpf === 'string' ? meta.cpf : null) ?? cliente?.cpf ?? null,
    notes: l.notes,
    veiculo: interesse ? nomeCarro(interesse) : null,
    troca: troca ? [nomeCarro(troca), troca.plate && `placa ${troca.plate}`].filter(Boolean).join(' · ') : (tradeMeta.model ? nomeCarro({ brand: (tradeMeta.brand as string) ?? null, model: tradeMeta.model as string, year: (tradeMeta.year as number) ?? null }) : null),
    financiar: leadType === 'financiamento',
    uf: cliente?.state ?? null, municipio: cliente?.city ?? null,
  })
}

/**
 * Chamado na criação do lead no AutoDrive. Lead que ainda não é da Unidas, do
 * vendedor da extensão e com celular → pede para criar/vincular na Ficha Única.
 * Nunca derruba a criação.
 */
export async function pedirCriacaoNaFicha(tenantId: string, leadId: string, autor: { email?: string | null }) {
  try {
    const sellerEmail = await emailDoVendedorUnidas(tenantId)
    if (!sellerEmail || (autor.email ?? '').trim().toLowerCase() !== sellerEmail) return
    const l = await prisma.marketingLead.findFirst({ where: { id: leadId, tenantId, deletedAt: null }, select: { id: true, source: true, metadata: true } })
    if (!l) return
    const meta = obj(l.metadata)
    if (typeof meta.unidasLeadId === 'string' && meta.unidasLeadId) return // já está na Ficha Única
    const dados = await dadosDoLead(tenantId, leadId)
    if (!dados) return // sem celular válido: a Unidas procura pelo celular
    await prisma.marketingLead.update({
      where: { id: l.id },
      data: { metadata: json({ ...meta, unidasCriar: { pedidoEm: new Date().toISOString(), tentativas: 0, ultimoErro: null, dados }, unidasTemCriar: true }) },
    })
  } catch (e) { console.error('[unidas-criar] pedido', e) }
}

/** Para a extensão: leads esperando para entrar na Ficha Única, mais antigos primeiro. */
export async function listarCriacoes(tenantId: string) {
  const leads = await prisma.marketingLead.findMany({
    where: { tenantId, deletedAt: null, metadata: { path: ['unidasTemCriar'], equals: true } as never },
    select: { id: true, name: true, metadata: true }, take: 50,
  })
  return leads
    .map((l) => ({ leadId: l.id, cliente: l.name, pedido: parsePedidoCriacao(obj(l.metadata).unidasCriar) }))
    .filter((x): x is { leadId: string; cliente: string | null; pedido: NonNullable<typeof x.pedido> } => !!x.pedido)
    .sort((a, b) => a.pedido.pedidoEm.localeCompare(b.pedido.pedidoEm))
    .map((x) => ({ leadId: x.leadId, cliente: x.cliente, dados: x.pedido.dados, tentativas: x.pedido.tentativas }))
}

/**
 * Resultado da extensão. ok + unidasId → o lead vira UNIDAS com esse código; se
 * já existia lá, as informações novas entram como comentário (pela fila).
 */
export async function registrarCriacao(tenantId: string, leadId: string, r: { ok: boolean; unidasId?: string | null; existia?: boolean; erro?: string | null }) {
  const l = await prisma.marketingLead.findFirst({
    where: { id: leadId, tenantId, deletedAt: null },
    select: { id: true, name: true, source: true, metadata: true, assignedToUserId: true, createdById: true },
  })
  if (!l) return null
  const meta = obj(l.metadata)
  const pedido = parsePedidoCriacao(meta.unidasCriar)
  const unidasId = String(r.unidasId ?? '').replace(/\D/g, '')
  const { unidasCriar: _p, unidasTemCriar: _t, ...resto } = meta

  if (r.ok && unidasId) {
    // outro lead UNIDAS com o mesmo código (ex.: perdido antes): o vínculo passa para este
    const antigos = await prisma.marketingLead.findMany({
      where: { tenantId, source: 'UNIDAS', id: { not: l.id }, metadata: { path: ['unidasLeadId'], equals: unidasId } as never },
      select: { id: true, metadata: true },
    })
    for (const a of antigos) {
      const m = obj(a.metadata)
      await prisma.marketingLead.update({ where: { id: a.id }, data: { metadata: json({ ...m, unidasLeadId: null, unidasLeadIdAntigo: unidasId, unidasVinculoMovidoPara: l.id }) } }).catch(() => {})
    }
    const fila = Array.isArray(resto.unidasFila) ? resto.unidasFila : []
    // tentativa anterior clicou em Salvar e não achou o código: o lead "que já existe" é o que nós criamos
    const existia = !!r.existia && !/cliquei em Salvar/i.test(pedido?.ultimoErro ?? '')
    const comentario = existia && pedido ? comentarioLeadExistente(pedido.dados) : null
    const novaFila = comentario
      ? [{ id: `${Date.now().toString(36)}c`, criadoEm: new Date().toISOString(), origem: 'INTERACAO', contato: null, agendar: null, comentario, tentativas: 0, ultimoErro: null }, ...fila]
      : fila
    await prisma.marketingLead.update({
      where: { id: l.id },
      data: {
        source: 'UNIDAS',
        metadata: json({
          ...resto,
          unidasLeadId: unidasId,
          origemAntesDaUnidas: l.source ?? null,
          unidasCriadoPeloAutoDrive: { em: new Date().toISOString(), existia },
          unidasFila: novaFila, unidasTemFila: novaFila.length > 0,
        }),
      },
    })
    await prisma.crmLeadInteraction.create({
      data: {
        tenantId, leadId: l.id, type: 'NOTE', occurredAt: new Date(),
        authorId: l.createdById ?? l.assignedToUserId ?? 'system', authorName: 'Ficha Única',
        summary: existia
          ? `O cliente já tinha lead na Ficha Única (código ${unidasId}). Vinculei e acrescentei as informações lá como comentário.`
          : `Lead criado na Ficha Única (código ${unidasId}).`,
      },
    }).catch(() => {})
    return { vinculado: true, unidasId }
  }

  if (!pedido) return { vinculado: false }
  const res = aplicarResultadoCriacao(pedido, false, r.erro ?? (r.ok ? 'a Unidas não devolveu o código do lead' : null))
  await prisma.marketingLead.update({
    where: { id: l.id },
    data: { metadata: json(res.pedido ? { ...resto, unidasCriar: res.pedido, unidasTemCriar: true } : { ...resto, unidasCriarFalhou: { em: new Date().toISOString(), erro: r.erro ?? null } }) },
  })
  const dono = l.assignedToUserId ?? l.createdById
  if (res.desistiu && dono) {
    await notify({
      userId: dono, tenantId, type: 'ERRO_INTEGRACAO',
      title: 'Não consegui criar o lead na Ficha Única',
      message: `Lead ${l.name ?? ''}: ${r.erro ?? 'falha ao salvar'}. Cadastre à mão em Adicionar Leads na Ficha Única.`,
      actionUrl: `/crm/leads/${l.id}`, metadata: { origem: 'unidas_criar' }, channels: ['APP_WEB', 'APP_MOBILE', 'PUSH'],
    }).catch(() => {})
  }
  return { vinculado: false, desistiu: res.desistiu }
}
