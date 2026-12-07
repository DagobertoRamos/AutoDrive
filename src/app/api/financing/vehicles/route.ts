// =============================================================================
// /api/financing/vehicles — carro da ficha F&I.
// GET  ?search=  → busca em TODO o cadastro da loja (inclusive fora do site,
//                  vendido/inativo), sem exigir acesso ao módulo de estoque.
// POST           → cadastra o carro manualmente no AutoDrive (carro que não
//                  está no estoque/site). Nasce RESERVADO e FORA_ESTOQUE: não
//                  vai para o site nem para os anúncios. Placa repetida reusa
//                  o carro que já existe.
// =============================================================================

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'

const SELECT = {
  id: true, brand: true, model: true, version: true, year: true, modelYear: true, plate: true, km: true,
  color: true, salePrice: true, stockStatus: true, active: true, fipeValue: true,
} as const

const toRow = (v: { salePrice: unknown; fipeValue: unknown } & Record<string, unknown>) => ({
  ...v, salePrice: v.salePrice != null ? Number(v.salePrice) : null, fipeValue: v.fipeValue != null ? Number(v.fipeValue) : null,
})

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  try {
    const search = (new URL(req.url).searchParams.get('search') ?? '').trim()
    if (search.length < 2) return NextResponse.json({ success: true, data: [] })
    const tokens = search.split(/\s+/).filter(Boolean).slice(0, 6)
    const tokenOr = (t: string) => {
      const plain = t.replace(/[^a-z0-9]/gi, '')
      const plates = new Set([t, plain, plain.length === 7 ? `${plain.slice(0, 3)}-${plain.slice(3)}` : plain].filter(Boolean))
      const year = /^(19|20)\d{2}$/.test(t) ? Number(t) : null
      return [
        ...[...plates].map((p) => ({ plate: { contains: p, mode: 'insensitive' as const } })),
        { brand: { contains: t, mode: 'insensitive' as const } },
        { model: { contains: t, mode: 'insensitive' as const } },
        { version: { contains: t, mode: 'insensitive' as const } },
        { chassi: { contains: t, mode: 'insensitive' as const } },
        { color: { contains: t, mode: 'insensitive' as const } },
        ...(year ? [{ year }, { modelYear: year }] : []),
      ]
    }
    const rows = await prisma.vehicle.findMany({
      where: { tenantId: auth.tenantId, AND: tokens.map((t) => ({ OR: tokenOr(t) })) },
      orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }],
      take: 12,
      select: SELECT,
    })
    return NextResponse.json({ success: true, data: rows.map(toRow) })
  } catch (err) { return fiErrorResponse(err) }
}

const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null))
const yearSchema = z.number().int().min(1950).max(new Date().getFullYear() + 2).optional().nullable()
const createSchema = z.object({
  brand: z.string().trim().min(1, 'Informe a marca.').max(60),
  model: z.string().trim().min(1, 'Informe o modelo.').max(80),
  version: optText(120),
  year: yearSchema,
  modelYear: yearSchema,
  plate: optText(10),
  chassi: optText(30),
  km: z.number().int().min(0).max(2_000_000).optional().nullable(),
  color: optText(40),
  fuel: optText(20),
  transmission: optText(20),
  salePrice: z.number().nonnegative().max(50_000_000).optional().nullable(),
  fipeValue: z.number().nonnegative().max(50_000_000).optional().nullable(),
  notes: optText(500),
  proposalCode: optText(40),
})

export async function POST(req: Request) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'editarFicha' })
  if (!auth.ok) return auth.res
  try {
    const parsed = createSchema.safeParse(await req.json())
    if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Dados do carro inválidos.' }, { status: 400 })
    const d = parsed.data
    const plate = d.plate ? d.plate.toUpperCase().replace(/[^A-Z0-9]/g, '') : null
    if (plate && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(plate)) return NextResponse.json({ success: false, error: 'Placa inválida (ex.: ABC1D23).' }, { status: 400 })

    // Placa já cadastrada na loja → usa o carro existente (sem duplicar).
    if (plate) {
      const plainPlate = plate
      const dashed = `${plate.slice(0, 3)}-${plate.slice(3)}`
      const existing = await prisma.vehicle.findFirst({
        where: { tenantId: auth.tenantId, OR: [{ plate: { equals: plainPlate, mode: 'insensitive' } }, { plate: { equals: dashed, mode: 'insensitive' } }] },
        orderBy: { updatedAt: 'desc' }, select: SELECT,
      })
      if (existing) return NextResponse.json({ success: true, data: { ...toRow(existing), reused: true } })
    }

    const created = await prisma.vehicle.create({
      data: {
        tenantId: auth.tenantId,
        brand: d.brand, model: d.model, version: d.version,
        year: d.year ?? d.modelYear ?? null, modelYear: d.modelYear ?? d.year ?? null,
        plate, chassi: d.chassi ? d.chassi.toUpperCase() : null,
        km: d.km ?? null, color: d.color, fuel: d.fuel, transmission: d.transmission,
        salePrice: d.salePrice ?? null, fipeValue: d.fipeValue ?? null,
        stockStatus: 'RESERVADO', stockLocation: 'FORA_ESTOQUE',
        notes: [`Cadastrado manualmente pelo F&I${d.proposalCode ? ` (ficha ${d.proposalCode})` : ''} — carro fora do estoque/site.`, d.notes].filter(Boolean).join('\n'),
      },
      select: SELECT,
    })
    await createSafeAuditLog({
      userId: auth.user.id, tenantId: auth.tenantId, action: 'CREATE', entity: 'Vehicle', entityId: created.id,
      userName: auth.user.name ?? null, userRole: auth.user.role,
      afterData: { origem: 'F&I', placa: plate, carro: `${d.brand} ${d.model}`, ficha: d.proposalCode ?? null },
    })
    return NextResponse.json({ success: true, data: { ...toRow(created), reused: false } }, { status: 201 })
  } catch (err) { return fiErrorResponse(err) }
}
