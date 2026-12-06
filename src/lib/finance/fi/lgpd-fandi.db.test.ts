// =============================================================================
// LGPD × telas e robôs criados depois da cifra: acompanhamento do cliente no
// site (CPF + nascimento) e ficha entregue ao FANDI com dados em claro.
//   FI_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/autodrive_fi_test npx vitest run src/lib/finance/fi/lgpd-fandi.db.test.ts
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const DB = vi.hoisted(() => {
  const url = process.env.FI_TEST_DATABASE_URL
  if (url) { process.env.DATABASE_URL = url; process.env.DIRECT_URL = url }
  process.env.FINANCE_ENCRYPTION_KEY ??= 'chave-de-teste-do-fi-123456'
  return url
})

vi.mock('@/services/notification.service', () => ({ notify: vi.fn(async () => {}), notifyMany: vi.fn(async () => {}) }))

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { openProponent, PII_PREFIX, sealProponent } from './pii'
import { findProposalForCustomer } from './acompanhar'
import { toFandiFicha } from '@/lib/integrations/fandi-core'

const run = randomUUID().slice(0, 8)
let tenantId = ''
function cpf(seed: number) {
  const base = String(100000000 + ((Number.parseInt(run, 16) + seed) % 899999999)).slice(0, 9).split('').map(Number)
  const dv = (n: number[]) => { const s = n.reduce((a, d, i) => a + d * (n.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r }
  const d1 = dv(base); const d2 = dv([...base, d1])
  return [...base, d1, d2].join('')
}

describe.runIf(!!DB)('LGPD × acompanhamento e FANDI (Postgres real)', () => {
  beforeAll(async () => {
    const t = await prisma.tenant.create({ data: { publicId: `LF-${run}`, slug: `lgpd-fandi-${run}`, name: `Loja LGPD FANDI ${run}` } })
    tenantId = t.id
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('cliente acha a ficha pelo CPF + nascimento com os dados cifrados', async () => {
    const doc = cpf(1)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Bia Acompanha', cpf: doc, dataNascimento: new Date('1990-07-15T12:00:00Z') }) })
    const raw = await prisma.financeProponent.findUniqueOrThrow({ where: { id: p.id } })
    expect(String(raw.cpf).startsWith(PII_PREFIX)).toBe(true)
    expect(raw.dataNascimento).toBeNull()
    const ficha = await prisma.financeProposal.create({ data: { tenantId, proponentId: p.id, status: 'SIMULACAO', code: `FI-T-${run}` } })
    expect((await findProposalForCustomer(tenantId, doc, '1990-07-15'))?.id).toBe(ficha.id)
    expect(await findProposalForCustomer(tenantId, doc, '1990-07-16')).toBeNull()
  })

  it('ficha do FANDI sai com CPF, RG e nascimento em claro', async () => {
    const doc = cpf(2)
    const p = await prisma.financeProponent.create({ data: sealProponent({ tenantId, personType: 'PF', nomeCompleto: 'Caio Robo', cpf: doc, rg: '123456789', dataNascimento: new Date('1988-01-20T12:00:00Z'), renda: 5000 }) })
    const row = await prisma.financeProponent.findUniqueOrThrow({ where: { id: p.id } })
    const f = toFandiFicha(openProponent(row) as unknown as Record<string, unknown>, 'X')
    expect(f.cpf.replace(/\D/g, '')).toBe(doc)
    expect(f.rg).toBe('123456789')
    expect(f.nascimento).toContain('1988')
    expect(JSON.stringify(f)).not.toContain(PII_PREFIX)
  })
})
