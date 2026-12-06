import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import {
  buildZapsignCreateBody, defaultAuthMode, parseZapsignDoc, parseZapsignWebhook, zapsignErrorMessage, zapsignPhone, ZAPSIGN_PRODUCTION_URL, ZAPSIGN_SANDBOX_URL,
} from './zapsign-core'
import { __setZapsignFetchForTests, ZapsignProvider, zapsignBaseUrl } from './zapsign'
import {
  customerSignUrl, formalizationTargetFor, initialSignatureState, mergeEnvelope, readSignatureState, signersFromProposal, withSignatureState,
} from './state-core'
import { SIGNATURE_PROVIDER_INFO, isSignatureCredentialLabel } from './specs'
import { SignatureError, type EnvelopeInput, type SignatureContext } from './types'

const input: EnvelopeInput = {
  name: 'Contrato de financiamento FI-2026-000001',
  externalId: 'prop_1',
  document: { fileName: 'contrato.pdf', base64: 'data:application/pdf;base64,JVBERi0xLjQK' },
  signers: [
    { ref: 'cliente', name: 'João da Silva', email: 'joao@exemplo.com', phone: '(11) 99999-0000', cpf: '52998224725', role: 'Comprador' },
    { ref: 'cocomprador', name: 'Maria da Silva', email: null, phone: '5511988880000', role: 'Co-comprador' },
  ],
  notify: { email: true, whatsapp: false },
  brandName: 'Loja Teste',
  deadline: new Date('2026-11-30T12:00:00Z'),
}
const ctx: SignatureContext = { tenantId: 't1', environment: 'HOMOLOGACAO', credentials: { apiToken: 'tok-123' }, correlationId: 'c1' }

// Resposta documentada de "Create document via Upload" (docs.zapsign.com.br).
const created = {
  open_id: 5, token: 'eb9c367a-e62f-4992-8360-b0219deaeecc', status: 'pending', name: 'Contrato', original_file: 'https://zapsign.s3.amazonaws.com/x.pdf', signed_file: null,
  signers: [
    { token: '921c115d-4a6e-445d-bdca-03fadedbbc0b', sign_url: 'https://app.zapsign.co/verificar/921c115d-4a6e-445d-bdca-03fadedbbc0b', status: 'new', name: 'João da Silva', external_id: 'cliente', signed_at: null },
    { token: '07fb0a0a-4b7d-49a5-bd7b-4958265c4e46', sign_url: 'https://app.zapsign.co/verificar/07fb0a0a-4b7d-49a5-bd7b-4958265c4e46', status: 'new', name: 'Maria da Silva', external_id: 'cocomprador', signed_at: null },
  ],
}

