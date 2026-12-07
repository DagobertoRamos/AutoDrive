// =============================================================================
// /api/integrations/unidas/atrasados — lista "Atrasados" da Ficha Única.
// POST (extensão, a cada rodada de 10 min, 7h–21h): { leads: [{ unidasId,
//   nome, telefone?, midia?, etapa? }], sellerEmail? } → avisa o vendedor
//   (sino/app/push/WhatsApp) de cada lead que ficou atrasado desde a última
//   leitura. Lista vazia = ninguém atrasado (zera o estado).
// =============================================================================
import { NextResponse } from 'next/server'
import { registrarAtrasados } from '@/lib/integrations/unidas-sync'
import { normalizarAtrasados } from '@/lib/integrations/unidas-atrasados-core'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!b || !Array.isArray(b.leads)) return NextResponse.json({ success: false, error: 'Envie { leads: [...] }.' }, { status: 400 })
  try {
    const r = await registrarAtrasados(tenantId, normalizarAtrasados(b.leads), typeof b.sellerEmail === 'string' ? b.sellerEmail : null)
    return NextResponse.json({ success: true, ...r })
  } catch (e) {
    console.error('[unidas/atrasados]', e)
    return NextResponse.json({ success: false, error: 'Falha ao registrar os atrasados.' }, { status: 500 })
  }
}
