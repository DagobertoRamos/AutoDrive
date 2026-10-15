// DELETE /api/settings/financing/signature/[id] — remove a credencial de assinatura da loja (auditado).
import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse } from '@/lib/finance/fi/route'
import { deleteSignatureCredential } from '@/lib/finance/fi/signature/credentials'

type Ctx = { params: Promise<{ id: string }> }

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.config' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    await deleteSignatureCredential(auth.tenantId, id, auth.user)
    return NextResponse.json({ success: true })
  } catch (err) { return fiErrorResponse(err) }
}
