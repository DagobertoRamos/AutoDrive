import { describe, expect, it } from 'vitest'
import { foldSearch, parseLeadSearch } from './lead-search-core'

describe('parseLeadSearch', () => {
  it('telefone em qualquer formato vira os 8 últimos dígitos', () => {
    for (const q of ['(11) 98888-7777', '11988887777', '+55 11 98888-7777', '011 98888 7777', '1188887777']) {
      expect(parseLeadSearch(q)).toMatchObject({ kind: 'number', phone: '88887777' })
    }
  })
  it('CPF com ou sem pontuação', () => {
    expect(parseLeadSearch('308.913.498-55')).toMatchObject({ kind: 'number', digits: '30891349855' })
    expect(parseLeadSearch('CPF: 308.913.498-55')).toMatchObject({ kind: 'number', digits: '30891349855' })
  })
  it('número do lead', () => {
    expect(parseLeadSearch('#1234')).toMatchObject({ leadNumber: 1234, onlyNumber: true })
    expect(parseLeadSearch('lead 1234')).toMatchObject({ leadNumber: 1234, onlyNumber: false, phone: null })
  })
  it('palavras sem acento, em qualquer ordem, e placa com ou sem traço', () => {
    expect(parseLeadSearch('  João  Conceição ')).toEqual({ kind: 'words', words: ['joao', 'conceicao'] })
    expect(parseLeadSearch('ABC-1D23')).toEqual({ kind: 'words', words: ['abc1d23'] })
    expect(foldSearch('T-Cross')).toBe('tcross')
  })
  it('e-mail', () => expect(parseLeadSearch('Joao.S@x.com')).toEqual({ kind: 'words', words: ['joaos@xcom'] }))
  it('vazio não filtra; só símbolo também não', () => {
    expect(parseLeadSearch('   ')).toBeNull()
    expect(parseLeadSearch('--')).toBeNull()
  })
})
