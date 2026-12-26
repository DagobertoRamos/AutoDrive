// =============================================================================
// Venda faturada finaliza tudo sozinha (Fichas de Venda da Unidas):
//   negociação → FINALIZADA · ficha F&I → paga/finalizada · financeiro → entrada
//   do banco e repasse à Unidas (syncThirdPartyFunding).
// Chamado a cada leitura da Ficha Única e pela rotina do F&I (rede de segurança).
// Venda faturada que depois é cancelada volta atrás: ver revertInvoicedProposal.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { EXTERNAL_DEAL_SOURCES } from '@/lib/finance/external-deals'
import { faturamentoDaFicha, statusDaFicha, telChave, type FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'
import { DEAD_DEAL_STATUSES, normPlate, onlyDigits, plateInText } from './deal-link-core'
import { addTimeline, reflectOnCrm } from './events'
import { analiseDaVenda, fichaDaVenda, pagoNoFandi, type FichaCand } from './invoiced-core'
import { lockProposal } from './orchestrator'

/** Marca em originMeta: a ficha foi finalizada pelo faturamento desta venda (guarda como estava). */
export const INVOICED_KEY = 'finalizadaPelaVenda'
/** Venda antiga: finaliza sem mandar "Financiamento finalizado" ao cliente fora de hora. */
const EMAIL_MAX_AGE_MS = 3 * 86_400_000

const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {})
const fichaOf = (h: unknown) => (h as { unidas?: { ficha?: FichaVenda } } | null)?.unidas?.ficha ?? null
const docOf = (p: { personType: string; cpf: string | null; cnpj: string | null }) => onlyDigits(p.personType === 'PJ' ? p.cnpj : p.cpf) || null

/** Negociação de terceiro com NF autorizada → FINALIZADA na data do faturamento. */
export async function finalizeInvoicedDealStatus(dealId: string): Promise<boolean> {
  const d = await prisma.deal.findUnique({ where: { id: dealId }, select: { id: true, source: true, status: true, sourceSectionHashes: true } })
  const f = fichaOf(d?.sourceSectionHashes)
  if (!d || !f || !EXTERNAL_DEAL_SOURCES.includes(String(d.source ?? '').toUpperCase()) || d.status === 'FINALIZADA' || DEAD_DEAL_STATUSES.includes(d.status)) return false
  const fat = faturamentoDaFicha(f)
  if (!fat.faturada || statusDaFicha(f) !== 'FINALIZADA') return false
  const done = await prisma.deal.updateMany({ where: { id: d.id, status: d.status }, data: { status: 'FINALIZADA', finalizedAt: fat.em ?? new Date() } })
  if (!done.count) return false
  await prisma.dealStatusHistory.create({ data: { dealId: d.id, previousStatus: d.status, newStatus: 'FINALIZADA', reason: `Finalizada sozinha: faturada (NF ${fat.nf}).` } })
  return true
}

