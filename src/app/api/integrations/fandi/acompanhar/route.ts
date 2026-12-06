// =============================================================================
// /api/integrations/fandi/acompanhar — robô de acompanhamento do FANDI.
//   GET  → análises FANDI enviadas e abertas (o robô procura no monitor do FANDI)
//   POST → o que o robô leu (líder, coligadas, aprovação, histórico, mensagens)
// Auth: x-autoconf-token (mesmo token da extensão). O robô só LÊ o FANDI.
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { aplicarAcompanhamento, listarAcompanhamento } from '@/lib/finance/fi/fandi-monitor'
import { lerIgnoradas, operacoesConhecidas } from '@/lib/finance/fi/fandi-importar'
import { tenantFromRequest } from '../../unidas/_auth'

export const dynamic = 'force-dynamic'

const num = z.number().finite().nullish()
const txt = (n: number) => z.string().max(n).nullish()
const op = z.object({
  id: z.number().int().positive(), banco: txt(80), situacao: txt(120), codigo: z.number().int().nullish(), grupo: txt(4),
  parcela: num, prazo: z.number().int().min(0).max(240).nullish(), entrada: num, financiado: num, alteradoEm: txt(40),
})
const item = z.object({
    tentativa: z.string().min(1).max(60),
    nova: z.object({
      operacaoId: z.number().int().positive(), inclusao: txt(40), pdv: txt(120), vendedor: txt(120),
      cliente: z.object({
        tipo: z.enum(['F', 'J']).nullish(), nome: txt(160), doc: txt(20), nascimento: txt(40), celular: txt(20), email: txt(160),
        cep: txt(12), logradouro: txt(160), numero: txt(20), complemento: txt(80), bairro: txt(80),
      }),
      veiculo: z.object({
        placa: txt(10), chassi: txt(30), marca: txt(60), modelo: txt(80), versao: txt(160),
        anoFab: z.number().int().min(1950).max(2100).nullish(), anoMod: z.number().int().min(1950).max(2100).nullish(), cor: txt(40), valor: num,
      }).nullish(),
      valores: z.object({ entrada: num, financiado: num, prazo: z.number().int().min(0).max(240).nullish(), parcela: num }).nullish(),
    }).nullish(),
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
        entrada: num, financiado: num, validadeDias: z.number().int().min(-3650).max(3650).nullish(), contrato: txt(60), // negativa = aprovação vencida
      }).nullish(),
      historico: z.array(z.object({ em: txt(40), situacao: txt(120), etapa: txt(120), usuario: txt(80) })).max(200).nullish(),
      mensagens: z.array(z.object({ id: z.number().int(), em: txt(40), de: txt(80), texto: txt(2000) })).max(200).nullish(),
    }).nullish(),
})
// Cada ficha é validada sozinha: uma ficha com dado fora do padrão é pulada (e registrada no log),
// em vez de derrubar a leitura de TODAS (foi o que travou o acompanhamento em 06/12).
const schema = z.object({ resultados: z.array(z.unknown()).max(200) })

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const [itens, conhecidas, ignoradas] = await Promise.all([listarAcompanhamento(tenantId), operacoesConhecidas(tenantId), lerIgnoradas(tenantId)])
  // importar = o robô também traz as fichas digitadas à mão no FANDI que o AutoDrive não conhece.
  return NextResponse.json({ success: true, data: { itens, conhecidas, ignoradas, importar: true, intervaloMin: 1 } })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Dados inválidos.', detalhe: parsed.error.issues.slice(0, 3) }, { status: 400 })
  const validos: z.infer<typeof item>[] = []
  const rejeitados: { tentativa: string; problema: string }[] = []
  for (const r of parsed.data.resultados) {
    const ok = item.safeParse(r)
    if (ok.success) { validos.push(ok.data); continue }
    const iss = ok.error.issues[0]
    rejeitados.push({ tentativa: String((r as { tentativa?: unknown } | null)?.tentativa ?? '?').slice(0, 60), problema: `${iss?.path.join('.')}: ${iss?.message}`.slice(0, 200) })
  }
  if (rejeitados.length) console.warn('[fandi/acompanhar] fichas puladas por dado inválido', { tenantId, rejeitados: rejeitados.slice(0, 10) })
  try {
    const data = await aplicarAcompanhamento(tenantId, validos)
    return NextResponse.json({ success: true, data: { ...data, rejeitadas: rejeitados.length, rejeitadasDetalhe: rejeitados.slice(0, 5) } })
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro.' }, { status: 500 })
  }
}
