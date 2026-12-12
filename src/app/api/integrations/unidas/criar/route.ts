// =============================================================================
// /api/integrations/unidas/criar — lead criado no AutoDrive → Ficha Única.
// GET: leads esperando entrar na Ficha Única (dados do formulário da Unidas).
// POST: { leadId, ok, unidasId?, existia?, erro? } resultado da extensão.
// =============================================================================
import { NextResponse } from 'next/server'
import { listarCriacoes, registrarCriacao } from '@/lib/integrations/unidas-criar'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  return NextResponse.json({ success: true, data: await listarCriacoes(tenantId) })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const leadId = typeof b?.leadId === 'string' ? b.leadId : ''
  if (!leadId) return NextResponse.json({ success: false, error: 'leadId é obrigatório.' }, { status: 400 })
  const r = await registrarCriacao(tenantId, leadId, {
    ok: b?.ok === true,
    unidasId: typeof b?.unidasId === 'string' || typeof b?.unidasId === 'number' ? String(b.unidasId) : null,
    existia: b?.existia === true,
    erro: typeof b?.erro === 'string' ? b.erro.slice(0, 300) : null,
  })
  if (!r) return NextResponse.json({ success: false, error: 'Lead não encontrado.' }, { status: 404 })
  return NextResponse.json({ success: true, ...r })
}
