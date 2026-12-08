import { describe, expect, it } from 'vitest'
import {
  buildCrmRecord, intoBusinessHours, mapUnidasStage, nextStep, normalizeSnapshot, parseBrl,
  phoneE164Digits, renderTemplate, sanitizeTemplates, DEFAULT_TEMPLATES, fmtSp, proximoContatoUnidas, veiculoValido, FRASE_SEM_VEICULO, templateDaTentativa,
} from '@/lib/integrations/unidas-crm-core'

// 24/11/2026 é terça. 17:03 em SP = 20:03 UTC.
const terca1703 = new Date('2026-11-24T20:03:00Z')

describe('normalizeSnapshot', () => {
  it('aceita a ficha e limpa o código', () => {
    const r = normalizeSnapshot({ unidasId: 'Lead nº 5233209', nome: '  Lauane ', valorAnunciado: 'R$ 61.990,00', url: 'https://vendaseminovos.unidas.com.br/crm/lead/5233209' })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data.unidasId).toBe('5233209')
      expect(r.data.nome).toBe('Lauane')
      expect(r.data.valorAnunciado).toBe(61990)
      expect(r.data.url).toContain('/crm/lead/5233209')
    }
  })
  it('recusa sem código ou sem nome, e descarta URL de outro site', () => {
    expect(normalizeSnapshot({ nome: 'X' }).ok).toBe(false)
    expect(normalizeSnapshot({ unidasId: '1' }).ok).toBe(false)
    const r = normalizeSnapshot({ unidasId: '1', nome: 'X', url: 'https://evil.com/x' })
    expect(r.ok && r.data.url).toBe(null)
  })
})

describe('conversões', () => {
  it('parseBrl', () => {
    expect(parseBrl('R$ 86.750,00')).toBe(86750)
    expect(parseBrl('61990')).toBe(61990)
    expect(parseBrl('')).toBe(null)
  })
  it('phoneE164Digits', () => {
    expect(phoneE164Digits('+ 55 (11) 9 8278-5830')).toBe('5511982785830')
    expect(phoneE164Digits('(11) 98278-5830')).toBe('5511982785830')
    expect(phoneE164Digits('123')).toBe(null)
  })
  it('etapas da Unidas', () => {
    expect(mapUnidasStage('Aguardando Contato Inicial')).toBe('ASSIGNED')
    expect(mapUnidasStage('Qualificação')).toBe('WORKING')
    expect(mapUnidasStage('Em Atendimento')).toBe('WORKING')
    expect(mapUnidasStage('Em Negociação')).toBe('QUALIFIED')
    expect(mapUnidasStage('Stand By')).toBe('RECYCLED')
  })
})

describe('modelos', () => {
  it('preenche variáveis e usa só o primeiro nome', () => {
    const t = renderTemplate(DEFAULT_TEMPLATES[0].body, { nome: 'ELISABETE RODRIGUES', veiculo: 'Pulse Drive AT', valor: 99990, vendedor: 'Dagoberto Ramos', now: terca1703 })
    expect(t).toContain('Boa tarde, Elisabete!')
    expect(t).toContain('Aqui é o Dagoberto')
    expect(t).toContain('anunciado por R$ 99.990,00')
    expect(t).not.toMatch(/\{\w+\}/)
  })
  it('sem carro (ou nome de ícone lido da página): pergunta o tipo e não fala preço', () => {
    for (const veiculo of [null, '', 'keyboard_arrow_left', 'content_copy']) {
      const t = renderTemplate(DEFAULT_TEMPLATES[0].body, { nome: 'Arthur', veiculo, valor: 116990, vendedor: 'Dagoberto', now: terca1703 })
      expect(t).toContain(FRASE_SEM_VEICULO)
      expect(t).not.toMatch(/keyboard|anunciado por|\{\w+\}/)
    }
    const s = renderTemplate(DEFAULT_TEMPLATES[1].body, { nome: 'Arthur', veiculo: 'keyboard_arrow_left' })
    expect(s).toContain('do carro')
    expect(veiculoValido('T-Cross Highline 250 TSI AT 1.4 4P')).toBe('T-Cross Highline 250 TSI AT 1.4 4P')
    expect(normalizeSnapshot({ unidasId: '1', nome: 'A', veiculo: 'keyboard_arrow_left' }).ok && (normalizeSnapshot({ unidasId: '1', nome: 'A', veiculo: 'keyboard_arrow_left' }) as { data: { veiculo: unknown } }).data.veiculo).toBe(null)
  })
  it('saudação pelo horário de SP', () => {
    expect(renderTemplate('{saudacao}', { now: new Date('2026-11-24T12:00:00Z') })).toBe('Bom dia')
    expect(renderTemplate('{saudacao}', { now: terca1703 })).toBe('Boa tarde')
  })
  it('config inválida cai nos padrões', () => {
    expect(sanitizeTemplates('x')).toBe(DEFAULT_TEMPLATES)
    expect(sanitizeTemplates([{ id: 'a', title: 'A', body: 'oi' }])).toHaveLength(1)
  })
})

