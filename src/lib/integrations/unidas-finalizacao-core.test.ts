import { describe, expect, it } from 'vitest'
import { MOTIVOS_FICHA_UNICA, SITUACOES_FINALIZACAO, resumoFinalizacao, situacaoDoMotivo, situacaoPorId } from '@/lib/integrations/unidas-finalizacao-core'
import { acaoDeEncerramento, motivoUnidas, situacaoDoEncerramento } from '@/lib/integrations/unidas-fila-core'

describe('finalização na Ficha Única', () => {
  it('toda situação tem grupo', () => {
    for (const s of SITUACOES_FINALIZACAO) expect(s.grupo).toBeTruthy()
  })
  it('toda situação aponta um motivo que existe na Ficha Única, e todo motivo tem situação', () => {
    for (const s of SITUACOES_FINALIZACAO) expect(MOTIVOS_FICHA_UNICA).toContain(s.motivo)
    for (const m of MOTIVOS_FICHA_UNICA) expect(situacaoDoMotivo(m).motivo).toBe(m)
    expect(new Set(SITUACOES_FINALIZACAO.map((s) => s.id)).size).toBe(SITUACOES_FINALIZACAO.length)
  })
  it('resumo humano com carro, tentativas e observação, sem placeholder sobrando', () => {
    const r = resumoFinalizacao(situacaoPorId('nunca-respondeu')!, { veiculo: 'Onix 1.0 2023', tentativas: 7, obs: 'caixa postal sempre.' })
    expect(r).toBe('Tentei falar com o cliente sobre o Onix 1.0 2023 por vários dias, com 7 tentativas entre ligação e WhatsApp, e não tive nenhum retorno. Caixa postal sempre.')
    for (const s of SITUACOES_FINALIZACAO) {
      const t = resumoFinalizacao(s, { veiculo: null, tentativas: 0 })
      expect(t).not.toMatch(/[{}]/)
      expect(t).not.toMatch(/autodrive|sistema/i)
      expect(t.length).toBeGreaterThanOrEqual(30)
    }
  })
  it('lead encerrado no AutoDrive escolhe a situação pelo motivo escrito', () => {
    expect(motivoUnidas('LOST', 'Financiamento reprovado')).toBe('Condição de pagamento não atende')
    expect(motivoUnidas('LOST', 'Comprou em outra loja')).toBe('Vou fazer contato futuro')
    expect(motivoUnidas('LOST', 'Compra para empresa (frota)')).toBe('Insucesso RAC - Venda FLEET')
    expect(situacaoDoEncerramento('LOST', 'Ficha recusada').id).toBe('financiamento-negado')
    expect(situacaoDoEncerramento('LOST', 'Entrada insuficiente').id).toBe('entrada-insuficiente')
    expect(situacaoDoEncerramento('LOST', 'Parcela alta').id).toBe('parcela-alta')
    expect(situacaoDoEncerramento('LOST', 'Restrição no nome').id).toBe('restricao-nome')
    const a = acaoDeEncerramento({ outcome: 'LOST', reason: 'Preço', veiculo: 'HB20 1.0', tentativas: 2 }, new Date())!
    expect(a.finalizar!.texto).toContain('do HB20 1.0')
  })
})
