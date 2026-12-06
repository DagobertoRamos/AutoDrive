import { describe, expect, it } from 'vitest'
import { montarMotivo, STATUS_LOJA, STATUS_LOJA_LABEL } from './status-update-core'

describe('Atualizar status da ficha', () => {
  it('tem os nove status pedidos pela loja', () => {
    expect(STATUS_LOJA.map((s) => STATUS_LOJA_LABEL[s])).toEqual(['Em análise', 'Aprovado', 'Reprovado', 'Pré-aprovado', 'Pendente', 'Falha', 'Dados incompletos', 'Dados inválidos', 'Outros'])
  })
  it('monta o motivo com os campos apontados e a observação', () => {
    expect(montarMotivo('DADOS_INCOMPLETOS', ['cpf', 'renda'], 'Nome do pai', 'Cliente vai mandar hoje')).toBe('Faltando: CPF, Renda, Nome do pai. Cliente vai mandar hoje')
    expect(montarMotivo('DADOS_INVALIDOS', ['endereco'])).toBe('Dados inválidos: Endereço / CEP.')
    expect(montarMotivo('REPROVADO', [], null, 'Score baixo')).toBe('Score baixo')
  })
})
