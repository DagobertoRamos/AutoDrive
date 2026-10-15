// =============================================================================
// F&I — LGPD: pedidos do titular e retenção.
//   • exportTitular     : acesso (art. 18, II) — tudo o que a loja guarda dele.
//   • anonymizeTitular  : eliminação/anonimização a pedido ou no fim do prazo.
//                         Fichas e financeiro continuam íntegros (valores,
//                         contrato, banco); só some quem é a pessoa. A evidência
//                         de consentimento fica, ligada ao índice cego do CPF/CNPJ.
//   • anonymizeExpired  : rotina — titulares sem movimento além do prazo.
//   • purgeWebhookPayloads : apaga o conteúdo bruto dos webhooks vencidos.
// Tudo registrado na auditoria (AuditLog) e na linha do tempo da ficha.
// =============================================================================

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { addTimeline } from './events'
import { removeDocumentFile } from './documents'
import { blindIndex, openProponent } from './pii'
import {
  PERSONAL_JSON_FIELDS, PURGED_PAYLOAD, anonymizedScalars, lgpdPolicyFrom, proposalClosed,
  type AnonymizeReason, type LgpdPolicy,
} from './lgpd-core'

export class LgpdError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'LgpdError' }
}

export interface LgpdActor { id: string; name?: string | null; role: string }
/** Ator técnico da rotina automática (a auditoria exige um userId). */
export const LGPD_SYSTEM_ACTOR: LgpdActor = { id: 'sistema', name: 'Rotina LGPD do F&I', role: 'SISTEMA' }

type Db = Pick<Prisma.TransactionClient, 'auditLog'>
/** Auditoria do pedido do titular: NÃO é silenciosa — sem registro, a operação não vale. */
async function audit(db: Db, tenantId: string, actor: LgpdActor, action: string, entityId: string, afterData: unknown) {
  const system = actor.id === LGPD_SYSTEM_ACTOR.id
  await db.auditLog.create({
    data: { userId: system ? null : actor.id, tenantId, action, entity: 'FinanceProponent', entityId, userName: actor.name ?? null, userRole: actor.role, afterData: afterData as Prisma.InputJsonValue },
  })
}

