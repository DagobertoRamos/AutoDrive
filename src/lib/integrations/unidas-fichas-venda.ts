// =============================================================================
// Fichas de Venda da Ficha Única (Unidas) → negociações no AutoDrive.
//
// - Cada ficha vira UMA negociação (Deal) com source 'UNIDAS' e externalId
//   'UNIDAS:<código>', no vendedor dono (o do token / Seller do e-mail salvo
//   pela extensão; senão, pelo nome que aparece na ficha).
// - Guarda tudo o que serve para comissão depois: valor, chamada, cupom,
//   serviços (despachante, garantia estendida, cotação de seguro, prestamista),
//   formas de pagamento (banco e taxa de retorno do financiamento), troca, NFs,
//   etapas. O retrato completo fica em sourceSectionHashes.unidas.
// - Gera SÓ a comissão principal do vendedor (regra VENDA do cargo, ex.: 0,8%
//   do valor do carro) e NÃO gera lançamentos financeiros: o dinheiro é da
//   Unidas (deal-finance-sync pula UNIDAS).
// - Liga a ficha ao lead UNIDAS do mesmo cliente (celular, e-mail ou nome).
// =============================================================================

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recalculateNegotiationCommissions } from '@/lib/commission-generator'
import { danfesAnexadas } from './unidas-danfe'
import { notasSemDanfe } from './unidas-danfe-core'
import { isCommissionEligibleStatus } from '@/lib/commission/status'
import {
  type FichaVenda, type FichaVendaIn, type NotaFicha, UNIDAS_DEAL_SOURCE,
  assinatura, dataDaVenda, dealExternalId, faturamentoDaFicha, dealNumberOf, mesmoVendedor, nomeChave, notasDaFicha, pagamentosDaFicha, parseFichaVenda,
  resumoValores, servicosDaFicha, situacaoFinal, statusDaFicha, statusDaSituacao, telChave,
} from './unidas-fichas-venda-core'

// sem usuário ligado ao vendedor: o lançamento sai, só a linha de auditoria falha (é tolerada)
const UNIDAS_TRIGGER = 'unidas-ficha-venda'
const SELLER_KEY = (tenantId: string) => `t:${tenantId}:unidas_seller_email`
const MARCA = '[Ficha Única]'
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const dia = (iso: string | null | undefined) => (iso ? new Date(`${iso}T12:00:00-03:00`) : null)

export interface FichaConhecida { codigo: string; situacao: string | null; final: boolean; dealId: string | null; leadId: string | null; lidaEm: string | null; ignorada?: boolean; danfes?: string[]; faltaDanfe?: boolean }

