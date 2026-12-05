// =============================================================================
// POST /api/integrations/fandi/retorno — a extensão avisa o fim do preenchimento.
//   { tentativa, enviado: true,  parcelas?, valorParcela? } → análise enviada no FANDI
//   { tentativa, enviado: false, motivo }                  → não enviada (fica "Não foi possível enviar")
// Auth: x-autoconf-token (mesmo token da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { recordFandiResult } from '@/lib/finance/fi/fandi-dispatch'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

const schema = z.object({
  tentativa: z.string().min(1).max(60),
  enviado: z.boolean(),
  parcelas: z.number().int().positive().max(120).nullish(),
  valorParcela: z.number().positive().max(10_000_000).nullish(),
  motivo: z.string().max(500).nullish(),
  /** Código da operação no FANDI (lido da tela depois do Enviar), quando a extensão achou. */
  operacaoId: z.number().int().positive().max(999_999_999).nullish(),
})

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Dados inválidos.' }, { status: 400 })
  try {
    await recordFandiResult(tenantId, parsed.data)
    return NextResponse.json({ success: true })
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro.' }, { status })
  }
}
