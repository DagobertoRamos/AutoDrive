import { beforeAll, describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { blindIndex, docWhere, isSealed, needsSealing, openProponent, sealProponent, sealingPatch, PII_INTERNAL_FIELDS } from './pii'
import { anonymizedScalars, canHandleTitularRequest, lgpdPolicyFrom, proposalClosed, PERSONAL_SCALAR_FIELDS, ANONYMIZED_NAME } from './lgpd-core'

beforeAll(() => { process.env.FINANCE_ENCRYPTION_KEY ??= 'chave-de-teste-do-fi-123456' })

describe('F&I — cifra de dados pessoais do proponente', () => {
  it('cifra CPF/RG/renda/nascimento e devolve em claro na leitura', () => {
    const sealed = sealProponent({ nomeCompleto: 'João', cpf: '52998224725', rg: '123456789', renda: 8000, dataNascimento: new Date('1990-05-10T00:00:00Z') }) as Record<string, unknown>
    expect(isSealed(sealed.cpf)).toBe(true)
    expect(isSealed(sealed.rg)).toBe(true)
    expect(String(sealed.cpf)).not.toContain('52998224725')
    expect(sealed.renda).toBeNull()
    expect(sealed.dataNascimento).toBeNull()
    expect(isSealed(sealed.rendaEnc)).toBe(true)
    expect(isSealed(sealed.dataNascimentoEnc)).toBe(true)
    expect(sealed.cpfHash).toBe(blindIndex('cpf', '529.982.247-25'))
    expect(sealed.nomeCompleto).toBe('João')

    const open = openProponent(sealed) as Record<string, unknown>
    expect(open.cpf).toBe('52998224725')
    expect(open.rg).toBe('123456789')
    expect(open.renda).toBeInstanceOf(Prisma.Decimal)
    expect(Number(open.renda)).toBe(8000)
    expect((open.dataNascimento as Date).toISOString()).toBe('1990-05-10T00:00:00.000Z')
    for (const k of PII_INTERNAL_FIELDS) expect(k in open).toBe(false)
  })

  it('cifra é aleatória (mesmo CPF, textos diferentes) mas o índice cego é estável', () => {
    const a = sealProponent({ cpf: '52998224725' }) as Record<string, unknown>
    const b = sealProponent({ cpf: '52998224725' }) as Record<string, unknown>
    expect(a.cpf).not.toBe(b.cpf)
    expect(a.cpfHash).toBe(b.cpfHash)
    expect(blindIndex('cpf', '52998224725')).not.toBe(blindIndex('cnpj', '52998224725'))
  })

  it('ausente não mexe; null limpa (inclusive o índice e a coluna cifrada)', () => {
    expect(sealProponent({ email: 'x@y.com' })).toEqual({ email: 'x@y.com' })
    expect(sealProponent({ cpf: null, renda: null })).toEqual({ cpf: null, cpfHash: null, renda: null, rendaEnc: null })
    expect(sealProponent({ cnpj: '' })).toEqual({ cnpj: null, cnpjHash: null })
  })

  it('não cifra duas vezes e lê linhas antigas em texto puro', () => {
    const once = sealProponent({ cpf: '52998224725' }) as Record<string, unknown>
    const twice = sealProponent({ cpf: once.cpf }) as Record<string, unknown>
    expect(twice.cpf).toBe(once.cpf)
    expect(twice.cpfHash).toBe(once.cpfHash)
    const legacy = openProponent({ cpf: '52998224725', renda: new Prisma.Decimal(5000), rendaEnc: null, dataNascimento: null, dataNascimentoEnc: null })
    expect(legacy.cpf).toBe('52998224725')
    expect(Number(legacy.renda)).toBe(5000)
  })

  it('migração: só sela o que falta e é idempotente', () => {
    const legacy = { cpf: '52998224725', cnpj: null, rg: null, conjugeCpf: null, representanteCpf: null, renda: new Prisma.Decimal(3000), dataNascimento: null, cpfHash: null, cnpjHash: null, rendaEnc: null, dataNascimentoEnc: null }
    expect(needsSealing(legacy)).toBe(true)
    const patch = sealingPatch(legacy)
    const after = { ...legacy, ...patch }
    expect(needsSealing(after)).toBe(false)
    expect(Number(openProponent(after).renda)).toBe(3000)
    expect(openProponent(after).cpf).toBe('52998224725')
    // Renda em claro "atrasada" com a cifrada já preenchida: a cifrada vale, o claro só some.
    const mixed = { ...after, renda: new Prisma.Decimal(1) }
    const p2 = sealingPatch(mixed)
    expect(p2).toEqual({ renda: null })
    expect(Number(openProponent({ ...mixed, ...p2 }).renda)).toBe(3000)
  })

  it('busca por documento usa o índice cego (e o legado em claro)', () => {
    const w = docWhere('cpf', '529.982.247-25') as { OR: Record<string, unknown>[] }
    expect(w.OR).toEqual([{ cpfHash: blindIndex('cpf', '52998224725') }, { cpf: '52998224725' }])
  })
})

describe('F&I — regras de LGPD', () => {
  it('só gestores atendem pedido do titular', () => {
    expect(canHandleTitularRequest('ADM')).toBe(true)
    expect(canHandleTitularRequest('MASTER')).toBe(true)
    expect(canHandleTitularRequest('VENDEDOR')).toBe(false)
    expect(canHandleTitularRequest('GERENTE')).toBe(false)
    expect(canHandleTitularRequest(undefined)).toBe(false)
  })
  it('ficha encerrada = recusada/vencida/cancelada ou paga', () => {
    expect(proposalClosed({ status: 'CANCELADA' })).toBe(true)
    expect(proposalClosed({ status: 'APROVADA', fundingStatus: 'PAGO' })).toBe(true)
    expect(proposalClosed({ status: 'APROVADA', fundingStatus: 'AGUARDANDO' })).toBe(false)
    expect(proposalClosed({ status: 'EM_ANALISE' })).toBe(false)
  })
  it('política: padrões, mínimos e desligar', () => {
    expect(lgpdPolicyFrom(null)).toEqual({ anonymizeAfterDays: 1825, webhookPayloadRetentionDays: 90 })
    expect(lgpdPolicyFrom({ anonymizeAfterDays: 10, webhookPayloadRetentionDays: 1 })).toEqual({ anonymizeAfterDays: 365, webhookPayloadRetentionDays: 7 })
    expect(lgpdPolicyFrom({ anonymizeAfterDays: 0 }).anonymizeAfterDays).toBe(0)
  })
  it('anonimização zera tudo que identifica', () => {
    const a = anonymizedScalars('PF')
    expect(a.nomeCompleto).toBe(ANONYMIZED_NAME)
    for (const k of ['cpf', 'cpfHash', 'rendaEnc', 'email', 'celular', 'logradouro', 'nomeMae', 'conjugeCpf']) expect(a[k]).toBeNull()
    expect(PERSONAL_SCALAR_FIELDS).not.toContain('personType')
  })
})