/** Ficha F&I que financiou a venda faturada → paga e finalizada. Devolve o id dela, ou null se não há o que fazer. */
export async function finalizeInvoicedProposal(dealId: string, opts: { silent?: boolean } = {}): Promise<string | null> {
  const d = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true, tenantId: true, dealNumber: true, source: true, status: true, sourceSectionHashes: true,
      customer: { select: { cpf: true, phone: true } }, person: { select: { cpf: true, cnpj: true } },
      vehicles: { where: { role: 'VENDIDO' }, select: { plate: true } },
      payments: { where: { type: 'FINANCIAMENTO', status: { not: 'CANCELADO' } }, select: { value: true, paidAt: true } },
      financeProposals: { select: { fundingStatus: true, status: true } },
    },
  })
  if (!d?.tenantId || !EXTERNAL_DEAL_SOURCES.includes(String(d.source ?? '').toUpperCase()) || DEAD_DEAL_STATUSES.includes(d.status)) return null
  const f = fichaOf(d.sourceSectionHashes)
  const fat = faturamentoDaFicha(f)
  const pay = d.payments.find((p) => Number(p.value) > 0)
  if (!f || !fat.faturada || !pay) return null
  if (d.financeProposals.some((p) => p.fundingStatus === 'PAGO' && p.status !== 'CANCELADA')) return null

  const tenantId = d.tenantId
  const valor = Number(pay.value)
  const rows = await prisma.financeProposal.findMany({
    where: {
      tenantId, status: { notIn: ['CANCELADA', 'RECUSADA'] },
      OR: [{ dealId: d.id }, { dealId: null, fundingStatus: { not: 'PAGO' }, submissions: { some: { active: true, terms: { path: ['fandiMonitor', 'faturada'], equals: true } } } }],
    },
    select: {
      id: true, status: true, dealId: true, vehicle: true, vehicleId: true,
      proponent: { select: { personType: true, cpf: true, cnpj: true, celular: true } },
      submissions: { select: { id: true, status: true, active: true, approvedAmount: true, terms: true } },
    },
    orderBy: { createdAt: 'desc' }, take: 200,
  })
  if (!rows.length) return null
  const vehicleIds = rows.map((r) => r.vehicleId).filter((x): x is string => !!x)
  const plates = new Map((await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, plate: true } })).map((v) => [v.id, normPlate(v.plate)]))
  const cands: FichaCand[] = rows.map((r) => ({
    id: r.id, status: r.status, linked: r.dealId === d.id, doc: docOf(r.proponent), phone: telChave(r.proponent.celular),
    plate: plateInText(r.vehicle) ?? (r.vehicleId ? plates.get(r.vehicleId) ?? null : null),
    subs: r.submissions.map((s) => ({ id: s.id, status: s.status, active: s.active, approvedAmount: s.approvedAmount != null ? Number(s.approvedAmount) : null, pago: pagoNoFandi(s.terms) })),
  }))
  const alvo = fichaDaVenda(cands, {
    valor, doc: onlyDigits(d.person?.cpf ?? d.person?.cnpj ?? d.customer?.cpf ?? f.cliente?.documento) || null,
    phones: [d.customer?.phone, f.cliente?.celular, ...(f.cliente?.telefones ?? [])].map(telChave).filter((x): x is string => !!x),
    plate: normPlate(d.vehicles[0]?.plate),
  })
  if (!alvo) return null
  const sub = analiseDaVenda(alvo.subs, valor)
  const fundedAt = pay.paidAt ?? fat.em ?? new Date()

  const changed = await prisma.$transaction(async (tx) => {
    await lockProposal(tx, alvo.id)
    const cur = await tx.financeProposal.findUniqueOrThrow({ where: { id: alvo.id } })
    if (cur.fundingStatus === 'PAGO' || ['CANCELADA', 'RECUSADA'].includes(cur.status) || (cur.dealId && cur.dealId !== d.id)) return false
    const chosen = cur.selectedSubmissionId ?? sub?.id ?? null
    const bankId = sub && chosen === sub.id ? (await tx.financeProposalSubmission.findUnique({ where: { id: sub.id }, select: { bankId: true } }))?.bankId ?? null : null
    const meta = objOf(cur.originMeta)
    meta[INVOICED_KEY] = {
      dealId: d.id, em: new Date().toISOString(),
      antes: { status: cur.status, formalizationStatus: cur.formalizationStatus, fundingStatus: cur.fundingStatus, selectedSubmissionId: cur.selectedSubmissionId, approvedValue: cur.approvedValue != null ? Number(cur.approvedValue) : null, bankId: cur.bankId },
    }
    if (opts.silent || Date.now() - fundedAt.getTime() > EMAIL_MAX_AGE_MS) meta.acompanhamento = { ...objOf(meta.acompanhamento), notified: 'FINALIZADO' }
    if (sub?.status === 'EXPIRADA') await tx.financeProposalSubmission.update({ where: { id: sub.id }, data: { status: 'APROVADA', statusReason: 'Paga/faturada: a venda foi concluída com esta aprovação.' } })
    await tx.financeProposal.update({
      where: { id: alvo.id },
      data: {
        dealId: d.id, status: 'APROVADA', selectedSubmissionId: chosen, ...(bankId ? { bankId } : {}), approvedValue: valor,
        ...(sub?.pago?.prazo ? { installments: sub.pago.prazo } : {}), ...(sub?.pago?.parcela ? { monthlyPayment: sub.pago.parcela } : {}),
        ...(!cur.contractNumber && sub?.pago?.contrato ? { contractNumber: sub.pago.contrato } : {}),
        formalizationStatus: 'CONCLUIDA', fundingStatus: 'PAGO', fundedAt, fundedAmount: valor,
        originMeta: meta as Prisma.InputJsonValue, revision: { increment: 1 },
      },
    })
    if (!cur.dealId) await addTimeline(tx, { tenantId, proposalId: alvo.id, type: 'SYSTEM', source: 'SISTEMA', message: `Vinculada automaticamente à negociação ${d.dealNumber ?? ''} (mesma venda e mesmo valor pago pelo banco).` })
    await addTimeline(tx, { tenantId, proposalId: alvo.id, type: 'FUNDING', status: 'PAGO', source: 'SISTEMA', message: `Finalizada automaticamente: venda ${d.dealNumber ?? ''} faturada (NF ${fat.nf}).` })
    return true
  })
  if (!changed) return null
  await reflectOnCrm(alvo.id, 'BANCO_PAGOU')
  return alvo.id
}

