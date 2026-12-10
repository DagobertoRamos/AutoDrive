// =============================================================================
// commission/trimestral-service.ts — Trimestral: tabela da loja, marcações
// manuais por ficha (SystemSetting, sem migration) e montagem do trimestre.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { COMMISSION_ELIGIBLE_DEAL_STATUSES } from '@/lib/commission/status'
import { faturamentoDaFicha, type FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'
import {
  DEFAULT_TRIMESTRAL_VALORES, ITENS_VAZIOS, aplicarManual, itensAutoDaFicha, trimestreDaData, trimestrePorChave, valorDosItens,
  type ItensTrimestral, type LinhaTrimestral, type ManualTrimestral, type Trimestre, type TrimestralValores,
} from './trimestral'
import { promocoesQueValem, valoresComPromocao } from './promocoes'

const CFG_KEY = (t: string) => `t:${t}:trimestral_config`
const MANUAL_KEY = (t: string) => `t:${t}:trimestral_manual`

export interface TrimestralConfig { ativo: boolean; diaPagamento: number; valores: TrimestralValores }
export interface ManualRegistro extends ManualTrimestral { obs?: string | null; por?: string | null; em?: string | null }

const n = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : d }

export function normalizeTrimestralConfig(raw: unknown): TrimestralConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const v = (o.valores && typeof o.valores === 'object' ? o.valores : {}) as Record<string, unknown>
  const d = DEFAULT_TRIMESTRAL_VALORES
  const ret = Array.isArray(v.retorno) ? v.retorno : []
  return {
    ativo: o.ativo !== false,
    diaPagamento: Math.min(31, Math.max(1, Math.round(Number(o.diaPagamento ?? 30)) || 30)),
    valores: {
      retorno: [0, 1, 2, 3, 4].map((i) => n(ret[i], d.retorno[i])) as TrimestralValores['retorno'],
      spf: n(v.spf, d.spf), seguroAuto: n(v.seguroAuto, d.seguroAuto), doc: n(v.doc, d.doc),
      garantia: n(v.garantia, d.garantia), laudo: n(v.laudo, d.laudo), troca: n(v.troca, d.troca), starglass: n(v.starglass, d.starglass),
    },
  }
}

export async function lerJson(key: string): Promise<unknown> {
  const row = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } }).catch(() => null)
  try { return row?.value ? JSON.parse(row.value) : null } catch { return null }
}
export async function gravarJson(tenantId: string, key: string, value: unknown, description: string) {
  const v = JSON.stringify(value)
  await prisma.systemSetting.upsert({ where: { key }, update: { value: v }, create: { key, value: v, tenantId, group: 'commissions', description } })
}

export async function getTrimestralConfig(tenantId: string) { return normalizeTrimestralConfig(await lerJson(CFG_KEY(tenantId))) }
export async function saveTrimestralConfig(tenantId: string, cfg: unknown) {
  const c = normalizeTrimestralConfig(cfg)
  await gravarJson(tenantId, CFG_KEY(tenantId), c, 'Comissão trimestral: valores por item (retorno R1–R5, SPF, seguro, DOC, garantia, laudo, troca)')
  return c
}

export async function getManuais(tenantId: string): Promise<Record<string, ManualRegistro>> {
  const j = await lerJson(MANUAL_KEY(tenantId))
  return j && typeof j === 'object' ? (j as Record<string, ManualRegistro>) : {}
}
export async function saveManual(tenantId: string, dealId: string, manual: ManualRegistro | null) {
  const todos = await getManuais(tenantId)
  const temItem = !!manual && Object.keys(manual).some((k) => k in ITENS_VAZIOS)
  if (manual && (temItem || manual.obs)) todos[dealId] = manual
  else delete todos[dealId]
  await gravarJson(tenantId, MANUAL_KEY(tenantId), todos, 'Comissão trimestral: marcações manuais por ficha')
}

// ── Montagem ─────────────────────────────────────────────────────────────────

export interface FichaTrimestral {
  dealId: string
  dealNumber: string | null
  codigo: string | null
  cliente: string | null
  veiculo: string | null
  faturadaEm: string | null
  nf: string | null
  auto: ItensTrimestral
  manual: ManualRegistro | null
  final: ItensTrimestral
  linhas: LinhaTrimestral[]
  total: number
  placa: string | null
  marcadas: string[]                            // promoções marcadas à mão nesta ficha
  promocoes: Array<{ id: string; nome: string }> // promoções que valem (ligadas, no período)
}

