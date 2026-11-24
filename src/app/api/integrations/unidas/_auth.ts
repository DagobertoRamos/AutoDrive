// Autenticação das rotas da extensão (leads da Unidas): mesmo token por tenant
// que a importação do AutoConf usa, no header x-autoconf-token.
import { NextResponse } from 'next/server'
import { resolveTenantByToken } from '@/lib/integrations/autoconf'

export async function tenantFromRequest(req: Request): Promise<string | NextResponse> {
  const token = req.headers.get('x-autoconf-token') ?? ''
  const tenantId = await resolveTenantByToken(token)
  return tenantId ?? NextResponse.json({ success: false, error: 'Token inválido.' }, { status: 401 })
}
