import { describe, expect, it } from 'vitest'
import { extratoDoMes, mesDoLancamento, type TipoExtrato } from './extrato-filtro'

const l = (em: string, tipo: TipoExtrato, valor: number, saldo: number) => ({ em, tipo, valor, saldo })
const lista = [
  l('2026-12-20T15:00:00Z', 'AGREGADOS', 60, 260),
  l('2026-12-10T15:00:00Z', 'COMISSAO', 200, 200),
  l('2026-12-05T15:00:00Z', 'PAGAMENTO', -300, 0),
  l('2026-12-01T01:00:00Z', 'COMISSAO', 100, 300), // 30/11 às 22h em Brasília
  l('2026-11-15T15:00:00Z', 'COMISSAO', 200, 200),
]

describe('extrato filtrado por mês', () => {
  it('usa o mês no horário de Brasília', () => expect(mesDoLancamento('2026-12-01T01:00:00Z')).toBe('2026-11'))
  it('totais e saldo só do mês, começando em zero', () => {
    const nov = extratoDoMes(lista, '2026-11')
    expect(nov.lancamentos.map((x) => x.saldo)).toEqual([300, 200])
    expect(nov.totais).toEqual({ comissoes: 300, agregados: 0, estornos: 0, pagamentos: 0, saldo: 300 })
    const dez = extratoDoMes(lista, '2026-12')
    expect(dez.lancamentos.map((x) => x.saldo)).toEqual([-40, -100, -300])
    expect(dez.totais).toEqual({ comissoes: 200, agregados: 60, estornos: 0, pagamentos: -300, saldo: -40 })
  })
  it('sem mês, mantém o saldo geral', () => {
    const t = extratoDoMes(lista, '')
    expect(t.lancamentos.map((x) => x.saldo)).toEqual(lista.map((x) => x.saldo))
    expect(t.totais.saldo).toBe(260)
  })
})
