import { describe, expect, it } from 'vitest'
import { aplicarSinal, emExpediente, EMPTY_STATE, verificarSilencio, type SyncState } from '@/lib/integrations/unidas-sync-core'

// 02/12/2026 é quarta. 15:00 em SP = 18:00 UTC.
const qua15h = new Date('2026-12-02T18:00:00Z')
const mais = (d: Date, min: number) => new Date(d.getTime() + min * 60_000)

describe('sinais da extensão', () => {
  it('deslogou: avisa uma vez e reavisa só depois de 2 h', () => {
    let s: SyncState = { ...EMPTY_STATE }
    let r = aplicarSinal(s, { estado: 'DESLOGADO' }, qua15h)
    expect(r.aviso).toBe('DESLOGADO'); s = r.next
    r = aplicarSinal(s, { estado: 'DESLOGADO' }, mais(qua15h, 5))
    expect(r.aviso).toBe(null); s = r.next
    r = aplicarSinal(s, { estado: 'DESLOGADO' }, mais(qua15h, 125))
    expect(r.aviso).toBe('DESLOGADO')
  })
  it('voltou a funcionar depois de avisar: avisa reconectado', () => {
    const s = aplicarSinal({ ...EMPTY_STATE }, { estado: 'DESLOGADO' }, qua15h).next
    const r = aplicarSinal(s, { estado: 'OK', created: 2, updated: 5 }, mais(qua15h, 10))
    expect(r.aviso).toBe('RECONECTADO')
    expect(r.next.estado).toBe('OK')
    expect(r.next.ultimaImportacao).toMatchObject({ created: 2, updated: 5 })
  })
  it('OK seguido de OK não avisa', () => {
    const s = aplicarSinal({ ...EMPTY_STATE }, { estado: 'OK', created: 0, updated: 3 }, qua15h).next
    expect(aplicarSinal(s, { estado: 'OK', created: 0, updated: 3 }, mais(qua15h, 5)).aviso).toBe(null)
  })
  it('erro só avisa no 3º seguido (15 min)', () => {
    let s: SyncState = { ...EMPTY_STATE }
    const avisos = [0, 5, 10, 15].map((m) => { const r = aplicarSinal(s, { estado: 'ERRO' }, mais(qua15h, m)); s = r.next; return r.aviso })
    expect(avisos).toEqual([null, null, 'ERRO', null])
  })
})

describe('watchdog', () => {
  it('sem sinal há 20 min no expediente: PARADO, uma vez', () => {
    const s = aplicarSinal({ ...EMPTY_STATE }, { estado: 'OK', created: 0, updated: 1 }, qua15h).next
    expect(verificarSilencio(s, mais(qua15h, 10))).toBe(null)
    const r = verificarSilencio(s, mais(qua15h, 21))!
    expect(r.aviso).toBe('PARADO')
    expect(verificarSilencio(r.next, mais(qua15h, 40))).toBe(null)
  })
  it('fora do expediente não avisa; nunca ligado não avisa', () => {
    const s = aplicarSinal({ ...EMPTY_STATE }, { estado: 'OK' }, new Date('2026-12-02T21:00:00Z')).next // 18:00 SP
    expect(verificarSilencio(s, new Date('2026-12-02T23:00:00Z'))).toBe(null) // 20:00 SP
    expect(verificarSilencio({ ...EMPTY_STATE }, qua15h)).toBe(null)
  })
  it('expediente: seg–sex 9h–18h30, sáb até 18h, domingo não', () => {
    expect(emExpediente(new Date('2026-12-02T21:20:00Z'))).toBe(true) // qua 18:20
    expect(emExpediente(new Date('2026-12-05T21:20:00Z'))).toBe(false) // sáb 18:20
    expect(emExpediente(new Date('2026-12-06T15:00:00Z'))).toBe(false) // dom
  })
})
