// =============================================================================
// /api/financing/proponents/[id]/titular — pedidos do titular (LGPD), só gestores.
//   GET  : exportação dos dados do cliente (acesso, art. 18 II) — arquivo JSON.
//   POST : { confirm: 'ANONIMIZAR', note? } — anonimiza o cliente a pedido.
//          Exige todas as fichas encerradas; fichas pagas e financeiro ficam.
// Tudo vai para a auditoria (AuditLog) — sem registro, a operação não acontece.
// =============================================================================

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { forbiddenResponse } from '@/lib/auth-guards'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'
import { canHandleTitularRequest } from '@/lib/finance/fi/lgpd-core'
import { anonymizeTitular, exportTitular, LgpdError } from '@/lib/finance/fi/lgpd'

type Ctx = { params: Promise<{ id: string }> }
const denied = () => forbiddenResponse('Pedidos do titular (LGPD) são atendidos só por gestores.')
const lgpdError = (err: unknown) => (err instanceof LgpdError ? NextResponse.json({ success: false, error: err.message }, { status: err.status }) : fiErrorResponse(err))

export async function GET(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  if (!canHandleTitularRequest(auth.user.role)) return denied()
  const { id } = await params
  try {
    const data = await exportTitular(auth.tenantId, id, auth.actor)
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="dados-titular-${id}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) { return lgpdError(err) }
}

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage' })
  if (!auth.ok) return auth.res
  if (!canHandleTitularRequest(auth.user.role)) return denied()
  const { id } = await params
  try {
    const body = z.object({ confirm: z.literal('ANONIMIZAR'), note: z.string().trim().max(500).optional() }).safeParse(await req.json().catch(() => null))
    if (!body.success) return NextResponse.json({ success: false, error: 'Confirme a anonimização digitando ANONIMIZAR.' }, { status: 400 })
    const r = await anonymizeTitular({ tenantId: auth.tenantId, proponentId: id, actor: auth.actor, reason: 'PEDIDO_TITULAR', note: body.data.note ?? null })
    return NextResponse.json({ success: true, data: r })
  } catch (err) { return lgpdError(err) }
}
