import { describe, expect, it } from 'vitest'
import { displayStatus, isFinalized } from './finalized-core'

const p = (o: Record<string, unknown> = {}) => ({ status: 'APROVADA', formalizationStatus: 'ASSINADA', fundingStatus: 'AGUARDANDO', originMeta: null as unknown, ...o })
const marca = (manual: string, autoAt: string) => ({ acompanhamento: { manual, autoAt, history: [] } })

describe('ficha finalizada', () => {
  it('banco pagou ou equipe marcou Finalizado', () => {
    expect(displayStatus(p({ fundingStatus: 'PAGO' }))).toMatchObject({ status: 'FINALIZADA', meta: { label: 'Finalizada' } })
    expect(isFinalized(p({ status: 'ENVIADA', formalizationStatus: 'NAO_INICIADA', originMeta: marca('FINALIZADO', 'ANALISE') }))).toBe(true)
  })
  it('sem finalizar, mostra a situação da ficha', () => {
    expect(displayStatus(p())).toMatchObject({ status: 'APROVADA', meta: { label: 'Aprovada' } })
  })
  it('cancelada e recusada nunca aparecem como finalizadas', () => {
    for (const status of ['CANCELADA', 'RECUSADA', 'EXPIRADA']) expect(displayStatus(p({ status, fundingStatus: 'PAGO', originMeta: marca('FINALIZADO', 'ANALISE') })).status).toBe(status)
  })
  it('equipe voltou a etapa depois do pagamento', () => {
    expect(isFinalized(p({ fundingStatus: 'PAGO', originMeta: marca('CONTRATO', 'FINALIZADO') }))).toBe(false)
  })
})
