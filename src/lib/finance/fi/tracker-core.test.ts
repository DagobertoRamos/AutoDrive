import { describe, expect, it } from 'vitest'
import { autoStage, buildTrackerEmail, effectiveStage, progressOf, readTracker, refusedIndex } from './tracker-core'

const base = { status: 'EM_ANALISE', formalizationStatus: 'NAO_INICIADA', fundingStatus: 'NAO_ESPERADO' }

describe('autoStage', () => {
  it('segue a situação real da ficha', () => {
    expect(autoStage(base)).toBe('ANALISE')
    expect(autoStage({ ...base, status: 'PRE_APROVADA' })).toBe('PRE_APROVADO')
    expect(autoStage({ ...base, status: 'APROVADA' })).toBe('APROVACAO')
    expect(autoStage({ ...base, status: 'APROVADA', formalizationStatus: 'AGUARDANDO_ASSINATURA' })).toBe('APROVACAO')
    expect(autoStage({ ...base, status: 'APROVADA', formalizationStatus: 'ASSINADA' })).toBe('CONTRATO')
    expect(autoStage({ ...base, status: 'APROVADA', formalizationStatus: 'ASSINADA', fundingStatus: 'PAGO' })).toBe('FINALIZADO')
  })
})

describe('effectiveStage', () => {
  it('sem marcação manual vale o automático', () => {
    expect(effectiveStage('APROVACAO', { manual: null, autoAt: null })).toBe('APROVACAO')
  })
  it('manual vale enquanto o automático não avança', () => {
    expect(effectiveStage('ANALISE', { manual: 'APROVACAO', autoAt: 'ANALISE' })).toBe('APROVACAO')
    expect(effectiveStage('APROVACAO', { manual: 'ANALISE', autoAt: 'APROVACAO' })).toBe('ANALISE')
  })
  it('automático que avança além da marca manual volta a mandar', () => {
    expect(effectiveStage('CONTRATO', { manual: 'ANALISE', autoAt: 'APROVACAO' })).toBe('CONTRATO')
  })
  it('automático avança mas abaixo do manual: fica o manual (nunca volta)', () => {
    expect(effectiveStage('PRE_APROVADO', { manual: 'CONTRATO', autoAt: 'ANALISE' })).toBe('CONTRATO')
  })
})

describe('progressOf', () => {
  it('etapa = última atingida; a seguinte em andamento', () => {
    expect(progressOf('ANALISE')).toEqual({ reached: -1, current: 0 })
    expect(progressOf('ANALISE', false)).toEqual({ reached: -1, current: null })
    expect(progressOf('APROVACAO')).toEqual({ reached: 2, current: 3 })
    expect(progressOf('FINALIZADO')).toEqual({ reached: 4, current: null })
    expect(progressOf('PRE_APROVADO', true, true)).toEqual({ reached: 1, current: null })
  })
})

describe('readTracker', () => {
  it('ignora lixo', () => {
    expect(readTracker(null)).toEqual({ manual: null, autoAt: null, notified: null, refusedAt: null, history: [] })
    expect(readTracker({ acompanhamento: { manual: 'XX', history: [{ stage: 'NOPE' }, { stage: 'ANALISE', at: 'x', by: null, manual: true, emailed: null }] } }).history).toHaveLength(1)
  })
})

describe('buildTrackerEmail', () => {
  it('escapa dados e leva o link', () => {
    const m = buildTrackerEmail({ storeName: 'Loja <b>', brandColor: 'red;x', firstName: '<script>', code: 'FI-1', vehicle: 'Onix', stage: 'APROVACAO', portalUrl: 'https://x/minha-ficha/abc' })
    expect(m.subject).toContain('aprovado')
    expect(m.html).not.toContain('<script>')
    expect(m.html).toContain('Loja &lt;b&gt;')
    expect(m.html).toContain('#0f766e')
    expect(m.html).toContain('https://x/minha-ficha/abc')
    expect(m.text).toContain('Aprovação ✓')
    expect(m.text).toContain('[Contrato em andamento]')
  })
  it('recusada: X na etapa em que parou e pergunta por outra pessoa', () => {
    const m = buildTrackerEmail({ storeName: 'Loja', brandColor: '#123456', firstName: 'Ana', code: 'FI-2', vehicle: null, stage: 'PRE_APROVADO', portalUrl: 'https://x/minha-ficha/t', whatsappUrl: 'https://wa.me/5511', refused: true })
    expect(m.subject).toContain('Não foi possível aprovar')
    expect(m.html).toContain('outra pessoa que possa financiar')
    expect(m.html).toContain('Indicar outra pessoa')
    expect(m.text).toContain('Pré-aprovado ✓ > [Recusada ✗] > Contrato')
  })
})

describe('refusedIndex', () => {
  it('recusa aparece na etapa que estava em andamento', () => {
    expect(refusedIndex('ANALISE')).toBe(0)
    expect(refusedIndex('PRE_APROVADO')).toBe(2)
    expect(refusedIndex('APROVACAO')).toBe(3)
    expect(refusedIndex('FINALIZADO')).toBe(4)
  })
})
