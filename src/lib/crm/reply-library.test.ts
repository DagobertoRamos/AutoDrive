import { describe, expect, it } from 'vitest'
import {
  COMMERCIAL_SUMMARY_TEMPLATES, CONTACT_RESULT_GROUPS, CONTACT_RESULT_LABELS, FATAL_QUESTIONS, QUICK_SUMMARIES,
  REPLY_CATEGORIES, RESULT_SUMMARIES, contactResultLabel, fillReply, isNoResponseResult, searchedVehicleFromMeta, vehicleLabel,
} from '@/lib/crm/reply-library'

describe('fillReply', () => {
  it('preenche nome, vendedor e carro', () => {
    expect(fillReply('Oi {nome}, aqui é {vendedor}. O {carro} está aqui.', { nome: 'MARIA souza', vendedor: 'joão', carro: 'Onix 2020' }))
      .toBe('Oi Maria, aqui é João. O Onix 2020 está aqui.')
    expect(fillReply('Aqui é {vendedor}.', { vendedor: 'DAGOBERTO RAMOS' })).toBe('Aqui é Dagoberto Ramos.')
    expect(fillReply('Aqui é {vendedor}.', { vendedor: 'ana de souza' })).toBe('Aqui é Ana de Souza.')
  })
  it('sem nome o texto continua natural', () => {
    expect(fillReply('Oi {nome}, tudo bem?')).toBe('Oi, tudo bem?')
    expect(fillReply('Bom dia, {nome}! Hoje é o dia.')).toBe('Bom dia! Hoje é o dia.')
    expect(fillReply('{nome}, o {carro} ainda está disponível!')).toBe('O carro ainda está disponível!')
    expect(fillReply('Claro, {nome}, é uma decisão importante.')).toBe('Claro, é uma decisão importante.')
  })
  it('nenhum modelo sobra com variável sem trocar', () => {
    const all = [
      ...REPLY_CATEGORIES.flatMap((c) => c.templates.map((t) => t.text)),
      ...FATAL_QUESTIONS.map((t) => t.text), ...QUICK_SUMMARIES, ...Object.values(RESULT_SUMMARIES),
      ...COMMERCIAL_SUMMARY_TEMPLATES.map((t) => t.text),
    ]
    for (const t of all) {
      expect(fillReply(t)).not.toMatch(/[{}]/)
      expect(fillReply(t, { nome: 'Ana', vendedor: 'Beto', carro: 'HB20', loja: 'AutoDrive' })).not.toMatch(/[{}]/)
    }
  })
})

describe('biblioteca', () => {
  it('cobre as situações pedidas', () => {
    const ids = REPLY_CATEGORIES.map((c) => c.id)
    for (const id of ['primeiro', 'followup', 'financiamento', 'troca', 'visita', 'posvisita', 'frio', 'preco', 'objecoes']) expect(ids).toContain(id)
    expect(FATAL_QUESTIONS.length).toBeGreaterThanOrEqual(4)
    expect(FATAL_QUESTIONS[0].text).toMatch(/posso encerrar seu atendimento/)
  })
  it('ids de modelos e resultados são únicos', () => {
    const tIds = [...REPLY_CATEGORIES.flatMap((c) => c.templates.map((t) => t.id)), ...FATAL_QUESTIONS.map((t) => t.id)]
    expect(new Set(tIds).size).toBe(tIds.length)
    const rIds = CONTACT_RESULT_GROUPS.flatMap((g) => g.results.map((r) => r.value))
    expect(new Set(rIds).size).toBe(rIds.length)
  })
  it('mantém os resultados antigos (registros já salvos)', () => {
    for (const v of ['NO_ANSWER', 'INVALID_NUMBER', 'MESSAGE_SENT', 'AWAITING_RESPONSE', 'CONTACT_MADE', 'PROPOSAL_SENT', 'VISIT_SCHEDULED', 'VISIT_DONE', 'FINANCING_STARTED', 'NO_INTEREST', 'LOST', 'CONVERTED', 'OTHER'])
      expect(CONTACT_RESULT_LABELS[v]).toBeTruthy()
  })
  it('"cliente não responde" sugere a pergunta fatal (menos número errado)', () => {
    expect(isNoResponseResult('SEEN_NO_REPLY')).toBe(true)
    expect(isNoResponseResult('NO_ANSWER')).toBe(true)
    expect(isNoResponseResult('INVALID_NUMBER')).toBe(false)
    expect(isNoResponseResult('CONTACT_MADE')).toBe(false)
    expect(isNoResponseResult(null)).toBe(false)
  })
  it('rótulo cai no código quando desconhecido', () => {
    expect(contactResultLabel('VOICEMAIL')).toBe('Caixa postal')
    expect(contactResultLabel('XYZ')).toBe('XYZ')
    expect(contactResultLabel(null)).toBe(null)
  })
})

