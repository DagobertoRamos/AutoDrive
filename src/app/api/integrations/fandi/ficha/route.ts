// =============================================================================
// /api/integrations/fandi/ficha — usado pela extensão (fandi.js) no FANDI.
//   GET            → últimas 40 fichas de financiamento do tenant (sem CPF)
//   GET ?id=<id>[&estoque=RAC|FLEET] → ficha completa no formato do FANDI (com o veículo)
//   POST {texto}   → ficha a partir de "campo: valor" colado no painel
//                    (cliente que ainda não tem ficha no AutoDrive; nada é gravado)
// Auth: x-autoconf-token (mesmo token da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { parseFichaTexto, toFandiFicha, toFandiVeiculo, type FandiEstoque } from '@/lib/integrations/fandi-core'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const url = new URL(req.url)
  const id = url.searchParams.get('id')
  if (id) {
    const row = await prisma.financeProposal.findFirst({
      where: { tenantId, id },
      select: { code: true, proponent: true, vehicle: true, vehicleValue: true, downPayment: true, installments: true, vehicleId: true },
    })
    if (!row) return NextResponse.json({ success: false, error: 'Ficha não encontrada.' }, { status: 404 })
    const est = url.searchParams.get('estoque')
    const estoque: FandiEstoque | null = est === 'RAC' || est === 'FLEET' ? est : null
    const v = row.vehicleId
      ? await prisma.vehicle.findFirst({ where: { id: row.vehicleId }, // carro da vitrine (pode ser de parceiro, como a Unidas)
         select: { brand: true, model: true, version: true, year: true, modelYear: true, km: true, plate: true, color: true, chassi: true, renavam: true } })
      : null
    const ficha = toFandiFicha(row.proponent as unknown as Record<string, unknown>, row.code)
    ficha.veiculo = toFandiVeiculo({ vehicle: row.vehicle, vehicleValue: row.vehicleValue?.toString(), downPayment: row.downPayment?.toString(), installments: row.installments }, v, estoque)
    return NextResponse.json({ success: true, ficha })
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
