import { describe, expect, it } from 'vitest'
import { fmtSp } from '@/lib/integrations/unidas-crm-core'
import { ehRepetida, etapaAtual, inferirEnviadas, modeloEnviado, passoDepoisDaLigacao, passoDepoisDaMensagem, type MensagemEnviada } from '@/lib/integrations/unidas-etapas-core'

const terca10 = new Date('2026-11-24T13:00:00Z') // terça 10:00 em SP
const env = (...ids: string[]): MensagemEnviada[] => ids.map((templateId) => ({ templateId, em: '2026-11-20T13:00:00.000Z' }))

describe('etapas das mensagens', () => {
  it('lead novo começa na 1ª e vai uma a uma até encerrar', () => {
    const enviadas: MensagemEnviada[] = []
    const ordem: (string | null)[] = []
    for (let i = 0; i < 8; i++) {
      const e = etapaAtual({ enviadas })
      ordem.push(e.templateId)
      if (e.encerrar) break
      enviadas.push({ templateId: e.templateId!, em: terca10.toISOString() })
      const passo = passoDepoisDaMensagem(enviadas, false, terca10)
      expect(passo.templateId).toBe(etapaAtual({ enviadas }).templateId)
    }
    expect(ordem).toEqual(['primeiro-contato', 'tentativa-2', 'tentativa-3', 'tentativa-4', 'tentativa-5', 'tentativa-6', 'ultima-tentativa', null])
    const fim = passoDepoisDaMensagem(enviadas, false, terca10)
    expect(fim.title).toMatch(/Encerrar/)
    expect(fmtSp(fim.dueAt)).toBe('26/11 10:00')
  })
  it('colocar em dia e ligação não contam como mensagem', () => {
    const h = [
      { result: 'NO_CONTACT', summary: '[Ficha Única] Ligação. Obs.: Lead em tratamento, nova tentativa realizada', occurredAt: terca10 },
      { result: 'LIGACAO_SEM_RESPOSTA', summary: 'Liguei para o cliente (3ª tentativa), mas ele não atendeu.', occurredAt: terca10 },
    ]
    expect(inferirEnviadas(h)).toEqual([])
    expect(etapaAtual({ enviadas: inferirEnviadas(h), ultimoResultado: 'LIGACAO_SEM_RESPOSTA' }).templateId).toBe('primeiro-contato')
  })
  it('lead antigo: descobre a etapa pelo histórico', () => {
    const h = [{ result: 'PENDING', summary: 'Obs.: Mandei mensagem no WhatsApp sobre o HB20 1.0 (3ª tentativa) e aguardo o retorno.', occurredAt: terca10 }]
    expect(etapaAtual({ enviadas: inferirEnviadas(h) }).numero).toBe(4)
    expect(etapaAtual({ enviadas: inferirEnviadas([{ result: 'WHATSAPP_ENVIADO', summary: null, occurredAt: terca10 }]) }).numero).toBe(2)
  })
  it('conversou: sai da sequência; se parar de responder, continua de onde parou', () => {
    expect(etapaAtual({ enviadas: env('primeiro-contato', 'tentativa-2'), ultimoResultado: 'CONVERSOU' }).templateId).toBe('qualificacao')
    const depois = env('primeiro-contato', 'tentativa-2', 'qualificacao')
    expect(etapaAtual({ enviadas: depois, ultimoResultado: 'WHATSAPP_ENVIADO' }).templateId).toBe('tentativa-3')
    expect(etapaAtual({ enviadas: env('qualificacao') }).templateId).toBe('tentativa-2')
  })
  it('visita: confirma, lembra no horário marcado e depois pergunta como foi', () => {
    const dia = new Date('2026-11-27T12:00:00Z')
    expect(passoDepoisDaMensagem(env('primeiro-contato', 'confirmar-visita'), false, terca10, dia)).toMatchObject({ templateId: 'lembrete-visita', dueAt: dia })
    expect(passoDepoisDaMensagem(env('primeiro-contato', 'lembrete-visita'), false, terca10).templateId).toBe('pos-visita')
    expect(etapaAtual({ enviadas: env('primeiro-contato', 'pos-visita'), ultimoResultado: 'WHATSAPP_ENVIADO' }).templateId).toBe('tentativa-2')
  })
  it('carro vendido: avisa, oferece parecidos, última e encerra', () => {
    expect(etapaAtual({ enviadas: [], vendido: true }).templateId).toBe('carro-vendido')
    expect(etapaAtual({ enviadas: env('primeiro-contato', 'carro-vendido'), vendido: true }).templateId).toBe('tentativa-6')
    const p = passoDepoisDaMensagem(env('carro-vendido'), true, terca10)
    expect([p.templateId, fmtSp(p.dueAt)]).toEqual(['tentativa-6', '25/11 10:00'])
    expect(etapaAtual({ enviadas: env('carro-vendido', 'tentativa-6', 'ultima-tentativa'), vendido: true }).encerrar).toBe(true)
  })
  it('clique repetido não avança; ligação mantém a etapa e a data já marcada', () => {
    const agora = [{ templateId: 'tentativa-2', em: terca10.toISOString() }]
    expect(ehRepetida(agora, 'tentativa-2', new Date(terca10.getTime() + 3600_000))).toBe(true)
    expect(ehRepetida(agora, 'tentativa-3', terca10)).toBe(false)
    const e = etapaAtual({ enviadas: env('primeiro-contato') })
    const amanha = new Date('2026-11-25T13:00:00Z')
    expect(passoDepoisDaLigacao(e, amanha, terca10)).toMatchObject({ templateId: 'tentativa-2', dueAt: amanha })
    expect(fmtSp(passoDepoisDaLigacao(e, null, terca10).dueAt)).toBe('24/11 12:00')
  })
  it('a tentativa marcada manda sobre o modelo da sequência', () => {
    expect(modeloEnviado('tentativa-3', 2)).toBe('tentativa-2')
    expect(modeloEnviado('carro-vendido', null)).toBe('carro-vendido')
    expect(modeloEnviado('sem-resposta-d1', null)).toBe('tentativa-3')
  })
})
