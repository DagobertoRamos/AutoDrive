import { describe, expect, it } from 'vitest'
import { CARGO_APELIDOS, FANDI_CARGOS, FANDI_ORGAOS, FANDI_RAMOS, FANDI_VINCULOS, buscarCargos, fandiCargo, fandiOrgao } from './fandi-options'
import { fandiRamo, toFandiFicha } from './fandi-core'
import { normalizeField } from '@/lib/finance/fi/field-input'
import { vinculoOf, withVinculo } from '@/lib/finance/fi/vinculo'

describe('listas do FANDI', () => {
  it('toda opção dos menus chega ao robô com o texto idêntico', () => {
    expect(FANDI_CARGOS).toHaveLength(273)
    expect(new Set(FANDI_CARGOS).size).toBe(273)
    expect(FANDI_ORGAOS).toHaveLength(35)
    for (const c of FANDI_CARGOS) {
      expect(normalizeField('profissao', c)).toEqual({ ok: true, value: c })
      expect(toFandiFicha({ profissao: c }).profissao).toBe(c)
    }
    for (const o of FANDI_ORGAOS) {
      expect(normalizeField('rgOrgao', o)).toEqual({ ok: true, value: o })
      expect(toFandiFicha({ rgOrgao: o }).rgOrgao).toBe(o)
    }
    for (const r of FANDI_RAMOS) expect(fandiRamo(r)).toBe(r)
    for (const v of FANDI_VINCULOS) expect(toFandiFicha({ occupation: v.occupation }, null, v.value).ocupacao).toBe(v.label)
  })

  it('apelidos apontam para cargos que existem', () => {
    for (const c of Object.keys(CARGO_APELIDOS)) expect(FANDI_CARGOS).toContain(c)
  })

  it('fichas antigas (texto livre) viram a opção do FANDI só quando há certeza', () => {
    expect(fandiCargo('medico')).toBe('MÉDICO')
    expect(fandiCargo('Vendedor de carros')).toBe('VENDEDOR')
    expect(fandiCargo('Motorista de aplicativo')).toBe('MOTORISTA DE VEÍCULOS DE TRANSPORTE DE PASSAGEIROS')
    expect(fandiCargo('Auxiliar')).toBe('')
    expect(fandiOrgao('SSP/SP')).toBe('SSP')
    expect(fandiOrgao('IIRGD')).toBe('SSP')
    expect(fandiOrgao('outro')).toBe('')
    expect(toFandiFicha({ profissao: 'Astronauta' }).faltando).toContain('profissão da lista do FANDI ("ASTRONAUTA" não existe lá)')
  })

  it('busca acha por pedaço, sem acento e por apelido', () => {
    expect(buscarCargos('')).toHaveLength(273)
    expect(buscarCargos('vendedor')[0]).toBe('VENDEDOR')
    expect(buscarCargos('medico')[0]).toBe('MÉDICO')
    expect(buscarCargos('motoboy')).toHaveLength(1)
    expect(buscarCargos('xyzw')).toHaveLength(0)
  })

  it('vínculo guardado na ficha só vale enquanto combina com a ocupação', () => {
    const meta = withVinculo({ possuiCnh: 'SIM' }, 'FUNCIONARIO_PUBLICO')
    expect(meta).toEqual({ possuiCnh: 'SIM', vinculo: 'FUNCIONARIO_PUBLICO' })
    expect(vinculoOf(meta, 'CLT')).toBe('FUNCIONARIO_PUBLICO')
    expect(vinculoOf(meta, 'EMPRESARIO')).toBeNull()
  })
})
