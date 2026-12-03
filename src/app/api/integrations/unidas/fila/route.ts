// =============================================================================
// /api/integrations/unidas/fila — AutoDrive → Ficha Única.
// GET: ações pendentes (o que o vendedor fez no AutoDrive em leads UNIDAS).
// POST: { leadId, acaoId, ok, erro? } resultado da execução pela extensão.
// =============================================================================
import { NextResponse } from 'next/server'
import { listarFila, registrarResultado } from '@/lib/integrations/unidas-fila'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  return NextResponse.json({ success: true, data: await listarFila(tenantId) })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const leadId = typeof b?.leadId === 'string' ? b.leadId : ''
  const acaoId = typeof b?.acaoId === 'string' ? b.acaoId : ''
  if (!leadId || !acaoId) return NextResponse.json({ success: false, error: 'leadId e acaoId são obrigatórios.' }, { status: 400 })
  const r = await registrarResultado(tenantId, leadId, acaoId, b?.ok === true, typeof b?.erro === 'string' ? b.erro.slice(0, 300) : null)
  if (!r) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
  return NextResponse.json({ success: true, ...r })
}
