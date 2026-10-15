// =============================================================================
// scripts/fi-cifrar-pii.ts — cifra os dados pessoais ANTIGOS dos clientes do F&I
// (CPF, CNPJ, RG, CPF do cônjuge/representante, renda e nascimento) e calcula o
// índice cego. Idempotente: só mexe no que ainda está em texto puro; pode rodar
// de novo quantas vezes quiser (a rotina do F&I também faz isso em lotes).
//   npx tsx scripts/fi-cifrar-pii.ts            → só conta (nada muda)
//   npx tsx scripts/fi-cifrar-pii.ts --execute  → cifra de verdade
// Usa DATABASE_URL e FINANCE_ENCRYPTION_KEY do ambiente — a chave TEM de ser a
// mesma da produção (a mesma das credenciais de banco), senão nada abre depois.
// =============================================================================

import { prisma } from '../src/lib/prisma'
import { needsSealing, sealLegacyProponents } from '../src/lib/finance/fi/pii'
import { isCryptoConfigured } from '../src/lib/finance/crypto'

async function main() {
  if (!isCryptoConfigured()) throw new Error('FINANCE_ENCRYPTION_KEY ausente — use a MESMA chave da produção.')
  const execute = process.argv.includes('--execute')
  const total = await prisma.financeProponent.count()
  if (!execute) {
    let pending = 0, lastId = ''
    for (;;) {
      const rows = await prisma.financeProponent.findMany({
        where: { id: { gt: lastId } }, orderBy: { id: 'asc' }, take: 500,
        select: { id: true, cpf: true, cnpj: true, rg: true, conjugeCpf: true, representanteCpf: true, renda: true, dataNascimento: true, cpfHash: true, cnpjHash: true, rendaEnc: true, dataNascimentoEnc: true },
      })
      if (!rows.length) break
      pending += rows.filter((r) => needsSealing(r)).length
      lastId = rows[rows.length - 1].id
    }
    console.log(JSON.stringify({ modo: 'simulação', clientes: total, aCifrar: pending, dica: 'rode com --execute para cifrar' }, null, 2))
    return
  }
  const r = await sealLegacyProponents(prisma, { batch: 200 })
  console.log(JSON.stringify({ modo: 'execução', clientes: total, ...r }, null, 2))
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
