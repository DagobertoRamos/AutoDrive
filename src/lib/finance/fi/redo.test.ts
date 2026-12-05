import { describe, expect, it } from 'vitest'
import { carryMeta, redoLinkOf } from './redo'

describe('carryMeta', () => {
  it('leva respostas do cliente e origem; deixa estado interno', () => {
    const m = carryMeta({ possuiCnh: 'SIM', manterEntrada: true, utm_source: 'google', acompanhamento: { manual: 'APROVACAO' }, portalTokenHashes: ['x'], formalizacao: { url: 'y' }, refeita: { toId: 'z' }, acompanhar: {}, stalledAlertAt: 'w' })
    expect(m).toEqual({ possuiCnh: 'SIM', manterEntrada: true, utm_source: 'google' })
  })
  it('tolera vazio', () => { expect(carryMeta(null)).toEqual({}) })
})

describe('redoLinkOf', () => {
  it('lê a ligação', () => {
    expect(redoLinkOf({ refeita: { fromId: 'a', fromCode: 'FI-1' } })).toEqual({ fromId: 'a', fromCode: 'FI-1', toId: undefined, toCode: null })
    expect(redoLinkOf({})).toEqual({})
  })
})
