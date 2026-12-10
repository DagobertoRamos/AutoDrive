// =============================================================================
// Vínculo ficha F&I ↔ negociação — regras puras (testadas).
// Automático: mesma pessoa (CPF/CNPJ do proponente = cliente da negociação) E
// mesmo carro (placa do veículo da ficha = placa do VENDIDO). Só liga sozinho
// quando há exatamente UMA negociação que bate nos dois; senão vira sugestão
// para o vínculo manual.
// =============================================================================

export const onlyDigits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

/** Placa normalizada (AAA9999 / AAA9A99), sem traço/espaço. */
export function normPlate(s: string | null | undefined): string | null {
  const p = String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p) ? p : null
}

/** Procura uma placa num texto livre (ex.: "Nivus 1.0 — placa ABC-1D23"). */
export function plateInText(s: string | null | undefined): string | null {
  const m = String(s ?? '').toUpperCase().match(/\b([A-Z]{3})[-\s]?(\d[A-Z0-9]\d{2})\b/)
  return m ? `${m[1]}${m[2]}` : null
}

/** Formas em que o CPF/CNPJ pode estar gravado (só dígitos ou formatado). */
export function docVariants(doc: string | null | undefined): string[] {
  const d = onlyDigits(doc)
  if (d.length === 11) return [d, `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`]
  if (d.length === 14) return [d, `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`]
  return []
}

export interface DealCandidate {
  id: string
  number: string | null
  status: string
  source: string | null
  customerName: string | null
  customerDoc: string | null
  /** Placas dos veículos VENDIDOS na negociação. */
  plates: string[]
  /** Já ligada a outra ficha viva (não cancelada/recusada). */
  takenByOther: boolean
  createdAt: Date
}

export interface RankedCandidate extends DealCandidate { sameDoc: boolean; samePlate: boolean }

export const DEAD_DEAL_STATUSES = ['CANCELADA', 'DESAPROVADA', 'RECUSADA']

/** Classifica as negociações candidatas e decide se há um vínculo automático seguro. */
export function rankDealCandidates(cands: DealCandidate[], doc: string | null | undefined, plate: string | null | undefined): { auto: RankedCandidate | null; ranked: RankedCandidate[] } {
  const d = onlyDigits(doc)
  const pl = normPlate(plate)
  const ranked = cands
    .filter((c) => !DEAD_DEAL_STATUSES.includes(c.status))
    .map((c) => ({
      ...c,
      sameDoc: !!d && onlyDigits(c.customerDoc) === d,
      samePlate: !!pl && c.plates.some((x) => normPlate(x) === pl),
    }))
    .filter((c) => c.sameDoc || c.samePlate)
    .sort((a, b) => Number(b.sameDoc && b.samePlate) - Number(a.sameDoc && a.samePlate)
      || Number(b.samePlate) - Number(a.samePlate)
      || Number(a.takenByOther) - Number(b.takenByOther)
      || b.createdAt.getTime() - a.createdAt.getTime())
  const both = ranked.filter((c) => c.sameDoc && c.samePlate && !c.takenByOther)
  return { auto: both.length === 1 ? both[0] : null, ranked }
}

// ── Fichas da Unidas: o financiamento é pago à Unidas (dona do carro) ────────
// A loja registra a ENTRADA do banco e a SAÍDA (repasse) para a Unidas no mesmo
// valor, automaticamente quando a ficha é paga.

export const REPASSE_IN_PREFIX = 'FI_REPASSE_IN_'
export const REPASSE_OUT_PREFIX = 'FI_REPASSE_OUT_'

export interface UnidasCompany {
  key: 'LOCADORA' | 'LOCACOES'
  sourceRef: string
  name: string
  legalName: string
  document: string
  phone: string
  cep: string
  street: string
  number: string
  complement: string | null
  district: string
  city: string
  state: string
  units: string
}

/** Dados da Receita Federal (consulta BrasilAPI em 10/12/2026). */
export const UNIDAS_COMPANIES: Record<UnidasCompany['key'], UnidasCompany> = {
  LOCADORA: {
    key: 'LOCADORA', sourceRef: 'unidas:empresa:45736131000170', name: 'Unidas Locadora S.A.', legalName: 'UNIDAS LOCADORA S.A.',
    document: '45736131000170', phone: '(31) 3319-1500', cep: '30260070', street: 'Avenida dos Andradas', number: '3000',
    complement: 'Sala 32 e 33', district: 'Santa Efigênia', city: 'Belo Horizonte', state: 'MG', units: 'VAUT · Varejo RAC',
  },
  LOCACOES: {
    key: 'LOCACOES', sourceRef: 'unidas:empresa:75609123000123', name: 'Unidas Locações e Serviços S.A.', legalName: 'UNIDAS LOCACOES E SERVICOS S/A',
    document: '75609123000123', phone: '(41) 3093-7000', cep: '81170220', street: 'Rua João Chede', number: '3136',
    complement: null, district: 'Cidade Industrial', city: 'Curitiba', state: 'PR', units: 'VAUF · Varejo Fleet',
  },
}

/** Empresa da Unidas dona do carro pela unidade da ficha (VAUF = Fleet; demais = Locadora/RAC). */
export function unidasCompanyOf(unidade: string | null | undefined): UnidasCompany {
  return /^VAUF/i.test(String(unidade ?? '').trim()) ? UNIDAS_COMPANIES.LOCACOES : UNIDAS_COMPANIES.LOCADORA
}

/** Valor que entra e sai: o pago pelo banco; sem ele, o aprovado. */
export function repasseAmount(fundedAmount: number | null | undefined, approvedValue: number | null | undefined): number | null {
  const v = Number(fundedAmount ?? approvedValue ?? 0)
  return v > 0 ? Math.round(v * 100) / 100 : null
}

export const isPaidFunding = (s: string | null | undefined) => s === 'PAGO' || s === 'PAGO_PARCIAL'
