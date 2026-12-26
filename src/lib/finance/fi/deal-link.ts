// =============================================================================
// Vínculo ficha F&I ↔ negociação (automático por CPF + placa, ou manual) e o
// dinheiro das fichas de terceiros (Unidas): entrada do banco + repasse à Unidas.
// Regras puras em deal-link-core.ts.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { EXTERNAL_DEAL_SOURCES } from '@/lib/finance/external-deals'
import { addTimeline, reflectOnCrm } from './events'
import { FiError, linkFinancingToDeal, lockProposal, type Actor } from './orchestrator'
import {
  DEAD_DEAL_STATUSES, docVariants, isPaidFunding, normPlate, plateInText, rankDealCandidates, repasseAmount,
  REPASSE_IN_PREFIX, REPASSE_OUT_PREFIX, unidasCompanyOf, type DealCandidate, type RankedCandidate,
} from './deal-link-core'

const DEAD_PROPOSALS = ['CANCELADA', 'RECUSADA', 'EXPIRADA'] as const
const isExternal = (source: string | null | undefined) => EXTERNAL_DEAL_SOURCES.includes(String(source ?? '').toUpperCase())
const SYSTEM: Actor = { id: 'system', name: 'Sistema', role: 'SISTEMA' }

/** Quem aparece como autor das ações automáticas (dono/criador da ficha; senão "Sistema"). */
async function systemActorFor(p: { createdById: string | null; sellerId: string | null }): Promise<Actor> {
  const id = p.createdById ?? p.sellerId
  if (!id) return SYSTEM
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true } })
  return u ? { id: u.id, name: u.name, role: String(u.role) } : SYSTEM
}

// ── Busca ─────────────────────────────────────────────────────────────────────

/** CPF/CNPJ do proponente e placa do carro da ficha (estoque → texto livre → termos enviados ao banco). */
async function identityOf(proposalId: string) {
  const p = await prisma.financeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    select: {
      id: true, tenantId: true, code: true, status: true, dealId: true, vehicleId: true, vehicle: true, createdById: true, sellerId: true,
      selectedSubmissionId: true, fundingStatus: true,
      proponent: { select: { personType: true, cpf: true, cnpj: true } },
    },
  })
  const doc = p.proponent.personType === 'PJ' ? p.proponent.cnpj : p.proponent.cpf
  let plate: string | null = null
  if (p.vehicleId) plate = normPlate((await prisma.vehicle.findUnique({ where: { id: p.vehicleId }, select: { plate: true } }))?.plate)
  plate ??= plateInText(p.vehicle)
  if (!plate) {
    const subs = await prisma.financeProposalSubmission.findMany({ where: { proposalId }, select: { terms: true }, orderBy: { submittedAt: 'desc' }, take: 5 })
    for (const s of subs) {
      const v = (s.terms as { vehicle?: { plate?: string; placa?: string } } | null)?.vehicle
      plate = normPlate(v?.plate ?? v?.placa)
      if (plate) break
    }
  }
  return { p, doc, plate }
}

const DEAL_SELECT = {
  id: true, dealNumber: true, status: true, source: true, createdAt: true,
  customer: { select: { name: true, cpf: true } },
  person: { select: { nomeCompleto: true, razaoSocial: true, cpf: true, cnpj: true } },
  vehicles: { where: { role: 'VENDIDO' }, select: { plate: true } },
  financeProposals: { where: { status: { notIn: [...DEAD_PROPOSALS] as never[] } }, select: { id: true } },
} satisfies Prisma.DealSelect

type DealRow = Prisma.DealGetPayload<{ select: typeof DEAL_SELECT }>

function toCandidate(d: DealRow, proposalId: string): DealCandidate {
  return {
    id: d.id, number: d.dealNumber, status: String(d.status), source: d.source, createdAt: d.createdAt,
    customerName: d.person?.nomeCompleto ?? d.person?.razaoSocial ?? d.customer?.name ?? null,
    customerDoc: d.person?.cpf ?? d.person?.cnpj ?? d.customer?.cpf ?? null,
    plates: d.vehicles.map((v) => v.plate ?? '').filter(Boolean),
    takenByOther: d.financeProposals.some((x) => x.id !== proposalId),
  }
}

