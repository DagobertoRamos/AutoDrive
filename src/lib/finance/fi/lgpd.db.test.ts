// =============================================================================
// F&I — LGPD com Postgres real: cifra em repouso, índice cego, migração
// idempotente, evidência de consentimento, exportação, anonimização e retenção
// de webhooks. Roda só com FI_TEST_DATABASE_URL (banco de TESTE já migrado):
//   FI_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_fi_test npx vitest run src/lib/finance/fi
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const DB = vi.hoisted(() => {
  const url = process.env.FI_TEST_DATABASE_URL
  if (url) { process.env.DATABASE_URL = url; process.env.DIRECT_URL = url }
  process.env.FINANCE_ENCRYPTION_KEY ??= 'chave-de-teste-do-fi-123456'
  return url
})

vi.mock('@/services/notification.service', () => ({ notify: vi.fn(async () => {}), notifyMany: vi.fn(async () => {}) }))

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { blindIndex, docWhere, openProponent, PII_PREFIX, sealLegacyProponents, sealProponent } from './pii'
import { anonymizeTitular, exportTitular, keepConsentEvidence, LgpdError, purgeWebhookPayloads } from './lgpd'
import { ANONYMIZED_NAME, PURGED_PAYLOAD } from './lgpd-core'
import { applicantFrom, loadFull } from './orchestrator'

