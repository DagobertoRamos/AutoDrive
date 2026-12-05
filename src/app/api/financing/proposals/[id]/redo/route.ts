// POST /api/financing/proposals/[id]/redo — "Subir nova ficha com este cliente".
// { cancelReason?, moveDocuments } — ficha aberta é cancelada antes (precisa poder
// cancelar); encerrada (cancelada/recusada/vencida) só precisa poder criar ficha.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { redoProposal } from '@/lib/finance/fi/redo'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'criarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const d = z.object({
      cancelReason: z.string().trim().max(300).nullish(),
      moveDocuments: z.boolean().default(true),
    }).parse(await req.json().catch(() => ({})))
    const canCancel = await isFiAllowed(auth.tenantId, 'cancelarProposta', auth.user.role)
    const data = await redoProposal(id, { cancelReason: d.cancelReason, moveDocuments: d.moveDocuments, canCancel }, auth.actor)
    return NextResponse.json({ success: true, data }, { status: 201 })
  } catch (err) { return fiErrorResponse(err) }
}
