import { describe, it, expect } from 'vitest'
import { canSubmitForApproval, canEditEvaluation, isOwnerWhilePending } from './permissions'

const lider = { id: 'u1', role: 'VENDEDOR_LIDER', tenantId: 't' }
const outro = { id: 'u2', role: 'VENDEDOR_LIDER', tenantId: 't' }
const ev = (status: string) => ({ status, tenantId: 't', evaluatorId: 'u1' })

describe('dono da avaliação aguardando aprovação', () => {
  it('reenvia e completa observações, mas não edita o resto', () => {
    expect(canSubmitForApproval(lider, ev('AGUARDANDO_APROVACAO'))).toBe(true)
    expect(isOwnerWhilePending(lider, ev('AGUARDANDO_APROVACAO'))).toBe(true)
    expect(canEditEvaluation(lider, ev('AGUARDANDO_APROVACAO'))).toBe(false)
  })
  it('quem não avaliou continua sem permissão', () => {
    expect(canSubmitForApproval(outro, ev('AGUARDANDO_APROVACAO'))).toBe(false)
  })
  it('liberada não se reenvia', () => {
    expect(canSubmitForApproval(lider, ev('LIBERADA'))).toBe(false)
  })
})
