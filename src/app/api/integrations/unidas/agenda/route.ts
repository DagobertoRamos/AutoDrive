// GET /api/integrations/unidas/agenda — próximos contatos dos leads da Unidas
// (atrasados primeiro), para o painel da extensão no board do CRM.
import { NextResponse } from 'next/server'
import { unidasAgenda } from '@/lib/integrations/unidas-crm'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  try {
    return NextResponse.json({ success: true, data: await unidasAgenda(tenantId) })
  } catch (e) {
    console.error('[unidas/agenda]', e)
    return NextResponse.json({ success: false, error: 'Falha ao ler a agenda.' }, { status: 500 })
  }
}
