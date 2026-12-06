// =============================================================================
// Simulação de financiamento do site — só uma ESTIMATIVA para o cliente ter
// ideia da parcela. Quem aprova e define taxa é o banco (varia por CPF, banco,
// entrada e prazo). Regras da loja:
//   • Seguro prestamista: 7% do valor do veículo, financiado junto.
//   • Tarifas: cadastro + registro do contrato + avaliação do bem.
//   • IOF de financiamento PF: 0,38% + 0,0082% ao dia (teto de 365 dias).
//   • Juros: 60x/48x 2,2% a.m. · 36x/24x 2,4% a.m. · 12x 2,7% a.m.
//   • Parcela pela Tabela Price.
// =============================================================================

export const SIM_TERMS = [12, 24, 36, 48, 60] as const

export const SIM_FEES = { cadastro: 990, registro: 290, avaliacao: 450 }
export const PRESTAMISTA_PCT = 0.07
export const IOF_PCT = 0.0038 + 0.000082 * 365

export function simRate(installments: number): number {
  if (installments >= 48) return 0.022
  if (installments >= 24) return 0.024
  return 0.027
}

export function price(principal: number, rate: number, n: number): number {
  if (principal <= 0 || n <= 0) return 0
  return (principal * rate) / (1 - Math.pow(1 + rate, -n))
}

export interface SimBreakdown {
  installments: number
  rate: number
  vehicleValue: number
  downPayment: number
  base: number
  prestamista: number
  fees: number
  iof: number
  financed: number
  installmentValue: number
  total: number
}

export function simulate(vehicleValue: number, downPayment: number, installments: number): SimBreakdown {
  const base = Math.max(0, vehicleValue - downPayment)
  const prestamista = base > 0 ? vehicleValue * PRESTAMISTA_PCT : 0
  const fees = base > 0 ? SIM_FEES.cadastro + SIM_FEES.registro + SIM_FEES.avaliacao : 0
  const iof = (base + prestamista + fees) * IOF_PCT
  const financed = base + prestamista + fees + iof
  const rate = simRate(installments)
  const installmentValue = price(financed, rate, installments)
  return { installments, rate, vehicleValue, downPayment, base, prestamista, fees, iof, financed, installmentValue, total: installmentValue * installments }
}