export async function lgpdPolicy(tenantId: string): Promise<LgpdPolicy> {
  const row = await prisma.financeTenantSetting.findUnique({ where: { tenantId_key: { tenantId, key: 'lgpd' } } })
  return lgpdPolicyFrom(row?.value)
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const plainValue = (v: unknown) => (v instanceof Prisma.Decimal ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v)

function docHashOf(p: { personType: string; cpf?: string | null; cnpj?: string | null }) {
  return p.personType === 'PJ' ? blindIndex('cnpj', p.cnpj) : blindIndex('cpf', p.cpf)
}

async function loadTitular(tenantId: string, proponentId: string) {
  const raw = await prisma.financeProponent.findFirst({ where: { id: proponentId, tenantId } })
  if (!raw) throw new LgpdError('Cliente não encontrado.', 404)
  return { raw, person: openProponent(raw) }
}

// ── Acesso: exportação dos dados ─────────────────────────────────────────────
export async function exportTitular(tenantId: string, proponentId: string, actor: LgpdActor) {
  const { raw, person } = await loadTitular(tenantId, proponentId)
  const docHash = raw.personType === 'PJ' ? raw.cnpjHash : raw.cpfHash
  const [tenant, proposals, consents, documents] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    prisma.financeProposal.findMany({
      where: { tenantId, OR: [{ proponentId }, { coProponentId: proponentId }] }, orderBy: { createdAt: 'asc' },
      select: {
        id: true, code: true, proponentId: true, status: true, origin: true, createdAt: true, updatedAt: true, vehicle: true,
        vehicleValue: true, downPayment: true, amountRequested: true, installments: true, contractNumber: true, contractSignedAt: true, fundingStatus: true,
        submissions: { select: { bankId: true, status: true, submittedAt: true, respondedAt: true, attemptVersion: true } },
      },
    }),
    prisma.financeConsent.findMany({
      where: { tenantId, OR: [{ proponentId }, ...(docHash ? [{ subjectDocHash: docHash }] : [])] }, orderBy: { createdAt: 'asc' },
      select: { type: true, granted: true, grantedAt: true, purpose: true, legalBasis: true, privacyVersion: true, origin: true, sharedWith: true, ip: true, userAgent: true, createdAt: true },
    }),
    prisma.financeProposalDocument.findMany({
      where: { tenantId, OR: [{ proponentId }, { proposal: { is: { OR: [{ proponentId }, { coProponentId: proponentId }] } } }] },
      select: { type: true, status: true, fileName: true, uploadedAt: true, retainUntil: true, storageKey: true, fileUrl: true },
    }),
  ])
  const bankIds = [...new Set(proposals.flatMap((p) => p.submissions.map((s) => s.bankId)).filter((x): x is string => !!x))]
  const banks = new Map((bankIds.length ? await prisma.financeBank.findMany({ where: { id: { in: bankIds } }, select: { id: true, name: true } }) : []).map((b) => [b.id, b.name]))

  const cadastro: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(person)) {
    if (['id', 'tenantId', 'createdById', 'personId', 'customerId'].includes(k) || v == null || v === '') continue
    cadastro[k] = plainValue(v)
  }
  const out = {
    formato: 'autodrive.fi.titular.v1',
    geradoEm: new Date().toISOString(),
    controlador: tenant?.name ?? null,
    titular: { id: raw.id, tipo: raw.personType, anonimizadoEm: iso(raw.anonymizedAt), cadastradoEm: iso(raw.createdAt), atualizadoEm: iso(raw.updatedAt), dados: cadastro },
    fichas: proposals.map((p) => ({
      codigo: p.code, papel: p.proponentId === proponentId ? 'COMPRADOR' : 'CO_COMPRADOR', situacao: p.status, origem: p.origin,
      criadaEm: iso(p.createdAt), atualizadaEm: iso(p.updatedAt), veiculo: p.vehicle,
      valores: { veiculo: plainValue(p.vehicleValue), entrada: plainValue(p.downPayment), financiado: plainValue(p.amountRequested), parcelas: p.installments },
      contrato: p.contractNumber ? { numero: p.contractNumber, assinadoEm: iso(p.contractSignedAt), pagamentoDoBanco: p.fundingStatus } : null,
      enviosAosBancos: p.submissions.map((s) => ({ banco: s.bankId ? banks.get(s.bankId) ?? 'Banco' : 'Banco', versao: s.attemptVersion, situacao: s.status, enviadaEm: iso(s.submittedAt), respondidaEm: iso(s.respondedAt) })),
    })),
    consentimentos: consents.map((c) => ({
      tipo: c.type, concedido: c.granted, em: iso(c.grantedAt ?? c.createdAt), finalidade: c.purpose, baseLegal: c.legalBasis,
      versaoAvisoPrivacidade: c.privacyVersion, origem: c.origin, compartilhadoCom: c.sharedWith ?? [], ip: c.ip, navegador: c.userAgent,
    })),
    documentos: documents.map((d) => ({ tipo: d.type, situacao: d.status, arquivo: d.fileName, arquivoGuardado: !!(d.storageKey || d.fileUrl), recebidoEm: iso(d.uploadedAt), guardarAte: iso(d.retainUntil) })),
  }
  await audit(prisma, tenantId, actor, 'LGPD_EXPORTAR_TITULAR', proponentId, { fichas: out.fichas.length, consentimentos: out.consentimentos.length, documentos: out.documentos.length })
  return out
}

// ── Anonimização ─────────────────────────────────────────────────────────────
export interface AnonymizeInput { tenantId: string; proponentId: string; actor: LgpdActor; reason: AnonymizeReason; note?: string | null }

