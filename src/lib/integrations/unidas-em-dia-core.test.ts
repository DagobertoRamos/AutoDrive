import { describe, expect, it } from 'vitest'
import { amanhaAs20, marcarEmDia, parseEmDia, resolverEmDia } from './unidas-em-dia-core'

const agora = new Date('2026-12-03T10:00:00.000Z')

describe('unidas em dia', () => {
  it('marca o lead como pendente e conta as vezes', () => {
    const a = marcarEmDia(null, '2026-12-04T23:00:00.000Z', agora)
    expect(a).toMatchObject({ status: 'PENDENTE', vezes: 1, agendadoPara: '2026-12-04T23:00:00.000Z', desde: agora.toISOString() })
    expect(marcarEmDia(a, '2026-12-05T23:00:00.000Z', new Date('2026-12-04T10:00:00.000Z'))).toMatchObject({ vezes: 1, desde: agora.toISOString(), agendadoPara: '2026-12-05T23:00:00.000Z' })
    const b = marcarEmDia({ ...a, status: 'RESOLVIDO' }, null, agora)
    expect(b.vezes).toBe(2)
    expect(b.status).toBe('PENDENTE')
  })

  it('resolve só quem está pendente', () => {
    const a = marcarEmDia(null, null, agora)
    const r = resolverEmDia(a, 'Beto', '  falei no whats  ', agora)
    expect(r).toMatchObject({ status: 'RESOLVIDO', resolvidoPor: 'Beto', observacao: 'falei no whats' })
    expect(resolverEmDia(r, 'Beto', null, agora)).toBeNull()
    expect(resolverEmDia(null, 'Beto', null, agora)).toBeNull()
  })

  it('ignora lixo no metadata', () => {
    expect(parseEmDia('x')).toBeNull()
    expect(parseEmDia({ status: 'OUTRO', desde: agora.toISOString() })).toBeNull()
    expect(parseEmDia({ status: 'PENDENTE', desde: 'não é data' })).toBeNull()
  })

  it('amanhã às 20:00 no relógio local', () => {
    const d = amanhaAs20(new Date(2026, 11, 31, 22, 30))
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2027, 0, 1, 20, 0])
  })
})
