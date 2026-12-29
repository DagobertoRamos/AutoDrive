// =============================================================================
// commission/descontos-folha.ts — Descontos do holerite cadastrados por
// colaborador (puro, testável): adiantamento, consignados, saúde, vales...
//   inicio   = mês do PAGAMENTO em que sai o 1º desconto ('AAAA-MM')
//   parcelas = quantos meses desconta (null = todo mês, sem prazo)
// Entram depois do INSS/IRRF: não mudam a base dos impostos.
// =============================================================================

export interface DescontoFolha { id: string; nome: string; valor: number; inicio: string; parcelas: number | null }
/** Desconto que cai num mês; `parcela` só quando tem prazo (ex.: 2 de 48). */
export interface DescontoDoMes { id: string; nome: string; valor: number; parcela: number | null; de: number | null }

export const MAX_DESCONTOS = 40
export const MAX_PARCELAS = 420
const MES = /^\d{4}-(0[1-9]|1[0-2])$/
export const mesValido = (m: unknown): m is string => typeof m === 'string' && MES.test(m)

const indice = (m: string) => { const [a, b] = m.split('-').map(Number); return a * 12 + b - 1 }

/** Mês da última parcela (null = sem prazo). */
export function ultimoMes(d: Pick<DescontoFolha, 'inicio' | 'parcelas'>): string | null {
  if (!d.parcelas) return null
  const i = indice(d.inicio) + d.parcelas - 1
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

export function descontosDoMes(lista: DescontoFolha[] | null | undefined, mes: string): DescontoDoMes[] {
  return (lista ?? []).flatMap((d) => {
    const n = indice(mes) - indice(d.inicio) + 1
    if (n < 1 || (d.parcelas && n > d.parcelas)) return []
    return [{ id: d.id, nome: d.nome, valor: d.valor, parcela: d.parcelas ? n : null, de: d.parcelas }]
  })
}

/** Erros do que o usuário enviou (vazio = ok). */
export function errosDosDescontos(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['Lista de descontos inválida.']
  if (raw.length > MAX_DESCONTOS) return [`No máximo ${MAX_DESCONTOS} descontos.`]
  const erros: string[] = []
  raw.forEach((x, i) => {
    const d = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const nome = String(d.nome ?? '').trim()
    const quem = nome || `Desconto ${i + 1}`
    const valor = Number(d.valor)
    if (!nome) erros.push(`${quem}: informe o nome.`)
    if (d.valor == null || !Number.isFinite(valor) || valor < 0.01 || valor > 1e7) erros.push(`${quem}: valor inválido.`)
    if (!mesValido(d.inicio)) erros.push(`${quem}: informe o mês do primeiro desconto.`)
    if (d.parcelas != null && !(Number.isInteger(d.parcelas) && Number(d.parcelas) >= 1 && Number(d.parcelas) <= MAX_PARCELAS)) erros.push(`${quem}: nº de parcelas deve ser de 1 a ${MAX_PARCELAS} (ou em branco).`)
  })
  return erros
}

/** Limpa a lista; itens inválidos são ignorados. */
export function normalizeDescontos(raw: unknown): DescontoFolha[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  return raw.slice(0, MAX_DESCONTOS).flatMap((x, i) => {
    if (errosDosDescontos([x]).length) return []
    const d = x as Record<string, unknown>
    let id = String(d.id ?? '').slice(0, 40) || `d${i}`
    while (ids.has(id)) id = `${id}_${i}`
    ids.add(id)
    return [{ id, nome: String(d.nome).trim().slice(0, 80), valor: Math.round(Number(d.valor) * 100) / 100, inicio: d.inicio as string, parcelas: d.parcelas == null ? null : Number(d.parcelas) }]
  })
}
