// =============================================================================
// F&I — Tabela de taxas da loja (simulação). PURO: usado no servidor (API,
// site) e no cliente (tela de configuração, simulador do site).
//
// Como o mercado faz (e o que dá para configurar):
//   • Taxa base por PRAZO (% a.m.), cada prazo pode ser ligado/desligado.
//   • Ajuste por IDADE do veículo (ano do modelo) — carro mais velho = taxa
//     maior e prazo máximo menor; faixa pode ser "fora da política".
//   • Ajuste por % de ENTRADA — mais entrada = menos risco = taxa menor.
//   • Seguro prestamista: % sobre o valor do veículo ou do financiado.
//     É OPCIONAL para o cliente (STJ Tema 972 — venda casada).
//   • Tarifas (cadastro, registro do contrato, avaliação do bem…) — STJ
//     Tema 958: válidas quando o serviço é de fato prestado.
//   • IOF PF: 0,38% + 0,0082% ao dia (teto 365 dias) — Decreto 6.306/2007.
//   • Parcela pela Tabela Price; CET (Res. CMN 3.517) = taxa interna de
//     retorno entre o valor liberado ao cliente e as parcelas.
// Tudo é ESTIMATIVA: quem aprova e define a taxa é o banco.
// =============================================================================

import { z } from 'zod'

const rateRow = z.object({
  installments: z.number().int().min(6).max(84),
  rate: z.number().min(0.1).max(15),
  active: z.boolean().default(true),
})
const ageBand = z.object({
  /** Até quantos anos de uso (ano corrente − ano do modelo). null = acima da última faixa. */
  upToYears: z.number().int().min(0).max(40).nullable(),
  adjust: z.number().min(-5).max(5).default(0),
  maxInstallments: z.number().int().min(6).max(84).nullable().default(null),
  blocked: z.boolean().default(false),
})
const downBand = z.object({
  minPct: z.number().min(0).max(90),
  adjust: z.number().min(-5).max(5),
})
const fee = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(60),
  amount: z.number().min(0).max(20000),
  active: z.boolean().default(true),
})

export const PRESTAMISTA_BASES = ['VEHICLE', 'FINANCED'] as const

export const rateTableSchema = z.object({
  rates: z.array(rateRow).min(1).max(15)
    .refine((r) => new Set(r.map((x) => x.installments)).size === r.length, 'Prazo repetido na tabela.')
    .refine((r) => r.some((x) => x.active), 'Deixe ao menos um prazo ativo.'),
  ageBands: z.array(ageBand).max(8).default([])
    .refine((b) => b.filter((x) => x.upToYears === null).length <= 1, 'Só pode haver uma faixa "acima de".'),
  downBands: z.array(downBand).max(8).default([]),
  prestamista: z.object({
    enabled: z.boolean().default(true),
    pct: z.number().min(0).max(15).default(7),
    base: z.enum(PRESTAMISTA_BASES).default('VEHICLE'),
  }),
  fees: z.array(fee).max(10).default([]),
  iof: z.object({
    enabled: z.boolean().default(true),
    extraPct: z.number().min(0).max(3).default(0.38),
    dailyPct: z.number().min(0).max(0.1).default(0.0082),
    maxDays: z.number().int().min(1).max(365).default(365),
  }),
  minDownPct: z.number().min(0).max(90).default(0),
  minFinanced: z.number().min(0).max(1_000_000).default(0),
  site: z.object({
    enabled: z.boolean().default(true),
    showSpecialRate: z.boolean().default(true),
    showDownTip: z.boolean().default(true),
    disclaimer: z.string().trim().max(400).default(''),
  }),
})
export type RateTable = z.infer<typeof rateTableSchema>

export const DEFAULT_RATE_TABLE: RateTable = {
  rates: [
    { installments: 12, rate: 2.7, active: true },
    { installments: 24, rate: 2.4, active: true },
    { installments: 36, rate: 2.4, active: true },
    { installments: 48, rate: 2.2, active: true },
    { installments: 60, rate: 2.2, active: true },
  ],
  ageBands: [],
  downBands: [],
  prestamista: { enabled: true, pct: 7, base: 'VEHICLE' },
  fees: [
    { id: 'cadastro', label: 'Tarifa de cadastro', amount: 990, active: true },
    { id: 'registro', label: 'Registro do contrato (Detran)', amount: 290, active: true },
    { id: 'avaliacao', label: 'Avaliação do bem', amount: 450, active: true },
  ],
  iof: { enabled: true, extraPct: 0.38, dailyPct: 0.0082, maxDays: 365 },
  minDownPct: 0,
  minFinanced: 0,
  site: { enabled: true, showSpecialRate: true, showDownTip: true, disclaimer: '' },
}

