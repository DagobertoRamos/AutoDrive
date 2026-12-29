import { describe, expect, it } from 'vitest'
import { groupLeads, isContactInteraction, leadTotals, lossReasons, median, reasonLabel, responseBands, responseMinutes, type LeadFact } from './leads-core'

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 12, min))
let n = 0
const lead = (p: Partial<LeadFact> = {}): LeadFact => ({ id: `l${++n}`, number: n, name: 'x', status: 'NEW', source: 'SITE', sellerId: 'u1', unitId: 'un1', createdAt: at(0), firstContactAt: null, reason: null, breached: false, hasSla: false, ...p })

describe('contato', () => {
  it('nota e evento de sistema não contam; mensagem, ligação e contato marcado contam', () => {
    const i = { type: 'NOTE', channel: null, result: null, authorId: 'u1' }
    expect(isContactInteraction(i)).toBe(false)
    expect(isContactInteraction({ ...i, result: 'CONTACT_MADE' })).toBe(true)
    expect(isContactInteraction({ ...i, type: 'WHATSAPP' })).toBe(true)
    expect(isContactInteraction({ ...i, type: 'FINANCING', channel: 'F&I' })).toBe(false)
    expect(isContactInteraction({ ...i, type: 'CALL', authorId: 'system' })).toBe(false)
  })
  it('histórico anterior ao cadastro é contato, mas não mede tempo', () => {
    const l = lead({ firstContactAt: at(-90) })
    expect(responseMinutes(l)).toBeNull()
    expect(leadTotals([l])).toMatchObject({ contacted: 1, responseMin: null, responseCount: 0 })
  })
  it('mediana', () => { expect(median([])).toBeNull(); expect(median([9, 1, 5])).toBe(5); expect(median([1, 3])).toBe(2) })
})

const list = [
  lead({ firstContactAt: at(4) }), lead({ status: 'WORKING' }), lead({ status: 'QUALIFIED', firstContactAt: at(20), breached: true, hasSla: true }),
  lead({ status: 'CONVERTED', source: 'AUTOCONF', sellerId: 'u2' }), lead({ status: 'LOST', reason: 'Preço | Concorrente: X | caro', sellerId: null }),
  lead({ status: 'DISCARDED', reason: 'NO_INTEREST' }), lead({ status: 'LOST', reason: 'Preço' }), lead({ status: 'ASSIGNED', source: 'FILA_ATENDIMENTO' }),
]

describe('totais', () => {
  it('funil só diminui e as situações somam os recebidos', () => {
    const t = leadTotals(list)
    expect(t).toMatchObject({ received: 8, contacted: 5, qualified: 2, converted: 1, lost: 2, discarded: 1, open: 4, conversion: 12.5, late: 1, withSla: 1, responseMin: 12, responseCount: 2 })
    expect(t.converted + t.lost + t.discarded + t.open).toBe(t.received)
    expect(t.received >= t.contacted && t.contacted >= t.qualified && t.qualified >= t.converted).toBe(true)
  })
  it('sem leads não divide por zero', () => expect(leadTotals([])).toMatchObject({ received: 0, conversion: null, responseMin: null }))
  it('grupos e faixas somam o total', () => {
    const g = groupLeads(list, (l) => l.sellerId, (k) => k, 'Sem responsável')
    expect(g.reduce((s, x) => s + x.received, 0)).toBe(8)
    expect(g.find((x) => x.key === '')?.label).toBe('Sem responsável')
    const b = responseBands(list)
    expect(b.reduce((s, x) => s + x.count, 0)).toBe(8)
    expect(Object.fromEntries(b.map((x) => [x.key, x.count]))).toMatchObject({ 5: 1, 30: 1, 'sem-hora': 3, 'sem-contato': 3 })
  })
  it('motivos: junta o detalhe e traduz código antigo', () => {
    expect(reasonLabel(null)).toBe('Motivo não informado')
    expect(lossReasons(list)).toEqual([{ label: 'Preço', lost: 2, discarded: 0, total: 2, share: 66.7 }, { label: 'Sem interesse', lost: 0, discarded: 1, total: 1, share: 33.3 }])
  })
})
