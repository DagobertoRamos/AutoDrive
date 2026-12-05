// POST /api/financing/proposals/[id]/fandi/vincular — a loja informa o código da
// operação no FANDI (quando o robô achou mais de uma ficha parecida, ou a ficha foi
// mandada à mão no portal). O robô de acompanhamento passa a ler essa operação.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { vincularOperacao } from '@/lib/finance/fi/fandi-monitor'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({ submissionId: z.string().min(1).max(60), operacaoId: z.coerce.number().int().positive().max(999_999_999) })

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'enviarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const d = schema.parse(await req.json())
    const r = await vincularOperacao(auth.tenantId, id, d.submissionId, d.operacaoId, auth.actor.id)
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (err) { return fiErrorResponse(err) }
}
