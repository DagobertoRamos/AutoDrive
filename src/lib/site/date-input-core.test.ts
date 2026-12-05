import { describe, it, expect } from 'vitest'
import { brToIso, isoToBr, maskDate, monthGrid, rangeError } from './date-input-core'

describe('campo de data do site', () => {
  it('máscara põe as barras sozinha e aceita colar', () => {
    expect(maskDate('12051990', 'day')).toBe('12/05/1990')
    expect(maskDate('1205', 'day')).toBe('12/05')
    expect(maskDate('1/5/1990', 'day')).toBe('01/05/1990')
    expect(maskDate('1990-05-12', 'day')).toBe('12/05/1990')
    expect(maskDate('12.05.1990', 'day')).toBe('12/05/1990')
    expect(maskDate('052019', 'month')).toBe('05/2019')
    expect(maskDate('5/2019', 'month')).toBe('05/2019')
  })
  it('digitando tecla a tecla (como o cliente faz) chega na data completa', () => {
    const typeKeys = (keys: string, mode: 'day' | 'month') => [...keys].reduce((txt, k) => maskDate(txt + k, mode), '')
    expect(typeKeys('01111990', 'day')).toBe('01/11/1990')
    expect(typeKeys('15081988', 'day')).toBe('15/08/1988')
    expect(typeKeys('7/3/1992', 'day')).toBe('07/03/1992')
    expect(typeKeys('052019', 'month')).toBe('05/2019')
    expect(typeKeys('5/2019', 'month')).toBe('05/2019')
    expect(typeKeys('011119901', 'day')).toBe('01/11/1990')
    // apagar a barra/um dígito não trava o campo
    expect(maskDate('01/1', 'day')).toBe('01/1')
    expect(maskDate('01/11/199', 'day')).toBe('01/11/199')
  })

  it('converte para ISO e recusa data que não existe', () => {
    expect(brToIso('12/05/1990', 'day')).toBe('1990-05-12')
    expect(brToIso('29/02/2024', 'day')).toBe('2024-02-29')
    expect(brToIso('29/02/2023', 'day')).toBeNull()
    expect(brToIso('31/04/2000', 'day')).toBeNull()
    expect(brToIso('12/13/2000', 'day')).toBeNull()
    expect(brToIso('12/05', 'day')).toBe('')
    expect(brToIso('05/2019', 'month')).toBe('2019-05')
    expect(isoToBr('2019-05', 'month')).toBe('05/2019')
    expect(isoToBr('1990-05-12', 'day')).toBe('12/05/1990')
  })
  it('intervalo', () => {
    expect(rangeError('2030-01-01', 'day', undefined, '2026-12-05', '2026-12-05')).toBe('A data não pode ser no futuro.')
    expect(rangeError('2026-12-01', 'day', '2026-12-05', undefined, '2026-12-05')).toBe('Escolha hoje ou uma data futura.')
    expect(rangeError('2027-01', 'month', undefined, '2026-12', '2026-12-05')).toBe('A data não pode ser no futuro.')
    expect(rangeError('2020-01-01', 'day', '1900-01-01', '2026-12-05', '2026-12-05')).toBe('')
  })
  it('grade do mês começa no dia da semana certo', () => {
    const g = monthGrid(2026, 12) // 1/12/2026 é terça
    expect(g.slice(0, 3)).toEqual([null, null, 1])
    expect(g.filter(Boolean).length).toBe(31)
  })
})
