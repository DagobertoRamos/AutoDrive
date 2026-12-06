// POST /api/financing/proposals/[id]/signature/cancel — cancela no provedor o contrato aguardando assinatura. Body: { reason }.
import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'
import { cancelSignature } from '@/lib/finance/fi/signature/service'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'formalizar' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const b = await req.json().catch(() => ({}))
    const data = await cancelSignature(id, typeof b?.reason === 'string' ? b.reason : '', auth.actor)
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