// Fichas de OUTROS vendedores da mesma unidade (a lista "Minhas Fichas" mostra a
// unidade toda): não viram negociação; guardamos código → situação para a
// extensão não abrir de novo enquanto a situação não mudar.
const IGNORADAS_KEY = (tenantId: string) => `t:${tenantId}:unidas_fv_ignoradas`
async function lerIgnoradas(tenantId: string): Promise<Record<string, string>> {
  const row = await prisma.systemSetting.findFirst({ where: { key: IGNORADAS_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  try { return row?.value ? asObj(JSON.parse(row.value)) as Record<string, string> : {} } catch { return {} }
}
async function marcarIgnorada(tenantId: string, codigo: string, situacao: string | null) {
  const atual = await lerIgnoradas(tenantId)
  if (atual[codigo] === (situacao ?? '')) return
  atual[codigo] = situacao ?? ''
  const value = JSON.stringify(atual)
  await prisma.systemSetting.upsert({ where: { key: IGNORADAS_KEY(tenantId) }, update: { value }, create: { key: IGNORADAS_KEY(tenantId), value, tenantId } })
}

/** Fichas já importadas no tenant (a extensão decide o que precisa reler). */
export async function fichasConhecidas(tenantId: string): Promise<FichaConhecida[]> {
  const deals = await prisma.deal.findMany({
    where: { tenantId, source: UNIDAS_DEAL_SOURCE, externalId: { startsWith: 'UNIDAS:' } },
    select: { id: true, externalId: true, sourceSectionHashes: true },
  })
  const anexadas = await danfesAnexadas(deals.map((d) => d.id)).catch(() => new Map<string, string[]>())
  return deals.map((d): FichaConhecida => {
    const u = asObj(asObj(d.sourceSectionHashes).unidas)
    const situacao = typeof u.situacao === 'string' ? u.situacao : null
    const danfes = anexadas.get(d.id) ?? []
    const notas = (asObj(u.ficha).notas ?? null) as NotaFicha[] | null
    return {
      // ficha gravada sem o nome do cliente: sem a situação, a extensão a relê mesmo fechada
      codigo: String(d.externalId).slice('UNIDAS:'.length), situacao: asObj(asObj(u.ficha).cliente).nome ? situacao : null, final: situacaoFinal(situacao), dealId: d.id,
      leadId: typeof u.leadId === 'string' ? u.leadId : null, lidaEm: typeof u.lidaEm === 'string' ? u.lidaEm : null,
      // a extensão relê a ficha (mesmo fechada) até baixar o PDF de toda nota autorizada
      danfes, faltaDanfe: Array.isArray(notas) && notasSemDanfe(notas, danfes).length > 0,
    }
  }).concat(Object.entries(await lerIgnoradas(tenantId))
    .filter(([codigo]) => !deals.some((d) => d.externalId === dealExternalId(codigo)))
    .map(([codigo, situacao]) => ({ codigo, situacao: situacao || null, final: situacaoFinal(situacao), dealId: null, leadId: null, lidaEm: null, ignorada: true })))
}

/**
 * Apaga a negociação de uma ficha que não é do vendedor: desfaz o vínculo com o
 * lead (volta ao status de antes), apaga as notas que a ficha pôs no lead e o
 * cliente criado só por ela (se nada mais o usa).
 */
async function apagarNegociacaoDaFicha(tenantId: string, deal: { id: string; customerId: string | null; sourceSectionHashes: unknown }, codigo: string) {
  const u = asObj(asObj(deal.sourceSectionHashes).unidas)
  const cliente = deal.customerId ? await prisma.customer.findUnique({ where: { id: deal.customerId }, select: { notes: true } }).catch(() => null) : null
  const clienteDaFicha = !!cliente && (cliente.notes ?? '').startsWith(`Criado pela Ficha de Venda ${codigo} `)
  const leads = await prisma.marketingLead.findMany({
    where: { tenantId, source: 'UNIDAS', OR: [{ convertedDealId: deal.id }, ...(typeof u.leadId === 'string' ? [{ id: u.leadId }] : [])] },
    select: { id: true, status: true, convertedDealId: true, customerId: true, metadata: true, assignedToUserId: true },
  })
  for (const l of leads) {
    const meta = asObj(l.metadata)
    const fichas = asObj(meta.fichasVenda)
    delete fichas[codigo]
    const antes = asObj(meta.statusAntesFicha)
    const data: Record<string, unknown> = { metadata: { ...meta, fichasVenda: fichas, statusAntesFicha: undefined } as Prisma.InputJsonValue }
    if (l.convertedDealId === deal.id) {
      data.convertedDealId = null
      data.convertedAt = null
      data.status = typeof antes.status === 'string' ? antes.status : (l.assignedToUserId ? 'WORKING' : 'NEW')
    }
    if (deal.customerId && l.customerId === deal.customerId && (antes.customerId === null || clienteDaFicha)) data.customerId = null
    await prisma.marketingLead.update({ where: { id: l.id }, data: data as Prisma.MarketingLeadUncheckedUpdateInput })
    await prisma.crmLeadInteraction.deleteMany({ where: { tenantId, leadId: l.id, authorName: 'Ficha Única (Unidas)', summary: { contains: `Ficha de Venda ${codigo}` } } })
  }
  await apagarComissoesPrevistas(tenantId, [deal.id])
  await prisma.deal.delete({ where: { id: deal.id } })
  if (deal.customerId && clienteDaFicha) {
    const [negocios, leadsDoCliente] = await Promise.all([
      prisma.deal.count({ where: { customerId: deal.customerId } }),
      prisma.marketingLead.count({ where: { customerId: deal.customerId } }),
    ])
    if (!negocios && !leadsDoCliente) await prisma.customer.delete({ where: { id: deal.customerId } }).catch(() => null)
  }
}

/** Limpa as negociações UNIDAS cujo VENDEDOR na ficha não é o vendedor dela no AutoDrive. */
export async function limparFichasDeOutros(tenantId: string): Promise<string[]> {
  const deals = await prisma.deal.findMany({
    where: { tenantId, source: UNIDAS_DEAL_SOURCE, externalId: { startsWith: 'UNIDAS:' } },
    select: { id: true, externalId: true, customerId: true, sourceSectionHashes: true, seller: { select: { fullName: true } } },
  })
  const apagadas: string[] = []
  for (const d of deals) {
    const u = asObj(asObj(d.sourceSectionHashes).unidas)
    const f = asObj(u.ficha)
    const vendedorFicha = typeof f.vendedor === 'string' ? f.vendedor : null
    if (!vendedorFicha) continue // retrato incompleto: não arrisca apagar
    if (d.seller && mesmoVendedor(d.seller.fullName, vendedorFicha)) continue
    const codigo = String(d.externalId).slice('UNIDAS:'.length)
    try {
      await apagarNegociacaoDaFicha(tenantId, d, codigo)
      await marcarIgnorada(tenantId, codigo, typeof u.situacao === 'string' ? u.situacao : null)
      apagadas.push(codigo)
    } catch (e) {
      console.error('[unidas-fichas-venda] limpar', codigo, e)
    }
  }
  return apagadas
}

type Vendedor = { id: string; userId: string; unitId: string; fullName: string }

async function acharVendedor(tenantId: string, f: FichaVenda, sellerEmail?: string | null): Promise<Vendedor | null> {
  let email = sellerEmail?.trim().toLowerCase() || null
  if (!email) email = (await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } }).catch(() => null))?.value?.trim().toLowerCase() || null
  const sellers = await prisma.seller.findMany({
    where: { unit: { tenantId } },
    select: { id: true, userId: true, unitId: true, fullName: true, active: true, email: true, user: { select: { email: true } } },
  })
  if (email) {
    const s = sellers.find((x) => x.user?.email?.toLowerCase() === email) ?? sellers.find((x) => x.email?.toLowerCase() === email)
    if (s) return s
  }
  // pelo nome da ficha ("Dagoberto Ramos De Francisco"): igual, ou 1º+último nome
  const alvo = nomeChave(f.vendedor)
  if (!alvo) return null
  const iguais = sellers.filter((x) => nomeChave(x.fullName) === alvo)
  if (iguais.length) return iguais.find((x) => x.active) ?? iguais[0]
  const pts = alvo.split(' ')
  // "Dagoberto Ramos" (AutoDrive) ⊂ "Dagoberto Ramos De Francisco" (Unidas): mesmo 1º nome e todos os nomes contidos
  const parecidos = sellers.filter((x) => { const n = nomeChave(x.fullName).split(' '); return n[0] === pts[0] && n.length >= 2 && n.every((w) => pts.includes(w)) })
  const ativos = parecidos.filter((x) => x.active)
  return (ativos.length === 1 ? ativos[0] : parecidos.length === 1 ? parecidos[0] : null)
}

