// GET /api/financing/proposals/[id]/notas/[attId] — abre a nota fiscal (anexo NF-e
// da negociação ligada à ficha). Quem vê a ficha no F&I vê as notas dela, mesmo
// sem acesso à tela de negociações.
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { readDealFile } from '@/lib/negotiation/storage'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string; attId: string }> }

export async function GET(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  const { id, attId } = await params
  try {
    const p = await findScopedProposal(auth, id)
    if (!p) return notFoundFicha()
    if (!p.dealId) return new NextResponse('A ficha não tem negociação ligada', { status: 404 })
    const att = await prisma.dealAttachment.findFirst({ where: { id: attId, dealId: p.dealId, category: 'NFE' }, select: { storageKey: true, publicUrl: true, fileName: true } })
    if (!att) return new NextResponse('Nota não encontrada', { status: 404 })
    const file = await readDealFile(att.storageKey).catch(() => null)
    if (!file) {
      // armazenamento local (dev): o arquivo é servido por /uploads
      if (att.publicUrl?.startsWith('/uploads/')) return NextResponse.redirect(new URL(att.publicUrl, req.url))
      return new NextResponse('Arquivo não encontrado no armazenamento', { status: 404 })
    }
    return new NextResponse(file.stream as unknown as BodyInit, {
      headers: { 'Content-Type': file.contentType, 'Content-Disposition': `inline; filename="${att.fileName.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=300' },
    })
  } catch (err) { return fiErrorResponse(err) }
}
