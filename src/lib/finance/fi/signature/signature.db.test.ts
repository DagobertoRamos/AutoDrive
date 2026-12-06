// =============================================================================
// Assinatura eletrônica — jornada com Postgres real e a ZapSign simulada (fetch).
//   FI_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_fi_test npx vitest run src/lib/finance/fi
// Sem a variável, a suíte é pulada.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const DB = vi.hoisted(() => {
  const url = process.env.FI_TEST_DATABASE_URL
  if (url) { process.env.DATABASE_URL = url; process.env.DIRECT_URL = url }
  process.env.FINANCE_ENCRYPTION_KEY = 'chave-de-teste-da-assinatura-123'
  process.env.FINANCE_WEBHOOK_SECRET = 'segredo-de-teste-com-mais-de-16'
  return url
})

vi.mock('@/services/notification.service', () => ({ notify: vi.fn(async () => {}), notifyMany: vi.fn(async () => {}) }))
// Arquivos privados em memória (o teste não escreve em disco nem no Blob).
vi.mock('@/lib/storage/private-files', async (orig) => {
  const actual = await orig<typeof import('@/lib/storage/private-files')>()
  const files = new Map<string, Buffer>()
  return {
    ...actual,
    savePrivateFile: vi.fn(async (folder: string, name: string, _mime: string, bytes: Buffer) => { const key = `/uploads/${folder}/${name}-${files.size}`; files.set(key, bytes); return { key, name } }),
    readPrivateFile: vi.fn(async (key: string) => (files.has(key) ? { body: files.get(key)!, contentType: 'application/pdf' } : null)),
    deletePrivateFile: vi.fn(async (key: string) => { files.delete(key) }),
  }
})

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { tenantWebhookKey } from '../gateway/webhook-keys'
import { buildPortalView } from '../portal'
import { saveSignatureCredential, testSignatureCredential } from './credentials'
import { cancelSignature, refreshSignature, sendContractForSignature } from './service'
import { readSignatureState } from './state-core'
import { handleSignatureWebhook } from './webhook'
import { __setZapsignFetchForTests } from './zapsign'
import { ZAPSIGN_SANDBOX_URL } from './zapsign-core'

const run = randomUUID().slice(0, 8)
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
let tenantId = ''
let otherTenantId = ''
let actor = { id: '', name: 'Teste Assinatura', role: 'ADM' }
const ids: Record<string, string> = {}

// ── ZapSign simulada: guarda os documentos criados e responde como a API v1 ──
interface FakeDoc { token: string; status: string; external_id: string; signers: { token: string; name: string; external_id: string; status: string; sign_url: string; signed_at: string | null }[] }
const zap = { docs: new Map<string, FakeDoc>(), calls: [] as { method: string; path: string; body: Record<string, unknown> | null; auth: string }[], tokenOk: true }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
__setZapsignFetchForTests(async (url, init) => {
  const path = url.replace(ZAPSIGN_SANDBOX_URL, '')
  const body = init.body ? JSON.parse(String(init.body)) : null
  zap.calls.push({ method: String(init.method), path, body, auth: String((init.headers as Record<string, string>).Authorization) })
  if (!zap.tokenOk) return json(401, { detail: 'Invalid token' })
  if (init.method === 'POST' && path === '/api/v1/docs/') {
    const token = randomUUID()
    const doc: FakeDoc = {
      token, status: 'pending', external_id: body.external_id,
      signers: body.signers.map((s: { name: string; external_id: string }) => { const t = randomUUID(); return { token: t, name: s.name, external_id: s.external_id, status: 'new', sign_url: `https://sandbox.app.zapsign.com.br/verificar/${t}`, signed_at: null } }),
    }
    zap.docs.set(token, doc)
    return json(200, doc)
  }
  const m = path.match(/^\/api\/v1\/docs\/([^/]+)\/$/)
  if (init.method === 'GET' && m) return zap.docs.has(m[1]) ? json(200, { ...zap.docs.get(m[1]), signers: zap.docs.get(m[1])!.signers.map(({ sign_url: _u, ...s }) => s) }) : json(404, { detail: 'Not found' })
  if (init.method === 'GET' && path.startsWith('/api/v1/docs/?')) return json(200, { results: [] })
  if (init.method === 'POST' && path === '/api/v1/refuse/') { const d = zap.docs.get(body.doc_token)!; d.status = 'rejected'; return json(200, { message: 'ok' }) }
  return json(404, {})
})
const signAll = (token: string) => { const d = zap.docs.get(token)!; d.status = 'signed'; d.signers.forEach((s) => { s.status = 'signed'; s.signed_at = new Date().toISOString() }) }

