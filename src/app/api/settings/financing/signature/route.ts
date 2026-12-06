// =============================================================================
// /api/settings/financing/signature — assinatura eletrônica DA LOJA (BYOC).
//   GET  : catálogo de provedores + credenciais MASCARADAS + URL/chave do webhook
//   POST : salva (cifra) a credencial do ambiente — em branco mantém o segredo
// financing.config. O front nunca recebe segredo em texto puro.
// =============================================================================

import { NextResponse } from 'next/server'
import { isCryptoConfigured } from '@/lib/finance/crypto'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'
import { listSignatureCredentials, saveSignatureCredential } from '@/lib/finance/fi/signature/credentials'
import { SIGNATURE_PROVIDER_INFO } from '@/lib/finance/fi/signature/specs'
import { currentFiEnvironment } from '@/lib/finance/fi/gateway/registry'

const originOf = (req: Request) => (process.env.NEXTAUTH_URL || new URL(req.url).origin).replace(/\/+$/, '')

export async function GET(req: Request) {
  const auth = await fiAuth(req, { module: 'financing.config' })
  if (!auth.ok) return auth.res
  try {
    return NextResponse.json({
      success: true, cryptoReady: isCryptoConfigured(), environment: currentFiEnvironment(),
      providers: SIGNATURE_PROVIDER_INFO, data: await listSignatureCredentials(auth.tenantId, originOf(req)),
    })
  } catch (err) { return fiErrorResponse(err) }
}

export async function POST(req: Request) {
  const auth = await fiAuth(req, { module: 'financing.config' })
  if (!auth.ok) return auth.res
  try {
    const body = await req.json().catch(() => ({}))
    const fields = body?.fields && typeof body.fields === 'object' ? (body.fields as Record<string, string>) : {}
    const r = await saveSignatureCredential(auth.tenantId, { provider: String(body?.provider ?? ''), environment: body?.environment, fields }, auth.user)
    return NextResponse.json({ success: true, data: r })
  } catch (err) { return fiErrorResponse(err) }
}
