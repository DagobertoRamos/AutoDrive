// =============================================================================
// F&I — dados pessoais do proponente CIFRADOS em repouso (LGPD).
//
//   • CPF, CNPJ, RG, CPF do cônjuge e do representante: a própria coluna guarda
//     o texto cifrado (`enc1:` + AES-256-GCM, mesma chave e mesmo crypto das
//     credenciais de banco — FINANCE_ENCRYPTION_KEY).
//   • Renda e data de nascimento: as colunas originais ficam vazias; o valor
//     cifrado vai para `rendaEnc` / `dataNascimentoEnc`.
//   • Busca e deduplicação por CPF/CNPJ: índice cego `cpfHash` / `cnpjHash`
//     (HMAC-SHA256 dos dígitos, com chave derivada da mesma chave mestra e
//     separada por finalidade). Nunca existe busca parcial por documento.
//
// Regras de uso:
//   • TODA gravação passa por `sealProponent(data)`.
//   • TODA leitura que vai usar esses campos passa por `openProponent(row)`.
//   • Busca por documento: `docWhere('cpf', valor)` (inclui o legado em texto
//     puro até a migração terminar — `sealLegacyProponents`).
// Linhas antigas (texto puro) continuam legíveis: `openProponent` só decifra o
// que tem o prefixo. A migração é idempotente (só mexe no que falta).
// =============================================================================

import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import { decryptSecret, encryptSecret } from '@/lib/finance/crypto'

export const PII_PREFIX = 'enc1:'
/** Colunas de texto que guardam o próprio valor cifrado. */
export const PII_TEXT_FIELDS = ['cpf', 'cnpj', 'rg', 'conjugeCpf', 'representanteCpf'] as const
/** Colunas cujo valor cifrado mora em outra coluna (tipo original não comporta texto). */
export const PII_MOVED_FIELDS = { renda: 'rendaEnc', dataNascimento: 'dataNascimentoEnc' } as const
/** Colunas técnicas da cifra — nunca saem para tela, banco parceiro ou exportação. */
export const PII_INTERNAL_FIELDS = ['cpfHash', 'cnpjHash', 'rendaEnc', 'dataNascimentoEnc'] as const
const INDEXED = { cpf: 'cpfHash', cnpj: 'cnpjHash' } as const
export type DocKind = keyof typeof INDEXED

export const isSealed = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PII_PREFIX)
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

function indexKey(): Buffer {
  const raw = process.env.FINANCE_ENCRYPTION_KEY
  if (!raw || raw.trim().length < 16) throw new Error('FINANCE_ENCRYPTION_KEY ausente ou fraca — necessária para gravar dados pessoais do F&I.')
  return crypto.createHash('sha256').update(`autodrive:fi:indice-cego:v1:${raw}`).digest()
}

/** Índice cego do documento (só dígitos). null quando vazio. */
export function blindIndex(kind: DocKind, value: unknown): string | null {
  const d = digits(value)
  if (!d) return null
  return crypto.createHmac('sha256', indexKey()).update(`${kind}:${d}`).digest('hex')
}

export function sealText(v: string): string {
  return isSealed(v) ? v : PII_PREFIX + encryptSecret(v)
}

export class PiiDecryptError extends Error {
  constructor(field: string) { super(`Não foi possível decifrar "${field}" do cliente (chave de criptografia trocada ou dado corrompido).`); this.name = 'PiiDecryptError' }
}

export function openText(v: unknown, field = 'campo'): string | null {
  if (v == null) return null
  if (!isSealed(v)) return String(v)
  try { return decryptSecret(v.slice(PII_PREFIX.length)) } catch { throw new PiiDecryptError(field) }
}

/**
 * Prepara dados de criação/alteração do proponente: cifra os campos pessoais
 * presentes, recalcula o índice cego e move renda/nascimento para as colunas
 * cifradas. Campos ausentes (undefined) ficam intocados; null limpa.
 */
export function sealProponent<T extends object>(data: T): T {
  const src = data as Record<string, unknown>
  const out: Record<string, unknown> = { ...src }
  for (const k of PII_TEXT_FIELDS) {
    if (!(k in src) || src[k] === undefined) continue
    const v = src[k]
    const empty = v == null || String(v).trim() === ''
    if (k in INDEXED) out[INDEXED[k as DocKind]] = empty ? null : blindIndex(k as DocKind, openText(v, k))
    out[k] = empty ? null : sealText(String(v))
  }
  for (const [k, enc] of Object.entries(PII_MOVED_FIELDS)) {
    if (!(k in src) || src[k] === undefined) continue
    const v = src[k]
    out[k] = null
    if (v == null || v === '') { out[enc] = null; continue }
    if (k === 'renda') {
      const n = v instanceof Prisma.Decimal ? v : new Prisma.Decimal(v as Prisma.Decimal.Value)
      out[enc] = sealText(n.toFixed(2))
    } else {
      const d = v instanceof Date ? v : new Date(String(v))
      if (Number.isNaN(d.getTime())) throw new Error('Data de nascimento inválida.')
      out[enc] = sealText(d.toISOString())
    }
  }
  return out as T
}

/**
 * Devolve o proponente com os campos pessoais em claro (para uso no servidor),
 * sem as colunas técnicas da cifra. Aceita linha parcial (select).
 * Linhas antigas em texto puro passam como estão.
 */