describe('ZapSign — montadores puros', () => {
  it('monta o corpo do POST /api/v1/docs/ conforme a documentação', () => {
    const b = buildZapsignCreateBody(input)
    expect(b).toMatchObject({ name: input.name, base64_pdf: 'JVBERi0xLjQK', external_id: 'prop_1', lang: 'pt-br', disable_signer_emails: false, brand_name: 'Loja Teste', date_limit_to_sign: '2026-11-30' })
    expect(b.signers[0]).toMatchObject({
      name: 'João da Silva', email: 'joao@exemplo.com', phone_country: '55', phone_number: '11999990000', auth_mode: 'assinaturaTela-tokenEmail',
      send_automatic_email: true, send_automatic_whatsapp: false, lock_name: true, lock_email: true, lock_phone: true, external_id: 'cliente', qualification: 'Comprador',
    })
    // Sem e-mail: código por SMS, sem e-mail automático; CPF não vai ao provedor (minimização).
    expect(b.signers[1]).toMatchObject({ phone_number: '11988880000', auth_mode: 'assinaturaTela-tokenSms', send_automatic_email: false })
    expect(b.signers[1]).not.toHaveProperty('email')
    expect(JSON.stringify(b)).not.toContain('52998224725')
  })

  it('aviso só pelo portal: desliga e-mails do provedor; WhatsApp só com celular', () => {
    const b = buildZapsignCreateBody({ ...input, notify: { email: false, whatsapp: true } })
    expect(b.disable_signer_emails).toBe(true)
    expect(b.signers.every((s) => s.send_automatic_email === false && s.send_automatic_whatsapp === true)).toBe(true)
  })

  it('autenticação: respeita o modo escolhido pela loja só se for um modo documentado', () => {
    expect(defaultAuthMode({ email: 'a@b.c' }, 'assinaturaTela-tokenWhatsapp')).toBe('assinaturaTela-tokenWhatsapp')
    expect(defaultAuthMode({ email: 'a@b.c' }, 'qualquerCoisa')).toBe('assinaturaTela-tokenEmail')
    expect(defaultAuthMode({})).toBe('assinaturaTela')
    expect(zapsignPhone('1199')).toBeNull()
  })

  it('lê a resposta: token, links dos signatários e situação', () => {
    const env = parseZapsignDoc(created)!
    expect(env).toMatchObject({ envelopeId: created.token, status: 'ENVIADO', signedFileUrl: null })
    expect(env.signers.map((s) => [s.ref, s.status, s.signUrl])).toEqual([
      ['cliente', 'PENDENTE', created.signers[0].sign_url], ['cocomprador', 'PENDENTE', created.signers[1].sign_url],
    ])
    const partial = parseZapsignDoc({ ...created, signers: [{ ...created.signers[0], status: 'signed' }, { ...created.signers[1], status: 'link-opened' }] })!
    expect(partial.status).toBe('PARCIAL')
    expect(partial.signers[1].status).toBe('ABRIU')
    expect(parseZapsignDoc({ ...created, status: 'signed', signed_file: 'https://zapsign.s3.amazonaws.com/y.pdf' })).toMatchObject({ status: 'ASSINADO', signedFileUrl: 'https://zapsign.s3.amazonaws.com/y.pdf' })
    expect(parseZapsignDoc({ ...created, status: 'recusado', rejected_reason: 'Valor errado' })).toMatchObject({ status: 'RECUSADO', reason: 'Valor errado' })
    expect(parseZapsignDoc({ ...created, deleted: true })!.status).toBe('CANCELADO')
    // Link que não é https é descartado (não vai ao portal).
    expect(parseZapsignDoc({ ...created, signers: [{ ...created.signers[0], sign_url: 'http://x' }] })!.signers[0].signUrl).toBeNull()
    expect(parseZapsignDoc({ status: 'pending' })).toBeNull()
  })

  it('mensagens de erro da ZapSign', () => {
    expect(zapsignErrorMessage({ message: 'Token inválido' })).toBe('Token inválido')
    expect(zapsignErrorMessage({ signers: ['campo obrigatório'] })).toBe('signers: campo obrigatório')
    expect(zapsignErrorMessage(null)).toBeNull()
  })

  it('webhook: tipos documentados viram situação; sem id, usa o hash do corpo', () => {
    const body = { event_type: 'doc_signed', external_id: 'prop_1', ...created, status: 'pending' }
    const raw = JSON.stringify(body)
    const [ev] = parseZapsignWebhook(body, raw)
    expect(ev).toMatchObject({ envelopeId: created.token, externalId: 'prop_1', type: 'doc_signed', status: 'PARCIAL', eventId: `sha256:${createHash('sha256').update(raw).digest('hex')}` })
    expect(parseZapsignWebhook({ ...body, status: 'signed' }, 'x')[0].status).toBe('ASSINADO')
    expect(parseZapsignWebhook({ ...body, event_type: 'doc_refused' }, 'x')[0].status).toBe('RECUSADO')
    expect(parseZapsignWebhook({ ...body, event_type: 'doc_deleted' }, 'x')[0].status).toBe('CANCELADO')
    // Exemplo oficial de doc_expired vem sem event_type e com external_id "None".
    expect(parseZapsignWebhook({ token: created.token, status: 'pending', external_id: 'None' }, 'x')[0]).toMatchObject({ type: 'doc_expired', status: 'EXPIRADO', externalId: null })
    expect(parseZapsignWebhook({ ...body, event_type: 'doc_viewed' }, 'x')[0].status).toBeNull()
    expect(parseZapsignWebhook([], '[]')).toEqual([])
  })
})

