// =============================================================================
// /api/integrations/unidas/fichas-venda — Fichas de Venda da Ficha Única.
// GET (extensão): fichas já importadas { codigo, situacao, final } + última sync,
//   para a extensão reler só o que é novo, mudou de situação ou ainda não acabou.
// POST { fichas: [{ codigo, unidade, texto, toggles, url, danfes? }], sellerEmail?, fim?: {...} }
//   → grava cada ficha como negociação UNIDAS (sem comissão, sem financeiro) e
//   liga ao lead. `fim` = resumo da rodada (popup mostra a última).
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { type ResultadoFicha, apagarTodasAsFichas, fichasConhecidas, gravarFichaVenda, limparFichasDeOutros, recomecarSePreciso, registrarSync, ultimoSync } from '@/lib/integrations/unidas-fichas-venda'
import { anexarDanfes } from '@/lib/integrations/unidas-danfe'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const Ficha = z.object({
  codigo: z.string().regex(/^\d{3,12}$/),
  unidade: z.string().max(120).nullish(),
  texto: z.string().min(50).max(60_000),
  toggles: z.array(z.object({ label: z.string().max(120), checked: z.boolean() })).max(20).optional(),
  url: z.string().max(300).nullish(),
  // DANFEs capturadas na tela (link assinado do PDF, ou o PDF em base64)
  danfes: z.array(z.object({
    numero: z.string().max(30), referencia: z.string().max(60).nullish(),
    url: z.string().max(2000).nullish(), base64: z.string().max(3_000_000).nullish(),
  })).max(10).optional(),
})
const Body = z.object({
  fichas: z.array(Ficha).max(30).default([]),
  sellerEmail: z.string().max(200).nullish(),
  fim: z.record(z.string(), z.unknown()).optional(),
})

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  // 1ª rodada depois da correção: apaga TODAS as importadas e recomeça só com as do vendedor
  let recomeco: Awaited<ReturnType<typeof recomecarSePreciso>> = null
  try { recomeco = await recomecarSePreciso(tenantId) } catch (e) {
    console.error('[unidas/fichas-venda] recomeçar', e)
    return NextResponse.json({ success: false, error: 'Não consegui apagar as negociações importadas antes; nada foi sincronizado.' }, { status: 500 })
  }
  // depois: tira do AutoDrive qualquer ficha que não seja do vendedor
  const outras = await limparFichasDeOutros(tenantId).catch((e) => { console.error('[unidas/fichas-venda] limpar', e); return [] as string[] })
  const [data, ultima] = await Promise.all([fichasConhecidas(tenantId), ultimoSync(tenantId)])
  return NextResponse.json({ success: true, data, ultima, apagadas: outras, recomeco })
}

/** DELETE: apaga todas as negociações da Ficha Única do tenant (recomeçar do zero). */
export async function DELETE(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const r = await apagarTodasAsFichas(tenantId)
  return NextResponse.json({ success: true, ...r })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Dados inválidos.' }, { status: 400 })
  const { fichas, sellerEmail, fim } = parsed.data
  const cache = {}
  const resultados: ResultadoFicha[] = []
  for (const f of fichas) {
    // número de cartão nunca é guardado (a extensão já mascara; aqui de novo)
    const texto = f.texto.replace(/\b\d{4,6}[*•xX]{4,8}\d{4}\b/g, '<cartao>').replace(/\b\d{13,19}\b/g, '<cartao>')
    try {
      const { danfes, ...dadosFicha } = f
      const r = await gravarFichaVenda(tenantId, { ...dadosFicha, texto }, sellerEmail, cache)
      // PDFs das notas → anexos NF-e da negociação (aparecem também na ficha do F&I)
      if (danfes?.length && r.dealId && (r.acao === 'criada' || r.acao === 'atualizada' || r.acao === 'igual')) {
        const d = await anexarDanfes(tenantId, r.dealId, danfes)
        r.danfes = d.anexadas
        if (d.erros.length) r.erroDanfe = d.erros.join('; ')
      }
      resultados.push(r)
    } catch (e) {
      console.error('[unidas/fichas-venda]', f.codigo, e)
      resultados.push({ codigo: f.codigo, acao: 'erro' as const, erro: 'Falha ao gravar.' })
    }
  }
  if (fim) await registrarSync(tenantId, fim).catch(() => null)
  const conta = (a: string) => resultados.filter((r) => r.acao === a).length
  return NextResponse.json({ success: true, resultados, criadas: conta('criada'), atualizadas: conta('atualizada'), iguais: conta('igual'), ignoradas: conta('ignorada'), apagadas: conta('apagada'), erros: conta('erro'), ligadasAoLead: resultados.filter((r) => r.leadId).length, danfes: resultados.reduce((n, r) => n + (r.danfes ?? 0), 0), errosDanfe: resultados.filter((r) => r.erroDanfe).map((r) => `${r.codigo}: ${r.erroDanfe}`) })
}
