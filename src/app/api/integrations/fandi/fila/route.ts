// =============================================================================
// POST /api/integrations/fandi/fila — consulta do robô FANDI (extensão).
//   { maquina?, ocupado, motivo?, tentativa?, versao? }
//   → { tarefa: { tentativa, proposalId, url, codigo, cliente } | null, naFila }
// Registra o "visto por último" do robô e, se ele estiver livre, entrega a próxima
// ficha da fila já marcada como EXECUTANDO (só um PC leva cada ficha).
// Auth: x-autoconf-token (mesmo token da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { roboConsultar } from '@/lib/finance/fi/fandi-robo'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

const schema = z.object({
  maquina: z.string().max(80).nullish(),
  ocupado: z.boolean().default(false),
  /** Por que não pega ficha (LOGIN_RECUSADO, FICHA_MANUAL); extensões antigas não mandam. */
  motivo: z.string().max(40).nullish(),
  tentativa: z.string().max(60).nullish(),
  versao: z.string().max(20).nullish(),
})

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const parsed = schema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Dados inválidos.' }, { status: 400 })
  try {
    const r = await roboConsultar(tenantId, parsed.data)
    return NextResponse.json({ success: true, ...r })
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro.' }, { status: 500 })
  }
}