async function candidatesFor(proposalId: string) {
  const { p, doc, plate } = await identityOf(proposalId)
  if (!p.tenantId) return { p, doc, plate, auto: null as RankedCandidate | null, ranked: [] as RankedCandidate[] }
  const docs = docVariants(doc)
  const or: Prisma.DealWhereInput[] = []
  if (docs.length) or.push({ customer: { cpf: { in: docs } } }, { person: { cpf: { in: docs } } }, { person: { cnpj: { in: docs } } })
  if (plate) or.push({ vehicles: { some: { role: 'VENDIDO', plate: { in: [plate, `${plate.slice(0, 3)}-${plate.slice(3)}`], mode: 'insensitive' } } } })
  if (!or.length) return { p, doc, plate, auto: null, ranked: [] }
  const deals = await prisma.deal.findMany({ where: { tenantId: p.tenantId, type: { in: ['VENDA', 'TROCA'] }, OR: or }, select: DEAL_SELECT, orderBy: { createdAt: 'desc' }, take: 30 })
  const { auto, ranked } = rankDealCandidates(deals.map((d) => toCandidate(d, proposalId)), doc, plate)
  return { p, doc, plate, auto, ranked }
}

/** Sugestões para o vínculo manual + busca livre (número, cliente ou placa). */
export async function dealSuggestions(proposalId: string, q?: string | null) {
  const { p, plate, ranked } = await candidatesFor(proposalId)
  let search: (RankedCandidate & { match?: string })[] = []
  const term = String(q ?? '').trim()
  if (term.length >= 2 && p.tenantId) {
    const pl = normPlate(term)
    const digits = term.replace(/\D/g, '')
    const deals = await prisma.deal.findMany({
      where: {
        tenantId: p.tenantId, type: { in: ['VENDA', 'TROCA'] }, status: { notIn: ['CANCELADA', 'DESAPROVADA', 'RECUSADA'] },
        OR: [
          { dealNumber: { contains: term, mode: 'insensitive' } },
          { customer: { name: { contains: term, mode: 'insensitive' } } },
          { person: { nomeCompleto: { contains: term, mode: 'insensitive' } } },
          ...(digits.length >= 6 ? [{ customer: { cpf: { contains: digits } } }, { person: { cpf: { contains: digits } } }] : []),
          ...(pl ? [{ vehicles: { some: { plate: { in: [pl, `${pl.slice(0, 3)}-${pl.slice(3)}`], mode: 'insensitive' as const } } } }] : []),
        ],
      },
      select: DEAL_SELECT, orderBy: { createdAt: 'desc' }, take: 15,
    })
    search = deals.map((d) => ({ ...toCandidate(d, proposalId), sameDoc: false, samePlate: false }))
  }
  const view = (c: RankedCandidate) => ({
    id: c.id, number: c.number, status: c.status, source: c.source, customerName: c.customerName,
    plates: c.plates, sameDoc: c.sameDoc, samePlate: c.samePlate, takenByOther: c.takenByOther, external: isExternal(c.source),
  })
  return { plate, suggestions: ranked.slice(0, 10).map(view), results: search.map(view) }
}

// ── Vincular / desvincular ───────────────────────────────────────────────────

export async function linkProposalToDeal(proposalId: string, dealId: string, actor: Actor, how: 'AUTO' | 'MANUAL') {
  const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, select: { id: true, tenantId: true, code: true, dealId: true, fundingStatus: true, selectedSubmissionId: true } })
  if (p.dealId === dealId) return { changed: false }
  if (p.dealId && isPaidFunding(p.fundingStatus)) throw new FiError('O banco já pagou esta ficha: a negociação não pode mais ser trocada.', 409)
  const deal = await prisma.deal.findFirst({ where: { id: dealId, tenantId: p.tenantId }, select: { id: true, dealNumber: true, status: true, source: true } })
  if (!deal) throw new FiError('Negociação não encontrada nesta loja.', 404)
  if (['CANCELADA', 'DESAPROVADA', 'RECUSADA'].includes(String(deal.status))) throw new FiError('A negociação está cancelada.', 409)
  if (p.dealId) await unlinkProposalDeal(proposalId, actor, { silent: true })

  await prisma.$transaction(async (tx) => {
    await lockProposal(tx, proposalId)
    await tx.financeProposal.update({ where: { id: proposalId }, data: { dealId: deal.id, dealPaymentId: null, revision: { increment: 1 } } })
    await addTimeline(tx, {
      tenantId: p.tenantId, proposalId, type: 'SYSTEM', source: how === 'AUTO' ? 'SISTEMA' : 'MANUAL', actorId: actor.id === 'system' ? null : actor.id,
      message: how === 'AUTO'
        ? `Vinculada automaticamente à negociação ${deal.dealNumber ?? ''} (CPF e placa conferem).`.replace('  ', ' ')
        : `Vinculada à negociação ${deal.dealNumber ?? ''}.`.replace('  ', ' '),
    })
  })
  if (actor.id !== 'system') {
    await createSafeAuditLog({ userId: actor.id, tenantId: p.tenantId, action: how === 'AUTO' ? 'FI_VINCULO_AUTO' : 'FI_VINCULO_NEGOCIACAO', entity: 'FinanceProposal', entityId: proposalId, userName: actor.name ?? null, userRole: actor.role, afterData: { dealId: deal.id, dealNumber: deal.dealNumber } })
  }
  if (isExternal(deal.source)) {
    // Ficha de terceiro: os pagamentos são da Ficha Única (refeitos a cada leitura);
    // o F&I não cria pagamento — só a entrada/saída do repasse quando pago.
    await syncThirdPartyFunding(proposalId)
  } else if (p.selectedSubmissionId) {
    await linkFinancingToDeal(proposalId, actor)
  }
  return { changed: true, dealNumber: deal.dealNumber }
}

