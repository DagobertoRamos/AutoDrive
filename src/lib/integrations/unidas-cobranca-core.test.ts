import { describe, it, expect } from 'vitest'
import { atendido, degrauDevido, emHorarioDeTrabalho, textoCobranca, textoTempo, ESCADA_MIN } from './unidas-cobranca-core'

const t0 = new Date('2026-12-07T13:00:00Z') // 10:00 SP
const mais = (m: number) => new Date(t0.getTime() + m * 60_000)

describe('cobrança de lead até atender', () => {
  it('escada 10, 30, 45, 60, 90 e depois a cada 30 min', () => {
    expect(ESCADA_MIN.slice(0, 7)).toEqual([10, 30, 45, 60, 90, 120, 150])
    expect(degrauDevido(t0, 0, mais(9))).toBe(null)
    expect(degrauDevido(t0, 0, mais(10))).toEqual({ degrau: 0, minutos: 10 })
    expect(degrauDevido(t0, 1, mais(20))).toBe(null)
    expect(degrauDevido(t0, 1, mais(31))).toEqual({ degrau: 1, minutos: 30 })
    expect(degrauDevido(t0, 2, mais(46))).toEqual({ degrau: 2, minutos: 45 })
    expect(degrauDevido(t0, 4, mais(91))).toEqual({ degrau: 4, minutos: 90 })
  })
  it('cron atrasado: avisa só o degrau mais recente', () => {
    expect(degrauDevido(t0, 0, mais(62))).toEqual({ degrau: 3, minutos: 60 })
  })
  it('para depois de 8 h', () => {
    expect(degrauDevido(t0, 0, mais(600))).toBe(null)
  })
  it('atendido: contato registrado ou etapa andou', () => {
    expect(atendido({ status: 'ASSIGNED', lastContactAt: null })).toBe(false)
    expect(atendido({ status: 'ASSIGNED', lastContactAt: t0 })).toBe(true)
    expect(atendido({ status: 'WORKING', lastContactAt: null })).toBe(true)
  })
  it('horário de trabalho 7h–21h em SP', () => {
    expect(emHorarioDeTrabalho(new Date('2026-12-07T09:59:00Z'))).toBe(false) // 06:59
    expect(emHorarioDeTrabalho(new Date('2026-12-07T10:00:00Z'))).toBe(true) // 07:00
    expect(emHorarioDeTrabalho(new Date('2026-12-08T00:00:00Z'))).toBe(false) // 21:00
  })
  it('textos', () => {
    expect(textoTempo(10)).toBe('10 minutos')
    expect(textoTempo(60)).toBe('1 hora')
    expect(textoTempo(90)).toBe('1 hora e meia')
    expect(textoTempo(150)).toBe('2 horas e meia')
    expect(textoCobranca('Ana', 30, 'OLX').title).toBe('Lead atrasado há 30 minutos')
  })
})
