// =============================================================================
// /api/integrations/fandi/ficha — usado pela extensão (fandi.js) no FANDI.
//   GET            → últimas 40 fichas de financiamento do tenant (sem CPF)
//   GET ?id=<id>   → ficha completa já no formato do FANDI
//   POST {texto}   → ficha a partir de "campo: valor" colado no painel
//                    (cliente que ainda não tem ficha no AutoDrive; nada é gravado)
// Auth: x-autoconf-token (mesmo token da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { parseFichaTexto, toFandiFicha } from '@/lib/integrations/fandi-core'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const id = new URL(req.url).searchParams.get('id')
  if (id) {
    const row = await prisma.financeProposal.findFirst({ where: { tenantId, id }, select: { code: true, proponent: true } })
    if (!row) return NextResponse.json({ success: false, error: 'Ficha não encontrada.' }, { status: 404 })
    return NextResponse.json({ success: true, ficha: toFandiFicha(row.proponent as unknown as Record<string, unknown>, row.code) })
  }
  const rows = await prisma.financeProposal.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { id: true, code: true, vehicle: true, origin: true, status: true, createdAt: true, proponent: { select: { nomeCompleto: true } } },
  })
  return NextResponse.json({
    success: true,
    fichas: rows.map((r) => ({ id: r.id, codigo: r.code, nome: r.proponent.nomeCompleto, veiculo: r.vehicle, origem: r.origin, status: r.status, criada: r.createdAt })),
  })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const body = await req.json().catch(() => null) as { texto?: unknown } | null
  const texto = typeof body?.texto === 'string' ? body.texto.slice(0, 4000) : ''
  if (!texto.trim()) return NextResponse.json({ success: false, error: 'Cole os dados do cliente (campo: valor).' }, { status: 400 })
  return NextResponse.json({ success: true, ficha: toFandiFicha(parseFichaTexto(texto)) })
}
