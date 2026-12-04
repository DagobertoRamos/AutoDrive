// POST /api/financing/proposals/[id]/fandi — abre uma análise NOVA no FANDI.
// A análise FANDI em aberto (se houver) vira "Substituída"; a nova nasce com o
// retrato da ficha (carro, valor, entrada, prazo, estoque). Devolve o link que a
// extensão usa para preencher e enviar no FANDI.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { dispatchFandi } from '@/lib/finance/fi/fandi-dispatch'
import { clientIp, fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({
  estoque: z.enum(['RAC', 'FLEET']),
  idempotencyKey: z.string().min(8).max(100),
  consent: z.boolean(),
  manterEntrada: z.boolean().optional(),
})

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'enviarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const d = schema.parse(await req.json())
    const data = await dispatchFandi({
      proposalId: id, tenantId: auth.tenantId, estoque: d.estoque, idempotencyKey: d.idempotencyKey, actor: auth.actor, manterEntrada: d.manterEntrada,
      consent: { confirmed: d.consent, ip: clientIp(req), userAgent: req.headers.get('user-agent') },
    })
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
