// POST /api/financing/proposals/[id]/fandi — abre uma análise NOVA no FANDI.
// A análise FANDI em aberto (se houver) vira "Substituída"; a nova nasce com o
// retrato da ficha (carro, valor, entrada, prazo, estoque). Devolve o link que a
// extensão usa para preencher e enviar no FANDI. Com remoto=true a análise entra
// na fila do robô (extensão do PC da loja), que abre o FANDI e envia sozinho.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { dispatchFandi } from '@/lib/finance/fi/fandi-dispatch'
import { queueFandiRobo } from '@/lib/finance/fi/fandi-robo'
import { clientIp, fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({
  estoque: z.enum(['RAC', 'FLEET']),
  idempotencyKey: z.string().min(8).max(100),
  consent: z.boolean(),
  manterEntrada: z.boolean().optional(),
  /** true = vai para a fila do robô (extensão do PC da loja) em vez de abrir o FANDI aqui. */
  remoto: z.boolean().optional(),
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
    if (d.remoto) await queueFandiRobo(data.submissionId, data.url, auth.actor.name ?? null)
    return NextResponse.json({ success: true, data: { ...data, remoto: !!d.remoto } })
  } catch (err) { return fiErrorResponse(err) }
}
