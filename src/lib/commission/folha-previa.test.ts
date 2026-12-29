import { describe, expect, it } from 'vitest'
import { diasUteisDoMes, resumoDoMes, vaVrDoMes, dataPagamento, dsrDoMes, feriadosExtrasDoAno, feriadosNacionais, inssEmpregado, irrfMensal, pascoa, previaPagamento } from './folha-previa'

describe('feriados', () => {
  it('Páscoa e Sexta-feira Santa', () => {
    expect(pascoa(2026)).toEqual({ mes: 4, dia: 5 })
    expect(feriadosNacionais(2026)).toContain('2026-04-03')
    expect(feriadosNacionais(2026)).toContain('2026-11-20')
  })
  it('extras DD/MM (todo ano) e DD/MM/AAAA (só no ano)', () => {
    expect(feriadosExtrasDoAno(['25/01', '09/07/2026', '01/01/2027', 'lixo'], 2026)).toEqual(['2026-01-25', '2026-07-09'])
  })
})

describe('DSR', () => {
  it('novembro/2026: 5 domingos + Finados e Consciência Negra (15/11 é domingo)', () => {
    const d = dsrDoMes(3425.71, '2026-11')
    expect(d.domingos).toBe(5)
    expect(d.feriados).toEqual(['2026-11-02', '2026-11-20'])
    expect(d.diasUteis).toBe(23)
    expect(d.valor).toBe(1042.61)
  })
  it('dezembro/2026: 4 domingos + Natal', () => {
    const d = dsrDoMes(1878.41, '2026-12')
    expect(d.descansos).toBe(5)
    expect(d.valor).toBe(361.23)
  })
  it('feriado local aumenta o DSR', () => {
    expect(dsrDoMes(1000, '2026-11', ['19/11']).descansos).toBe(8)
  })
  it('sem comissão, sem DSR', () => {
    expect(dsrDoMes(0, '2026-11').valor).toBe(0)
  })
})

describe('INSS e IRRF 2026', () => {
  it('INSS progressivo e teto', () => {
    expect(inssEmpregado(1621, 2026)).toBe(121.57)
    expect(inssEmpregado(6468.32, 2026)).toBe(707.06)
    expect(inssEmpregado(20000, 2026)).toBe(988.07)
  })
  it('INSS trunca os centavos de cada faixa', () => {
    expect(inssEmpregado(6000, 2026)).toBe(641.50)
  })
  it('até R$ 5 mil o IR zera pelo redutor', () => {
    const b = 5000
    expect(irrfMensal(b, inssEmpregado(b, 2026), 0, 2026).valor).toBe(0)
  })
  it('entre 5 mil e 7.350 aplica o redutor parcial', () => {
    const ir = irrfMensal(6468.32, 707.08, 0, 2026)
    expect(ir.tabela).toBe(675.61)
    expect(ir.redutor).toBe(117.4)
    expect(ir.valor).toBe(558.21)
  })
  it('dependente reduz a base', () => {
    expect(irrfMensal(6468.32, 707.08, 1, 2026).valor).toBeLessThan(558.21)
  })
})

describe('prévia do pagamento', () => {
  it('novembro pago em 30/12: 2.000 + comissões + DSR − INSS − IRRF', () => {
    const p = previaPagamento({ period: '2026-11', comissoes: 3425.71, salarioFixo: 2000 })
    expect(p.pagamentoEm).toBe('2026-12-30')
    expect(p.dsr).toMatchObject({ period: '2026-12', diasUteis: 26, descansos: 5, valor: 658.79 })
    expect(p.bruto).toBe(6084.50)
  })
  it('DSR pelo mês trabalhado, se a loja escolher', () => {
    const p = previaPagamento({ period: '2026-11', comissoes: 3425.71, salarioFixo: 2000, dsrBase: 'TRABALHADO' })
    expect(p.dsr?.valor).toBe(1042.61)
    expect(p.bruto).toBe(6468.32)
    expect(p.liquido).toBe(5203.04)
  })
  it('mês trabalhado de dezembro usa o calendário de janeiro do ano seguinte', () => {
    expect(previaPagamento({ period: '2026-12', comissoes: 1000, salarioFixo: 0 }).dsr).toMatchObject({ period: '2027-01', descansos: 6, diasUteis: 25 })
  })
  it('janeiro é pago no último dia de fevereiro', () => {
    expect(dataPagamento('2027-01', 30)).toBe('2027-02-28')
    expect(dataPagamento('2026-12', 30)).toBe('2027-01-30')
  })
  it('DSR desligado', () => {
    expect(previaPagamento({ period: '2026-11', comissoes: 1000, salarioFixo: 0, dsrAtivo: false }).dsr).toBeNull()
  })
})

describe('VA/VR e resumo do mês', () => {
  it('padrão = dias úteis (seg–sáb sem feriado): novembro/2026 = 23 → 38 × 23', () => {
    expect(diasUteisDoMes('2026-11')).toBe(23)
    const v = vaVrDoMes(38, '2026-11')
    expect(v).toMatchObject({ dias: 23, diasInformados: false, valor: 874 })
  })
  it('dias informados no mês vencem o padrão (inclusive zero)', () => {
    expect(vaVrDoMes(38, '2026-11', null, 20).valor).toBe(760)
    expect(vaVrDoMes(38, '2026-11', null, 0).valor).toBe(0)
  })
  it('total do mês = líquido + agregados + VA/VR', () => {
    expect(resumoDoMes(5203.03, 820, 874)).toEqual({ liquido: 5203.03, agregados: 820, vaVr: 874, total: 6897.03 })
  })
})
