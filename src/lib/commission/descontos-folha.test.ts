import { describe, expect, it } from 'vitest'
import { descontosDoMes, errosDosDescontos, normalizeDescontos, ultimoMes } from './descontos-folha'
import { normalizeFolhaConfig } from './folha-config'
import { previaPagamento } from './folha-previa'

const emprestimo = { id: 'a', nome: 'Consignado', valor: 100, inicio: '2026-11', parcelas: 3 }
const plano = { id: 'b', nome: 'Plano de saúde', valor: 50.5, inicio: '2026-12', parcelas: null }

describe('descontos do holerite', () => {
  it('conta as parcelas atravessando o ano e para na última', () => {
    expect(descontosDoMes([emprestimo], '2026-10')).toEqual([])
    expect(descontosDoMes([emprestimo], '2026-11')[0]).toMatchObject({ parcela: 1, de: 3 })
    expect(descontosDoMes([emprestimo], '2027-01')[0]).toMatchObject({ parcela: 3, de: 3 })
    expect(descontosDoMes([emprestimo], '2027-02')).toEqual([])
    expect(ultimoMes(emprestimo)).toBe('2027-01')
  })
  it('sem parcelas desconta todo mês a partir do início', () => {
    expect(descontosDoMes([plano], '2026-11')).toEqual([])
    expect(descontosDoMes([plano], '2030-05')[0]).toMatchObject({ valor: 50.5, parcela: null, de: null })
    expect(ultimoMes(plano)).toBeNull()
  })
  it('valida nome, valor, mês e parcelas', () => {
    expect(errosDosDescontos([emprestimo, plano])).toEqual([])
    expect(errosDosDescontos([{ nome: '', valor: 0, inicio: '2026-13', parcelas: 1.5 }])).toHaveLength(4)
    expect(errosDosDescontos('x')).toHaveLength(1)
    expect(normalizeDescontos([emprestimo, { nome: 'x' }, { ...plano, id: 'a' }]).map((d) => d.nome)).toEqual(['Consignado', 'Plano de saúde'])
    expect(new Set(normalizeDescontos([emprestimo, { ...plano, id: 'a' }]).map((d) => d.id)).size).toBe(2)
  })
  it('config antiga, sem os campos novos, continua válida', () => {
    const c = normalizeFolhaConfig({ colaboradores: { u: { salarioFixo: 2000 } } }).colaboradores.u
    expect(c).toMatchObject({ salarioFixo: 2000, descontos: [], horasExtras: {} })
  })
  it('config guarda descontos e horas extras', () => {
    const c = normalizeFolhaConfig({ colaboradores: { u: { descontos: [emprestimo], horasExtras: { '2026-12': 80.1, lixo: 5 } } } }).colaboradores.u
    expect(c.descontos).toEqual([emprestimo])
    expect(c.horasExtras).toEqual({ '2026-12': 80.1 })
  })
})

describe('prévia com horas extras e descontos', () => {
  const base = { period: '2026-11', comissoes: 2600, salarioFixo: 2000 }
  it('hora extra entra no bruto com DSR', () => {
    const p = previaPagamento({ ...base, horasExtras: 260 })
    expect(p.dsr?.valor).toBe(500)
    expect(p.dsrHorasExtras).toBe(50)
    expect(p.bruto).toBe(5410)
  })
  it('desconto não muda INSS/IRRF, só o valor a receber', () => {
    const sem = previaPagamento(base)
    const com = previaPagamento({ ...base, descontos: descontosDoMes([emprestimo, plano], '2026-12') })
    expect(com.inss).toBe(sem.inss)
    expect(com.irrf).toEqual(sem.irrf)
    expect(com.liquido).toBe(sem.liquido)
    expect(com.totalDescontos).toBe(150.5)
    expect(com.aReceber).toBeCloseTo(sem.liquido - 150.5, 2)
    expect(sem.aReceber).toBe(sem.liquido)
  })
})
