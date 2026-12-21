import { describe, expect, it } from 'vitest'
import { compareLeads, leadUpToDate, type UpToDateLead } from '@/lib/crm/lead-up-to-date-core'

const now = new Date('2026-12-21T15:00:00Z')
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000)
const lead = (o: Partial<UpToDateLead> = {}): UpToDateLead => ({ status: 'WORKING', createdAt: ago(100), lastContactAt: null, metadata: {}, ...o })
const ok = (o: Partial<UpToDateLead>) => leadUpToDate(lead(o), 48, now).upToDate

describe('lead em dia', () => {
  it('contato, mudança de etapa/tarefa ou Ficha Única deixam em dia', () => {
    expect(ok({})).toBe(false)
    expect(ok({ lastContactAt: ago(1) })).toBe(true)
    expect(ok({ metadata: { lastUpdateAt: ago(1).toISOString() } })).toBe(true)
    expect(ok({ externalContactAt: ago(1) })).toBe(true)
  })
  it('vence no prazo, com tarefa atrasada e quando encerra', () => {
    expect(ok({ lastContactAt: ago(49) })).toBe(false)
    expect(ok({ lastContactAt: ago(1), nextTaskDueAt: ago(0.5) })).toBe(false)
    expect(ok({ lastContactAt: ago(1), nextTaskDueAt: ago(-5) })).toBe(true)
    expect(ok({ lastContactAt: ago(1), status: 'LOST' })).toBe(false)
  })
  it('cliente que voltou a pedir ou transferência exigem novo atendimento', () => {
    for (const key of ['lastReturnAt', 'handoffAt']) {
      const metadata = { [key]: ago(2).toISOString() }
      expect(ok({ lastContactAt: ago(2), metadata })).toBe(false)
      expect(ok({ lastContactAt: ago(1), metadata })).toBe(true)
    }
  })
  it('importação automática e "tirado do atraso" não são atendimento', () => {
    expect(ok({ lastContactAt: ago(1), metadata: { importedAt: ago(1).toISOString() } })).toBe(false)
    const unidasEmDia = { status: 'PENDENTE', desde: ago(3).toISOString() }
    expect(ok({ externalContactAt: ago(1), metadata: { unidasEmDia } })).toBe(false)
    expect(ok({ lastContactAt: ago(1), metadata: { unidasEmDia } })).toBe(true)
  })
})

describe('ordem', () => {
  it('pendentes em cima, em dia descendo, encerrados no fim', () => {
    const mk = (id: string, l: UpToDateLead, priority = 1) => ({ id, status: l.status, createdAt: l.createdAt, priority, verdict: leadUpToDate(l, 48, now) })
    const rows = [
      mk('perdido', lead({ status: 'LOST' })),
      mk('agora', lead({ lastContactAt: ago(0.1) })),
      mk('antes', lead({ lastContactAt: ago(5) })),
      mk('antigo', lead({ createdAt: ago(200) })),
      mk('novo', lead({ createdAt: ago(1) })),
      mk('urgente', lead({ createdAt: ago(300) }), 0),
    ]
    expect(rows.sort(compareLeads).map((r) => r.id)).toEqual(['urgente', 'novo', 'antigo', 'antes', 'agora', 'perdido'])
  })
})
