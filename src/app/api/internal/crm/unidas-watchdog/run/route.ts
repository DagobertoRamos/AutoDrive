// =============================================================================
// GET|POST /api/internal/crm/unidas-watchdog/run
// Cron (Vercel, a cada 15 min): se a extensão parou de mandar sinal da
// Ficha Única por 20 min em horário de expediente (PC/Chrome desligado),
// avisa o vendedor pelo sino/app/push do AutoDrive.
// Auth: Authorization: Bearer <CRON_SECRET> | x-cron-secret.
// =============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { rodarWatchdog } from '@/lib/integrations/unidas-sync'

export const dynamic = 'force-dynamic'

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}` || req.headers.get('x-cron-secret') === secret
}

async function handle(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  return NextResponse.json({ success: true, avisos: await rodarWatchdog() })
}

export const GET = handle
export const POST = handle
