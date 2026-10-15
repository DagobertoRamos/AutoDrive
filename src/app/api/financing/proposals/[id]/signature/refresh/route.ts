// POST /api/financing/proposals/[id]/signature/refresh — consulta o provedor e atualiza a assinatura da ficha.
import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'
import { refreshSignature } from '@/lib/finance/fi/signature/service'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'formalizar' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const r = await refreshSignature(id, auth.actor, 'MANUAL')
    return NextResponse.json({ success: true, data: r.view, changed: r.changed })
  } catch (err) { return fiErrorResponse(err) }
}
