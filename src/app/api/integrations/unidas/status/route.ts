// =============================================================================
// /api/integrations/unidas/status — sinal de vida da importação automática.
// POST (extensão, a cada 10 min, 7h–21h): { estado: OK|DESLOGADO|ERRO, mensagem?,
//   created?, updated?, sellerEmail? } → grava o estado e avisa o vendedor
//   (sino/app/push) quando a Ficha Única desloga, falha ou volta.
// GET: estado atual (para o popup da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { avisarLogin, estadoSync, registrarSinal } from '@/lib/integrations/unidas-sync'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const estado = String(b?.estado ?? '')
  if (estado === 'LOGIN') {
    // login automático: duas etapas (código p/ o Authenticator), expirou, código manual, senha recusada
    try {
      const r = await avisarLogin(tenantId, {
        evento: String(b?.evento ?? ''), codigo: typeof b?.codigo === 'string' ? b.codigo : '',
        mensagem: typeof b?.mensagem === 'string' ? b.mensagem : '',
      }, typeof b?.sellerEmail === 'string' ? b.sellerEmail : null)
      return NextResponse.json({ success: true, ...r })
    } catch (e) {
      console.error('[unidas/status login]', e)
      return NextResponse.json({ success: false, error: 'Falha ao avisar.' }, { status: 500 })
    }
  }
  if (!['OK', 'DESLOGADO', 'ERRO'].includes(estado)) return NextResponse.json({ success: false, error: 'Estado inválido.' }, { status: 400 })
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : undefined)
  try {
    const r = await registrarSinal(tenantId, {
      estado: estado as 'OK' | 'DESLOGADO' | 'ERRO',
      mensagem: typeof b?.mensagem === 'string' ? b.mensagem : null,
      created: n(b?.created), updated: n(b?.updated),
    }, typeof b?.sellerEmail === 'string' ? b.sellerEmail : null)
    return NextResponse.json({ success: true, ...r })
  } catch (e) {
    console.error('[unidas/status]', e)
    return NextResponse.json({ success: false, error: 'Falha ao registrar o status.' }, { status: 500 })
  }
}

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  return NextResponse.json({ success: true, data: await estadoSync(tenantId) })
}
