// =============================================================================
// POST /api/integrations/unidas/lead — a extensão manda o retrato da ficha do
// lead aberta no CRM da Unidas; o AutoDrive cria/atualiza o lead (source
// UNIDAS) e devolve o estado (nº, tarefas, últimos contatos) e os modelos.
// =============================================================================
import { NextResponse } from 'next/server'
import { normalizeSnapshot } from '@/lib/integrations/unidas-crm-core'
import { getTemplates, leadState, sanitizeFicha, upsertUnidasLead } from '@/lib/integrations/unidas-crm'
import { SITUACOES_FINALIZACAO } from '@/lib/integrations/unidas-finalizacao-core'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const snap = normalizeSnapshot(body?.lead)
  if (!snap.ok) return NextResponse.json({ success: false, error: snap.error }, { status: 400 })
  try {
    const sellerEmail = typeof body?.sellerEmail === 'string' ? body.sellerEmail : null
    const { leadId, created, assigned, ficha } = await upsertUnidasLead(tenantId, snap.data, sellerEmail, { ficha: sanitizeFicha(body?.ficha) })
    const [state, templates] = await Promise.all([leadState(tenantId, leadId), getTemplates(tenantId)])
    return NextResponse.json({ success: true, created, assigned, ficha, ...state, templates, finalizacoes: SITUACOES_FINALIZACAO })
  } catch (e) {
    console.error('[unidas/lead]', e)
    return NextResponse.json({ success: false, error: 'Falha ao gravar o lead no AutoDrive.' }, { status: 500 })
  }
}