/** Modelo de política "de mercado" para a loja partir dele (botão na tela). */
export const MARKET_TEMPLATE: Pick<RateTable, 'ageBands' | 'downBands'> = {
  ageBands: [
    { upToYears: 3, adjust: -0.1, maxInstallments: null, blocked: false },
    { upToYears: 8, adjust: 0, maxInstallments: null, blocked: false },
    { upToYears: 12, adjust: 0.3, maxInstallments: 48, blocked: false },
    { upToYears: 15, adjust: 0.6, maxInstallments: 36, blocked: false },
    { upToYears: null, adjust: 0, maxInstallments: null, blocked: true },
  ],
  downBands: [
    { minPct: 0, adjust: 0.2 },
    { minPct: 20, adjust: 0 },
    { minPct: 40, adjust: -0.15 },
    { minPct: 60, adjust: -0.3 },
  ],
}

/** Lê com segurança (valor salvo inválido/antigo → padrão, campos novos preenchidos). */
export function parseRateTable(raw: unknown): RateTable {
  if (raw == null) return DEFAULT_RATE_TABLE
  const r = rateTableSchema.safeParse(raw)
  return r.success ? r.data : DEFAULT_RATE_TABLE
}

export function vehicleAge(modelYear: number | null | undefined, now = new Date()): number | null {
  if (!modelYear || !Number.isFinite(modelYear)) return null
  return Math.max(0, now.getFullYear() - Math.trunc(modelYear))
}

export function ageBandFor(t: RateTable, age: number | null) {
  if (age == null || !t.ageBands.length) return null
  const sorted = [...t.ageBands].sort((a, b) => (a.upToYears ?? 999) - (b.upToYears ?? 999))
  return sorted.find((b) => b.upToYears === null || age <= b.upToYears) ?? null
}

export function downBandFor(t: RateTable, downPct: number) {
  const ok = t.downBands.filter((b) => downPct + 1e-9 >= b.minPct).sort((a, b) => b.minPct - a.minPct)
  return ok[0] ?? null
}

/** Prazos que a loja oferece para o veículo (respeita prazo máximo / bloqueio da faixa de idade). */
export function availableTerms(t: RateTable, age: number | null): number[] {
  const band = ageBandFor(t, age)
  if (band?.blocked) return []
  return t.rates.filter((r) => r.active && (!band?.maxInstallments || r.installments <= band.maxInstallments)).map((r) => r.installments).sort((a, b) => a - b)
}

export function price(principal: number, rateDec: number, n: number): number {
  if (principal <= 0 || n <= 0) return 0
  if (rateDec <= 0) return principal / n
  return (principal * rateDec) / (1 - Math.pow(1 + rateDec, -n))
}

/** CET mensal: taxa que iguala o valor liberado às parcelas (bisseção). */
export function cetMonthly(released: number, installment: number, n: number): number | null {
  if (released <= 0 || installment <= 0 || n <= 0 || installment * n <= released) return null
  let lo = 0, hi = 1
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    const pv = installment * (1 - Math.pow(1 + mid, -n)) / mid
    if (pv > released) lo = mid; else hi = mid
  }
  return (lo + hi) / 2
}

export interface SimInput { vehicleValue: number; downPayment: number; installments: number; modelYear?: number | null; now?: Date }
export interface SimResult {
  installments: number
  /** Taxa final (decimal ao mês) = base + ajustes. */
  rate: number
  baseRate: number
  ageAdjust: number
  downAdjust: number
  vehicleValue: number
  downPayment: number
  downPct: number
  /** Valor liberado ao cliente (veículo − entrada). */
  base: number
  prestamista: number
  fees: number
  feeItems: { label: string; amount: number }[]
  iof: number
  financed: number
  installmentValue: number
  total: number
  coefficient: number
  cetMonthly: number | null
  cetYearly: number | null
  /** Motivos de fora da política (prazo indisponível, entrada mínima, idade…). */
  issues: string[]
}