export function openProponent<T>(row: T): T {
  if (!row || typeof row !== 'object') return row
  const src = row as Record<string, unknown>
  const out: Record<string, unknown> = { ...src }
  for (const k of PII_TEXT_FIELDS) if (k in src) out[k] = openText(src[k], k)
  for (const [k, enc] of Object.entries(PII_MOVED_FIELDS)) {
    if (!(enc in src)) continue
    const sealed = src[enc]
    if (sealed != null) {
      const plain = openText(sealed, k)!
      out[k] = k === 'renda' ? new Prisma.Decimal(plain) : new Date(plain)
    } else if (!(k in src)) out[k] = null
  }
  for (const k of PII_INTERNAL_FIELDS) delete out[k]
  return out as T
}

/** Abre `proponent` / `coProponent` de uma ficha carregada com include. */
export function openProposalPeople<T extends { proponent?: unknown; coProponent?: unknown }>(p: T): T {
  return { ...p, ...(p.proponent ? { proponent: openProponent(p.proponent) } : {}), ...(p.coProponent ? { coProponent: openProponent(p.coProponent) } : {}) }
}

/** Colunas a incluir num `select` que lê renda/nascimento (o valor mora na coluna cifrada). */
export const PII_SELECT = { rendaEnc: true, dataNascimentoEnc: true } as const

/** Filtro por documento: índice cego + legado em texto puro (antes da migração). */
export function docWhere(kind: DocKind, value: unknown): Prisma.FinanceProponentWhereInput {
  const d = digits(value)
  if (!d) return { id: '__nenhum__' }
  return { OR: [{ [INDEXED[kind]]: blindIndex(kind, d) }, { [kind]: d }] }
}

// ── Migração dos dados antigos (idempotente) ─────────────────────────────────
type ProponentDb = Pick<Prisma.TransactionClient, 'financeProponent'>

/** Linha ainda com algum dado pessoal em claro (ou sem índice cego)? */
export function needsSealing(r: Record<string, unknown>): boolean {
  if (PII_TEXT_FIELDS.some((k) => r[k] != null && !isSealed(r[k]))) return true
  if (r.renda != null || r.dataNascimento != null) return true
  if (r.cpf != null && r.cpfHash == null) return true
  if (r.cnpj != null && r.cnpjHash == null) return true
  return false
}

/** Dados de UPDATE que selam uma linha antiga (sem trocar nada que já está cifrado). */
export function sealingPatch(r: Record<string, unknown>): Record<string, unknown> {
  const plain: Record<string, unknown> = {}
  for (const k of PII_TEXT_FIELDS) if (r[k] != null && !isSealed(r[k])) plain[k] = r[k]
  // Renda/nascimento em claro migram; se a coluna cifrada já tem valor, ela vale e o claro só é apagado.
  for (const [k, enc] of Object.entries(PII_MOVED_FIELDS)) if (r[k] != null && r[enc] == null) plain[k] = r[k]
  const out = sealProponent(plain) as Record<string, unknown>
  for (const [k, enc] of Object.entries(PII_MOVED_FIELDS)) if (r[k] != null && r[enc] != null) out[k] = null
  // Documento já cifrado mas sem índice cego: recalcula.
  for (const kind of Object.keys(INDEXED) as DocKind[]) {
    if (r[kind] != null && r[INDEXED[kind]] == null && out[INDEXED[kind]] === undefined) out[INDEXED[kind]] = blindIndex(kind, openText(r[kind], kind))
  }
  return out
}

/** Cifra as linhas antigas, em lotes. Pode rodar quantas vezes quiser. */
export async function sealLegacyProponents(db: ProponentDb, opts: { batch?: number; max?: number; tenantId?: string } = {}): Promise<{ sealed: number; scanned: number }> {
  const batch = opts.batch ?? 200
  const max = opts.max ?? Number.POSITIVE_INFINITY
  let sealed = 0, scanned = 0
  const where: Prisma.FinanceProponentWhereInput = {
    OR: [
      ...PII_TEXT_FIELDS.map((k) => ({ AND: [{ [k]: { not: null } }, { NOT: { [k]: { startsWith: PII_PREFIX } } }] })),
      { renda: { not: null } }, { dataNascimento: { not: null } },
      { AND: [{ cpf: { not: null } }, { cpfHash: null }] }, { AND: [{ cnpj: { not: null } }, { cnpjHash: null }] },
    ],
  }
  let lastId = ''
  while (sealed < max) {
    const rows = await db.financeProponent.findMany({
      where: { AND: [where, { id: { gt: lastId } }, ...(opts.tenantId ? [{ tenantId: opts.tenantId }] : [])] }, orderBy: { id: 'asc' }, take: batch,
      select: { id: true, cpf: true, cnpj: true, rg: true, conjugeCpf: true, representanteCpf: true, renda: true, dataNascimento: true, cpfHash: true, cnpjHash: true, rendaEnc: true, dataNascimentoEnc: true },
    })
    if (!rows.length) break
    for (const r of rows) {
      lastId = r.id
      scanned++
      if (!needsSealing(r)) continue
      await db.financeProponent.update({ where: { id: r.id }, data: sealingPatch(r) as Prisma.FinanceProponentUpdateInput })
      sealed++
      if (sealed >= max) break
    }
  }
  return { sealed, scanned }
}
