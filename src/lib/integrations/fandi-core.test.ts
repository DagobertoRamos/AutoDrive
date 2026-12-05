import { describe, expect, it } from 'vitest'
import { fandiEntrada, toFandiVeiculo, fandiRamo, fandiRelacao, fandiBanco, fandiDesdeTexto, fandiComplemento, fandiDesde, fandiTipoImovel, fmtCep, fmtCpf, fmtData, fmtFone, fmtMoeda, parseFichaTexto, toFandiFicha } from './fandi-core'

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

  it('listas do FANDI', () => {
    const f = toFandiFicha({ escolaridade: 'SUPERIOR', estadoCivil: 'SEPARADO', tipoResidencia: 'ALUGADA', tempoResidenciaMeses: 30, nacionalidade: 'Brasileira', rgOrgao: 'SSP/SP' })
    expect(f.escolaridade).toBe('ENSINO SUPERIOR COMPLETO')
    expect(f.estadoCivil).toBe('SEPARADO JUDICIALMENTE')
    expect(f.tipoResidencia).toBe('PRÓPRIA') // fixo (regra do Beto, 05/12/2026)
    expect(f.nacionalidade).toBe('Brasil')
    expect(f.rgOrgao).toBe('SSP')
    expect(fandiDesde(30, new Date('2026-12-03T12:00:00Z'))).toBe('01/06/2024')
    expect(fandiTipoImovel('BL 2 APTO 31')).toBe('APARTAMENTO')
    expect(fandiTipoImovel('fundos')).toBe('CASA')
  })

  it('referência bancária', () => {
    expect(fandiBanco({ banco: 'itaú', tipo: 'POUPANCA', agencia: '1234', conta: '12345-6', desde: '03/2015' }))
      .toEqual({ banco: 'ITAÚ', tipoConta: 'Poupança', agencia: '1234', agenciaDigito: '', conta: '12345', contaDigito: '6', desde: '01/03/2015' })
    expect(fandiDesdeTexto('2012')).toBe('01/01/2012')
    expect(fandiRelacao('irmã')).toBe('PARENTE')
    expect(fandiRelacao('amigo do trabalho')).toBe('AMIGO')
    expect(fandiRamo('locação de veículos')).toBe('PRESTAÇÃO DE SERVIÇOS')
    expect(fandiRamo('Loja de roupas')).toBe('COMÉRCIO')
  })

  it('veículo da ficha', () => {
    const v = toFandiVeiculo({ vehicle: null, vehicleValue: '65190', downPayment: '20000' }, { brand: 'Fiat', model: 'Mobi', version: '1.0 Evo Flex Trekking Manual', year: 2025, modelYear: 2025, km: 50975, plate: 'tee-6c94', color: 'Branco' }, 'FLEET')
    expect(v).toMatchObject({ estoque: 'ESTOQUE OURO VERDE', marca: 'FIAT', modelo: 'MOBI', valor: '65.190,00', entrada: '20.000,00', entradaEnquadrada: false, km: '50975', placa: 'TEE6C94', anoModelo: 2025, titulo: 'FIAT MOBI 1.0 EVO FLEX TREKKING MANUAL' })
    expect(toFandiVeiculo({}, null, null).estoque).toBeNull()
    expect(fandiEntrada(65900, 5000)).toEqual({ entrada: '13.180,00', entradaReal: '5.000,00', entradaEnquadrada: true, manterEntrada: false })
    expect(fandiEntrada(65900, null)).toMatchObject({ entrada: '13.180,00', entradaEnquadrada: true })
    expect(fandiEntrada(65900, 30000)).toEqual({ entrada: '30.000,00', entradaReal: '30.000,00', entradaEnquadrada: false, manterEntrada: false })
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
      tipoResidencia: 'PRÓPRIA', tipoImovel: 'CASA', valorImovel: '700.000,00', residenteDesde: '01/01/2010', nacionalidade: 'Brasil',
    })
    expect(f.faltando).toEqual(['escolaridade', 'órgão emissor', 'UF do RG', 'emissão do RG', 'estado civil', 'renda', 'ocupação', 'ramo de atividade'])
    expect(f.padroes).toEqual([])
  })

  it('dados fixos: sempre os mesmos, mesmo com a ficha preenchida', () => {
    const f = toFandiFicha({
      nacionalidade: 'Portuguesa', naturalidade: 'Recife', naturalidadeUf: 'PE', tipoResidencia: 'ALUGADA', tempoResidenciaMeses: 12, pep: 'SIM',
      referencias: [{ nome: 'Fulano', telefone: '11999998888', relacao: 'irmão' }], referenciasBancarias: [{ banco: 'Itaú', agencia: '1234', conta: '9-9' }],
    })
    expect(f).toMatchObject({
      nacionalidade: 'Brasil', naturalidade: 'SÃO PAULO', naturalidadeUf: 'SP', tipoResidencia: 'PRÓPRIA', tipoImovel: 'CASA', residenteDesde: '01/01/2010', pep: 'NAO', possuiCnh: 'SIM',
      referencias: [{ nome: 'ALAIDE SOUZA', telefone: '(11) 97022-5689', relacao: 'AMIGO' }],
      bancos: [{ banco: 'C6', tipoConta: 'Corrente', agencia: '1111', agenciaDigito: '0', conta: '111111', contaDigito: '1', desde: '01/01/2020' }],
    })
  })

  it('proponente do Prisma', () => {
    const f = toFandiFicha({ nomeCompleto: 'Ana  Souza', cpf: '123', dataNascimento: new Date('1990-02-03T00:00:00Z'), estadoCivil: 'casada', occupation: 'CLT', renda: '3500', complemento: null, numero: '' }, 'FI-2026-000001')
    expect(f.codigo).toBe('FI-2026-000001')
    expect(f.estadoCivil).toBe('CASADO(A)')
    expect(f.tipoImovel).toBe('CASA')
    expect(f.padroes).toContain('complemento (CS)')
    expect(f.ocupacao).toBe('ASSALARIADO')
    expect(f.renda).toBe('3.500,00')
    expect(f.complemento).toBe('CS')
    expect(f.numero).toBe('SN')
    expect(f.faltando[0]).toBe('CPF')
  })
})

describe('Manter valor de entrada', () => {
  it('abaixo de 20% sobe para 20% por padrão', () => {
    expect(fandiEntrada('100000', '10000')).toMatchObject({ entrada: '20.000,00', entradaEnquadrada: true, manterEntrada: false })
  })
  it('com "manter", vai a entrada do campo', () => {
    expect(fandiEntrada('100000', '10000', true)).toMatchObject({ entrada: '10.000,00', entradaEnquadrada: false, manterEntrada: true })
  })
  it('"manter" sem entrada informada continua enquadrando em 20%', () => {
    expect(fandiEntrada('100000', '0', true)).toMatchObject({ entrada: '20.000,00', entradaEnquadrada: true })
  })
})
