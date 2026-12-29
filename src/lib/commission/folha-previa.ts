// =============================================================================
// commission/folha-previa.ts — Prévia do pagamento das comissões (puro, testável)
//
// Comissões faturadas no mês M são pagas no dia 30 do mês M+1, junto com o
// salário fixo e o DSR (Lei 605/49, Súmula 27 TST):
//   DSR = comissões ÷ dias úteis (seg–sáb sem feriado) × (domingos + feriados)
// O calendário é o do mês do PAGAMENTO (M+1), como no holerite da Unidas
// (dezembro/2026: comissões ÷ 26 × 5). A loja pode trocar para o mês
// TRABALHADO (M) na configuração.
// Descontos: INSS progressivo e IRRF (tabela progressiva + redutor de 2026,
// Lei 15.270/2025). É uma PRÉVIA: não substitui o holerite.
// =============================================================================

import type { DescontoDoMes } from './descontos-folha'

// arredonda a centavo (meio para cima), sem o erro de ponto flutuante (121,575 → 121,58)
const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100
const t2 = (n: number) => Math.floor(Number((n * 100).toFixed(6))) / 100

// ── Feriados ─────────────────────────────────────────────────────────────────

/** Domingo de Páscoa (algoritmo de Meeus/Butcher). Mês 1–12. */
export function pascoa(ano: number): { mes: number; dia: number } {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return { mes, dia }
}

const iso = (ano: number, mes: number, dia: number) =>
  `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`

/** Feriados nacionais (lei federal) do ano, em 'AAAA-MM-DD'. */
export function feriadosNacionais(ano: number): string[] {
  const fixos: Array<[number, number]> = [
    [1, 1], [4, 21], [5, 1], [9, 7], [10, 12], [11, 2], [11, 15], [11, 20], [12, 25],
  ]
  const p = pascoa(ano)
  const sexta = new Date(Date.UTC(ano, p.mes - 1, p.dia - 2))
  return [
    ...fixos.map(([m, d]) => iso(ano, m, d)),
    iso(sexta.getUTCFullYear(), sexta.getUTCMonth() + 1, sexta.getUTCDate()),
  ]
}

/**
 * Feriados extras da loja (estaduais/municipais). Aceita 'DD/MM' (todo ano) ou
 * 'DD/MM/AAAA' (só naquele ano). Inválidos são ignorados.
 */
export function feriadosExtrasDoAno(extras: string[] | null | undefined, ano: number): string[] {
  const out: string[] = []
  for (const raw of extras ?? []) {
    const m = String(raw).trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/)
    if (!m) continue
    const dia = Number(m[1]), mes = Number(m[2]), a = m[3] ? Number(m[3]) : ano
    if (a !== ano || mes < 1 || mes > 12 || dia < 1 || dia > 31) continue
    out.push(iso(ano, mes, dia))
  }
  return out
}

// ── DSR ──────────────────────────────────────────────────────────────────────

/** Qual calendário divide o DSR: o do mês do pagamento ou o do mês trabalhado. */
export type DsrBase = 'PAGAMENTO' | 'TRABALHADO'

export interface DsrMes {
  period: string              // mês do calendário usado ('AAAA-MM')
  diasNoMes: number
  domingos: number
  feriados: string[]          // feriados que caem fora do domingo
  diasUteis: number
  descansos: number           // domingos + feriados (fora do domingo)
  valor: number
}

/** period = 'AAAA-MM' (mês cujo calendário divide o DSR). */
export function dsrDoMes(comissoes: number, period: string, extras?: string[] | null): DsrMes {
  const [ano, mes] = period.split('-').map(Number)
  const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate()
  const lista = new Set([...feriadosNacionais(ano), ...feriadosExtrasDoAno(extras, ano)])
  let domingos = 0
  const feriados: string[] = []
  for (let d = 1; d <= diasNoMes; d++) {
    const dow = new Date(Date.UTC(ano, mes - 1, d)).getUTCDay()
    if (dow === 0) { domingos++; continue }
    const k = iso(ano, mes, d)
    if (lista.has(k)) feriados.push(k)
  }
  const descansos = domingos + feriados.length
  const diasUteis = diasNoMes - descansos
  const valor = comissoes > 0 && diasUteis > 0 ? r2((comissoes / diasUteis) * descansos) : 0
  return { period, diasNoMes, domingos, feriados, diasUteis, descansos, valor }
}

