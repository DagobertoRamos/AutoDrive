import { describe, expect, it } from 'vitest'
import { AUTO_FOLLOW_UP_NOTE, planFollowUp } from './lead-follow-up-core'

const now = new Date('2026-12-28T15:00:00Z')
const h = (n: number) => new Date(now.getTime() + n * 3_600_000)
const t = (id: string, dueAt: Date | null, auto = false) => ({ id, dueAt, notes: auto ? AUTO_FOLLOW_UP_NOTE : null })
const plan = (status: string, tasks: ReturnType<typeof t>[] = [], hasFutureVisit = false) => planFollowUp({ status, tasks, hasFutureVisit, now })

describe('próximo contato automático', () => {
  it('lead aberto sem data nova: baixa o vencido e marca 24 h depois', () => {
    expect(plan('WORKING', [t('a', h(-5))])).toEqual({ done: ['a'], cancel: [], move: null, dueAt: h(24) })
    expect(plan('RECYCLED').dueAt).toEqual(h(24))
  })
  it('data futura marcada por pessoa manda e tira o automático', () => {
    expect(plan('WORKING', [t('a', h(-5)), t('auto', h(3), true), t('m', h(72))])).toEqual({ done: ['a'], cancel: ['auto'], move: null, dueAt: null })
  })
  it('visita futura vale como data marcada', () => expect(plan('QUALIFIED', [], true).dueAt).toBeNull())
  it('nova atualização empurra o automático, sem duplicar', () => {
    expect(plan('WORKING', [t('x', h(3), true), t('y', h(5), true)])).toEqual({ done: [], cancel: ['y'], move: 'x', dueAt: h(24) })
  })
  it.each(['CONVERTED', 'LOST', 'DISCARDED'])('%s não marca contato e preserva a data futura de uma pessoa', (s) => {
    expect(plan(s, [t('a', h(-1)), t('auto', h(3), true), t('m', h(72))])).toEqual({ done: ['a'], cancel: ['auto'], move: null, dueAt: null })
  })
  it('tarefa sem data não conta como retorno marcado', () => expect(plan('NEW', [t('a', null)])).toMatchObject({ done: [], dueAt: h(24) }))
})
