// /api/financing/proposals/[id]/deal — negociação da ficha.
//   GET    ?q=  → sugestões (mesmo CPF e/ou placa) + busca livre
//   POST   { dealId } → vincula manualmente
//   DELETE → desvincula (antes do pagamento do banco)
// O vínculo automático (CPF + placa) roda sozinho ao abrir a ficha, no pagamento
// do banco, na rotina do F&I e na importação das fichas da Unidas.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { dealSuggestions, linkProposalToDeal, unlinkProposalDeal } from '@/lib/finance/fi/deal-link'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const q = new URL(req.url).searchParams.get('q')
    return NextResponse.json({ success: true, data: await dealSuggestions(id, q?.slice(0, 80) ?? null) })
  } catch (err) { return fiErrorResponse(err) }
}

const schema = z.object({ dealId: z.string().min(5).max(40) })

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'editarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const { dealId } = schema.parse(await req.json())
    return NextResponse.json({ success: true, data: await linkProposalToDeal(id, dealId, auth.actor, 'MANUAL') })
  } catch (err) { return fiErrorResponse(err) }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'editarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    return NextResponse.json({ success: true, data: await unlinkProposalDeal(id, auth.actor) })
  } catch (err) { return fiErrorResponse(err) }
}
