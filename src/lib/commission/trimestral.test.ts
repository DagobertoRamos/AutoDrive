import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRIMESTRAL_VALORES as V, aplicarManual, itensAutoDaFicha, nivelRetorno, trimestreDaData, trimestrePagoNoMes, trimestrePorChave, valorDosItens,
} from './trimestral'

const parcela = (p: Record<string, unknown>) => ({ forma: '', tipo: 'PIX', valor: 0, parcelas: null, quitadoEm: null, vencimento: null, banco: null, taxaRetorno: null, prestamista: null, autorizacao: null, transacao: null, antecipacao: false, paraDespachante: false, troca: null, ...p }) as never

// Como a ficha 464580: troca + financiamento com prestamista + despachante + garantia
const ficha = {
  produtos: [
    { nome: 'Despachante', incluso: true, gratuito: false },
    { nome: 'Garantia Estendida', incluso: true, gratuito: false },
    { nome: 'Cotação Seguro Auto', incluso: true, gratuito: false },
  ],
  parcelas: [
    parcela({ tipo: 'TROCA', valor: 35000 }),
    parcela({ tipo: 'FINANCIAMENTO', valor: 29900, prestamista: 1599 }),
    parcela({ tipo: 'FINANCIAMENTO', valor: 0, taxaRetorno: 'R5' }), // simulação zerada não conta
    parcela({ tipo: 'PIX', valor: 1330, paraDespachante: true }),
  ],
}

describe('trimestres', () => {
  it('jan–mar pago em 30/04; out–dez pago em 30/01 do ano seguinte', () => {
    expect(trimestrePorChave('2027-T1')!.pagamentoEm).toBe('2027-04-30')
    expect(trimestrePorChave('2027-T2')!.pagamentoEm).toBe('2027-07-30')
    expect(trimestrePorChave('2027-T3')!.pagamentoEm).toBe('2027-10-30')
    expect(trimestrePorChave('2026-T4')!.pagamentoEm).toBe('2027-01-30')
    expect(trimestrePorChave('2026-T4')!.meses).toEqual(['2026-10', '2026-11', '2026-12'])
  })
  it('data no fuso de São Paulo (31/12 21h SP ainda é o 4º tri)', () => {
    expect(trimestreDaData(new Date('2027-01-01T00:30:00Z')).key).toBe('2026-T4')
    expect(trimestreDaData(new Date('2027-01-01T04:00:00Z')).key).toBe('2027-T1')
  })
  it('mês de pagamento → trimestre pago', () => {
    expect(trimestrePagoNoMes('2027-01')!.key).toBe('2026-T4')
    expect(trimestrePagoNoMes('2027-04')!.key).toBe('2027-T1')
    expect(trimestrePagoNoMes('2026-12')).toBeNull()
  })
})

describe('itens da ficha', () => {
  it('retorno R1..R5', () => {
    expect(nivelRetorno('R3')).toBe(3)
    expect(nivelRetorno('Retorno 5')).toBe(5)
    expect(nivelRetorno('R7')).toBeNull()
    expect(nivelRetorno(null)).toBeNull()
  })
  it('automático: troca, SPF, DOC e garantia; seguro e laudo ficam manuais', () => {
    expect(itensAutoDaFicha(ficha)).toEqual({ retorno: null, spf: 1, seguroAuto: 0, doc: 1, garantia: 1, laudo: 0, troca: 1, starglass: 0 })
  })
  it('despachante e garantia GRÁTIS não contam', () => {
    const f = { ...ficha, produtos: ficha.produtos.map((p) => ({ ...p, gratuito: true })) }
    const it = itensAutoDaFicha(f)
    expect(it.doc).toBe(0)
    expect(it.garantia).toBe(0)
  })
  it('manual vence o automático', () => {
    const final = aplicarManual(itensAutoDaFicha(ficha), { retorno: 3, seguroAuto: 1, laudo: 1, garantia: 0 })
    expect(final).toEqual({ retorno: 3, spf: 1, seguroAuto: 1, doc: 1, garantia: 0, laudo: 1, troca: 1, starglass: 0 })
  })
  it('valor da ficha pela tabela', () => {
    const final = aplicarManual(itensAutoDaFicha(ficha), { retorno: 3, seguroAuto: 1, laudo: 1 })
    // R3 300 + SPF 20 + seguro 40 + DOC 60 + garantia 60 + laudo 20 + troca 100
    expect(valorDosItens(final, V).total).toBe(600)
  })
  it('tabela editada muda o valor', () => {
    const it = aplicarManual(itensAutoDaFicha(ficha), { retorno: 1 })
    expect(valorDosItens(it, { ...V, retorno: [150, 200, 300, 400, 500], troca: 120 }).total).toBe(150 + 20 + 60 + 60 + 120)
  })
})

describe('tabela confirmada (dez/2026)', () => {
  it('garantia 60 e Starglass 10, Starglass automático se vier na ficha', async () => {
    const { DEFAULT_TRIMESTRAL_VALORES, itensAutoDaFicha, valorDosItens } = await import('./trimestral')
    expect(DEFAULT_TRIMESTRAL_VALORES).toMatchObject({ spf: 20, seguroAuto: 40, doc: 60, garantia: 60, laudo: 20, troca: 100, starglass: 10 })
    const it = itensAutoDaFicha({ produtos: [{ nome: 'StarGlass', incluso: true, gratuito: false }, { nome: 'Garantia Estendida', incluso: true, gratuito: false }], parcelas: [] })
    expect(it.starglass).toBe(1)
    expect(valorDosItens(it, DEFAULT_TRIMESTRAL_VALORES).total).toBe(70)
  })
})
