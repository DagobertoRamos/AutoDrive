// GET /api/site/fi-portal/[token]/status — só o andamento (sem dados pessoais).
import { NextResponse } from 'next/server'
import { findByPortalToken } from '@/lib/finance/fi/orchestrator'
import { buildStatusView } from '@/lib/finance/fi/acompanhar'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const p = await findByPortalToken(token, { acompanhar: true })
  if (!p) return NextResponse.json({ success: false, error: 'O acesso venceu. Consulte de novo com o CPF e a data de nascimento.' }, { status: 404 })
  return NextResponse.json({ success: true, data: await buildStatusView(p.id) })
}
