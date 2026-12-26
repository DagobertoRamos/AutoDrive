import { describe, expect, it } from 'vitest'
import { dataFandi, grupoDe, inclusaoFandi, mensagemRuido, mudancasBancos, operacaoAnteriorAFicha, placaNorm, resumirFandi, type FandiOp } from './fandi-monitor-core'

// Casos tirados do monitor real do FANDI (Unidas), dez/2026.
const original: FandiOp = { id: 4590129, banco: 'Empresa', situacao: 'ORIGINAL', parcela: 1742.05 }
const recusa = (id: number, banco: string, situacao = 'RECUSADA'): FandiOp => ({ id, banco, situacao, grupo: 'R', alteradoEm: '2026-12-05 15:57:00' })

describe('grupo da situação do FANDI', () => {
  it('APROV. NÃO PAGO não é faturada', () => expect(grupoDe({ id: 1, situacao: 'APROV. NÃO PAGO', grupo: 'FT' })).toBe('AP'))
  it('usa o grupo mandado pelo robô', () => expect(grupoDe({ id: 1, situacao: 'DIRECIONADO', grupo: 'A' })).toBe('A'))
  it('sem grupo, deduz pelo nome', () => {
    expect(grupoDe({ id: 1, situacao: 'PRÉ-RECUSA' })).toBe('R')
    expect(grupoDe({ id: 1, situacao: 'APROV. PEND DOC' })).toBe('AP')
    expect(grupoDe({ id: 1, situacao: 'AGUARD CONTRATO' })).toBe('AP')
    expect(grupoDe({ id: 1, situacao: 'PAGO/DIGITAL' })).toBe('FT')
    expect(grupoDe({ id: 1, situacao: 'EM FILA' })).toBe('F')
    expect(grupoDe({ id: 1, situacao: 'CANCELADA' })).toBe('C')
    expect(grupoDe({ id: 1, situacao: 'REANÁLISE' })).toBe('A')
  })
  it('a operação ORIGINAL não conta', () => expect(grupoDe(original)).toBeNull())
})

describe('resumo líder + coligadas', () => {
  it('todos os bancos recusaram → RECUSADA', () => {
    const r = resumirFandi(recusa(4590281, 'BV'), [original, recusa(4590265, 'PAN'), recusa(4590242, 'BRADESCO'), recusa(4590225, 'ITAU', 'PRÉ-RECUSA')])
    expect(r.status).toBe('RECUSADA')
    expect(r.texto).toContain('BV')
    expect(r.alteradoEm?.toISOString()).toBe('2026-12-05T18:57:00.000Z')
  })
  it('uma coligada aprovada vale mais que a recusa do líder → APROVADA com a menor parcela', () => {
    const r = resumirFandi(recusa(10, 'BV'), [
      { id: 11, banco: 'BRADESCO', situacao: 'APROV. PEND DOC', grupo: 'AP', parcela: 1566.8, prazo: 48 },
      { id: 12, banco: 'C6', situacao: 'AUT.FATUR', grupo: 'AP', parcela: 1700, prazo: 48 },
    ])
    expect(r.status).toBe('APROVADA')
    expect(r.melhor?.id).toBe(11)
    expect(r.texto).toContain('BRADESCO')
    expect(r.texto).toContain('48x')
  })
  it('faturada/paga → APROVADA e faturada', () => {
    const r = resumirFandi({ id: 1, banco: 'BV', situacao: 'PAGO/DIGITAL', grupo: 'FT', parcela: 1979.63 })
    expect(r).toMatchObject({ status: 'APROVADA', faturada: true })
  })
  it('mesa ainda tentando bancos → EM_ANALISE, mesmo com recusas', () => {
    const r = resumirFandi({ id: 1, banco: 'STELLANTIS', situacao: 'EM ANÁLISE', grupo: 'A' }, [recusa(2, 'CARBANK')])
    expect(r.status).toBe('EM_ANALISE')
    expect(r.texto).toContain('1 banco(s) já recusaram')
  })
  it('só na fila → ENVIADA', () => expect(resumirFandi({ id: 1, situacao: 'EM FILA', grupo: 'F' }).status).toBe('ENVIADA'))
  it('líder pendente → PENDENTE', () => expect(resumirFandi({ id: 1, banco: 'BV', situacao: 'PENDENTE', grupo: 'A' }).status).toBe('PENDENTE'))
  it('rascunho no FANDI: não muda o status e avisa', () => {
    const r = resumirFandi({ id: 1, situacao: 'OPERAÇÃO FINANCIADA - 5 - RASCUNHO' })
    expect(r).toMatchObject({ status: null, rascunho: true })
    expect(grupoDe({ id: 1, situacao: 'RASCUNHO' })).toBeNull()
  })
  it('cancelada não muda sozinho', () => expect(resumirFandi({ id: 1, situacao: 'CANCELADA', grupo: 'C' }).status).toBeNull())
})

