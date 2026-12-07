// =============================================================================
// GET|POST /api/internal/crm/unidas-watchdog/run
// Cron (Vercel, a cada 5 min): (1) se a extensão parou de mandar sinal da
// Ficha Única por 30 min em horário de expediente (PC/Chrome desligado),
// avisa o vendedor; (2) cobra os leads da Unidas sem atendimento
// (10, 30, 45, 60, 90 min e depois a cada 30 min) — sino/app/push.
// Auth: Authorization: Bearer <CRON_SECRET> | x-cron-secret.
// =============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { rodarWatchdog } from '@/lib/integrations/unidas-sync'
import { rodarCobrancaLeads } from '@/lib/integrations/unidas-cobranca'

export const dynamic = 'force-dynamic'

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}` || req.headers.get('x-cron-secret') === secret
}

async function handle(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const avisos = await rodarWatchdog()
  const cobranca = await rodarCobrancaLeads().catch((e) => { console.error('[unidas-cobranca]', e); return [] })
  return NextResponse.json({ success: true, avisos, cobranca })
}

export const GET = handle
export const POST = handle
