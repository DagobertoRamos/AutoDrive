// =============================================================================
// commission/folha-config.ts — Configuração da PRÉVIA do pagamento (por loja)
// JSON em SystemSetting (sem migration):
//   dsrAtivo, dsrBase (calendário do DSR), diaPagamento, feriadosExtras ('DD/MM' ou 'DD/MM/AAAA') e, por
//   colaborador (User.id), salário fixo, nº de dependentes do IR, VA/VR por
//   dia, dias trabalhados por mês, horas extras e descontos do holerite.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { mesValido, normalizeDescontos, type DescontoFolha } from './descontos-folha'
import type { DsrBase } from './folha-previa'

const KEY = (tenantId: string) => `t:${tenantId}:folha_previa`

export interface FolhaColaborador {
  salarioFixo: number
  dependentes: number
  vaVrDia: number                          // VA/VR por dia trabalhado
  diasTrabalhados: Record<string, number>  // 'AAAA-MM' → dias (sem = dias úteis do mês)
  horasExtras: Record<string, number>      // mês do PAGAMENTO 'AAAA-MM' → R$
  descontos: DescontoFolha[]
}
export const colaboradorVazio = (): FolhaColaborador => ({ salarioFixo: 0, dependentes: 0, vaVrDia: 0, diasTrabalhados: {}, horasExtras: {}, descontos: [] })
export interface FolhaConfig {
  dsrAtivo: boolean
  dsrBase: DsrBase
  diaPagamento: number
  feriadosExtras: string[]
  colaboradores: Record<string, FolhaColaborador>
}

export const DEFAULT_FOLHA_CONFIG: FolhaConfig = { dsrAtivo: true, dsrBase: 'PAGAMENTO', diaPagamento: 30, feriadosExtras: [], colaboradores: {} }

const n = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : min
}

export function normalizeFolhaConfig(raw: unknown): FolhaConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const colabs: Record<string, FolhaColaborador> = {}
  const rc = (o.colaboradores && typeof o.colaboradores === 'object' ? o.colaboradores : {}) as Record<string, unknown>
  for (const [id, v] of Object.entries(rc)) {
    const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const dias: Record<string, number> = {}
    const rd = (c.diasTrabalhados && typeof c.diasTrabalhados === 'object' ? c.diasTrabalhados : {}) as Record<string, unknown>
    for (const [mes, d] of Object.entries(rd)) if (/^\d{4}-\d{2}$/.test(mes) && d != null && d !== '') dias[mes] = Math.round(n(d, 0, 31))
    const extras: Record<string, number> = {}
    const rh = (c.horasExtras && typeof c.horasExtras === 'object' ? c.horasExtras : {}) as Record<string, unknown>
    for (const [mes, v] of Object.entries(rh)) { const x = Math.round(n(v, 0, 1e7) * 100) / 100; if (mesValido(mes) && x > 0) extras[mes] = x }
    colabs[id] = {
      salarioFixo: Math.round(n(c.salarioFixo, 0, 1e7) * 100) / 100,
      dependentes: Math.round(n(c.dependentes, 0, 20)),
      vaVrDia: Math.round(n(c.vaVrDia, 0, 1e4) * 100) / 100,
      diasTrabalhados: dias,
      horasExtras: extras,
      descontos: normalizeDescontos(c.descontos),
    }
  }
  return {
    dsrAtivo: o.dsrAtivo !== false,
    dsrBase: o.dsrBase === 'TRABALHADO' ? 'TRABALHADO' : 'PAGAMENTO',
    diaPagamento: Math.round(n(o.diaPagamento ?? 30, 1, 31)),
    feriadosExtras: Array.isArray(o.feriadosExtras)
      ? [...new Set(o.feriadosExtras.map((x) => String(x).trim()).filter((x) => /^\d{1,2}\/\d{1,2}(\/\d{4})?$/.test(x)))]
      : [],
    colaboradores: colabs,
  }
}

export async function getFolhaConfig(tenantId: string): Promise<FolhaConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: KEY(tenantId) }, select: { value: true } }).catch(() => null)
  if (!row?.value) return { ...DEFAULT_FOLHA_CONFIG, colaboradores: {} }
  try { return normalizeFolhaConfig(JSON.parse(row.value)) } catch { return { ...DEFAULT_FOLHA_CONFIG, colaboradores: {} } }
}

export async function saveFolhaConfig(tenantId: string, cfg: FolhaConfig): Promise<FolhaConfig> {
  const value = JSON.stringify(normalizeFolhaConfig(cfg))
  await prisma.systemSetting.upsert({
    where:  { key: KEY(tenantId) },
    update: { value },
    create: { key: KEY(tenantId), value, tenantId, group: 'commissions', description: 'Prévia do pagamento: DSR, feriados locais, salário fixo e dependentes' },
  })
  return normalizeFolhaConfig(JSON.parse(value))
}