describe('ZapSign — transporte (fetch simulado)', () => {
  afterEach(() => __setZapsignFetchForTests(null))
  const zap = new ZapsignProvider()

  it('usa o host do ambiente e o token da LOJA (Bearer) + User-Agent', async () => {
    expect(zapsignBaseUrl(ctx)).toBe(ZAPSIGN_SANDBOX_URL)
    expect(zapsignBaseUrl({ ...ctx, environment: 'PRODUCAO' })).toBe(ZAPSIGN_PRODUCTION_URL)
    const calls: { url: string; init: RequestInit }[] = []
    __setZapsignFetchForTests(async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(created), { status: 200 }) })
    const env = await zap.createEnvelope(input, ctx)
    expect(env.envelopeId).toBe(created.token)
    expect(calls[0].url).toBe(`${ZAPSIGN_SANDBOX_URL}/api/v1/docs/`)
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer tok-123', 'User-Agent': expect.any(String), 'Content-Type': 'application/json' })
    expect(JSON.parse(String(calls[0].init.body)).external_id).toBe('prop_1')
  })

  it('consulta, cancela e cadastra webhook nos caminhos documentados', async () => {
    const calls: { url: string; body: unknown }[] = []
    __setZapsignFetchForTests(async (url, init) => {
      calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
      if (url.endsWith('/api/v1/user/company/webhook/')) return new Response(JSON.stringify({ id: 77 }), { status: 200 })
      if (url.endsWith('/api/v1/refuse/')) return new Response(JSON.stringify({ message: 'Document successfully refused.' }), { status: 200 })
      return new Response(JSON.stringify(created), { status: 200 })
    })
    await zap.getEnvelope(created.token, ctx)
    await zap.cancelEnvelope(created.token, 'Contrato errado', ctx)
    expect(await zap.registerWebhook('https://app.test/api/webhook/signature/zapsign?l=t1', { header: 'x-autodrive-key', value: 'K' }, ctx)).toBe('77')
    expect(calls.map((c) => c.url.replace(ZAPSIGN_SANDBOX_URL, ''))).toEqual([
      `/api/v1/docs/${created.token}/`, '/api/v1/refuse/', '/api/v1/user/company/webhook/', '/api/v1/user/company/webhook/header/',
    ])
    expect(calls[1].body).toEqual({ doc_token: created.token, rejected_reason: 'Contrato errado', notify_signer: true })
    expect(calls[2].body).toEqual({ url: 'https://app.test/api/webhook/signature/zapsign?l=t1', type: '' })
    expect(calls[3].body).toEqual({ id: 77, headers: [{ name: 'x-autodrive-key', value: 'K' }] })
  })

  it('erros: token recusado, dados inválidos, limite e falha de rede ao criar ("conferir antes de reenviar")', async () => {
    const reply = (status: number, body: unknown) => __setZapsignFetchForTests(async () => new Response(JSON.stringify(body), { status }))
    reply(401, { detail: 'Invalid token' })
    await expect(zap.testConnection(ctx)).rejects.toMatchObject({ code: 'NAO_AUTORIZADO' })
    reply(403, { message: 'document_already_signed' })
    await expect(zap.cancelEnvelope('x', 'r', ctx)).rejects.toMatchObject({ code: 'DADOS_INVALIDOS' })
    reply(400, { message: 'base64_pdf inválido' })
    await expect(zap.createEnvelope(input, ctx)).rejects.toMatchObject({ code: 'DADOS_INVALIDOS', message: expect.stringContaining('base64_pdf inválido') })
    reply(429, {})
    await expect(zap.getEnvelope('x', ctx)).rejects.toMatchObject({ code: 'LIMITE' })
    __setZapsignFetchForTests(async () => { throw new TypeError('fetch failed') })
    const err = await zap.createEnvelope(input, ctx).catch((e) => e)
    expect(err).toBeInstanceOf(SignatureError)
    expect(err).toMatchObject({ code: 'INDISPONIVEL', delivered: 'TALVEZ' })
    await expect(zap.createEnvelope(input, { ...ctx, credentials: {} })).rejects.toMatchObject({ code: 'CREDENCIAL' })
  })

  it('webhook: só aceita com o cabeçalho da chave DA LOJA', () => {
    expect(zap.verifyWebhook('{}', { 'x-autodrive-key': 'CHAVE-LOJA' }, 'CHAVE-LOJA')).toBe(true)
    expect(zap.verifyWebhook('{}', { 'x-autodrive-key': 'CHAVE-OUTRA' }, 'CHAVE-LOJA')).toBe(false)
    expect(zap.verifyWebhook('{}', {}, 'CHAVE-LOJA')).toBe(false)
    expect(zap.verifyWebhook('{}', { 'x-autodrive-key': '' }, '')).toBe(false)
  })
})

