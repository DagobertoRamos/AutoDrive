import { describe, expect, it } from 'vitest'
import { aplicarResultadoCriacao, celularUnidas, comentarioLeadExistente, midiaDaOrigem, montarDadosCriacao, MAX_TENTATIVAS_CRIAR } from './unidas-criar-core'

describe('unidas-criar-core', () => {
  it('normaliza o celular (com e sem +55) e recusa fixo', () => {
    expect(celularUnidas('+55 (11) 9 3938-8525')).toBe('11939388525')
    expect(celularUnidas('11939388525')).toBe('11939388525')
    expect(celularUnidas('(11) 3654-1234')).toBeNull()
    expect(celularUnidas('')).toBeNull()
  })
  it('mídia pela origem, com padrão', () => {
    expect(midiaDaOrigem('INSTAGRAM')).toBe('Instagram Vendedor')
    expect(midiaDaOrigem('whatsapp')).toBe('Whatsapp')
    expect(midiaDaOrigem('MANUAL')).toBe('Loja Vendedor')
    expect(midiaDaOrigem(null)).toBe('Loja Vendedor')
  })
  it('monta os dados do formulário', () => {
    const d = montarDadosCriacao({ name: ' Maria  Souza ', phone: '+55 11 98765-4321', email: 'maria@x.com', source: 'CLIENTE_NA_LOJA', notes: 'Quer ver sábado', veiculo: 'VW Polo 2023', troca: 'Gol 2015', financiar: true, cpf: '123.456.789-01' })!
    expect(d).toMatchObject({ celular: '11987654321', nome: 'Maria Souza', email: 'maria@x.com', cpf: '12345678901', midia: 'Showroom', tipoLead: 'Presencial', uf: 'SP', municipio: 'Osasco', formaPagamento: 'Financiamento', financiar: true, troca: true })
    expect(d.observacao).toBe('Procura: VW Polo 2023. Tem carro para a troca: Gol 2015. Quer ver sábado')
  })
  it('sem celular não pede criação; sem nome vira "Cliente"', () => {
    expect(montarDadosCriacao({ name: 'X', phone: null, email: 'a@b.com', source: 'SITE' })).toBeNull()
    expect(montarDadosCriacao({ name: null, phone: '11987654321', email: 'ruim', source: 'SITE' })).toMatchObject({ nome: 'Cliente', email: null, tipoLead: 'Telefone' })
  })
  it('comentário do lead que já existia', () => {
    const d = montarDadosCriacao({ name: 'Ana', phone: '11987654321', email: null, source: 'WHATSAPP', veiculo: 'Onix' })!
    expect(comentarioLeadExistente(d)).toBe('O cliente Ana entrou em contato de novo. Procura: Onix.')
  })
  it('conta tentativas e desiste no limite', () => {
    const p = { pedidoEm: 'x', tentativas: 0, ultimoErro: null, dados: montarDadosCriacao({ name: 'A', phone: '11987654321', email: null, source: null })! }
    expect(aplicarResultadoCriacao(p, true, null)).toEqual({ pedido: null, desistiu: false })
    expect(aplicarResultadoCriacao(p, false, 'erro').pedido?.tentativas).toBe(1)
    expect(aplicarResultadoCriacao({ ...p, tentativas: MAX_TENTATIVAS_CRIAR - 1 }, false, 'erro')).toEqual({ pedido: null, desistiu: true })
  })
})