export interface ResultadoTrimestral {
  trimestre: Trimestre
  fichas: FichaTrimestral[]
  total: number
  porItem: Record<string, { qtd: number; valor: number }>
  porMes: Array<{ mes: string; fichas: number; valor: number }>
}

/** Fichas da Unidas FATURADAS no trimestre, do vendedor. */
export async function montarTrimestral(tenantId: string, sellerId: string | null, triKey: string, cfg?: TrimestralConfig): Promise<ResultadoTrimestral> {
  const config = cfg ?? await getTrimestralConfig(tenantId)
  const tri = trimestrePorChave(triKey, config.diaPagamento)
  if (!tri) throw new Error('Trimestre inválido')
  const vazio: ResultadoTrimestral = { trimestre: tri, fichas: [], total: 0, porItem: {}, porMes: tri.meses.map((mes) => ({ mes, fichas: 0, valor: 0 })) }
  if (!sellerId || !config.ativo) return vazio

  // janela folgada pela data da ficha; o corte certo é pela data do faturamento
  const ini = new Date(Date.UTC(tri.ano, (tri.tri - 1) * 3 - 6, 1))
  const deals = await prisma.deal.findMany({
    where: { tenantId, sellerId, source: 'UNIDAS', status: { in: COMMISSION_ELIGIBLE_DEAL_STATUSES }, OR: [{ saleDate: { gte: ini } }, { saleDate: null }] },
    select: { id: true, dealNumber: true, sourceSectionHashes: true, customer: { select: { name: true } } },
  })
  const manuais = await getManuais(tenantId)
  // import tardio: promocoes-service importa este arquivo
  const { getPromocoes, getMarcas, contextoDaFicha } = await import('./promocoes-service')
  const [promos, marcas] = await Promise.all([getPromocoes(tenantId), getMarcas(tenantId)])

  const fichas: FichaTrimestral[] = []
  for (const d of deals) {
    const f = (d.sourceSectionHashes as { unidas?: { ficha?: FichaVenda } } | null)?.unidas?.ficha ?? null
    const fat = faturamentoDaFicha(f)
    if (!fat.faturada || !fat.em) continue
    if (trimestreDaData(fat.em).key !== tri.key) continue
    const auto = itensAutoDaFicha(f)
    const manual = manuais[d.id] ?? null
    const final = aplicarManual(auto, manual)
    const ctx = contextoDaFicha(f, d.id, marcas)
    const valendo = promocoesQueValem(promos, ctx)
    const { valores } = valoresComPromocao(config.valores, valendo)
    const { linhas, total } = valorDosItens(final, valores)
    fichas.push({
      dealId: d.id, dealNumber: d.dealNumber, codigo: f?.codigo ?? null,
      cliente: d.customer?.name ?? f?.cliente?.nome ?? null,
      veiculo: [f?.veiculo?.modelo, f?.veiculo?.placa].filter(Boolean).join(' · ') || null,
      faturadaEm: new Date(fat.em.getTime() - 3 * 3600_000).toISOString().slice(0, 10), nf: fat.nf,
      auto, manual, final, linhas, total,
      placa: f?.veiculo?.placa ?? null, marcadas: ctx.marcadas,
      promocoes: valendo.map((p) => ({ id: p.id, nome: p.nome })),
    })
  }
  fichas.sort((a, b) => (a.faturadaEm ?? '').localeCompare(b.faturadaEm ?? ''))

  const porItem: Record<string, { qtd: number; valor: number }> = {}
  for (const f of fichas) for (const l of f.linhas) {
    const k = l.item
    porItem[k] = { qtd: (porItem[k]?.qtd ?? 0) + l.qtd, valor: Math.round(((porItem[k]?.valor ?? 0) + l.valor) * 100) / 100 }
  }
  const porMes = tri.meses.map((mes) => {
    const doMes = fichas.filter((f) => f.faturadaEm?.startsWith(mes))
    return { mes, fichas: doMes.length, valor: Math.round(doMes.reduce((s, f) => s + f.total, 0) * 100) / 100 }
  })
  return { trimestre: tri, fichas, porMes, total: Math.round(fichas.reduce((s, f) => s + f.total, 0) * 100) / 100, porItem }
}