export async function unlinkProposalDeal(proposalId: string, actor: Actor, opts: { silent?: boolean } = {}) {
  const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, select: { id: true, tenantId: true, dealId: true, dealPaymentId: true, fundingStatus: true, deal: { select: { dealNumber: true } } } })
  if (!p.dealId) return { changed: false }
  if (!opts.silent && isPaidFunding(p.fundingStatus)) throw new FiError('O banco já pagou esta ficha: desfaça o pagamento antes de desvincular.', 409)
  if (p.dealPaymentId) {
    const pay = await prisma.dealPayment.findUnique({ where: { id: p.dealPaymentId }, select: { id: true, status: true, source: true, dealId: true } })
    if (pay?.status === 'CONFIRMADO') throw new FiError('O recebimento do financiamento já foi baixado na negociação. Reabra-o no financeiro antes de desvincular.', 409)
    // Pagamento criado pelo F&I sai junto; o lançado à mão na negociação fica.
    if (pay && pay.source === 'FI') {
      await prisma.dealPayment.update({ where: { id: pay.id }, data: { status: 'CANCELADO' } })
      const { syncDealFinanceSafe } = await import('@/lib/finance/deal-finance-sync')
      await syncDealFinanceSafe(pay.dealId)
    }
  }
  await cancelRepasse(proposalId, 'Ficha desvinculada da negociação.')
  await prisma.$transaction(async (tx) => {
    await lockProposal(tx, proposalId)
    await tx.financeProposal.update({ where: { id: proposalId }, data: { dealId: null, dealPaymentId: null, revision: { increment: 1 } } })
    await addTimeline(tx, { tenantId: p.tenantId, proposalId, type: 'SYSTEM', source: 'MANUAL', actorId: actor.id === 'system' ? null : actor.id, message: `Desvinculada da negociação ${p.deal?.dealNumber ?? ''}.`.replace('  ', ' ') })
  })
  return { changed: true }
}

/**
 * Tenta ligar a ficha sozinha (CPF + placa batendo em UMA negociação).
 * Seguro chamar a qualquer momento; nunca lança erro.
 */
export async function autoLinkProposal(proposalId: string, actor?: Actor | null): Promise<string | null> {
  try {
    const { p, auto } = await candidatesFor(proposalId)
    if (p.dealId || DEAD_PROPOSALS.includes(p.status as typeof DEAD_PROPOSALS[number]) || !auto) return null
    await linkProposalToDeal(proposalId, auto.id, actor ?? await systemActorFor(p), 'AUTO')
    return auto.id
  } catch (e) {
    console.error('[fi/deal-link] vínculo automático', proposalId, e instanceof Error ? e.message : e)
    return null
  }
}

