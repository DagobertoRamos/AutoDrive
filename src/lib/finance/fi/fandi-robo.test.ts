import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, notify } = vi.hoisted(() => ({
  db: {
    systemSetting: { findUnique: vi.fn(), upsert: vi.fn() },
    financeProposalSubmission: { findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
  notify: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/services/notification.service', () => ({ notify }))
vi.mock('./fandi-dispatch', () => ({ recordFandiResult: vi.fn() }))
vi.mock('./fandi-leitura', () => ({ temPedidoLeitura: vi.fn(async () => false), tomarPedidoLeitura: vi.fn(async () => false) }))

import { MOTIVO_LOGIN, ROBO_AVISO_MS, deveAvisarParada, roboConsultar, roboStatus } from './fandi-robo'

let salvo: string | null
beforeEach(() => {
  vi.clearAllMocks()
  salvo = null
  db.systemSetting.findUnique.mockImplementation(async () => (salvo ? { value: salvo } : null))
  db.systemSetting.upsert.mockImplementation(async (a: { update: { value: string } }) => { salvo = a.update.value })
  db.financeProposalSubmission.count.mockResolvedValue(1)
  // 1ª consulta = expirarTravadas (EXECUTANDO); a da fila traz uma ficha esperando
  db.financeProposalSubmission.findMany.mockImplementation(async (a: { where: { terms: { equals: string } } }) =>
    a.where.terms.equals === 'AGUARDANDO' ? [{ id: 's1', terms: { robo: { estado: 'AGUARDANDO', url: 'u' } }, proposal: { id: 'p1', code: 'FI-1', createdById: 'vendedor', proponent: { nomeCompleto: 'X', personType: 'PF' } } }] : [])
  db.financeProposalSubmission.updateMany.mockResolvedValue({ count: 1 })
  db.user.findMany.mockResolvedValue([{ id: 'gerente' }, { id: 'vendedor' }])
})

const travado = { ocupado: true, motivo: MOTIVO_LOGIN, maquina: 'pc central' }

describe('robô FANDI parado por senha recusada', () => {
  it('avisa uma vez por pessoa e não repete a cada consulta', async () => {
    const r = await roboConsultar('t', travado)
    await roboConsultar('t', travado)
    expect(r.tarefa).toBeNull()
    expect(notify.mock.calls.map((c) => c[0].userId).sort()).toEqual(['gerente', 'vendedor'])
  })
  it('a tela recebe o motivo; ao destravar ele some e a ficha sai', async () => {
    await roboConsultar('t', travado)
    expect(await roboStatus('t')).toMatchObject({ online: true, motivo: MOTIVO_LOGIN, naFila: 1 })
    const r = await roboConsultar('t', { ocupado: false })
    expect(r.tarefa?.tentativa).toBe('s1')
    expect((await roboStatus('t')).motivo).toBeNull()
  })
  it('extensão antiga (sem motivo) e ficha manual não geram aviso', async () => {
    await roboConsultar('t', { ocupado: true })
    await roboConsultar('t', { ocupado: true, motivo: 'FICHA_MANUAL' })
    expect(notify).not.toHaveBeenCalled()
  })
  it('repete o aviso só depois do intervalo', () => {
    const agora = Date.now()
    expect(deveAvisarParada(MOTIVO_LOGIN, new Date(agora - ROBO_AVISO_MS + 1000).toISOString(), agora)).toBe(false)
    expect(deveAvisarParada(MOTIVO_LOGIN, new Date(agora - ROBO_AVISO_MS).toISOString(), agora)).toBe(true)
  })
})
