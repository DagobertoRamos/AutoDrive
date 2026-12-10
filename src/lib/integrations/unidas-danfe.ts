// =============================================================================
// DANFE das Fichas de Venda (Unidas) → anexos NF-e da negociação.
// A extensão manda o link assinado de cada nota; aqui o PDF é baixado, conferido
// e guardado como DealAttachment (NFE). Aparece na aba NF-e da negociação e na
// ficha do F&I ligada a ela. Ver unidas-danfe-core.ts.
// =============================================================================
import { prisma } from '@/lib/prisma'
import { saveDealAttachment } from '@/lib/negotiation/storage'
import { DANFE_MARCA, danfeMarcador, nomeArquivoDanfe, normNumeroNf, numeroDoMarcador, parecePdf, rotuloNota, urlDanfeValida } from './unidas-danfe-core'

export interface DanfeIn { numero: string; referencia?: string | null; url?: string | null; base64?: string | null }
export interface DanfeResultado { anexadas: number; jaTinha: number; erros: string[] }

const MAX_BYTES = 10 * 1024 * 1024

/** Números das notas que cada negociação já tem em PDF (dealId → números). */
export async function danfesAnexadas(dealIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!dealIds.length) return out
  const atts = await prisma.dealAttachment.findMany({
    where: { dealId: { in: dealIds }, category: 'NFE', notes: { contains: DANFE_MARCA } },
    select: { dealId: true, notes: true },
  })
  for (const a of atts) {
    const n = numeroDoMarcador(a.notes)
    if (n) out.set(a.dealId, [...(out.get(a.dealId) ?? []), n])
  }
  return out
}

async function baixar(url: string): Promise<Buffer> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 20_000)
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'error' })
    if (!r.ok) throw new Error(`link da nota respondeu HTTP ${r.status} (pode ter expirado)`)
    const tam = Number(r.headers.get('content-length') ?? 0)
    if (tam > MAX_BYTES) throw new Error('arquivo grande demais')
    const b = Buffer.from(await r.arrayBuffer())
    if (b.length > MAX_BYTES) throw new Error('arquivo grande demais')
    return b
  } finally { clearTimeout(t) }
}

/** Baixa e anexa as DANFEs que a negociação ainda não tem. Nunca lança. */
export async function anexarDanfes(tenantId: string, dealId: string, danfes: DanfeIn[]): Promise<DanfeResultado> {
  const res: DanfeResultado = { anexadas: 0, jaTinha: 0, erros: [] }
  if (!danfes.length) return res
  const deal = await prisma.deal.findFirst({ where: { id: dealId, tenantId }, select: { id: true } })
  if (!deal) return res
  const tem = new Set(((await danfesAnexadas([dealId])).get(dealId) ?? []).map(normNumeroNf))
  for (const d of danfes) {
    const numero = String(d.numero ?? '').trim()
    if (!/^[0-9A-Za-z-]{1,20}$/.test(numero)) { res.erros.push(`NF "${numero.slice(0, 20)}": número inválido`); continue }
    if (tem.has(normNumeroNf(numero))) { res.jaTinha++; continue }
    try {
      let bytes: Buffer
      if (d.url) {
        if (!urlDanfeValida(d.url)) throw new Error('link fora do armazenamento da Unidas')
        bytes = await baixar(d.url)
      } else if (d.base64) {
        bytes = Buffer.from(d.base64, 'base64')
        if (bytes.length > MAX_BYTES) throw new Error('arquivo grande demais')
      } else throw new Error('sem arquivo')
      if (!parecePdf(bytes)) throw new Error('o arquivo não é um PDF')
      const nome = nomeArquivoDanfe(numero, d.referencia)
      const saved = await saveDealAttachment(dealId, nome, 'application/pdf', bytes, { category: 'NFE' })
      await prisma.dealAttachment.create({
        data: {
          dealId, tenantId, category: 'NFE',
          fileName: saved.fileName, fileType: saved.fileType, mimeType: saved.mimeType, fileSize: saved.fileSize,
          storageKey: saved.storageKey, publicUrl: saved.publicUrl,
          notes: `DANFE da NF ${rotuloNota(d.referencia)} nº ${numero} — baixada da Ficha Única (Unidas) ${danfeMarcador(numero)}`.replace(/\s+/g, ' '),
          uploadedByName: 'Ficha Única (Unidas)',
        },
      })
      tem.add(normNumeroNf(numero))
      res.anexadas++
    } catch (e) {
      res.erros.push(`NF ${numero}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 160))
    }
  }
  return res
}