/** Lado da negociação: depois que ela chega/atualiza (ex.: Ficha Única), liga fichas soltas e acerta o dinheiro. */
export async function afterDealChanged(dealId: string): Promise<void> {
  try {
    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { tenantId: true, customer: { select: { cpf: true } }, person: { select: { cpf: true, cnpj: true } }, vehicles: { where: { role: 'VENDIDO' }, select: { plate: true } } },
    })
    if (!deal?.tenantId) return
    const docs = docVariants(deal.person?.cpf ?? deal.person?.cnpj ?? deal.customer?.cpf)
    const plates = deal.vehicles.map((v) => normPlate(v.plate)).filter((x): x is string => !!x)
    if (docs.length && plates.length) {
      const loose = await prisma.financeProposal.findMany({
        where: {
          tenantId: deal.tenantId, dealId: null, status: { notIn: [...DEAD_PROPOSALS] as never[] },
          proponent: { OR: [{ cpf: { in: docs } }, { cnpj: { in: docs } }] },
        },
        select: { id: true }, take: 10,
      })
      for (const f of loose) await autoLinkProposal(f.id)
    }
    // Venda faturada: a ficha que a financiou é finalizada (e ligada, se ainda estava solta).
    const { finalizeInvoicedProposal } = await import('./invoiced')
    await finalizeInvoicedProposal(dealId)
    const linked = await prisma.financeProposal.findMany({ where: { dealId }, select: { id: true } })
    for (const f of linked) await syncThirdPartyFunding(f.id)
  } catch (e) {
    console.error('[fi/deal-link] após negociação', dealId, e instanceof Error ? e.message : e)
  }
}

// ── Fichas de terceiros (Unidas): entrada do banco + saída para a Unidas ──────

/** Garante a Unidas (empresa dona do carro) como fornecedor da loja. */
export async function ensureUnidasSupplier(tenantId: string, unidade?: string | null): Promise<{ id: string; name: string }> {
  const c = unidasCompanyOf(unidade)
  const data = {
    name: c.name, legalName: c.legalName, kind: 'VEICULOS', personType: 'PJ', document: c.document, phone: c.phone,
    cep: c.cep, street: c.street, number: c.number, complement: c.complement, district: c.district, city: c.city, state: c.state,
    notes: `Unidas (${c.units}). Recebe o repasse do financiamento das Fichas de Venda. Dados da Receita Federal.`,
  }
  return prisma.supplier.upsert({
    where: { tenantId_sourceRef: { tenantId, sourceRef: c.sourceRef } },
    create: { tenantId, sourceRef: c.sourceRef, ...data },
    update: {},
    select: { id: true, name: true },
  })
}

async function categoryIdFor(tenantId: string, name: string, kind: 'RECEITA' | 'DESPESA') {
  const cat = await prisma.financialCategory.findFirst({ where: { tenantId, name, kind }, select: { id: true } })
    ?? await prisma.financialCategory.create({ data: { tenantId, name, kind }, select: { id: true } })
  return cat.id
}

async function cancelRepasse(proposalId: string, why: string) {
  await prisma.financialEntry.updateMany({
    where: { source: { in: [`${REPASSE_IN_PREFIX}${proposalId}`, `${REPASSE_OUT_PREFIX}${proposalId}`] }, status: { not: 'CANCELADO' } },
    data: { status: 'CANCELADO', notes: why },
  })
}

/**
 * Ficha ligada a negociação de terceiro (Unidas):
 *  1) a Ficha Única já mostra o financiamento quitado → a ficha fica PAGA sozinha;
 *  2) ficha paga → RECEITA (banco → loja) + DESPESA (loja → Unidas), mesmo valor;
 *  3) pagamento desfeito/desvinculado → os dois lançamentos são cancelados.
 */