export async function anonymizeTitular(input: AnonymizeInput) {
  const { tenantId, proponentId, actor, reason } = input
  const { raw, person } = await loadTitular(tenantId, proponentId)
  if (raw.anonymizedAt) throw new LgpdError('Este cliente já foi anonimizado.', 409)
  const proposals = await prisma.financeProposal.findMany({
    where: { tenantId, OR: [{ proponentId }, { coProponentId: proponentId }] },
    select: { id: true, code: true, status: true, fundingStatus: true },
  })
  const open = proposals.filter((p) => !proposalClosed(p))
  if (open.length) {
    throw new LgpdError(`Há fichas em andamento (${open.map((p) => p.code ?? p.id).join(', ')}). Cancele ou conclua antes de anonimizar.`, 409)
  }
  const docHash = docHashOf(person)
  const proposalIds = proposals.map((p) => p.id)

  // 1) Arquivos pessoais (documentos) — fora da transação (armazenamento externo).
  const docs = await prisma.financeProposalDocument.findMany({
    where: { tenantId, OR: [{ proponentId }, ...(proposalIds.length ? [{ proposalId: { in: proposalIds } }] : [])] },
    select: { id: true, storageKey: true, fileUrl: true },
  })
  for (const d of docs) if (d.storageKey || d.fileUrl) await removeDocumentFile(d.id, { keepStatus: true })

  const submissionIds = proposalIds.length
    ? (await prisma.financeProposalSubmission.findMany({ where: { proposalId: { in: proposalIds } }, select: { id: true } })).map((s) => s.id)
    : []

  await prisma.$transaction(async (tx) => {
    // 2) Evidência de consentimento: fica, ligada ao índice cego do documento.
    if (docHash) await tx.financeConsent.updateMany({ where: { tenantId, proponentId, subjectDocHash: null }, data: { subjectDocHash: docHash } })
    // 3) Dados lidos dos documentos e conteúdo bruto dos webhooks das fichas dele.
    if (docs.length) await tx.financeProposalDocument.updateMany({ where: { id: { in: docs.map((d) => d.id) } }, data: { extracted: Prisma.DbNull, notes: null } })
    if (submissionIds.length) {
      await tx.financeWebhookEvent.updateMany({ where: { submissionId: { in: submissionIds }, payloadPurgedAt: null }, data: { payload: PURGED_PAYLOAD, payloadPurgedAt: new Date() } })
    }
    // 4) A pessoa some do cadastro; fichas (valores, contrato, banco) e financeiro ficam.
    const data: Record<string, unknown> = { ...anonymizedScalars(raw.personType), anonymizedAt: new Date() }
    for (const k of PERSONAL_JSON_FIELDS) data[k] = Prisma.DbNull
    await tx.financeProponent.update({ where: { id: proponentId }, data: data as Prisma.FinanceProponentUpdateInput })
    if (proposalIds.length) {
      await tx.financeProposal.updateMany({ where: { id: { in: proposalIds } }, data: { notes: null, portalTokenHash: null, portalTokenExpiresAt: null } })
      for (const id of proposalIds) {
        await addTimeline(tx, {
          tenantId, proposalId: id, type: 'NOTE', source: actor.id === LGPD_SYSTEM_ACTOR.id ? 'SISTEMA' : 'MANUAL', actorId: actor.id === LGPD_SYSTEM_ACTOR.id ? null : actor.id,
          message: reason === 'PRAZO_LEGAL' ? 'Dados do cliente anonimizados ao fim do prazo de guarda (LGPD).' : 'Dados do cliente anonimizados a pedido do titular (LGPD).',
        })
      }
    }
    await audit(tx, tenantId, actor, 'LGPD_ANONIMIZAR_TITULAR', proponentId, { motivo: reason, observacao: input.note?.slice(0, 500) ?? null, fichas: proposalIds.length, documentos: docs.length })
  }, { timeout: 20_000 })
  return { anonymized: true, proposals: proposalIds.length, documents: docs.length }
}