async function approvedProposal(extra: Record<string, unknown> = {}) {
  const p = await prisma.financeProposal.create({
    data: { tenantId, proponentId: ids.person, vehicleValue: 100000, downPayment: 20000, amountRequested: 80000, installments: 48, status: 'APROVADA', selectedSubmissionId: `sel-${randomUUID()}`, code: `FI-T-${randomUUID().slice(0, 6)}`, createdById: actor.id, ...extra },
  })
  return p.id
}
const pdfFile = () => new File([new Uint8Array(PDF)], 'contrato-loja.pdf', { type: 'application/pdf' })
const webhook = (tenant: string, body: unknown, key?: string) => {
  const raw = JSON.stringify(body)
  return handleSignatureWebhook('zapsign', tenant, raw, key === undefined ? {} : { 'x-autodrive-key': key }, process.env.FINANCE_WEBHOOK_SECRET)
}

describe.runIf(!!DB)('Assinatura eletrônica — jornada (Postgres real, ZapSign simulada)', () => {
  beforeAll(async () => {
    const t = await prisma.tenant.create({ data: { publicId: `SG-${run}`, slug: `sg-${run}`, name: `Loja Assinatura ${run}` } })
    const t2 = await prisma.tenant.create({ data: { publicId: `SG2-${run}`, slug: `sg2-${run}`, name: `Outra loja ${run}` } })
    tenantId = t.id; otherTenantId = t2.id
    const u = await prisma.user.create({ data: { name: 'Teste Assinatura', email: `sg-${run}@teste.local`, passwordHash: 'x', tenantId, role: 'ADM', status: 'ATIVO' } })
    actor = { id: u.id, name: u.name, role: 'ADM' }
    ids.person = (await prisma.financeProponent.create({ data: { tenantId, personType: 'PF', nomeCompleto: 'João da Silva', cpf: '52998224725', celular: '11999990000', email: 'joao@exemplo.com' } })).id
  })
  afterAll(async () => { __setZapsignFetchForTests(null); await prisma.$disconnect() })

  it('sem conta configurada: recusa com o caminho para configurar', async () => {
    const id = await approvedProposal()
    await expect(sendContractForSignature(id, { file: pdfFile() }, actor)).rejects.toMatchObject({ code: 'SEM_ASSINATURA' })
  })

  it('credencial cifrada da loja + teste de conexão de verdade', async () => {
    await expect(saveSignatureCredential(tenantId, { provider: 'zapsign', environment: 'HOMOLOGACAO', fields: {} }, actor)).rejects.toMatchObject({ status: 422 })
    await expect(saveSignatureCredential(tenantId, { provider: 'clicksign', environment: 'HOMOLOGACAO', fields: { apiToken: 'x' } }, actor)).rejects.toMatchObject({ status: 409 })
    const { id } = await saveSignatureCredential(tenantId, { provider: 'zapsign', environment: 'HOMOLOGACAO', fields: { apiToken: 'token-da-loja-1' } }, actor)
    const row = await prisma.financeCredential.findUniqueOrThrow({ where: { id } })
    expect(row).toMatchObject({ bankId: null, label: 'assinatura:zapsign', environment: 'HOMOLOGACAO' })
    expect(row.secretsEncrypted).not.toContain('token-da-loja-1')
    expect(JSON.stringify(row.maskedHints)).not.toContain('token-da-loja-1')
    // Editar sem o token mantém o atual.
    await saveSignatureCredential(tenantId, { provider: 'zapsign', environment: 'HOMOLOGACAO', fields: { authMode: 'assinaturaTela-tokenSms' } }, actor)
    expect(await prisma.financeCredential.count({ where: { tenantId, label: 'assinatura:zapsign' } })).toBe(1)

    zap.tokenOk = false
    expect(await testSignatureCredential(tenantId, id, actor)).toMatchObject({ ok: false })
    zap.tokenOk = true
    expect(await testSignatureCredential(tenantId, id, actor)).toMatchObject({ ok: true })
    expect(zap.calls.at(-1)).toMatchObject({ method: 'GET', path: '/api/v1/docs/?page=1', auth: 'Bearer token-da-loja-1' })
    expect(await prisma.financeIntegrationLog.count({ where: { tenantId, adapterKey: 'assinatura:zapsign', action: 'TESTAR_CONEXAO' } })).toBe(2)
  })

  it('jornada: envia o PDF → link no portal → webhook confirma no provedor → formalização ASSINADA', async () => {
    const id = await approvedProposal()
    // Antes da proposta escolhida, não envia.
    const early = await approvedProposal({ status: 'EM_ANALISE', selectedSubmissionId: null })
    await expect(sendContractForSignature(early, { file: pdfFile() }, actor)).rejects.toMatchObject({ code: 'SEM_PROPOSTA' })

    const view = await sendContractForSignature(id, { file: pdfFile(), notifyEmail: true }, actor)
    expect(view).toMatchObject({ provider: 'zapsign', status: 'ENVIADO', open: true, fileName: 'contrato-loja.pdf' })
    const sent = zap.calls.find((c) => c.method === 'POST' && c.path === '/api/v1/docs/' && c.body?.external_id === id)!
    expect(sent.auth).toBe('Bearer token-da-loja-1')
    expect(Buffer.from(String(sent.body!.base64_pdf), 'base64').equals(PDF)).toBe(true)
    expect(sent.body!.signers).toEqual([expect.objectContaining({ name: 'João da Silva', email: 'joao@exemplo.com', auth_mode: 'assinaturaTela-tokenSms', external_id: 'cliente' })])

    let p = await prisma.financeProposal.findUniqueOrThrow({ where: { id } })
    expect(p.formalizationStatus).toBe('AGUARDANDO_ASSINATURA')
    const state = readSignatureState(p.originMeta)!
    const doc = zap.docs.get(state.envelopeId)!
    expect(await prisma.financeProposalDocument.count({ where: { proposalId: id, type: 'CONTRATO', status: 'ENVIADO' } })).toBe(1)
    const portal = await buildPortalView(id)
    expect(portal).toMatchObject({ step: 'ASSINATURA', signUrl: doc.signers[0].sign_url })

    // Segundo envio com um aberto: bloqueado.
    await expect(sendContractForSignature(id, { file: pdfFile() }, actor)).rejects.toMatchObject({ code: 'ASSINATURA_ABERTA' })

    const key = tenantWebhookKey(process.env.FINANCE_WEBHOOK_SECRET!, tenantId, 'assinatura-zapsign')
    const signedBody = { event_type: 'doc_signed', token: doc.token, external_id: id, status: 'signed', signers: [] }
    // Sem a chave da loja / com a chave de outra loja: 401.
    expect((await webhook(tenantId, signedBody)).status).toBe(401)
    expect((await webhook(tenantId, signedBody, tenantWebhookKey(process.env.FINANCE_WEBHOOK_SECRET!, otherTenantId, 'assinatura-zapsign'))).status).toBe(401)
    // Webhook autêntico, mas a ZapSign ainda diz "pendente": nada é marcado como assinado.
    const forged = await webhook(tenantId, signedBody, key)
    expect(forged.status).toBe(200)
    p = await prisma.financeProposal.findUniqueOrThrow({ where: { id } })
    expect(p.formalizationStatus).toBe('AGUARDANDO_ASSINATURA')
    expect(readSignatureState(p.originMeta)!.status).toBe('ENVIADO')

    // O cliente assina de verdade: o webhook confirma no provedor e a ficha avança.
    signAll(doc.token)
    const body2 = { ...signedBody, last_update_at: new Date().toISOString() }
    const r = await webhook(tenantId, body2, key)
    expect(r.body.results).toEqual([expect.objectContaining({ processed: true })])
    p = await prisma.financeProposal.findUniqueOrThrow({ where: { id } })
    expect(p.formalizationStatus).toBe('ASSINADA')
    expect(p.contractSignedAt).toBeTruthy()
    const after = readSignatureState(p.originMeta)!
    expect(after.status).toBe('ASSINADO')
    expect(after.signers[0]).toMatchObject({ status: 'ASSINOU', signUrl: doc.signers[0].sign_url })
    expect((await buildPortalView(id))).toMatchObject({ step: 'CONTRATO_ASSINADO', signUrl: null })

    // Reenvio idêntico: deduplicado.
    expect((await webhook(tenantId, body2, key)).body.results).toEqual([expect.objectContaining({ duplicate: true })])

    // Linha do tempo, auditoria e log técnico.
    const tl = await prisma.financeProposalEvent.findMany({ where: { proposalId: id, type: 'FORMALIZATION' }, orderBy: { createdAt: 'asc' }, select: { message: true, source: true } })
    expect(tl.some((e) => /enviado para assinatura eletrônica \(ZapSign\)/.test(e.message ?? ''))).toBe(true)
    expect(tl.some((e) => e.source === 'WEBHOOK' && /assinou o contrato/.test(e.message ?? ''))).toBe(true)
    expect(tl.some((e) => /Contrato assinado/.test(e.message ?? ''))).toBe(true)
    const audits = (await prisma.auditLog.findMany({ where: { entityId: id }, select: { action: true } })).map((a) => a.action)
    expect(audits).toEqual(expect.arrayContaining(['FI_ASSINATURA_ENVIADA', 'FI_ASSINATURA_ASSINADO', 'FI_FORMALIZATION_ASSINADA']))
    expect(await prisma.financeIntegrationLog.count({ where: { proposalId: id, adapterKey: 'assinatura:zapsign', action: 'ASSINATURA_ENVIO', status: 'OK' } })).toBe(1)
  })

  it('isolamento: webhook com a chave de outra loja não toca a ficha desta loja', async () => {
    const id = await approvedProposal()
    await sendContractForSignature(id, { file: pdfFile() }, actor)
    const st = readSignatureState((await prisma.financeProposal.findUniqueOrThrow({ where: { id } })).originMeta)!
    signAll(st.envelopeId)
    const otherKey = tenantWebhookKey(process.env.FINANCE_WEBHOOK_SECRET!, otherTenantId, 'assinatura-zapsign')
    const r = await webhook(otherTenantId, { event_type: 'doc_signed', token: st.envelopeId, external_id: id, status: 'signed' }, otherKey)
    expect(r.body.results).toEqual([expect.objectContaining({ processed: false, error: expect.stringContaining('Nenhuma ficha') })])
    expect((await prisma.financeProposal.findUniqueOrThrow({ where: { id } })).formalizationStatus).toBe('AGUARDANDO_ASSINATURA')
    // O botão "Atualizar" (consulta com a credencial da loja) aplica.
    const res = await refreshSignature(id, actor, 'MANUAL')
    expect(res).toMatchObject({ changed: true, view: { status: 'ASSINADO' } })
    expect((await prisma.financeProposal.findUniqueOrThrow({ where: { id } })).formalizationStatus).toBe('ASSINADA')
  })

  it('cancelar: avisa o provedor, encerra o link e devolve a formalização para "em andamento"', async () => {
    // Contrato já anexado à ficha (PDF) em vez de upload.
    const id = await approvedProposal()
    const d = await prisma.financeProposalDocument.create({ data: { tenantId, proposalId: id, type: 'CONTRATO', createdById: actor.id } })
    const { attachDocumentFile } = await import('../documents')
    await attachDocumentFile(d.id, pdfFile(), 'INTERNO', actor.id)
    const sent = await sendContractForSignature(id, { documentId: d.id }, actor)
    expect(sent.documentId).toBe(d.id)
    await expect(cancelSignature(id, '', actor)).rejects.toMatchObject({ status: 422 })
    const v = await cancelSignature(id, 'Contrato com valor errado', actor)
    expect(v).toMatchObject({ status: 'CANCELADO', open: false, reason: 'Contrato com valor errado' })
    const st = readSignatureState((await prisma.financeProposal.findUniqueOrThrow({ where: { id } })).originMeta)!
    expect(zap.calls.at(-1)).toMatchObject({ path: '/api/v1/refuse/', body: { doc_token: st.envelopeId, rejected_reason: 'Contrato com valor errado', notify_signer: true } })
    const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id } })
    expect(p.formalizationStatus).toBe('EM_ANDAMENTO')
    expect((await buildPortalView(id)).signUrl).toBeNull()
    // Depois de cancelar, pode mandar outro.
    expect((await sendContractForSignature(id, { documentId: d.id }, actor)).status).toBe('ENVIADO')
  })

  it('arquivo que não é PDF é recusado', async () => {
    const id = await approvedProposal()
    const fake = new File([new Uint8Array(Buffer.from('não sou pdf'))], 'contrato.pdf', { type: 'application/pdf' })
    await expect(sendContractForSignature(id, { file: fake }, actor)).rejects.toMatchObject({ code: 'CONTRATO_PDF' })
  })
})