async function acharOuCriarCliente(tenantId: string, f: FichaVenda): Promise<string | null> {
  const c = f.cliente
  if (!c.nome) return null
  const doc = c.documento && c.documento.length >= 11 ? c.documento : null
  const fmt = doc && doc.length === 11 ? doc.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : null
  const phone = c.celular ?? c.telefones[0] ?? null
  let existing = doc ? await prisma.customer.findFirst({ where: { tenantId, cpf: { in: [doc, fmt].filter(Boolean) as string[] } }, select: { id: true, phone: true, email: true, address: true } }) : null
  if (!existing && !doc && phone) existing = await prisma.customer.findFirst({ where: { tenantId, phone, cpf: null }, select: { id: true, phone: true, email: true, address: true } })
  if (existing) {
    // só completa o que está vazio
    const data = Object.fromEntries(Object.entries({ phone: existing.phone ? null : phone, email: existing.email ? null : c.email, address: existing.address ? null : c.endereco }).filter(([, v]) => v))
    if (Object.keys(data).length) await prisma.customer.update({ where: { id: existing.id }, data }).catch(() => null)
    return existing.id
  }
  const cid = await prisma.customer.create({
    data: { tenantId, name: c.nome, cpf: doc, phone, email: c.email, address: c.endereco, notes: `Criado pela Ficha de Venda ${f.codigo} da Ficha Única (Unidas).` },
    select: { id: true },
  }).catch(() => null)
  return cid?.id ?? null
}

type LeadRow = { id: string; name: string | null; phone: string | null; email: string | null; status: string; convertedDealId: string | null; customerId: string | null; metadata: unknown; assignedToUserId: string | null; createdAt: Date }

