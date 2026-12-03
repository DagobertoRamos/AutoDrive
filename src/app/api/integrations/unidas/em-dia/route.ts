// =============================================================================
// /api/integrations/unidas/em-dia — "Colocar leads em dia" (extensão).
// GET: lista de acompanhamento (leads tirados do atraso pelo sistema).
// POST { itens: [{unidasId, nome, telefone, etapa, midia}], agendadoPara, sellerEmail? }
//   → leads que a extensão acabou de tirar do atraso na Ficha Única.
// POST { concluir: { unidasId | leadId }, observacao?, vendedor? }
//   → vendedor fez o contato: sai do acompanhamento (extensão e AutoDrive).
// =============================================================================
import { NextResponse } from 'next/server'
import { concluirEmDia, listarEmDia, registrarEmDia, type ItemEmDia } from '@/lib/integrations/unidas-em-dia'
import { UNIDAS_AUTHOR_ID } from '@/lib/integrations/unidas-crm'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  try {
    return NextResponse.json({ success: true, data: await listarEmDia(tenantId) })
  } catch (e) {
    console.error('[unidas/em-dia] GET', e)
    return NextResponse.json({ success: false, error: 'Falha ao ler a lista de acompanhamento.' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!b) return NextResponse.json({ success: false, error: 'Corpo inválido.' }, { status: 400 })
  try {
    if (b.concluir && typeof b.concluir === 'object') {
      const c = b.concluir as Record<string, unknown>
      const vendedor = typeof b.vendedor === 'string' && b.vendedor.trim() ? b.vendedor.trim().slice(0, 80) : 'Vendedor (extensão)'
      const r = await concluirEmDia(tenantId, { leadId: typeof c.leadId === 'string' ? c.leadId : null, unidasId: c.unidasId != null ? String(c.unidasId) : null },
        { id: UNIDAS_AUTHOR_ID, name: vendedor }, typeof b.observacao === 'string' ? b.observacao : null)
      if (!r.ok) return NextResponse.json({ success: false, error: r.erro }, { status: 404 })
      return NextResponse.json({ success: true, ...r })
    }
    if (!Array.isArray(b.itens)) return NextResponse.json({ success: false, error: 'Envie itens ou concluir.' }, { status: 400 })
    const r = await registrarEmDia(tenantId, b.itens as ItemEmDia[], b.agendadoPara, typeof b.sellerEmail === 'string' ? b.sellerEmail : null)
    return NextResponse.json({ success: true, ...r })
  } catch (e) {
    console.error('[unidas/em-dia] POST', e)
    return NextResponse.json({ success: false, error: 'Falha ao salvar.' }, { status: 500 })
  }
}
