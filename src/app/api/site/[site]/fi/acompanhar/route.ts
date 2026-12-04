// =============================================================================
// POST /api/site/[site]/fi/acompanhar — "Acompanhe seu financiamento".
// { cpf, nascimento: 'AAAA-MM-DD' } → { token } (acesso de 2 h só ao andamento).
// Resposta igual para "não achou" e "dados não conferem" (não revela se o CPF
// tem ficha). Limite de tentativas por IP.
// =============================================================================

import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { resolveSite } from '@/lib/site/config'
import { serviceOn } from '@/lib/site/config-core'
import { findProposalForCustomer, issueAcompanharToken } from '@/lib/finance/fi/acompanhar'
import { addTimeline } from '@/lib/finance/fi/events'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const MAX_TENTATIVAS = 8
const JANELA_MS = 15 * 60 * 1000
const tentativas = new Map<string, number[]>()

export async function POST(req: Request, { params }: { params: Promise<{ site: string }> }) {
  const { site } = await params
  const resolved = await resolveSite(site)
  if (!resolved || !serviceOn(resolved.config, 'financiamento')) return NextResponse.json({ success: false, error: 'Indisponível.' }, { status: 404 })
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ success: false, error: 'Não foi possível consultar.' }, { status: 400 })

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local'
  const chave = createHash('sha256').update(`${resolved.tenantId}:${ip}`).digest('hex').slice(0, 24)
  const agora = Date.now()
  const lista = (tentativas.get(chave) ?? []).filter((t) => agora - t < JANELA_MS)
  if (lista.length >= MAX_TENTATIVAS) return NextResponse.json({ success: false, error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' }, { status: 429 })
  lista.push(agora); tentativas.set(chave, lista)

  const cpf = String(body.cpf ?? '').replace(/\D/g, '')
  const nascimento = String(body.nascimento ?? '')
  if (cpf.length !== 11) return NextResponse.json({ success: false, error: 'Informe o CPF completo.' }, { status: 422 })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nascimento)) return NextResponse.json({ success: false, error: 'Informe a data de nascimento.' }, { status: 422 })

  const p = await findProposalForCustomer(resolved.tenantId, cpf, nascimento)
  if (!p) {
    await new Promise((r) => setTimeout(r, 400))
    return NextResponse.json({ success: false, error: 'Não encontramos um financiamento com esses dados. Confira o CPF e a data de nascimento, ou fale com a nossa equipe.' }, { status: 404 })
  }
  const token = await issueAcompanharToken(p.id, p.originMeta)
  await prisma.$transaction(async (tx) => {
    await addTimeline(tx, { tenantId: p.tenantId, proposalId: p.id, type: 'PORTAL', source: 'SITE', message: 'Cliente consultou o andamento pelo site (Acompanhe seu financiamento).' })
  }).catch(() => {})
  return NextResponse.json({ success: true, data: { token } })
}
