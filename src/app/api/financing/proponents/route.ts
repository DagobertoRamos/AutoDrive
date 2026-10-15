// =============================================================================
// /api/financing/proponents — proponentes de financiamento. Multi-tenant.
//   GET  : financing (read; busca ?q= por nome/cpf/email/celular). CPF/CNPJ e
//          renda só aparecem inteiros para quem pode acessar documentos (LGPD).
//   POST : financing.manage + criarFicha
// =============================================================================

import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { handlePrismaError } from '@/lib/prisma-errors'
import { createProponentSchema } from '@/lib/validators/financing'
import { zodErrorResponse, num } from '@/lib/finance/finance-service'
import { fiAuth } from '@/lib/finance/fi/route'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { maskDoc } from '@/lib/finance/fi/read-model'
import { docWhere, openProponent, sealProponent } from '@/lib/finance/fi/pii'

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  const { tenantId } = auth

  try {
    const full = await isFiAllowed(tenantId, 'acessarDocumentos', auth.user.role)
    const { searchParams } = new URL(req.url)
    const extra: Record<string, unknown> = {}
    const q = searchParams.get('q')?.trim()
    if (q) {
      // CPF/CNPJ ficam cifrados: a busca por documento é pelo número completo (índice cego).
      const digits = q.replace(/\D/g, '')
      extra.OR = [
        { nomeCompleto: { contains: q, mode: 'insensitive' } },
        { razaoSocial: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ celular: { contains: digits } }] : []),
        ...(digits.length === 11 ? [docWhere('cpf', digits)] : []),
        ...(digits.length === 14 ? [docWhere('cnpj', digits)] : []),
      ]
    }
    const data = await prisma.financeProponent.findMany({
      where: { tenantId, ...extra },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: {
        id: true, nomeCompleto: true, cpf: true, celular: true, email: true, personType: true, cnpj: true, razaoSocial: true,
        occupation: true, cidade: true, estado: true, renda: true, rendaEnc: true, createdAt: true,
        _count: { select: { proposals: true } },
      },
    })
    return NextResponse.json({
      success: true,
      data: data.map(({ _count, ...row }) => {
        const p = openProponent(row)
        return { ...p, cpf: full ? p.cpf : maskDoc(p.cpf), cnpj: full ? p.cnpj : maskDoc(p.cnpj), renda: full ? num(p.renda) : null, proposals: _count.proposals }
      }),
    })
  } catch (err) {
    return handlePrismaError(err)
  }
}

export async function POST(req: Request) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'criarFicha' })
  if (!auth.ok) return auth.res
  const { tenantId, user } = auth

  try {
    const d = createProponentSchema.parse(await req.json())
    const dup = await prisma.financeProponent.findFirst({ where: { tenantId, ...docWhere('cpf', d.cpf) }, select: { id: true } })
    if (dup) return NextResponse.json({ success: false, error: 'Já existe um cliente com este CPF na loja.', id: dup.id }, { status: 409 })
    const proponent = await prisma.financeProponent.create({
      data: sealProponent({
        tenantId,
        nomeCompleto: d.nomeCompleto, dataNascimento: d.dataNascimento, cpf: d.cpf.replace(/\D/g, ''), rg: d.rg,
        nomeMae: d.nomeMae, nomePai: d.nomePai, email: d.email, celular: d.celular, telefoneFixo: d.telefoneFixo ?? null,
        cep: d.cep, logradouro: d.logradouro, bairro: d.bairro, cidade: d.cidade, estado: d.estado,
        numero: d.numero, complemento: d.complemento ?? null,
        occupation: d.occupation, cargo: d.cargo ?? null, renda: d.renda ?? null,
        outrasRendas: d.outrasRendas as never, numeroBeneficio: d.numeroBeneficio ?? null,
        empresaNome: d.empresaNome ?? null, empresaCnpj: d.empresaCnpj ?? null, empresaTelefone: d.empresaTelefone ?? null,
        empresaCep: d.empresaCep ?? null, empresaLogradouro: d.empresaLogradouro ?? null, empresaBairro: d.empresaBairro ?? null,
        empresaCidade: d.empresaCidade ?? null, empresaEstado: d.empresaEstado ?? null, empresaNumero: d.empresaNumero ?? null,
        empresaComplemento: d.empresaComplemento ?? null, notes: d.notes ?? null, createdById: user.id,
      }),
    })
    await createSafeAuditLog({ userId: user.id, tenantId, action: 'CREATE', entity: 'FinanceProponent', entityId: proponent.id, userName: user.name, userRole: user.role })
    return NextResponse.json({ success: true, data: openProponent(proponent) }, { status: 201 })
  } catch (err) {
    if (err instanceof ZodError) return zodErrorResponse(err)
    return handlePrismaError(err)
  }
}
