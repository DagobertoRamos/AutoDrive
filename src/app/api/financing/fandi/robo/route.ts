// GET /api/financing/fandi/robo — situação do robô FANDI da loja (extensão num PC):
// online (consultou a fila há < 2 min), máquina, ocupado e quantas fichas na fila.
import { NextResponse } from 'next/server'
import { roboStatus } from '@/lib/finance/fi/fandi-robo'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  try {
    return NextResponse.json({ success: true, data: await roboStatus(auth.tenantId) })
  } catch (err) { return fiErrorResponse(err) }
}