describe('utilidades', () => {
  it('datas do FANDI são hora de Brasília', () => {
    expect(dataFandi('05/12/2026 15:52:38')?.toISOString()).toBe('2026-12-05T18:52:38.000Z')
    expect(dataFandi('')).toBeNull()
  })
  it('mensagem gerada pelo FANDI é ruído', () => {
    expect(mensagemRuido('Operação gerada a partir da operação 4590129')).toBe(true)
    expect(mensagemRuido('Para que sejam gerados os documentos…')).toBe(false)
  })
  it('placa normalizada', () => expect(placaNorm('gtn-6e76')).toBe('GTN6E76'))
})

describe('operação do FANDI pertence a qual ficha', () => {
  const ficha = new Date('2026-12-06T12:33:25Z')
  it('entrou no FANDI antes da ficha existir: é de outra ficha do cliente', () => {
    expect(operacaoAnteriorAFicha(new Date('2026-12-05T20:37:00Z'), ficha)).toBe(true)
  })
  it('entrou depois da ficha (ou pouco antes, dentro da folga): é desta ficha', () => {
    expect(operacaoAnteriorAFicha(new Date('2026-12-06T14:00:00Z'), ficha)).toBe(false)
    expect(operacaoAnteriorAFicha(new Date('2026-12-06T12:10:00Z'), ficha)).toBe(false)
  })
  it('sem data da operação, não bloqueia', () => expect(operacaoAnteriorAFicha(null, ficha)).toBe(false))
  it('inclusão = 1º histórico; sem histórico, a alteração mais antiga', () => {
    const lider: FandiOp = { id: 1, situacao: 'RECUSADA', alteradoEm: '2026-12-06 11:00:00' }
    expect(inclusaoFandi({ lider, historico: [{ em: '2026-12-06 10:00:00' }] })?.getTime()).toBe(dataFandi('2026-12-06 10:00:00')?.getTime())
    expect(inclusaoFandi({ lider, coligadas: [{ id: 2, situacao: 'X', alteradoEm: '2026-12-06 09:00:00' }] })?.getTime()).toBe(dataFandi('2026-12-06 09:00:00')?.getTime())
  })
})

describe('mudanças banco a banco (avisos)', () => {
  const fila = (id: number, banco: string): FandiOp => ({ id, banco, situacao: 'NA FILA', grupo: 'F' })
  it('avisa recusa, aprovação e pendência; ignora fila→análise e a ORIGINAL', () => {
    const antes = [original, fila(1, 'BRADESCO'), fila(2, 'SANTANDER'), fila(3, 'PAN'), fila(4, 'BV')]
    const agora = [original, recusa(1, 'BRADESCO'), { id: 2, banco: 'SANTANDER', situacao: 'APROVADA', grupo: 'AP', prazo: 48, parcela: 1500 },
      { id: 3, banco: 'PAN', situacao: 'EM ANALISE', grupo: 'A' }, { id: 4, banco: 'BV', situacao: 'PENDENTE DOC', grupo: 'A' }]
    const m = mudancasBancos(antes, agora)
    expect(m).toHaveLength(3)
    expect(m[0]).toBe('BRADESCO recusou')
    expect(m[1]).toMatch(/^SANTANDER aprovou — 48x de R\$\s?1\.500,00$/)
    expect(m[2]).toBe('BV: pendência (PENDENTE DOC)')
  })
  it('sem mudança, nada a avisar', () => expect(mudancasBancos([recusa(1, 'BV')], [recusa(1, 'BV')])).toEqual([]))
  it('banco novo que já chega recusado conta', () => expect(mudancasBancos([], [recusa(9, 'ITAU')])).toEqual(['ITAU recusou']))
})
