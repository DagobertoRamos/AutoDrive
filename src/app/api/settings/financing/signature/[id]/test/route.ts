// POST /api/settings/financing/signature/[id]/test — testa o token da loja no provedor (chamada real, sem "OK" simulado).
import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'
import { testSignatureCredential } from '@/lib/finance/fi/signature/credentials'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.config' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    const r = await testSignatureCredential(auth.tenantId, id, auth.user)
    return NextResponse.json({ success: r.ok, message: r.message })
  } catch (err) { return fiErrorResponse(err) }
}
