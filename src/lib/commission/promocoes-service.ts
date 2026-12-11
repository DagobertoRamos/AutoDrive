// =============================================================================
// commission/promocoes-service.ts — Promoções da loja e marcações por ficha
// (SystemSetting JSON, sem migration).
// =============================================================================

import type { FichaVenda } from '@/lib/integrations/unidas-fichas-venda-core'
import { faturamentoDaFicha } from '@/lib/integrations/unidas-fichas-venda-core'
import { normalizePromocoes, type ContextoPromocao, type PromocoesConfig } from './promocoes'
import { gravarJson, lerJson } from './trimestral-service'

const CFG_KEY = (t: string) => `t:${t}:comissao_promocoes`
const MARCAS_KEY = (t: string) => `t:${t}:comissao_promo_marcas`

export async function getPromocoes(tenantId: string): Promise<PromocoesConfig> {
  return normalizePromocoes(await lerJson(CFG_KEY(tenantId)))
}
export async function savePromocoes(tenantId: string, cfg: PromocoesConfig) {
  await gravarJson(tenantId, CFG_KEY(tenantId), cfg, 'Comissão: promoções (liga/desliga, período, % e valores por item)')
  return cfg
}

/** dealId → ids das promoções marcadas na ficha. */
export async function getMarcas(tenantId: string): Promise<Record<string, string[]>> {
  const j = await lerJson(MARCAS_KEY(tenantId))
  if (!j || typeof j !== 'object') return {}
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (Array.isArray(v)) out[k] = v.map(String)
  return out
}
export async function saveMarcas(tenantId: string, dealId: string, ids: string[]) {
  const todas = await getMarcas(tenantId)
  const limpo = [...new Set(ids.map(String).filter(Boolean))]
  if (limpo.length) todas[dealId] = limpo
  else delete todas[dealId]
  await gravarJson(tenantId, MARCAS_KEY(tenantId), todas, 'Comissão: fichas marcadas para promoções (ex.: carro TP)')
}

/** Dia de São Paulo 'AAAA-MM-DD'. */
export const diaSP = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10)

export function contextoDaFicha(f: FichaVenda | null | undefined, dealId: string, marcas: Record<string, string[]>): ContextoPromocao {
  const fat = faturamentoDaFicha(f ?? null)
  return {
    faturadaEm: fat.faturada && fat.em ? diaSP(fat.em) : null,
    placa: f?.veiculo?.placa ?? null,
    cupom: f?.cupom?.codigo ?? null,
    marcadas: marcas[dealId] ?? [],
  }
}