/** A venda faturada foi cancelada: a ficha finalizada por ela volta a como estava. */
export async function revertInvoicedProposal(proposalId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockProposal(tx, proposalId)
    const cur = await tx.financeProposal.findUniqueOrThrow({ where: { id: proposalId }, include: { deal: { select: { status: true, dealNumber: true } } } })
    const meta = objOf(cur.originMeta)
    const mark = objOf(meta[INVOICED_KEY])
    const antes = objOf(mark.antes)
    if (mark.dealId !== cur.dealId || !cur.deal || !DEAD_DEAL_STATUSES.includes(cur.deal.status) || cur.fundingStatus !== 'PAGO') return false
    delete meta[INVOICED_KEY]
    await tx.financeProposal.update({
      where: { id: proposalId },
      data: {
        status: (typeof antes.status === 'string' ? antes.status : 'APROVADA') as never,
        formalizationStatus: typeof antes.formalizationStatus === 'string' ? antes.formalizationStatus : 'NAO_INICIADA',
        fundingStatus: typeof antes.fundingStatus === 'string' ? antes.fundingStatus : 'NAO_ESPERADO',
        selectedSubmissionId: typeof antes.selectedSubmissionId === 'string' ? antes.selectedSubmissionId : null,
        approvedValue: typeof antes.approvedValue === 'number' ? antes.approvedValue : null,
        bankId: typeof antes.bankId === 'string' ? antes.bankId : null,
        fundedAt: null, fundedAmount: null, originMeta: meta as Prisma.InputJsonValue, revision: { increment: 1 },
      },
    })
    await addTimeline(tx, { tenantId: cur.tenantId, proposalId, type: 'FUNDING', source: 'SISTEMA', message: `Finalização desfeita: a venda ${cur.deal.dealNumber ?? ''} foi cancelada na Unidas.` })
    return true
  })
}

/** Varre as vendas faturadas com algo em aberto (negociação ou ficha). */
export async function finalizeInvoicedSales(opts: { tenantId?: string; silent?: boolean } = {}): Promise<{ deals: number; proposals: number }> {
  const out = { deals: 0, proposals: 0 }
  const rows = await prisma.deal.findMany({
    where: {
      source: { in: EXTERNAL_DEAL_SOURCES }, status: { notIn: DEAD_DEAL_STATUSES as never[] }, ...(opts.tenantId ? { tenantId: opts.tenantId } : {}),
      OR: [{ status: { not: 'FINALIZADA' } }, { payments: { some: { type: 'FINANCIAMENTO' } }, financeProposals: { none: { fundingStatus: 'PAGO' } } }],
    },
    select: { id: true }, orderBy: { createdAt: 'desc' }, take: 200,
  })
  const { syncThirdPartyFunding } = await import('./deal-link')
  for (const r of rows) {
    try {
      if (await finalizeInvoicedDealStatus(r.id)) out.deals++
      const p = await finalizeInvoicedProposal(r.id, opts)
      if (p) { out.proposals++; await syncThirdPartyFunding(p) }
    } catch (e) { console.error('[fi/invoiced]', r.id, e instanceof Error ? e.message : e) }
  }
  return out
}