/** Rotina: anonimiza quem ficou sem movimento além do prazo (todas as fichas encerradas). */
export async function anonymizeExpired(now = new Date(), limit = 50): Promise<number> {
  const settings = await prisma.financeTenantSetting.findMany({ where: { key: 'lgpd' }, select: { tenantId: true, value: true } })
  const policyOf = new Map(settings.map((s) => [s.tenantId, lgpdPolicyFrom(s.value)]))
  const minDays = Math.min(lgpdPolicyFrom(null).anonymizeAfterDays, ...[...policyOf.values()].map((p) => p.anonymizeAfterDays).filter((d) => d > 0))
  const candidates = await prisma.financeProponent.findMany({
    where: { anonymizedAt: null, tenantId: { not: null }, updatedAt: { lt: new Date(now.getTime() - minDays * 86_400_000) } },
    select: { id: true, tenantId: true, updatedAt: true }, orderBy: { updatedAt: 'asc' }, take: limit * 4,
  })
  let done = 0
  for (const c of candidates) {
    if (done >= limit) break
    const days = (policyOf.get(c.tenantId!) ?? lgpdPolicyFrom(null)).anonymizeAfterDays
    if (!days) continue
    const cutoff = new Date(now.getTime() - days * 86_400_000)
    if (c.updatedAt >= cutoff) continue
    const recent = await prisma.financeProposal.count({ where: { OR: [{ proponentId: c.id }, { coProponentId: c.id }], updatedAt: { gte: cutoff } } })
    if (recent) continue
    try {
      await anonymizeTitular({ tenantId: c.tenantId!, proponentId: c.id, actor: LGPD_SYSTEM_ACTOR, reason: 'PRAZO_LEGAL' })
      done++
    } catch (e) {
      if (!(e instanceof LgpdError)) console.error('[fi/lgpd] anonimização automática', c.id, e instanceof Error ? e.message : e)
    }
  }
  return done
}

/** Retenção: troca o conteúdo bruto dos webhooks vencidos por um marcador (o registro técnico fica). */
export async function purgeWebhookPayloads(now = new Date(), limit = 500): Promise<number> {
  const settings = await prisma.financeTenantSetting.findMany({ where: { key: 'lgpd' }, select: { tenantId: true, value: true } })
  const def = lgpdPolicyFrom(null).webhookPayloadRetentionDays
  const custom = settings.map((s) => ({ tenantId: s.tenantId, days: lgpdPolicyFrom(s.value).webhookPayloadRetentionDays })).filter((s) => s.days !== def)
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const where: Prisma.FinanceWebhookEventWhereInput = {
    payloadPurgedAt: null,
    OR: [
      // Lojas no padrão (e webhooks sem loja identificada).
      { createdAt: { lt: before(def) }, OR: [{ tenantId: null }, { tenantId: { notIn: custom.map((c) => c.tenantId) } }] },
      ...custom.map((c) => ({ tenantId: c.tenantId, createdAt: { lt: before(c.days) } })),
    ],
  }
  const rows = await prisma.financeWebhookEvent.findMany({ where, select: { id: true }, take: limit, orderBy: { createdAt: 'asc' } })
  if (!rows.length) return 0
  const r = await prisma.financeWebhookEvent.updateMany({ where: { id: { in: rows.map((x) => x.id) } }, data: { payload: PURGED_PAYLOAD, payloadPurgedAt: now } })
  return r.count
}

/** Antes de apagar um cliente: a evidência de consentimento fica ligada ao índice cego do documento. */
export async function keepConsentEvidence(tenantId: string, raw: { id: string; personType: string; cpf?: string | null; cnpj?: string | null }) {
  const docHash = docHashOf(openProponent(raw))
  if (docHash) await prisma.financeConsent.updateMany({ where: { tenantId, proponentId: raw.id, subjectDocHash: null }, data: { subjectDocHash: docHash } })
}
