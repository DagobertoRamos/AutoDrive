// POST /api/financing/proposals/[id]/tracker — muda a etapa do acompanhamento
// (Análise → Pré-aprovado → Aprovação → Contrato → Finalizado), arrastando na
// ficha. { stage, notify } — notify=true envia e-mail ao cliente com o link seguro.
// A etapa do acompanhamento é o que o CLIENTE vê; não altera a situação nos bancos.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'
import { moveTrackerStage, sendRefusedNotice } from '@/lib/finance/fi/tracker'
import { TRACKER_STAGES } from '@/lib/finance/fi/tracker-core'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'editarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const body = await req.json().catch(() => ({}))
    // Ficha recusada: e-mail ao cliente perguntando se tem outra pessoa para financiar.
    if (body?.action === 'refused') return NextResponse.json({ success: true, data: await sendRefusedNotice(id, auth.actor) })
    const d = z.object({ stage: z.enum(TRACKER_STAGES), notify: z.boolean().default(false) }).parse(body)
    const data = await moveTrackerStage(id, d.stage, auth.actor, d.notify)
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
