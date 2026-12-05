// =============================================================================
// /api/integrations/fandi/acompanhar — robô de acompanhamento do FANDI.
//   GET  → análises FANDI enviadas e abertas (o robô procura no monitor do FANDI)
//   POST → o que o robô leu (líder, coligadas, aprovação, histórico, mensagens)
// Auth: x-autoconf-token (mesmo token da extensão). O robô só LÊ o FANDI.
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { aplicarAcompanhamento, listarAcompanhamento } from '@/lib/finance/fi/fandi-monitor'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

const num = z.number().finite().nullish()
const txt = (n: number) => z.string().max(n).nullish()
const op = z.object({
  id: z.number().int().positive(), banco: txt(80), situacao: txt(120), codigo: z.number().int().nullish(), grupo: txt(4),
  parcela: num, prazo: z.number().int().min(0).max(240).nullish(), entrada: num, financiado: num, alteradoEm: txt(40),
})
const schema = z.object({
  resultados: z.array(z.object({
    tentativa: z.string().min(1).max(60),
    operacaoId: z.number().int().positive().nullish(),
    vinculo: z.enum(['CODIGO', 'CPF']).nullish(),
    ambiguos: z.array(z.number().int().positive()).max(20).nullish(),
    naoAchou: z.boolean().optional(),
    ficha: z.object({
      assinatura: z.string().max(200),
      detalhe: z.boolean().optional(),
      lider: op,
      coligadas: z.array(op).max(40).optional(),
      aprovacao: z.object({
        id: z.number().int().positive(), banco: txt(80), parcela: num, prazo: z.number().int().min(0).max(240).nullish(), taxa: num,
        entrada: num, financiado: num, validadeDias: z.number().int().min(0).max(365).nullish(), contrato: txt(60),
      }).nullish(),
      historico: z.array(z.object({ em: txt(40), situacao: txt(120), etapa: txt(120), usuario: txt(80) })).max(200).nullish(),
      mensagens: z.array(z.object({ id: z.number().int(), em: txt(40), de: txt(80), texto: txt(2000) })).max(200).nullish(),
    }).nullish(),
  })).max(200),
})

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  return NextResponse.json({ success: true, data: { itens: await listarAcompanhamento(tenantId), intervaloMin: 5 } })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Dados inválidos.', detalhe: parsed.error.issues.slice(0, 3) }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await aplicarAcompanhamento(tenantId, parsed.data.resultados) })
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro.' }, { status: 500 })
  }
}
