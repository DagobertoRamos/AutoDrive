// =============================================================================
// /api/webhook/signature/[provider]?l=<loja> — aviso do provedor de assinatura
// eletrônica (conta DA LOJA). PÚBLICO (sem sessão), protegido pela chave da loja
// derivada de FINANCE_WEBHOOK_SECRET; a situação é confirmada no provedor antes
// de mudar a ficha. Detalhes em lib/finance/fi/signature/webhook.ts.
// =============================================================================

import { NextResponse } from 'next/server'
import { handleSignatureWebhook } from '@/lib/finance/fi/signature/webhook'

type Ctx = { params: Promise<{ provider: string }> }

export async function POST(req: Request, { params }: Ctx) {
  const { provider } = await params
  const raw = await req.text()
  const headers: Record<string, string> = {}
  req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v })
  const tenant = new URL(req.url).searchParams.get('l')?.trim() || null
  const r = await handleSignatureWebhook(provider, tenant, raw, headers, process.env.FINANCE_WEBHOOK_SECRET)
  return NextResponse.json(r.body, { status: r.status })
}