const run = randomUUID().slice(0, 8)
let tenantId = ''
const actor = { id: '', name: 'Gestor LGPD', role: 'ADM' }
// CPF válido e único por execução (o índice cego é por loja, mas evita confusão entre execuções).
function cpf(seed: number) {
  const base = String(100000000 + ((Number.parseInt(run, 16) + seed) % 899999999)).slice(0, 9).split('').map(Number)
  const dv = (n: number[]) => { const s = n.reduce((a, d, i) => a + d * (n.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r }
  const d1 = dv(base); const d2 = dv([...base, d1])
  return [...base, d1, d2].join('')
}

describe.runIf(!!DB)('F&I — LGPD (Postgres real)', () => {
  beforeAll(async () => {
    const t = await prisma.tenant.create({ data: { publicId: `LG-${run}`, slug: `lgpd-${run}`, name: `Loja LGPD ${run}` } })
    tenantId = t.id
    const u = await prisma.user.create({ data: { name: 'Gestor LGPD', email: `lgpd-${run}@teste.local`, passwordHash: 'x', tenantId, role: 'ADM', status: 'ATIVO' } })
    actor.id = u.id
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('grava cifrado: no banco não há CPF, RG, renda nem nascimento em claro; busca pelo índice cego', async () => {
    const doc = cpf(1)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Ana Cifrada', cpf: doc, rg: '998877', renda: 7500.5, dataNascimento: new Date('1985-03-02') }) })
    const raw = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT "cpf", "rg", "renda", "dataNascimento", "cpfHash", "rendaEnc" FROM "finance_proponents" WHERE "id" = ${p.id}`
    expect(String(raw[0].cpf).startsWith(PII_PREFIX)).toBe(true)
    expect(String(raw[0].rg).startsWith(PII_PREFIX)).toBe(true)
    expect(JSON.stringify(raw[0])).not.toContain(doc)
    expect(raw[0].renda).toBeNull()
    expect(raw[0].dataNascimento).toBeNull()
    expect(raw[0].cpfHash).toBe(blindIndex('cpf', doc))
    const found = await prisma.financeProponent.findFirst({ where: { tenantId, ...docWhere('cpf', doc) } })
    expect(found?.id).toBe(p.id)
    const open = openProponent(found!)
    expect(open.cpf).toBe(doc)
    expect(Number(open.renda)).toBe(7500.5)
  })

  it('ficha entregue aos bancos: dados em claro, sem colunas técnicas da cifra', async () => {
    const doc = cpf(2)
    const person = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Bruno Banco', cpf: doc, renda: 5000, dataNascimento: new Date('1990-01-01') }) })
    const fp = await prisma.financeProposal.create({ data: { tenantId, proponentId: person.id, vehicleValue: 50000, downPayment: 10000, amountRequested: 40000, installments: 36, status: 'SIMULACAO' } })
    const full = await loadFull(fp.id)
    expect(full.proponent.cpf).toBe(doc)
    const a = applicantFrom(full.proponent as unknown as Record<string, unknown>, null)
    expect(a.data.cpf).toBe(doc)
    expect(a.data.renda).toBe(5000)
    expect(a.data.dataNascimento).toBe('1990-01-01')
    for (const k of ['cpfHash', 'cnpjHash', 'rendaEnc', 'dataNascimentoEnc']) expect(k in a.data).toBe(false)
  })

  it('migração dos dados antigos: cifra o legado e, rodando de novo, não mexe em nada', async () => {
    const doc = cpf(3)
    const legacy = await prisma.financeProponent.create({ data: { tenantId, personType: 'PF', nomeCompleto: 'Carla Legado', cpf: doc, rg: '112233', renda: 4200, dataNascimento: new Date('1979-09-09') } })
    // Antes da migração a busca ainda acha (legado em claro).
    expect((await prisma.financeProponent.findFirst({ where: { tenantId, ...docWhere('cpf', doc) } }))?.id).toBe(legacy.id)
    const first = await sealLegacyProponents(prisma, { tenantId })
    expect(first.sealed).toBeGreaterThanOrEqual(1)
    const row = await prisma.financeProponent.findUniqueOrThrow({ where: { id: legacy.id } })
    expect(row.cpf?.startsWith(PII_PREFIX)).toBe(true)
    expect(row.renda).toBeNull()
    expect(row.cpfHash).toBe(blindIndex('cpf', doc))
    const open = openProponent(row)
    expect(open.cpf).toBe(doc)
    expect(open.rg).toBe('112233')
    expect(Number(open.renda)).toBe(4200)
    expect(open.dataNascimento?.toISOString().slice(0, 10)).toBe('1979-09-09')
    const again = await sealLegacyProponents(prisma, { tenantId })
    expect(again.sealed).toBe(0)
    expect((await prisma.financeProponent.findUniqueOrThrow({ where: { id: legacy.id } })).cpf).toBe(row.cpf)
  })

  it('apagar o cliente não apaga a evidência de consentimento', async () => {
    const doc = cpf(4)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Davi Consente', cpf: doc }) })
    const c = await prisma.financeConsent.create({ data: { tenantId, proponentId: p.id, type: 'TRATAMENTO_DADOS', granted: true, grantedAt: new Date(), legalBasis: 'CONSENTIMENTO' } })
    await keepConsentEvidence(tenantId, p)
    await prisma.financeProponent.delete({ where: { id: p.id } })
    const kept = await prisma.financeConsent.findUnique({ where: { id: c.id } })
    expect(kept).not.toBeNull()
    expect(kept?.proponentId).toBeNull()
    expect(kept?.subjectDocHash).toBe(blindIndex('cpf', doc))
  })

  it('exportação: devolve os dados em claro + consentimentos + fichas e registra na auditoria', async () => {
    const doc = cpf(5)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Elisa Exporta', cpf: doc, renda: 3100, email: 'elisa@exemplo.com' }) })
    await prisma.financeConsent.create({ data: { tenantId, proponentId: p.id, type: 'ENVIO_BANCO', granted: true, grantedAt: new Date(), sharedWith: ['Banco X'] } })
    await prisma.financeProposal.create({ data: { tenantId, proponentId: p.id, code: `FI-T-${run}-5`, vehicleValue: 60000, installments: 48, status: 'CANCELADA' } })
    const out = await exportTitular(tenantId, p.id, actor)
    expect(out.titular.dados.cpf).toBe(doc)
    expect(out.titular.dados.renda).toBe(3100)
    expect(out.titular.dados).not.toHaveProperty('cpfHash')
    expect(out.consentimentos[0]).toMatchObject({ tipo: 'ENVIO_BANCO', compartilhadoCom: ['Banco X'] })
    expect(out.fichas).toHaveLength(1)
    expect(await prisma.auditLog.count({ where: { action: 'LGPD_EXPORTAR_TITULAR', entityId: p.id, userId: actor.id } })).toBe(1)
  })

  it('anonimização: bloqueia com ficha em andamento; com ficha paga, apaga a pessoa e preserva a ficha', async () => {
    const doc = cpf(6)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Fábio Some', cpf: doc, rg: '445566', renda: 9000, email: 'fabio@exemplo.com', celular: '11977776666', logradouro: 'Rua Z' }) })
    const consent = await prisma.financeConsent.create({ data: { tenantId, proponentId: p.id, type: 'ENVIO_BANCO', granted: true, grantedAt: new Date() } })
    const paid = await prisma.financeProposal.create({ data: { tenantId, proponentId: p.id, code: `FI-T-${run}-6`, vehicleValue: 80000, amountRequested: 60000, installments: 48, status: 'APROVADA', fundingStatus: 'PAGO', contractNumber: 'CT-123', notes: 'Cliente ligou do 11977776666' } })
    const open = await prisma.financeProposal.create({ data: { tenantId, proponentId: p.id, code: `FI-T-${run}-6b`, vehicleValue: 80000, installments: 48, status: 'EM_ANALISE' } })
    const sub = await prisma.financeProposalSubmission.create({ data: { tenantId, proposalId: paid.id, status: 'APROVADA', mode: 'API' } })
    const hook = await prisma.financeWebhookEvent.create({ data: { provider: `teste-${run}`, eventId: `ev-${run}`, submissionId: sub.id, payload: { cpf: doc, nome: 'Fábio Some' } } })
    const doc1 = await prisma.financeProposalDocument.create({ data: { tenantId, proposalId: paid.id, proponentId: p.id, type: 'CNH', extracted: { cpf: doc } } })

    await expect(anonymizeTitular({ tenantId, proponentId: p.id, actor, reason: 'PEDIDO_TITULAR' })).rejects.toBeInstanceOf(LgpdError)
    await prisma.financeProposal.update({ where: { id: open.id }, data: { status: 'CANCELADA' } })

    const r = await anonymizeTitular({ tenantId, proponentId: p.id, actor, reason: 'PEDIDO_TITULAR', note: 'Protocolo 42' })
    expect(r).toMatchObject({ anonymized: true, proposals: 2 })

    const after = await prisma.financeProponent.findUniqueOrThrow({ where: { id: p.id } })
    expect(after.anonymizedAt).not.toBeNull()
    expect(after.nomeCompleto).toBe(ANONYMIZED_NAME)
    for (const k of ['cpf', 'cpfHash', 'rg', 'rendaEnc', 'email', 'celular', 'logradouro'] as const) expect(after[k]).toBeNull()
    const raw = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "finance_proponents" WHERE "id" = ${p.id}`
    expect(JSON.stringify(raw[0])).not.toMatch(/Fábio|fabio@|11977776666|445566/)

    // Ficha paga e valores intactos; texto livre e link do cliente somem.
    const paidAfter = await prisma.financeProposal.findUniqueOrThrow({ where: { id: paid.id } })
    expect(paidAfter).toMatchObject({ fundingStatus: 'PAGO', contractNumber: 'CT-123', installments: 48, notes: null })
    expect(Number(paidAfter.amountRequested)).toBe(60000)
    // Evidência de consentimento fica, ligada ao índice cego.
    expect((await prisma.financeConsent.findUniqueOrThrow({ where: { id: consent.id } })).subjectDocHash).toBe(blindIndex('cpf', doc))
    // Webhook e dados lidos do documento apagados.
    const hookAfter = await prisma.financeWebhookEvent.findUniqueOrThrow({ where: { id: hook.id } })
    expect(hookAfter.payload).toEqual(PURGED_PAYLOAD)
    expect(hookAfter.payloadPurgedAt).not.toBeNull()
    expect((await prisma.financeProposalDocument.findUniqueOrThrow({ where: { id: doc1.id } })).extracted).toBeNull()
    // Auditoria + linha do tempo.
    expect(await prisma.auditLog.count({ where: { action: 'LGPD_ANONIMIZAR_TITULAR', entityId: p.id } })).toBe(1)
    expect(await prisma.financeProposalEvent.count({ where: { proposalId: paid.id, message: { contains: 'anonimizados' } } })).toBe(1)
    // Segunda vez: recusa.
    await expect(anonymizeTitular({ tenantId, proponentId: p.id, actor, reason: 'PEDIDO_TITULAR' })).rejects.toMatchObject({ status: 409 })
  })

  it('retenção de webhooks: apaga o conteúdo bruto vencido e mantém o recente', async () => {
    const old = await prisma.financeWebhookEvent.create({ data: { tenantId, provider: `ret-${run}`, eventId: `old-${run}`, payload: { cpf: '000' }, createdAt: new Date(Date.now() - 120 * 86_400_000) } })
    const recent = await prisma.financeWebhookEvent.create({ data: { tenantId, provider: `ret-${run}`, eventId: `new-${run}`, payload: { cpf: '111' } } })
    expect(await purgeWebhookPayloads(new Date(), 10_000)).toBeGreaterThanOrEqual(1)
    expect((await prisma.financeWebhookEvent.findUniqueOrThrow({ where: { id: old.id } })).payload).toEqual(PURGED_PAYLOAD)
    expect((await prisma.financeWebhookEvent.findUniqueOrThrow({ where: { id: recent.id } })).payload).toEqual({ cpf: '111' })
  })
})
