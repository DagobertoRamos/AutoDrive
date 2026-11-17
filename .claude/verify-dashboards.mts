// Verificação local: monta dashboard + atenção para todo usuário ativo.
import { prisma } from '@/lib/prisma'
import { getDashboardData } from '@/lib/dashboard/getDashboardData'
import { resolveDashboardContext } from '@/lib/dashboard/context'
import { buildAttention } from '@/lib/dashboard/attention'
import { computeInsights } from '@/lib/dashboard/insights'
import { computeTeamCoaching } from '@/lib/dashboard/team'

async function main() {
  const users = await prisma.user.findMany({
    where: { status: 'ATIVO' },
    select: { id: true, name: true, email: true, role: true, tenantId: true, unitId: true },
    take: 80,
  })
  let fail = 0
  for (const u of users) {
    const session = { id: u.id, name: u.name, email: u.email, role: u.role, tenantId: u.tenantId, unitId: u.unitId } as never
    const t0 = Date.now()
    try {
      const dash = await getDashboardData(session)
      const t1 = Date.now()
      const { ctx } = await resolveDashboardContext(session)
      const [att, ins, team] = await Promise.all([buildAttention(ctx), computeInsights(ctx), computeTeamCoaching(ctx)])
      const t2 = Date.now()
      console.log([
        u.role.padEnd(22), dash.profile.kind.padEnd(13), dash.profile.scope.padEnd(6),
        `kpis=${dash.highlights.length} secs=${dash.sections.map((s) => s.id).join(',')}`,
        `| att=${att.total} [${att.items.map((i) => `${i.id}:${i.count}`).join(' ')}] fail=${att.failedAreas.join(',') || '-'}`,
        `| ins=${ins.map((i) => `${i.id}:${i.value == null ? 'n/d' : i.value.toFixed(1)}`).join(' ')}`,
        `| team=${team.length}`,
        `| ${t1 - t0}ms+${t2 - t1}ms`,
      ].join(' '))
      if (att.failedAreas.length) fail++
    } catch (err) {
      fail++
      console.log(`ERRO ${u.role} ${u.id}:`, (err as Error).message)
    }
  }
  console.log(`\nusuários: ${users.length} · falhas: ${fail}`)
  await prisma.$disconnect()
}
main()
