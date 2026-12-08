// =============================================================================
// POST /api/integrations/unidas/contact — registra um contato feito com o lead
// (WhatsApp, ligação sem resposta, visita...), agenda o próximo passo da
// cadência e devolve o texto pronto para a observação do CRM da Unidas.
// =============================================================================
import { NextResponse } from 'next/server'
import { isContactResult } from '@/lib/integrations/unidas-crm-core'
import { recordUnidasContact } from '@/lib/integrations/unidas-crm'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const unidasId = String(b?.unidasId ?? '').replace(/\D/g, '')
  if (!unidasId) return NextResponse.json({ success: false, error: 'Código do lead ausente.' }, { status: 400 })
  if (!isContactResult(b?.result)) return NextResponse.json({ success: false, error: 'Resultado do contato inválido.' }, { status: 400 })
  const visita = typeof b?.visitaEm === 'string' && b.visitaEm ? new Date(b.visitaEm) : null
  if (visita && Number.isNaN(visita.getTime())) return NextResponse.json({ success: false, error: 'Data da visita inválida.' }, { status: 400 })
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  try {
    const r = await recordUnidasContact(tenantId, {
      unidasId,
      result: b!.result as never,
      templateId: str(b?.templateId, 60),
      message: str(b?.message, 2000),
      observacao: str(b?.observacao, 600),
      visitaEm: visita,
      vendedor: str(b?.vendedor, 120),
      situacao: str(b?.situacao, 60),
      tentativa: typeof b?.tentativa === 'number' && Number.isFinite(b.tentativa) ? b.tentativa : null,
    })
    if (!r) return NextResponse.json({ success: false, error: 'Lead ainda não sincronizado. Recarregue a ficha.' }, { status: 404 })
    return NextResponse.json({ success: true, ...r })
  } catch (e) {
    console.error('[unidas/contact]', e)
    return NextResponse.json({ success: false, error: 'Falha ao registrar o contato.' }, { status: 500 })
  }
}