export async function syncThirdPartyFunding(proposalId: string): Promise<void> {
  try {
    const p = await prisma.financeProposal.findUnique({
      where: { id: proposalId },
      select: {
        id: true, tenantId: true, code: true, status: true, dealId: true, selectedSubmissionId: true, fundingStatus: true,
        fundedAt: true, fundedAmount: true, approvedValue: true, bankId: true,
        bank: { select: { name: true } },
        deal: { select: { id: true, dealNumber: true, status: true, source: true, unitId: true, sellerId: true, sourceSectionHashes: true, payments: { where: { type: 'FINANCIAMENTO' }, select: { status: true, value: true, paidAt: true, bank: true } } } },
      },
    })
    if (!p?.tenantId) return
    if (!p.deal || !isExternal(p.deal.source)) { await cancelRepasse(proposalId, 'Ficha não está mais ligada a uma venda da Unidas.'); return }

    // Venda cancelada depois de faturada: a finalização automática é desfeita.
    if (DEAD_DEAL_STATUSES.includes(String(p.deal.status))) {
      const { revertInvoicedProposal } = await import('./invoiced')
      if (await revertInvoicedProposal(proposalId)) { await cancelRepasse(proposalId, 'Venda cancelada na Unidas.'); return }
    }

    // 1) Pagamento confirmado na Ficha Única → ficha paga.
    let fundingStatus = p.fundingStatus
    let fundedAt = p.fundedAt
    let fundedAmount = p.fundedAmount != null ? Number(p.fundedAmount) : null
    const paidThere = p.deal.payments.find((x) => x.status === 'CONFIRMADO')
    if (paidThere && p.selectedSubmissionId && !isPaidFunding(fundingStatus) && p.status === 'APROVADA') {
      fundedAt = paidThere.paidAt ?? new Date()
      fundedAmount = Number(paidThere.value) || fundedAmount
      fundingStatus = 'PAGO'
      await prisma.$transaction(async (tx) => {
        await lockProposal(tx, proposalId)
        await tx.financeProposal.update({ where: { id: proposalId }, data: { fundingStatus: 'PAGO', fundedAt, fundedAmount, revision: { increment: 1 } } })
        await addTimeline(tx, { tenantId: p.tenantId, proposalId, type: 'FUNDING', status: 'PAGO', source: 'SISTEMA', message: `Pagamento do banco confirmado pela Ficha Única da Unidas (${p.deal!.dealNumber ?? ''}).`.replace(' ()', '') })
      })
      await reflectOnCrm(proposalId, 'BANCO_PAGOU')
    }

    if (!isPaidFunding(fundingStatus)) { await cancelRepasse(proposalId, 'Pagamento do banco desfeito na ficha.'); return }
    const amount = repasseAmount(fundedAmount, p.approvedValue != null ? Number(p.approvedValue) : null)
    if (!amount) return

    const unidade = (p.deal.sourceSectionHashes as { unidas?: { unidade?: string } } | null)?.unidas?.unidade ?? null
    const supplier = await ensureUnidasSupplier(p.tenantId, unidade)
    const bankName = p.bank?.name ?? paidThere?.bank ?? 'banco'
    const ref = [p.code, p.deal.dealNumber].filter(Boolean).join(' · ')
    const when = fundedAt ?? new Date()
    const base = { tenantId: p.tenantId, unitId: p.deal.unitId, sellerId: p.deal.sellerId, dealId: p.deal.id, amount, dueDate: when, paidDate: when, competenceDate: when }
    const rows = [
      {
        source: `${REPASSE_IN_PREFIX}${proposalId}`, type: 'RECEITA' as const, status: 'RECEBIDO' as const,
        description: `Financiamento ${bankName} — ${ref}`, counterparty: bankName, paymentMethod: 'FINANCIAMENTO', supplierId: null,
        categoryId: await categoryIdFor(p.tenantId, 'Repasses de terceiros (entrada)', 'RECEITA'),
        notes: `Entrada automática: banco pagou a ficha ${p.code ?? ''}; o valor é repassado à ${supplier.name}.`,
      },
      {
        source: `${REPASSE_OUT_PREFIX}${proposalId}`, type: 'DESPESA' as const, status: 'PAGO' as const,
        description: `Repasse à ${supplier.name} — financiamento ${ref}`, counterparty: supplier.name, paymentMethod: 'TRANSFERENCIA', supplierId: supplier.id,
        categoryId: await categoryIdFor(p.tenantId, 'Repasses a terceiros (saída)', 'DESPESA'),
        notes: `Saída automática: repasse do financiamento da ficha ${p.code ?? ''} (${bankName}) à ${supplier.name}.`,
      },
    ]
    for (const r of rows) {
      const cur = await prisma.financialEntry.findFirst({ where: { source: r.source }, select: { id: true } })
      if (cur) {
        // Já existe: acompanha valor/data/situação (sem mexer em categoria/conta que o financeiro tenha ajustado).
        await prisma.financialEntry.update({ where: { id: cur.id }, data: { ...base, status: r.status, description: r.description, counterparty: r.counterparty, supplierId: r.supplierId } })
      } else {
        await prisma.financialEntry.create({ data: { ...base, ...r } })
      }
    }
  } catch (e) {
    console.error('[fi/deal-link] repasse Unidas', proposalId, e instanceof Error ? e.message : e)
  }
}

export const REPASSE_SOURCES = (proposalId: string) => [`${REPASSE_IN_PREFIX}${proposalId}`, `${REPASSE_OUT_PREFIX}${proposalId}`]