describe('padrão das respostas prontas', () => {
  const all = [...REPLY_CATEGORIES.flatMap((c) => c.templates), ...FATAL_QUESTIONS]
  it('toda mensagem cita o carro que o cliente pesquisou', () => {
    for (const t of all) expect(t.text, t.id).toContain('{carro}')
  })
  it('toda mensagem termina com uma pergunta', () => {
    for (const t of all) {
      // Com opções numeradas, a pergunta é a linha que antecede a lista.
      const lines = t.text.split('\n')
      const q = lines.length > 1 && /^\d\)/.test(lines[1]) ? lines[0] : t.text
      expect(q.trimEnd(), t.id).toMatch(/\?$/)
    }
  })
  it('primeiro contato: nome, carro e qualificação do pagamento, sem textão', () => {
    const first = REPLY_CATEGORIES.find((c) => c.id === 'primeiro')!.templates
    for (const t of first) {
      expect(t.text, t.id).toContain('{nome}')
      expect(t.text, t.id).toMatch(/financ/i)
      expect(t.text, t.id).toMatch(/entrada/i)
      expect(t.text, t.id).toMatch(/troca/i)
      expect(t.text.length, t.id).toBeLessThanOrEqual(260)
    }
  })
  it('apresentação só pelo nome do vendedor, sem citar a loja', () => {
    for (const x of all) expect(x.text, x.id).not.toContain('{loja}')
  })
  it('loja entra no texto e some com elegância sem dado', () => {
    expect(fillReply('Aqui é {vendedor}, da {loja}.', { vendedor: 'Beto', loja: 'AutoDrive' })).toBe('Aqui é Beto, da AutoDrive.')
    expect(fillReply('Aqui na {loja}.')).toBe('Aqui na loja.')
  })
})

describe('carro do cliente', () => {
  it('marca, modelo, versão curta e ano', () => {
    expect(vehicleLabel({ brand: 'CHEVROLET', model: 'Onix', version: 'Premier 1.0 Turbo Flex Automático', modelYear: 2022 })).toBe('Chevrolet Onix Premier 1.0 Turbo 2022')
    expect(vehicleLabel({ brand: 'VW', model: 'Polo', year: 2021 })).toBe('VW Polo 2021')
    expect(vehicleLabel({ brand: 'Fiat', model: 'Fiat Argo' })).toBe('Fiat Argo')
    expect(vehicleLabel(null)).toBe('')
  })
  it('pega o carro pesquisado gravado na entrada do lead', () => {
    expect(searchedVehicleFromMeta({ vehicleInterest: 'Jeep Compass 2021' })).toBe('Jeep Compass 2021')
    expect(searchedVehicleFromMeta({ vehicleInterest: 'Onix', lastReturnVehicle: 'HB20 2020' })).toBe('HB20 2020')
    expect(searchedVehicleFromMeta({ details: { desiredVehicle: 'Corolla' } })).toBe('Corolla')
    expect(searchedVehicleFromMeta(null)).toBe('')
  })
})
