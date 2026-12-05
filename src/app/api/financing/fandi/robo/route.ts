// GET /api/financing/fandi/robo — situação do robô FANDI da loja (extensão num PC):
// online (consultou a fila há < 2 min), máquina, ocupado e quantas fichas na fila.
import { NextResponse } from 'next/server'
import { roboStatus } from '@/lib/finance/fi/fandi-robo'
import { pedirLeituraMonitor } from '@/lib/finance/fi/fandi-leitura'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  try {
    return NextResponse.json({ success: true, data: await roboStatus(auth.tenantId) })
  } catch (err) { return fiErrorResponse(err) }
}

// POST /api/financing/fandi/robo — "Conferir no FANDI agora": pede ao robô uma leitura
// do monitor do FANDI (atende em ~30 s, quando estiver livre).
export async function POST(req: Request) {
  const auth = await fiAuth(req, { module: 'financing.manage' })
  if (!auth.ok) return auth.res
  try {
    await pedirLeituraMonitor(auth.tenantId, `pedido por ${auth.actor.name ?? 'usuário'}`)
    return NextResponse.json({ success: true })
  } catch (err) { return fiErrorResponse(err) }
}