// ── INSS (empregado) ─────────────────────────────────────────────────────────

interface FaixaInss { ate: number; aliquota: number }
const INSS: Record<number, FaixaInss[]> = {
  2026: [
    { ate: 1621.00, aliquota: 0.075 },
    { ate: 2902.84, aliquota: 0.09 },
    { ate: 4354.27, aliquota: 0.12 },
    { ate: 8475.55, aliquota: 0.14 },
  ],
}

function tabelaDoAno<T>(t: Record<number, T>, ano: number): { ano: number; tabela: T } {
  const anos = Object.keys(t).map(Number).sort((a, b) => a - b)
  const usado = anos.filter((a) => a <= ano).pop() ?? anos[0]
  return { ano: usado, tabela: t[usado] }
}

/** Progressivo, truncando os centavos de cada faixa, como no holerite. */
export function inssEmpregado(bruto: number, ano: number): number {
  const { tabela } = tabelaDoAno(INSS, ano)
  let total = 0, piso = 0
  for (const f of tabela) {
    if (bruto <= piso) break
    total += t2((Math.min(bruto, f.ate) - piso) * f.aliquota)
    piso = f.ate
  }
  return r2(total)
}

// ── IRRF ─────────────────────────────────────────────────────────────────────

interface FaixaIr { ate: number; aliquota: number; deduzir: number }
interface TabelaIr {
  faixas: FaixaIr[]
  porDependente: number
  descontoSimplificado: number
  redutor: { isentoAte: number; reduzAte: number; a: number; b: number } | null
}
const IRRF: Record<number, TabelaIr> = {
  2026: {
    faixas: [
      { ate: 2428.80, aliquota: 0, deduzir: 0 },
      { ate: 2826.65, aliquota: 0.075, deduzir: 182.16 },
      { ate: 3751.05, aliquota: 0.15, deduzir: 394.16 },
      { ate: 4664.68, aliquota: 0.225, deduzir: 675.49 },
      { ate: Infinity, aliquota: 0.275, deduzir: 908.73 },
    ],
    porDependente: 189.59,
    descontoSimplificado: 607.20,
    // Lei 15.270/2025: até R$ 5.000 o imposto zera; de 5.000,01 a 7.350 reduz
    // R$ 978,62 − 0,133145 × rendimentos tributáveis do mês.
    redutor: { isentoAte: 5000, reduzAte: 7350, a: 978.62, b: 0.133145 },
  },
}

export interface Irrf { base: number; deducao: number; usouSimplificado: boolean; tabela: number; redutor: number; valor: number }

export function irrfMensal(bruto: number, inss: number, dependentes: number, ano: number): Irrf {
  const { tabela, ano: usado } = tabelaDoAno(IRRF, ano)
  const legal = inss + Math.max(0, dependentes) * tabela.porDependente
  const usouSimplificado = tabela.descontoSimplificado > legal
  const deducao = usouSimplificado ? tabela.descontoSimplificado : legal
  const base = Math.max(0, bruto - deducao)
  const faixa = tabela.faixas.find((f) => base <= f.ate) ?? tabela.faixas[tabela.faixas.length - 1]
  const imposto = Math.max(0, base * faixa.aliquota - faixa.deduzir)
  let redutor = 0
  if (tabela.redutor && usado >= 2026) {
    const rd = tabela.redutor
    if (bruto <= rd.isentoAte) redutor = imposto
    else if (bruto <= rd.reduzAte) redutor = Math.min(imposto, Math.max(0, rd.a - rd.b * bruto))
  }
  const tab = r2(imposto), red = r2(redutor)
  return { base: r2(base), deducao: r2(deducao), usouSimplificado, tabela: tab, redutor: red, valor: r2(tab - red) }
}

// ── Prévia completa ──────────────────────────────────────────────────────────

/** Data do pagamento: dia `dia` do mês seguinte ao trabalhado (ou o último dia). */
export function dataPagamento(period: string, dia = 30): string {
  const [ano, mes] = period.split('-').map(Number)
  const a = mes === 12 ? ano + 1 : ano
  const m = mes === 12 ? 1 : mes + 1
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return iso(a, m, Math.min(Math.max(1, dia), ultimo))
}

