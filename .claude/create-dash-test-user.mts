// SÓ BANCO LOCAL: cria/atualiza um ADM de teste p/ conferir o dashboard.
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import { writeFileSync } from 'fs'
import { prisma } from '@/lib/prisma'

const url = process.env.DATABASE_URL ?? ''
if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error('Recusado: DATABASE_URL não é local.')

const tenantId = process.argv[2]
const unitId = process.argv[3] || null
const role = (process.argv[4] || 'ADM') as never
const email = `dash-test-${String(role).toLowerCase()}@local.test`
const password = `T${randomBytes(9).toString('base64url')}9!`

const existing = await prisma.user.findFirst({ where: { email } })
const data = { name: `Teste Dashboard ${role}`, email, role, tenantId, unitId, status: 'ATIVO' as never, passwordHash: await bcrypt.hash(password, 10) }
if (existing) await prisma.user.update({ where: { id: existing.id }, data })
else await prisma.user.create({ data: data as never })
writeFileSync('.claude/local-test-users.md', `# Usuários de teste — SÓ banco local (5434)\n\n- ${email} / ${password} (${role}, tenant ${tenantId})\n`, { flag: 'a' })
console.log('ok', email)
await prisma.$disconnect()
