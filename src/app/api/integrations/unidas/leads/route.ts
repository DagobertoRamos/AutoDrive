// =============================================================================
// POST /api/integrations/unidas/leads — importação em lote: a extensão lê a
// tabela "Gerenciar Leads" da Ficha Única (código, situação, cliente, celular,
// mídia...) e manda todas as linhas. Cria/atualiza cada lead no tenant do
// token, atribuído ao vendedor configurado, sem apagar o que a ficha completa
// já tinha trazido (veículo, valor).
// =============================================================================
import { NextResponse } from 'next/server'
import { normalizeSnapshot, type UnidasLeadSnapshot } from '@/lib/integrations/unidas-crm-core'
import { upsertUnidasLeadsBulk } from '@/lib/integrations/unidas-crm'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX = 300

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const raw = Array.isArray(body?.leads) ? body!.leads as unknown[] : null
  if (!raw?.length) return NextResponse.json({ success: false, error: 'Nenhum lead na lista.' }, { status: 400 })
  if (raw.length > MAX) return NextResponse.json({ success: false, error: `No máximo ${MAX} leads por vez.` }, { status: 400 })

  const leads: UnidasLeadSnapshot[] = []
  const invalid: number[] = []
  const vistos = new Set<string>()
  raw.forEach((r, i) => {
    const n = normalizeSnapshot(r)
    if (!n.ok) { invalid.push(i); return }
    if (vistos.has(n.data.unidasId)) return
    vistos.add(n.data.unidasId)
    leads.push(n.data)
  })
  try {
    const sellerEmail = typeof body?.sellerEmail === 'string' ? body.sellerEmail : null
    const r = await upsertUnidasLeadsBulk(tenantId, leads, sellerEmail)
    return NextResponse.json({ success: true, total: leads.length, invalid: invalid.length, ...r })
  } catch (e) {
    console.error('[unidas/leads]', e)
    return NextResponse.json({ success: false, error: 'Falha ao importar os leads.' }, { status: 500 })
  }
}