export interface PreviaInput {
  period: string              // mês trabalhado (faturamento) 'AAAA-MM'
  comissoes: number
  salarioFixo: number
  dependentes?: number
  feriadosExtras?: string[] | null
  dsrAtivo?: boolean
  dsrBase?: DsrBase           // padrão: PAGAMENTO
  diaPagamento?: number
  horasExtras?: number        // total das horas extras do holerite (sem o DSR delas)
  descontos?: DescontoDoMes[] // descontos pessoais (depois dos impostos)
  outros?: Array<{ rotulo: string; valor: number }> // ex.: trimestral pago neste dia
}

export interface Previa {
  period: string
  pagamentoEm: string
  salarioFixo: number
  comissoes: number
  dsr: DsrMes | null
  horasExtras: number
  dsrHorasExtras: number
  outros: Array<{ rotulo: string; valor: number }>
  bruto: number
  inss: number
  irrf: Irrf
  liquido: number             // bruto − INSS − IRRF
  descontos: DescontoDoMes[]
  totalDescontos: number
  aReceber: number            // líquido − descontos pessoais
}

export function previaPagamento(i: PreviaInput): Previa {
  const comissoes = r2(Math.max(0, i.comissoes))
  const salarioFixo = r2(Math.max(0, i.salarioFixo))
  const pagamentoEm = dataPagamento(i.period, i.diaPagamento ?? 30)
  const mesDsr = i.dsrBase === 'TRABALHADO' ? i.period : pagamentoEm.slice(0, 7)
  const dsr = i.dsrAtivo === false ? null : dsrDoMes(comissoes, mesDsr, i.feriadosExtras)
  const horasExtras = r2(Math.max(0, i.horasExtras ?? 0))
  const dsrHorasExtras = i.dsrAtivo === false ? 0 : dsrDoMes(horasExtras, mesDsr, i.feriadosExtras).valor
  const anoPagamento = Number(pagamentoEm.slice(0, 4))
  const outros = (i.outros ?? []).filter((o) => o.valor > 0).map((o) => ({ rotulo: o.rotulo, valor: r2(o.valor) }))
  const bruto = r2(salarioFixo + comissoes + (dsr?.valor ?? 0) + horasExtras + dsrHorasExtras + outros.reduce((s, o) => s + o.valor, 0))
  const inss = inssEmpregado(bruto, anoPagamento)
  const irrf = irrfMensal(bruto, inss, i.dependentes ?? 0, anoPagamento)
  const liquido = r2(bruto - inss - irrf.valor)
  const descontos = i.descontos ?? []
  const totalDescontos = r2(descontos.reduce((s, d) => s + d.valor, 0))
  return { period: i.period, pagamentoEm, salarioFixo, comissoes, dsr, horasExtras, dsrHorasExtras, outros, bruto, inss, irrf, liquido, descontos, totalDescontos, aReceber: r2(liquido - totalDescontos) }
}

// ── Resumo do MÊS TRABALHADO (competência) ───────────────────────────────────
// Quanto o mês rendeu, independente de quando cai: líquido do dia 30 (sem o
// trimestral de outro período) + agregados produzidos no mês (vão para o
// trimestral, em valor bruto) + VA/VR (benefício, fora do holerite).

/** Dias úteis do calendário (seg–sáb, sem feriados) — padrão de dias trabalhados. */
export function diasUteisDoMes(period: string, extras?: string[] | null): number {
  return dsrDoMes(0, period, extras).diasUteis
}

export interface VaVr { porDia: number; dias: number; diasPadrao: number; diasInformados: boolean; valor: number }

export function vaVrDoMes(porDia: number, period: string, extras?: string[] | null, diasInformados?: number | null): VaVr {
  const diasPadrao = diasUteisDoMes(period, extras)
  const informado = diasInformados != null && Number.isFinite(diasInformados) && diasInformados >= 0
  const dias = informado ? Math.round(diasInformados!) : diasPadrao
  const pd = Math.max(0, porDia || 0)
  return { porDia: r2(pd), dias, diasPadrao, diasInformados: informado, valor: r2(pd * dias) }
}

export interface ResumoMes { liquido: number; agregados: number; vaVr: number; total: number }

export function resumoDoMes(liquidoSemTrimestral: number, agregadosDoMes: number, vaVr: number): ResumoMes {
  const liquido = r2(liquidoSemTrimestral), agregados = r2(Math.max(0, agregadosDoMes)), va = r2(Math.max(0, vaVr))
  return { liquido, agregados, vaVr: va, total: r2(liquido + agregados + va) }
}
