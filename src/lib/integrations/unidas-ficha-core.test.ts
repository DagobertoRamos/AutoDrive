import { describe, expect, it } from 'vitest'
import { chaveHistorico, dataSp, interacaoDoHistorico, lerInteresse, lerLinhaVeiculo, marcaDoModelo, normalizarPlaca, separarHistorico } from '@/lib/integrations/unidas-ficha-core'

describe('veículo', () => {
  it('lê a linha concatenada da ficha', () => {
    expect(lerLinhaVeiculo(['Sense Plus', 'HB20 Sense Plus 1.0 4P', 'GTN-3G9824/24R$ 69.010,00'])).toEqual({ placa: 'GTN3G98', anoFab: 2024, anoMod: 2024, valorTabela: 69010 })
    expect(lerLinhaVeiculo(['TCE-6D4024/25R$ 68.581,00']).placa).toBe('TCE6D40')
    expect(lerLinhaVeiculo(['nada aqui']).placa).toBe(null)
  })
  it('interesse e marca', () => {
    expect(lerInteresse('Onix MT 1.0 4P - Ano: 2425')).toEqual({ modelo: 'Onix MT 1.0 4P', anoFab: 2024, anoMod: 2025 })
    expect(marcaDoModelo('HB20 Sense Plus 1.0 4P')).toBe('Hyundai')
    expect(marcaDoModelo('Duster Iconic AT')).toBe('Renault')
    expect(normalizarPlaca('abc-1d23')).toBe('ABC1D23')
    expect(normalizarPlaca('xx')).toBe(null)
  })
})

describe('histórico', () => {
  const linhas = [
    'Agendamento Ligação - Pendente', 'thumb_up', 'thumb_down', 'Responsável: Dagoberto Ramos De Francisco', 'Forma Contato: Ligação',
    'Observação: Ligar para o cliente', 'Data de confirmação da Ação: Pendente Resposta',
    'Data de cadastro de agendamento: 03/12/2026 00:02   |   Inserido por: Dagoberto Ramos De Francisco', 'Data escolhida para agendamento: 03/12/2026 15:00',
    'Agendamento Ligação - Realizado', 'thumb_up', 'Responsável: Dagoberto Ramos De Francisco', 'Forma Contato: Ligação', 'Detalhe da negociação: Sucesso',
    'Observação: Cliente quer ver sábado', 'Data de confirmação da Ação: 02/12/2026 23:53   |   Inserido por: Dagoberto Ramos De Francisco',
    'Data de cadastro de agendamento: 02/12/2026 22:01   |   Inserido por: Dagoberto Ramos De Francisco',
  ]
  it('separa os blocos e os campos (inclusive "| Inserido por")', () => {
    const e = separarHistorico(linhas)
    expect(e).toHaveLength(2)
    expect(e[1].campos['Detalhe da negociação']).toBe('Sucesso')
    expect(e[1].campos['Inserido por']).toBe('Dagoberto Ramos De Francisco')
    expect(e[0].campos['Data escolhida para agendamento']).toBe('03/12/2026 15:00')
  })
  it('vira interação com data, resultado e resumo', () => {
    const [pend, real] = separarHistorico(linhas)
    const i = interacaoDoHistorico(real, new Date())
    expect(i).toMatchObject({ type: 'CALL', result: 'CONTACT_MADE', authorName: 'Dagoberto Ramos De Francisco' })
    expect(i.occurredAt.toISOString()).toBe('2026-12-03T02:53:00.000Z')
    expect(i.summary).toContain('Detalhe: Sucesso')
    const p = interacaoDoHistorico(pend, new Date())
    expect(p.type).toBe('NOTE')
    expect(p.summary).toContain('Agendado para 03/12/2026 15:00')
  })
  it('chave estável e diferente por item', () => {
    const [a, b] = separarHistorico(linhas)
    expect(chaveHistorico(a)).toBe(chaveHistorico(separarHistorico(linhas)[0]))
    expect(chaveHistorico(a)).not.toBe(chaveHistorico(b))
  })
  it('dataSp', () => {
    expect(dataSp('02/12/2026 23:53')!.toISOString()).toBe('2026-12-03T02:53:00.000Z')
    expect(dataSp('Pendente Resposta')).toBe(null)
  })
})
