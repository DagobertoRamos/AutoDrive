// =============================================================================
// POST /api/financing/proposals/[id]/signature — envia o contrato da loja (PDF)
// para assinatura eletrônica do cliente, na conta da LOJA no provedor.
//   multipart: file (PDF) | documentId, notifyEmail, notifyWhatsapp
//   JSON     : { documentId, notifyEmail?, notifyWhatsapp? }
// O link do cliente aparece no portal da ficha. Capacidade "formalizar".
// =============================================================================

import { NextResponse } from 'next/server'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'
import { sendContractForSignature } from '@/lib/finance/fi/signature/service'

type Ctx = { params: Promise<{ id: string }> }
const bool = (v: unknown, dflt: boolean) => (v === undefined || v === null || v === '' ? dflt : v === true || v === 'true' || v === '1')

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'formalizar' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    let input: { documentId?: string | null; file?: File | null; notifyEmail?: boolean; notifyWhatsapp?: boolean }
    if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const fd = await req.formData()
      const f = fd.get('file')
      input = { file: f instanceof File && f.size > 0 ? f : null, documentId: (fd.get('documentId') as string | null) || null, notifyEmail: bool(fd.get('notifyEmail'), true), notifyWhatsapp: bool(fd.get('notifyWhatsapp'), false) }
    } else {
      const b = await req.json().catch(() => ({}))
      input = { documentId: typeof b?.documentId === 'string' ? b.documentId : null, notifyEmail: bool(b?.notifyEmail, true), notifyWhatsapp: bool(b?.notifyWhatsapp, false) }
    }
    const data = await sendContractForSignature(id, input, auth.actor)
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