export function simulateWith(t: RateTable, input: SimInput): SimResult {
  const { vehicleValue, downPayment, installments } = input
  const base = Math.max(0, vehicleValue - downPayment)
  const downPct = vehicleValue > 0 ? (downPayment / vehicleValue) * 100 : 0
  const age = vehicleAge(input.modelYear, input.now)
  const band = ageBandFor(t, age)
  const row = t.rates.find((r) => r.installments === installments) ?? [...t.rates].sort((a, b) => Math.abs(a.installments - installments) - Math.abs(b.installments - installments))[0]
  const issues: string[] = []
  if (band?.blocked) issues.push('Veículo fora da política de idade da loja.')
  else if (band?.maxInstallments && installments > band.maxInstallments) issues.push(`Para este ano de veículo o prazo máximo é ${band.maxInstallments}x.`)
  if (!row || !t.rates.some((r) => r.installments === installments && r.active)) issues.push(`Prazo de ${installments}x não está ativo na tabela.`)
  if (t.minDownPct > 0 && downPct + 1e-9 < t.minDownPct) issues.push(`Entrada mínima de ${t.minDownPct}% do valor do veículo.`)
  if (t.minFinanced > 0 && base > 0 && base < t.minFinanced) issues.push(`Valor mínimo a financiar: ${t.minFinanced.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`)

  const ageAdjust = band && !band.blocked ? band.adjust : 0
  const downAdjust = downBandFor(t, downPct)?.adjust ?? 0
  const baseRate = row?.rate ?? 0
  const ratePct = Math.max(0.1, baseRate + ageAdjust + downAdjust)
  const rate = ratePct / 100

  const prestamista = base > 0 && t.prestamista.enabled ? (t.prestamista.base === 'VEHICLE' ? vehicleValue : base) * (t.prestamista.pct / 100) : 0
  const feeItems = base > 0 ? t.fees.filter((f) => f.active && f.amount > 0).map((f) => ({ label: f.label, amount: f.amount })) : []
  const fees = feeItems.reduce((s, f) => s + f.amount, 0)
  const days = Math.min(t.iof.maxDays, installments * 30)
  const iofPct = t.iof.enabled ? (t.iof.extraPct + t.iof.dailyPct * days) / 100 : 0
  const iof = (base + prestamista + fees) * iofPct
  const financed = base > 0 ? base + prestamista + fees + iof : 0
  const installmentValue = price(financed, rate, installments)
  const cet = cetMonthly(base, installmentValue, installments)
  return {
    installments, rate, baseRate: baseRate / 100, ageAdjust: ageAdjust / 100, downAdjust: downAdjust / 100,
    vehicleValue, downPayment, downPct, base, prestamista, fees, feeItems, iof, financed, installmentValue,
    total: installmentValue * installments,
    coefficient: price(1, rate, installments),
    cetMonthly: cet, cetYearly: cet == null ? null : Math.pow(1 + cet, 12) - 1,
    issues,
  }
}

/** Texto curto do que mudou entre duas versões (histórico). */
export function diffSummary(a: RateTable | null, b: RateTable): string {
  if (!a) return 'Tabela criada.'
  const out: string[] = []
  const rate = (t: RateTable) => new Map(t.rates.map((r) => [r.installments, r]))
  const ra = rate(a), rb = rate(b)
  for (const [n, r] of rb) {
    const o = ra.get(n)
    if (!o) out.push(`+${n}x ${r.rate}%`)
    else if (o.rate !== r.rate) out.push(`${n}x ${o.rate}→${r.rate}%`)
    else if (o.active !== r.active) out.push(`${n}x ${r.active ? 'ativado' : 'desativado'}`)
  }
  for (const n of ra.keys()) if (!rb.has(n)) out.push(`−${n}x`)
  if (JSON.stringify(a.ageBands) !== JSON.stringify(b.ageBands)) out.push('faixas de idade')
  if (JSON.stringify(a.downBands) !== JSON.stringify(b.downBands)) out.push('faixas de entrada')
  if (JSON.stringify(a.prestamista) !== JSON.stringify(b.prestamista)) out.push('prestamista')
  if (JSON.stringify(a.fees) !== JSON.stringify(b.fees)) out.push('tarifas')
  if (JSON.stringify(a.iof) !== JSON.stringify(b.iof)) out.push('IOF')
  if (a.minDownPct !== b.minDownPct || a.minFinanced !== b.minFinanced) out.push('limites')
  if (JSON.stringify(a.site) !== JSON.stringify(b.site)) out.push('site')
  return out.length ? out.join(', ') : 'Sem mudanças nos valores.'
}
