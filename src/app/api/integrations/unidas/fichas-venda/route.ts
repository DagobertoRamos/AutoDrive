// =============================================================================
// /api/integrations/unidas/fichas-venda — Fichas de Venda da Ficha Única.
// GET (extensão): fichas já importadas { codigo, situacao, final } + última sync,
//   para a extensão reler só o que é novo, mudou de situação ou ainda não acabou.
// POST { fichas: [{ codigo, unidade, texto, toggles, url }], sellerEmail?, fim?: {...} }
//   → grava cada ficha como negociação UNIDAS (sem comissão, sem financeiro) e
//   liga ao lead. `fim` = resumo da rodada (popup mostra a última).
// =============================================================================
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { type ResultadoFicha, fichasConhecidas, gravarFichaVenda, limparFichasDeOutros, registrarSync, ultimoSync } from '@/lib/integrations/unidas-fichas-venda'
import { tenantFromRequest } from '../_auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const Ficha = z.object({
  codigo: z.string().regex(/^\d{3,12}$/),
  unidade: z.string().max(120).nullish(),
  texto: z.string().min(50).max(60_000),
  toggles: z.array(z.object({ label: z.string().max(120), checked: z.boolean() })).max(20).optional(),
  url: z.string().max(300).nullish(),
})
const Body = z.object({
  fichas: z.array(Ficha).max(30).default([]),
  sellerEmail: z.string().max(200).nullish(),
  fim: z.record(z.string(), z.unknown()).optional(),
})

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  // antes de listar: tira do AutoDrive as fichas que não são do vendedor
  const apagadas = await limparFichasDeOutros(tenantId).catch((e) => { console.error('[unidas/fichas-venda] limpar', e); return [] as string[] })
  const [data, ultima] = await Promise.all([fichasConhecidas(tenantId), ultimoSync(tenantId)])
  return NextResponse.json({ success: true, data, ultima, apagadas })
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
      resultados.push(await gravarFichaVenda(tenantId, { ...f, texto }, sellerEmail, cache))
    } catch (e) {
      console.error('[unidas/fichas-venda]', f.codigo, e)
      resultados.push({ codigo: f.codigo, acao: 'erro' as const, erro: 'Falha ao gravar.' })
    }
  }
  if (fim) await registrarSync(tenantId, fim).catch(() => null)
  const conta = (a: string) => resultados.filter((r) => r.acao === a).length
  return NextResponse.json({ success: true, resultados, criadas: conta('criada'), atualizadas: conta('atualizada'), iguais: conta('igual'), ignoradas: conta('ignorada'), apagadas: conta('apagada'), erros: conta('erro'), ligadasAoLead: resultados.filter((r) => r.leadId).length })
}
