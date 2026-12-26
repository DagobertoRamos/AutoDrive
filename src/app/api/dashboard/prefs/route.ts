// PUT /api/dashboard/prefs — preferências do dashboard de vendas do próprio colaborador.
import { NextResponse } from 'next/server'
import { getSessionUser, unauthorizedResponse, forbiddenResponse } from '@/lib/auth-guards'
import { saveSalesPrefs } from '@/lib/sales/prefs'

export async function PUT(req: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()
  if (!user.tenantId) return forbiddenResponse('Selecione uma loja.')
  try {
    return NextResponse.json({ success: true, data: await saveSalesPrefs(user.tenantId, user.id, await req.json().catch(() => null)) })
  } catch (err) {
    console.error('[dashboard/prefs]', err)
    return NextResponse.json({ success: false, error: 'Não foi possível salvar.' }, { status: 500 })
  }
}
