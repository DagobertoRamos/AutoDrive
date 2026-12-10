import { describe, expect, it } from 'vitest'
import { docVariants, normPlate, plateInText, rankDealCandidates, repasseAmount, unidasCompanyOf, type DealCandidate } from './deal-link-core'

const c = (o: Partial<DealCandidate>): DealCandidate => ({
  id: 'd', number: 'N', status: 'APROVADA', source: null, customerName: 'X', customerDoc: null, plates: [], takenByOther: false, createdAt: new Date('2026-12-01'), ...o,
})

describe('placa e documento', () => {
  it('normaliza placa antiga e Mercosul', () => {
    expect(normPlate('tst-1a23')).toBe('TST1A23')
    expect(normPlate('ABC 1234')).toBe('ABC1234')
    expect(normPlate('12345')).toBeNull()
  })
  it('acha placa em texto livre', () => {
    expect(plateInText('Nivus 1.0 — placa TST-1A23')).toBe('TST1A23')
    expect(plateInText('Volkswagen Nivus 1.0 200 TSI')).toBeNull()
  })
  it('gera as formas do CPF', () => {
    expect(docVariants('529.982.247-25')).toEqual(['52998224725', '529.982.247-25'])
    expect(docVariants('123')).toEqual([])
  })
})

describe('rankDealCandidates', () => {
  it('liga sozinho só com CPF E placa batendo numa única negociação', () => {
    const r = rankDealCandidates([
      c({ id: 'a', customerDoc: '52998224725', plates: ['TST1A23'], source: 'UNIDAS' }),
      c({ id: 'b', customerDoc: '52998224725', plates: ['XYZ1A23'] }),
    ], '529.982.247-25', 'TST-1A23')
    expect(r.auto?.id).toBe('a')
    expect(r.ranked.map((x) => x.id)).toEqual(['a', 'b'])
  })
  it('só CPF ou só placa vira sugestão, não vínculo', () => {
    expect(rankDealCandidates([c({ customerDoc: '52998224725', plates: ['AAA1111'] })], '52998224725', 'TST1A23').auto).toBeNull()
    expect(rankDealCandidates([c({ customerDoc: '11111111111', plates: ['TST1A23'] })], '52998224725', 'TST1A23').auto).toBeNull()
  })
  it('ambíguo, cancelada ou já de outra ficha não liga', () => {
    const both = { customerDoc: '52998224725', plates: ['TST1A23'] }
    expect(rankDealCandidates([c({ id: 'a', ...both }), c({ id: 'b', ...both })], '52998224725', 'TST1A23').auto).toBeNull()
    expect(rankDealCandidates([c({ ...both, status: 'CANCELADA' })], '52998224725', 'TST1A23').ranked).toHaveLength(0)
    expect(rankDealCandidates([c({ ...both, takenByOther: true })], '52998224725', 'TST1A23').auto).toBeNull()
  })
  it('sem placa na ficha não liga sozinho', () => {
    expect(rankDealCandidates([c({ customerDoc: '52998224725', plates: ['TST1A23'] })], '52998224725', null).auto).toBeNull()
  })
})

describe('repasse Unidas', () => {
  it('empresa pela unidade da ficha', () => {
    expect(unidasCompanyOf('VAUT').document).toBe('45736131000170')
    expect(unidasCompanyOf('VAUF').document).toBe('75609123000123')
    expect(unidasCompanyOf(null).key).toBe('LOCADORA')
  })
  it('valor = pago pelo banco, senão o aprovado', () => {
    expect(repasseAmount(29900, 30000)).toBe(29900)
    expect(repasseAmount(null, 29900)).toBe(29900)
    expect(repasseAmount(null, null)).toBeNull()
  })
})
