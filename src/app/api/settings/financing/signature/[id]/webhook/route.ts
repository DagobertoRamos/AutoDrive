// POST /api/settings/financing/signature/[id]/webhook — cadastra no provedor o webhook DESTA loja
// (URL com ?l=<loja> + cabeçalho com a chave da loja). Uma vez por credencial.
import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'
import { registerSignatureWebhook } from '@/lib/finance/fi/signature/credentials'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.config' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    const origin = (process.env.NEXTAUTH_URL || new URL(req.url).origin).replace(/\/+$/, '')
    const r = await registerSignatureWebhook(auth.tenantId, id, origin, auth.user)
    return NextResponse.json({ success: true, data: r })
  } catch (err) { return fiErrorResponse(err) }
}