describe('Estado da assinatura na ficha', () => {
  const env = parseZapsignDoc(created)!
  const base = initialSignatureState(env, { provider: 'zapsign', providerName: 'ZapSign', environment: 'HOMOLOGACAO', documentId: 'doc1', fileName: 'contrato.pdf', signers: input.signers }, new Date('2026-10-15T12:00:00Z'))

  it('guarda em originMeta.assinatura sem apagar o resto e lê de volta', () => {
    const meta = withSignatureState({ utm_source: 'site', formalizacao: { url: 'https://banco' } }, base)
    expect(meta).toMatchObject({ utm_source: 'site', formalizacao: { url: 'https://banco' } })
    expect(readSignatureState(meta)).toEqual(base)
    expect(readSignatureState({ assinatura: { provider: 'zapsign', envelopeId: 'x', status: 'INVENTADO' } })).toBeNull()
    expect(readSignatureState(null)).toBeNull()
  })

  it('link do portal: o do comprador, só enquanto ele não assinou', () => {
    expect(customerSignUrl(base)).toBe(created.signers[0].sign_url)
    const signed = mergeEnvelope(base, { ...env, status: 'PARCIAL', signers: [{ ...env.signers[0], status: 'ASSINOU' }, env.signers[1]] }).state
    expect(customerSignUrl(signed)).toBeNull()
    expect(customerSignUrl({ ...base, status: 'CANCELADO' })).toBeNull()
  })

  it('evento atrasado não reabre envelope encerrado; link guardado é mantido', () => {
    const done = mergeEnvelope(base, { ...env, status: 'ASSINADO' }).state
    const late = mergeEnvelope(done, { ...env, status: 'ENVIADO', signers: env.signers.map((s) => ({ ...s, signUrl: null })) })
    expect(late.state.status).toBe('ASSINADO')
    expect(late.state.signers[1].signUrl).toBe(created.signers[1].sign_url)
    expect(mergeEnvelope(base, env).changed).toBe(false)
  })

  it('formalização acompanha a assinatura respeitando a máquina de estados', () => {
    expect(formalizationTargetFor('ASSINADO', 'AGUARDANDO_ASSINATURA')).toMatchObject({ to: 'ASSINADA' })
    expect(formalizationTargetFor('ASSINADO', 'ASSINADA')).toBeNull()
    expect(formalizationTargetFor('RECUSADO', 'AGUARDANDO_ASSINATURA')).toMatchObject({ to: 'COM_PENDENCIA' })
    expect(formalizationTargetFor('EXPIRADO', 'AGUARDANDO_ASSINATURA')).toMatchObject({ to: 'COM_PENDENCIA' })
    expect(formalizationTargetFor('CANCELADO', 'AGUARDANDO_ASSINATURA')).toMatchObject({ to: 'EM_ANDAMENTO' })
    expect(formalizationTargetFor('PARCIAL', 'AGUARDANDO_ASSINATURA')).toBeNull()
  })

  it('signatários da ficha: PF, PJ pelo representante, e o que falta', () => {
    const pf = signersFromProposal({ personType: 'PF', nomeCompleto: 'João da Silva', email: 'j@x.com', celular: '11999990000', cpf: '529.982.247-25' }, null)
    expect(pf).toEqual({ problems: [], signers: [{ ref: 'cliente', name: 'João da Silva', email: 'j@x.com', phone: '11999990000', cpf: '52998224725', role: 'Comprador' }] })
    const pj = signersFromProposal({ personType: 'PJ', razaoSocial: 'ACME Ltda', representanteNome: 'Ana Souza', representanteCpf: '11144477735', email: 'a@acme.com' }, null)
    expect(pj.signers[0]).toMatchObject({ name: 'Ana Souza', cpf: '11144477735', role: 'Comprador (representante de ACME Ltda)' })
    const bad = signersFromProposal({ personType: 'PF', nomeCompleto: 'João', email: null, celular: null }, { personType: 'PF', nomeCompleto: 'Maria Souza', email: 'm@x.com' })
    expect(bad.problems).toEqual(['Informe o nome completo do cliente.', 'Informe e-mail ou celular do cliente para a assinatura.'])
    expect(bad.signers.map((s) => s.ref)).toEqual(['cocomprador'])
  })

  it('catálogo: só a ZapSign integrada; os demais aparecem como "em breve"', () => {
    expect(SIGNATURE_PROVIDER_INFO.filter((p) => p.integrated).map((p) => p.key)).toEqual(['zapsign'])
    expect(SIGNATURE_PROVIDER_INFO.map((p) => p.key)).toEqual(['zapsign', 'clicksign', 'd4sign', 'autentique', 'docusign'])
    expect(isSignatureCredentialLabel('assinatura:zapsign')).toBe(true)
    expect(isSignatureCredentialLabel('Conta principal')).toBe(false)
  })
})

