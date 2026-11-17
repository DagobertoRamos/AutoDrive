// =============================================================================
// GET|POST /api/internal/site/unidas-import/run
// Cron (Vercel, a cada 6 h): importa o estoque da Unidas Seminovos das lojas
// com a importação ligada (SystemSetting t:<tenantId>:site:unidas:v1).
// Auth: Authorization: Bearer <CRON_SECRET> | x-cron-secret, ou sessão MASTER
// (primeira carga / rodar agora: ?tenantId=<id>).
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { getMasterSession } from '@/lib/master-guards'
import { runUnidasImport, unidasTenants } from '@/lib/site/unidas-import'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}` || req.headers.get('x-cron-secret') === secret
}

async function handle(req: NextRequest) {
  if (!cronAuthorized(req) && !(await getMasterSession())) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const only = req.nextUrl.searchParams.get('tenantId')
  const tenants = only ? [only] : await unidasTenants()
  const results = []
  for (const t of tenants) results.push(await runUnidasImport(t, { deadlineMs: 270_000 / Math.max(1, tenants.length) }))
  return NextResponse.json({ success: results.every((r) => r.ok), results })
}

export const GET = handle
export const POST = handle