describe('cadência', () => {
  it('horário comercial: depois das 18h vai para 9h do dia seguinte; domingo vai para segunda', () => {
    expect(fmtSp(intoBusinessHours(new Date('2026-11-24T22:00:00Z')))).toBe('25/11 09:00')
    // sábado 28/11 20h → domingo pulado → segunda 30/11 9h
    expect(fmtSp(intoBusinessHours(new Date('2026-11-28T23:00:00Z')))).toBe('30/11 09:00')
  })
  it('sem resposta: 7 tentativas (+2h, D+1, D+2, D+3, D+5, D+7) e encerra', () => {
    expect(fmtSp(nextStep('WHATSAPP_ENVIADO', 0, new Date('2026-11-24T13:00:00Z'))!.dueAt)).toBe('24/11 12:00')
    expect(fmtSp(nextStep('WHATSAPP_ENVIADO', 0, terca1703)!.dueAt)).toBe('25/11 09:00')
    const ids = [0, 1, 2, 3, 4, 5].map((n) => nextStep('LIGACAO_SEM_RESPOSTA', n, terca1703)!.templateId)
    expect(ids).toEqual(['tentativa-2', 'tentativa-3', 'tentativa-4', 'tentativa-5', 'tentativa-6', 'ultima-tentativa'])
    expect(fmtSp(nextStep('LIGACAO_SEM_RESPOSTA', 1, terca1703)!.dueAt)).toBe('25/11 10:00')
    expect(fmtSp(nextStep('LIGACAO_SEM_RESPOSTA', 4, terca1703)!.dueAt)).toBe('26/11 10:00')
    expect(nextStep('LIGACAO_SEM_RESPOSTA', 6, terca1703)).toBe(null)
    expect(nextStep('SEM_INTERESSE', 0, terca1703)).toBe(null)
  })
  it('novos resultados: ligação que não completou segue a cadência; pediu depois retoma em 2 dias; os de encerrar param', () => {
    expect(nextStep('LIGACAO_MAL_SUCEDIDA', 2, terca1703)!.templateId).toBe('tentativa-4')
    expect(nextStep('PEDIU_DEPOIS', 0, terca1703)!.templateId).toBe('retomar-combinado')
    for (const r of ['PEDIU_PARAR', 'COMPROU_UNIDAS', 'COMPROU_CONCORRENTE', 'TELEFONE_ERRADO'] as const) expect(nextStep(r, 0, terca1703)).toBe(null)
    const rec = buildCrmRecord({ now: terca1703, result: 'COMPROU_CONCORRENTE', snapshot: { veiculo: 'HB20 1.0', valorAnunciado: null, veiculoVendido: false }, next: null })
    expect(rec).toBe('O cliente contou que já fechou a compra em outra loja. Ele tinha interesse no HB20 1.0. Encerro o atendimento.')
  })
  it('todo modelo da cadência existe, usa nome e carro e termina com pergunta', () => {
    const ids = DEFAULT_TEMPLATES.map((t) => t.id)
    for (let n = 1; n <= 7; n++) expect(ids).toContain(templateDaTentativa(n))
    for (const t of DEFAULT_TEMPLATES) {
      expect(t.body).toContain('{nome}')
      expect(t.body).toContain('{veiculo}')
      expect(t.body.trim().slice(-1), t.id).toBe('?')
    }
  })
  it('visita: lembrete às 9h do dia, ou 1h antes se for hoje', () => {
    const amanha15h = new Date('2026-11-25T18:00:00Z')
    expect(fmtSp(nextStep('VISITA_AGENDADA', 0, terca1703, amanha15h)!.dueAt)).toBe('25/11 09:00')
    const hoje19h = new Date('2026-11-24T22:00:00Z')
    expect(fmtSp(nextStep('VISITA_AGENDADA', 0, terca1703, hoje19h)!.dueAt)).toBe('24/11 18:00')
  })
})

describe('registro para o CRM', () => {
  it('próximo contato na Unidas: dia seguinte às 23:00, inclusive virando o mês', () => {
    expect(proximoContatoUnidas(new Date('2026-11-30T23:30:00Z'))).toBe('01/12 23:00') // 30/11 20:30 SP
    expect(proximoContatoUnidas(new Date('2026-12-01T01:30:00Z'))).toBe('01/12 23:00') // ainda 30/11 22:30 em SP
  })
  it('resume contato, interesse e próximo passo', () => {
    const next = nextStep('WHATSAPP_ENVIADO', 0, terca1703)
    const r = buildCrmRecord({ now: terca1703, result: 'WHATSAPP_ENVIADO', templateTitle: 'Carro já vendido', snapshot: { veiculo: 'Onix MT 1.0 4P', valorAnunciado: 61990, veiculoVendido: true }, observacao: 'prefere contato à noite', next, tentativa: 2 })
    expect(r).toBe('Mandei mensagem no WhatsApp (2ª tentativa) e aguardo o retorno do cliente. Ele procura o Onix MT 1.0 4P, anunciado por R$ 61.990,00; essa unidade já foi vendida e ofereci opções parecidas. Prefere contato à noite. Próximo contato: ligação em 25/11 às 23:00.')
    const fim = buildCrmRecord({ now: terca1703, result: 'LIGACAO_SEM_RESPOSTA', snapshot: { veiculo: null, valorAnunciado: null, veiculoVendido: false }, next: null, tentativa: 7 })
    expect(fim).toBe('Liguei para o cliente (última tentativa), mas ele não atendeu. Fiz todas as tentativas sem retorno; encerro o atendimento.')
  })
})
