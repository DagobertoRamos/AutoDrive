import { describe, expect, it } from 'vitest'
import { fandiComplemento, fmtCep, fmtCpf, fmtData, fmtFone, fmtMoeda, parseFichaTexto, toFandiFicha } from './fandi-core'

describe('fandi-core', () => {
  it('formatos', () => {
    expect(fmtCpf('19995595842')).toBe('199.955.958-42')
    expect(fmtCep('06420130')).toBe('06420-130')
    expect(fmtFone('11934718276')).toBe('(11) 93471-8276')
    expect(fmtFone('+55 11 93471-8276')).toBe('(11) 93471-8276')
    expect(fmtData('1977-07-18T00:00:00.000Z')).toBe('18/07/1977')
    expect(fmtData('18/07/1977')).toBe('18/07/1977')
    expect(fmtMoeda(4500)).toBe('4.500,00')
    expect(fmtMoeda('4.500,50')).toBe('4.500,50')
  })

  it('complemento obrigatório', () => {
    expect(fandiComplemento('')).toBe('CS')
    expect(fandiComplemento(null)).toBe('CS')
    expect(fandiComplemento('t5 apto 145')).toBe('T5 APTO 145')
  })

  it('ficha do teste do Beto (texto colado)', () => {
    const p = parseFichaTexto([
      'cpf: 19995595842', 'nasc: 18/07/1977', 'tel: 11934718276', 'email: betodavi@gmail.com', 'nome: sidney ramos da rocha',
      'mae: divina ramos da rocha', 'pai: jose adao da rocha', 'rg: 34003452', 'cep: 06420-130', 'numero: 2245', 'complemento: t5 apto 145', 'sexo: M',
    ].join('\n'))
    const f = toFandiFicha(p)
    expect(f).toMatchObject({
      cpf: '199.955.958-42', nascimento: '18/07/1977', celular: '(11) 93471-8276', email: 'betodavi@gmail.com', nome: 'SIDNEY RAMOS DA ROCHA',
      mae: 'DIVINA RAMOS DA ROCHA', pai: 'JOSE ADAO DA ROCHA', rg: '34003452', cep: '06420-130', numero: '2245', complemento: 'T5 APTO 145', sexo: 'Masculino',
      tipoResidencia: 'PRÓPRIA', valorImovel: '600.000,00', residenteDesde: '01/01/2010',
    })
    expect(f.faltando).toEqual(['estado civil', 'renda', 'ocupação'])
  })

  it('proponente do Prisma', () => {
    const f = toFandiFicha({ nomeCompleto: 'Ana  Souza', cpf: '123', dataNascimento: new Date('1990-02-03T00:00:00Z'), estadoCivil: 'casada', occupation: 'CLT', renda: '3500', complemento: null, numero: '' }, 'FI-2026-000001')
    expect(f.codigo).toBe('FI-2026-000001')
    expect(f.estadoCivil).toBe('CASADO')
    expect(f.ocupacao).toBe('ASSALARIADO')
    expect(f.renda).toBe('3.500,00')
    expect(f.complemento).toBe('CS')
    expect(f.numero).toBe('SN')
    expect(f.faltando[0]).toBe('CPF')
  })
})
