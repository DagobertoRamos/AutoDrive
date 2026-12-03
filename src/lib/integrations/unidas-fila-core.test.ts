import { describe, expect, it } from 'vitest'
import { acaoDeInteracao, acaoDeTarefa, acaoDeVisita, amanha23h, aplicarResultado, quandoValido, MAX_TENTATIVAS } from '@/lib/integrations/unidas-fila-core'

const qua22h = new Date('2026-12-03T01:00:00Z') // 02/12 22:00 SP

describe('regra amanhã 23:00', () => {
  it('calcula no fuso de SP', () => {
    expect(amanha23h(qua22h).toISOString()).toBe('2026-12-04T02:00:00.000Z') // 03/12 23:00 SP
  })
  it('data passada ou ausente cai na regra; futura é mantida', () => {
    expect(quandoValido(null, qua22h).toISOString()).toBe('2026-12-04T02:00:00.000Z')
    expect(quandoValido(new Date('2026-12-02T10:00:00Z'), qua22h).toISOString()).toBe('2026-12-04T02:00:00.000Z')
    expect(quandoValido(new Date('2026-12-03T18:00:00Z'), qua22h).toISOString()).toBe('2026-12-03T18:00:00.000Z')
  })
})

describe('ações a partir do AutoDrive', () => {
  it('ligação com contato: 👍 + agendamento padrão com a descrição', () => {
    const a = acaoDeInteracao({ type: 'CALL', summary: 'Cliente quer ver o HB20 sábado' }, qua22h)!
    expect(a.contato).toBe('SIM')
    expect(a.agendar).toMatchObject({ forma: 'LIGACAO', quando: '2026-12-04T02:00:00.000Z' })
    expect(a.agendar!.descricao).toContain('Cliente quer ver o HB20 sábado')
  })
  it('sem contato: 👎; próximo passo com visita vira Visita na data pedida', () => {
    expect(acaoDeInteracao({ type: 'NO_CONTACT' }, qua22h)!.contato).toBe('NAO')
    const v = acaoDeInteracao({ type: 'WHATSAPP', nextAction: 'Visita na loja', nextActionAt: new Date('2026-12-05T13:00:00Z') }, qua22h)!
    expect(v.agendar).toMatchObject({ forma: 'VISITA', quando: '2026-12-05T13:00:00.000Z' })
  })
  it('anotação vira só comentário; anotação vazia não gera nada', () => {
    const n = acaoDeInteracao({ type: 'NOTE', summary: 'Pediu foto do porta-malas' }, qua22h)!
    expect(n.agendar).toBe(null)
    expect(n.comentario).toBe('Anotação: Pediu foto do porta-malas')
    expect(acaoDeInteracao({ type: 'NOTE', summary: '  ' }, qua22h)).toBe(null)
  })
  it('tarefa com data: ligação na data/hora; sem data não gera', () => {
    const t = acaoDeTarefa({ type: 'CALL', title: 'Ligar para o cliente', dueAt: new Date('2026-12-03T18:00:00Z') }, null, qua22h)!
    expect(t.agendar).toMatchObject({ forma: 'LIGACAO', quando: '2026-12-03T18:00:00.000Z' })
    expect(t.contato).toBe('NAO')
    expect(acaoDeTarefa({ title: 'x' }, null, qua22h)).toBe(null)
    expect(acaoDeTarefa({ title: 'x', dueAt: new Date('2026-12-03T18:00:00Z') }, 'SIM', qua22h)!.contato).toBe('SIM')
  })
  it('visita: 👍 + agendamento Visita', () => {
    const v = acaoDeVisita({ scheduledAt: new Date('2026-12-05T13:00:00Z'), vehicleRef: 'Creta' }, qua22h)
    expect(v).toMatchObject({ contato: 'SIM', agendar: { forma: 'VISITA', quando: '2026-12-05T13:00:00.000Z' } })
  })
})

describe('resultado', () => {
  it('sucesso tira da fila; erros contam até desistir', () => {
    const a = acaoDeTarefa({ title: 'x', dueAt: new Date('2026-12-03T18:00:00Z') }, null, qua22h)!
    expect(aplicarResultado([a], a.id, true, null).fila).toEqual([])
    let fila = [a]
    let desistiu = null
    for (let i = 0; i < MAX_TENTATIVAS; i++) ({ fila, desistiu } = aplicarResultado(fila, a.id, false, 'falhou'))
    expect(fila).toEqual([])
    expect(desistiu?.tentativas).toBe(MAX_TENTATIVAS)
  })
})