/** Lead UNIDAS do cliente da ficha: celular → e-mail → nome (único). */
export function escolherLead(leads: LeadRow[], f: FichaVenda): LeadRow | null {
  const tels = new Set([f.cliente.celular, ...f.cliente.telefones].map(telChave).filter(Boolean) as string[])
  const email = f.cliente.email?.trim().toLowerCase() || null
  const nome = nomeChave(f.cliente.nome)
  const recente = (xs: LeadRow[]) => xs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
  const porTel = leads.filter((l) => { const k = telChave(l.phone); return !!k && tels.has(k) })
  if (porTel.length) {
    const mesmoNome = porTel.filter((l) => nomeChave(l.name) === nome)
    return recente(mesmoNome.length ? mesmoNome : porTel)
  }
  if (email) { const xs = leads.filter((l) => l.email?.trim().toLowerCase() === email); if (xs.length) return recente(xs) }
  if (nome && nome.split(' ').length >= 2) { const xs = leads.filter((l) => nomeChave(l.name) === nome); if (xs.length === 1) return xs[0] }
  return null
}

async function ligarLead(tenantId: string, dealId: string, f: FichaVenda, vendedor: Vendedor | null, customerId: string | null, cache: { leads?: LeadRow[] }): Promise<string | null> {
  cache.leads ??= await prisma.marketingLead.findMany({
    where: { tenantId, source: 'UNIDAS', deletedAt: null },
    select: { id: true, name: true, phone: true, email: true, status: true, convertedDealId: true, customerId: true, metadata: true, assignedToUserId: true, createdAt: true },
  }) as LeadRow[]
  const lead = escolherLead(cache.leads, f)
  if (!lead) return null
  const status = statusDaSituacao(f.situacao)
  const viva = status !== 'CANCELADA' && status !== 'DESAPROVADA'
  const meta = asObj(lead.metadata)
  const fichas = asObj(meta.fichasVenda)
  fichas[f.codigo] = { dealId, situacao: f.situacao, unidade: f.unidade, placa: f.veiculo.placa, emissao: f.emissao, atualizadoEm: new Date().toISOString() }

  // convertida aponta para a ficha viva; uma ficha cancelada não tira a de outra viva
  let aponta = lead.convertedDealId
  if (viva && aponta !== dealId) {
    const atual = aponta ? await prisma.deal.findUnique({ where: { id: aponta }, select: { status: true, source: true } }) : null
    if (!atual || ['CANCELADA', 'DESAPROVADA'].includes(atual.status)) aponta = dealId
  }
  const data: Record<string, unknown> = { metadata: { ...meta, fichasVenda: fichas } as Prisma.InputJsonValue }
  if (aponta !== lead.convertedDealId) {
    // guarda como o lead estava, para desfazer se a ficha sair do AutoDrive
    if (!lead.convertedDealId && !asObj(meta.statusAntesFicha).status) {
      (data.metadata as Record<string, unknown>).statusAntesFicha = { status: lead.status, customerId: lead.customerId }
    }
    data.convertedDealId = aponta
    data.status = 'CONVERTED'
    data.convertedAt = new Date()
  }
  if (!lead.customerId && customerId) data.customerId = customerId
  await prisma.marketingLead.update({ where: { id: lead.id }, data: data as Prisma.MarketingLeadUncheckedUpdateInput })
  lead.convertedDealId = aponta
  lead.metadata = { ...meta, fichasVenda: fichas }

  // registro na linha do tempo do lead: uma vez por ficha (e outra se cancelar)
  const marca = `Ficha de Venda ${f.codigo}`
  const ja = await prisma.crmLeadInteraction.findMany({ where: { tenantId, leadId: lead.id, summary: { contains: marca } }, select: { summary: true } })
  const authorId = lead.assignedToUserId ?? vendedor?.userId
  const precisa = !ja.length || (!viva && !ja.some((i) => /cancelad|reprovad/i.test(i.summary ?? '')))
  if (authorId && precisa) {
    await prisma.crmLeadInteraction.create({
      data: {
        tenantId, leadId: lead.id, type: 'NOTE', channel: 'UNIDAS', result: viva ? 'CONVERTED' : null,
        summary: viva
          ? `${marca} aberta na Ficha Única (${f.unidade ?? 'Unidas'}): ${f.veiculo.modelo ?? ''} ${f.veiculo.placa ?? ''}${f.valor != null ? ` por R$ ${f.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}. Situação: ${f.situacao ?? '-'}.`
          : `${marca} ${status === 'CANCELADA' ? 'cancelada' : 'reprovada'} na Ficha Única.`,
        discussedVehicle: [f.veiculo.modelo, f.veiculo.placa].filter(Boolean).join(' ') || null,
        authorId, authorName: 'Ficha Única (Unidas)', occurredAt: dia(f.emissao) ?? new Date(),
      },
    }).catch((e) => console.error('[unidas-fichas-venda] interação', e))
  }
  return lead.id
}

export interface ResultadoFicha { codigo: string; acao: 'criada' | 'atualizada' | 'igual' | 'ignorada' | 'apagada' | 'erro'; dealId?: string; leadId?: string | null; erro?: string; danfes?: number; erroDanfe?: string }

export async function gravarFichaVenda(tenantId: string, input: FichaVendaIn, sellerEmail?: string | null, cache: { leads?: LeadRow[] } = {}): Promise<ResultadoFicha> {
  const f = parseFichaVenda(input)
  if (!/^\d{3,}$/.test(f.codigo)) return { codigo: f.codigo, acao: 'erro', erro: 'Código da ficha inválido.' }
  if (!f.veiculo.placa && f.valor == null) return { codigo: f.codigo, acao: 'erro', erro: 'A ficha não carregou (sem placa e sem valor).' }
  const externalId = dealExternalId(f.codigo)
  const existente = await prisma.deal.findFirst({ where: { tenantId, source: UNIDAS_DEAL_SOURCE, externalId }, select: { id: true, status: true, sourceSectionHashes: true, customerId: true, sellerId: true, approvedAt: true } })
  const antes = asObj(asObj(existente?.sourceSectionHashes).unidas)
  // a tela veio sem o bloco do cliente: fica o que já tinha sido lido, não apaga
  const clienteAntes = asObj(asObj(antes.ficha).cliente)
  if (!f.cliente.nome && clienteAntes.nome) f.cliente = clienteAntes as unknown as FichaVenda['cliente']
  const sig = assinatura(f)
  const vendedor = await acharVendedor(tenantId, f, sellerEmail)

  // só as fichas do PRÓPRIO vendedor: a lista da unidade traz as dos colegas também
  if (!f.vendedor) return { codigo: f.codigo, acao: 'erro', erro: 'A ficha não mostrou o vendedor.' }
  if (!vendedor || !mesmoVendedor(vendedor.fullName, f.vendedor)) {
    await marcarIgnorada(tenantId, f.codigo, f.situacao)
    if (existente) {
      await apagarNegociacaoDaFicha(tenantId, existente, f.codigo)
      return { codigo: f.codigo, acao: 'apagada', erro: `ficha de ${f.vendedor}` }
    }
    return { codigo: f.codigo, acao: 'ignorada', erro: `ficha de ${f.vendedor}` }
  }

  if (existente && antes.assinatura === sig) {
    // ficha gravada com a regra antiga de data: acerta sem regravar o resto
    const venda = dataDaVenda(f)
    if (existente.approvedAt && venda && existente.approvedAt.getTime() !== venda.getTime()) {
      await prisma.deal.update({ where: { id: existente.id }, data: { approvedAt: venda } })
    }
    // faturada e ainda aberta (negociação, ficha F&I ou financeiro): finaliza
    if (faturamentoDaFicha(f).faturada && existente.status !== 'FINALIZADA') {
      try {
        const { finalizeInvoicedDealStatus } = await import('@/lib/finance/fi/invoiced')
        await finalizeInvoicedDealStatus(existente.id)
        const { afterDealChanged } = await import('@/lib/finance/fi/deal-link')
        await afterDealChanged(existente.id)
      } catch (e) { console.error('[unidas-fichas-venda] finalizar', f.codigo, e) }
    }
    // nada mudou; só tenta ligar ao lead se ainda não ligou (o lead pode ter chegado depois)
    let leadId = typeof antes.leadId === 'string' ? antes.leadId : null
    if (!leadId) {
      leadId = await ligarLead(tenantId, existente.id, f, vendedor, existente.customerId, cache)
      if (leadId) await prisma.deal.update({ where: { id: existente.id }, data: { sourceSectionHashes: { unidas: { ...antes, leadId } } as Prisma.InputJsonValue } })
    }
    return { codigo: f.codigo, acao: 'igual', dealId: existente.id, leadId }
  }

  const customerId = existente?.customerId ?? await acharOuCriarCliente(tenantId, f)
  const status = statusDaFicha(f)
  const v = resumoValores(f)
  const emissao = dia(f.emissao)
  const aprovadaEm = ['APROVADA', 'FINALIZADA'].includes(status) ? dataDaVenda(f) : null
  const ultimaEtapa = f.etapas.length ? f.etapas[f.etapas.length - 1] : null
  const quando = (s: string) => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/); return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00`) : null }

  const snapshot = {
    codigo: f.codigo, unidade: f.unidade, situacao: f.situacao, assinatura: sig, lidaEm: new Date().toISOString(),
    url: input.url ?? `https://vendaseminovos.unidas.com.br/ficha/minha-ficha-detalhamento/${f.codigo}`,
    leadId: typeof antes.leadId === 'string' ? antes.leadId : null,
    ficha: f,
  }
  const dados = {
    tenantId,
    type: 'VENDA' as const,
    status,
    source: UNIDAS_DEAL_SOURCE,
    externalId,
    dealNumber: dealNumberOf(f.codigo),
    ...(vendedor ? { sellerId: vendedor.id, unitId: vendedor.unitId } : {}),
    sellerNameFromSheet: f.vendedor,
    isSellerProvisional: !vendedor,
    customerId,
    saleDate: emissao,
    saleAmount: v.saleAmount,
    vehicleValue: v.vehicleValue,
    tradeValue: v.tradeValue,
    totalPayments: v.totalPayments,
    balance: v.balance,
    financedAmount: v.financedAmount,
    paymentBank: v.paymentBank,
    paymentType: v.paymentType,
    discountAmount: v.discountAmount,
    documentationFee: v.documentationFee,
    documentationPaidBy: v.documentationPaidBy,
    warrantyPaidBy: v.warrantyPaidBy,
    servicesAmount: servicosDaFicha(f).reduce((s, x) => s + x.value, 0) || null,
    approvedAt: aprovadaEm,
    finalizedAt: status === 'FINALIZADA' ? faturamentoDaFicha(f).em ?? dia(f.liberacaoCrv) ?? (ultimaEtapa ? quando(ultimaEtapa.em) : null) ?? new Date() : null,
    cancelledAt: status === 'CANCELADA' ? (existente?.status === 'CANCELADA' ? undefined : new Date()) : null,
    cancelledReason: status === 'CANCELADA' ? 'Cancelada na Ficha Única (Unidas).' : null,
    notes: notasDaFicha(f),
    sourceSectionHashes: { unidas: snapshot } as unknown as Prisma.InputJsonValue,
  }

  const dealId = await prisma.$transaction(async (tx) => {
    const deal = existente
      ? await tx.deal.update({ where: { id: existente.id }, data: dados, select: { id: true } })
      : await tx.deal.create({ data: { ...dados, createdAt: emissao ?? undefined }, select: { id: true } })
    const id = deal.id
    if (existente && existente.status !== status) {
      await tx.dealStatusHistory.create({ data: { dealId: id, previousStatus: existente.status, newStatus: status, reason: `Ficha Única: ${f.situacao ?? '-'}` } })
    } else if (!existente) {
      await tx.dealStatusHistory.create({ data: { dealId: id, previousStatus: null, newStatus: status, reason: `Importada da Ficha Única: ${f.situacao ?? '-'}` } })
    }

    // filhos da ficha: refeitos a cada mudança (o que o usuário lançar à mão fica)
    await tx.dealVehicle.deleteMany({ where: { dealId: id, source: UNIDAS_DEAL_SOURCE } })
    await tx.dealPayment.deleteMany({ where: { dealId: id, source: UNIDAS_DEAL_SOURCE } })
    await tx.dealService.deleteMany({ where: { dealId: id, notes: { startsWith: MARCA } } })
    await tx.dealHistoryEntry.deleteMany({ where: { dealId: id, source: UNIDAS_DEAL_SOURCE } })

    await tx.dealVehicle.create({
      data: {
        dealId: id, role: 'VENDIDO', plate: f.veiculo.placa, model: f.veiculo.modelo, year: f.veiculo.anoModelo, color: f.veiculo.cor, km: f.veiculo.km,
        agreedValue: f.valor, fipeValue: null, notes: `${MARCA} ${f.unidadeTexto ?? ''}${f.veiculo.ano ? ` · ano ${f.veiculo.ano}` : ''}${f.chamada != null ? ` · chamada R$ ${f.chamada.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}`.trim(),
        source: UNIDAS_DEAL_SOURCE, externalId: `${externalId}:v`,
      },
    })
    let n = 0
    for (const p of f.parcelas) {
      n++
      if (p.tipo !== 'TROCA') continue
      await tx.dealVehicle.create({
        data: {
          dealId: id, role: 'TROCA', plate: p.troca?.placa ?? null, model: p.troca?.modelo ?? null, agreedValue: p.valor,
          notes: `${MARCA} Troca${p.troca?.parceiro ? ` vendida ao parceiro ${p.troca.parceiro}` : ''}${p.troca?.cnpj ? ` (CNPJ ${p.troca.cnpj})` : ''}.`,
          source: UNIDAS_DEAL_SOURCE, externalId: `${externalId}:t${n}`,
        },
      })
    }
    for (const p of pagamentosDaFicha(f)) {
      await tx.dealPayment.create({
        data: {
          dealId: id, tenantId, type: p.type, status: p.status, value: p.value, bank: p.bank, installments: p.installments,
          authorizationCode: p.authorizationCode, paidAt: dia(p.paidAt), dueDate: dia(p.dueDate), notes: p.notes,
          addOns: p.addOns ? (p.addOns as Prisma.InputJsonValue) : Prisma.DbNull, source: UNIDAS_DEAL_SOURCE, externalId: p.externalId,
        },
      })
    }
    for (const s of servicosDaFicha(f)) {
      await tx.dealService.create({ data: { dealId: id, name: s.name, value: s.value, kind: s.kind, supplier: 'Unidas', notes: `${MARCA} ${s.notes ?? ''}`.trim() } })
    }
    for (const e of f.etapas) {
      await tx.dealHistoryEntry.create({ data: { dealId: id, source: UNIDAS_DEAL_SOURCE, externalId: `${externalId}:${fold(e.etapa)}`, userName: 'Ficha Única', dateLabel: e.em, summary: e.etapa } })
    }
    return id
  }, { timeout: 20_000 })

  await sincronizarComissao(tenantId, dealId, status, f, vendedor.userId)
  // Ficha F&I do mesmo cliente/carro: liga sozinha e lança entrada/repasse quando paga.
  try { const { afterDealChanged } = await import('@/lib/finance/fi/deal-link'); await afterDealChanged(dealId) } catch (e) { console.error('[unidas-fichas-venda] F&I', f.codigo, e) }

  let leadId: string | null = null
  try {
    leadId = await ligarLead(tenantId, dealId, f, vendedor, customerId, cache)
    if (leadId !== snapshot.leadId) await prisma.deal.update({ where: { id: dealId }, data: { sourceSectionHashes: { unidas: { ...snapshot, leadId } } as unknown as Prisma.InputJsonValue } })
  } catch (e) {
    console.error('[unidas-fichas-venda] lead', f.codigo, e)
  }
  return { codigo: f.codigo, acao: existente ? 'atualizada' : 'criada', dealId, leadId }
}

// ─── Comissão da ficha ────────────────────────────────────────────────────────
// Ficha aprovada/finalizada E FATURADA (NF do veículo autorizada) → comissão principal do vendedor pela regra VENDA do
// cargo (ex.: 0,8% do valor do carro). Recalcula só as PREVISTAS (aprovadas e
// pagas ficam). Não faturada, cancelada, reprovada ou pendente → some a comissão prevista.
async function sincronizarComissao(tenantId: string, dealId: string, status: string, f: FichaVenda, userId: string | null) {
  const codigo = f.codigo
  try {
    if (isCommissionEligibleStatus(status) && faturamentoDaFicha(f).faturada) {
      await recalculateNegotiationCommissions({ dealId, tenantId, triggeredBy: userId ?? UNIDAS_TRIGGER })
    } else {
      await apagarComissoesPrevistas(tenantId, [dealId])
    }
  } catch (e) {
    console.error('[unidas-fichas-venda] comissão', codigo, e)
  }
}

async function apagarComissoesPrevistas(tenantId: string, dealIds: string[]) {
  for (const dealId of dealIds) {
    await prisma.commissionCalculation.deleteMany({
      where: { tenantId, status: 'PREVISTO', ruleDetails: { path: ['dealId'], equals: dealId } as never },
    }).catch(() => {})
  }
}

// ─── Status da última sincronização (popup/painel) ────────────────────────────
const SYNC_KEY = (tenantId: string) => `t:${tenantId}:unidas_fichas_venda_sync`

export async function registrarSync(tenantId: string, info: Record<string, unknown>) {
  const value = JSON.stringify({ ...info, at: new Date().toISOString() })
  await prisma.systemSetting.upsert({ where: { key: SYNC_KEY(tenantId) }, update: { value }, create: { key: SYNC_KEY(tenantId), value, tenantId } })
}

export async function ultimoSync(tenantId: string): Promise<Record<string, unknown> | null> {
  const row = await prisma.systemSetting.findFirst({ where: { key: SYNC_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  try { return row?.value ? JSON.parse(row.value) : null } catch { return null }
}

// ─── Recomeçar do zero ────────────────────────────────────────────────────────
// Apaga TODAS as negociações vindas da Ficha Única do tenant, desfazendo o que
// elas fizeram nos leads (vínculo, status, notas) e os clientes criados só por
// elas. A próxima rodada reimporta só as fichas do vendedor.
const RESET_KEY = (tenantId: string) => `t:${tenantId}:unidas_fv_reset`
export const RESET_ATUAL = '2026-12-09-so-do-vendedor'

export async function apagarTodasAsFichas(tenantId: string): Promise<{ negociacoes: number; leads: number; clientes: number }> {
  const deals = await prisma.deal.findMany({
    where: { tenantId, source: UNIDAS_DEAL_SOURCE, externalId: { startsWith: 'UNIDAS:' } },
    select: { id: true, customerId: true, sourceSectionHashes: true },
  })
  const ids = deals.map((d) => d.id)
  const leadIds = deals.map((d) => asObj(asObj(d.sourceSectionHashes).unidas).leadId).filter((x): x is string => typeof x === 'string')
  const clientesFicha = deals.length
    ? await prisma.customer.findMany({ where: { id: { in: deals.map((d) => d.customerId).filter((x): x is string => !!x) }, notes: { startsWith: 'Criado pela Ficha de Venda ' } }, select: { id: true } })
    : []
  const doFicha = new Set(clientesFicha.map((c) => c.id))

  const leads = await prisma.marketingLead.findMany({
    where: { tenantId, source: 'UNIDAS', OR: [{ convertedDealId: { in: ids } }, { id: { in: leadIds } }] },
    select: { id: true, convertedDealId: true, customerId: true, metadata: true, assignedToUserId: true },
  })
  for (const l of leads) {
    const meta = asObj(l.metadata)
    const antes = asObj(meta.statusAntesFicha)
    const { fichasVenda: _f, statusAntesFicha: _s, ...resto } = meta
    const data: Record<string, unknown> = { metadata: resto as Prisma.InputJsonValue }
    if (l.convertedDealId && ids.includes(l.convertedDealId)) {
      data.convertedDealId = null
      data.convertedAt = null
      data.status = typeof antes.status === 'string' ? antes.status : (l.assignedToUserId ? 'WORKING' : 'NEW')
    }
    if (l.customerId && (doFicha.has(l.customerId) || antes.customerId === null)) data.customerId = null
    await prisma.marketingLead.update({ where: { id: l.id }, data: data as Prisma.MarketingLeadUncheckedUpdateInput })
  }
  await prisma.crmLeadInteraction.deleteMany({ where: { tenantId, authorName: 'Ficha Única (Unidas)', summary: { contains: 'Ficha de Venda ' } } })
  await apagarComissoesPrevistas(tenantId, ids)
  const { count } = await prisma.deal.deleteMany({ where: { id: { in: ids } } })

  let clientes = 0
  for (const id of doFicha) {
    const [negocios, deLeads] = await Promise.all([prisma.deal.count({ where: { customerId: id } }), prisma.marketingLead.count({ where: { customerId: id } })])
    if (negocios || deLeads) continue
    if (await prisma.customer.delete({ where: { id } }).then(() => true).catch(() => false)) clientes++
  }
  await prisma.systemSetting.deleteMany({ where: { key: IGNORADAS_KEY(tenantId) } })
  return { negociacoes: count, leads: leads.length, clientes }
}

/** Faz o "recomeçar do zero" uma vez por tenant (marcador em SystemSetting). */
export async function recomecarSePreciso(tenantId: string): Promise<{ negociacoes: number; leads: number; clientes: number } | null> {
  const row = await prisma.systemSetting.findFirst({ where: { key: RESET_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  if (row?.value === RESET_ATUAL) return null
  const r = await apagarTodasAsFichas(tenantId)
  await prisma.systemSetting.upsert({ where: { key: RESET_KEY(tenantId) }, update: { value: RESET_ATUAL }, create: { key: RESET_KEY(tenantId), value: RESET_ATUAL, tenantId } })
  return r
}
