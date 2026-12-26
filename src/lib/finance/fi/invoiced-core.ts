// =============================================================================
// Venda faturada (NF do veículo autorizada) → ficha F&I finalizada. Regras puras.
//
// Qual ficha financiou a venda? Evidências:
//   • PAGA: o FANDI mostra a operação paga (PAGO/DIGITAL…) com o MESMO valor
//     financiado que está na Ficha de Venda;
//   • PESSOA: mesmo CPF/CNPJ, ou mesmo celular (a Ficha Única às vezes não
//     mostra o CPF); • CARRO: mesma placa.
// Ficha ainda solta só entra com PAGA + (PESSOA ou CARRO), e só se for uma única.
// =============================================================================

export interface FandiOpLite { id?: number | null; banco?: string | null; situacao?: string | null; financiado?: number | null; parcela?: number | null; prazo?: number | null }
export interface PagoFandi { banco: string | null; financiado: number | null; parcela: number | null; prazo: number | null; contrato: string | null }

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
const same = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) < 0.01

/** Situação do FANDI que diz que o banco pagou ("APROV. NÃO PAGO" não é paga). */
export const situacaoPaga = (s: string | null | undefined) => /\bPAGO\b|FATURAD/.test(norm(s)) && !/NAO (PAGO|FATURAD)/.test(norm(s))

/** Operação paga no retrato do monitor FANDI guardado em `terms.fandiMonitor`. */
export function pagoNoFandi(terms: unknown): PagoFandi | null {
  const m = (terms as { fandiMonitor?: { lider?: FandiOpLite | null; coligadas?: FandiOpLite[] | null; aprovacao?: { id?: number | null; contrato?: unknown } | null } } | null)?.fandiMonitor
  if (!m) return null
  const op = [m.lider, ...(Array.isArray(m.coligadas) ? m.coligadas : [])].find((o) => !!o && situacaoPaga(o.situacao))
  if (!op) return null
  const contrato = m.aprovacao && op.id != null && m.aprovacao.id === op.id && m.aprovacao.contrato ? String(m.aprovacao.contrato).slice(0, 60) : null
  return { banco: op.banco ?? null, financiado: op.financiado ?? null, parcela: op.parcela ?? null, prazo: op.prazo ?? null, contrato }
}

export interface SubLite { id: string; status: string; active: boolean; approvedAmount: number | null; pago: PagoFandi | null }

/** Análise que financiou a venda: a paga no FANDI com o mesmo valor → aprovada no mesmo valor → a única aprovada. */
export function analiseDaVenda(subs: SubLite[], valor: number): SubLite | null {
  const ok = subs.filter((s) => s.active && ['APROVADA', 'PRE_APROVADA', 'EXPIRADA'].includes(s.status))
  return ok.find((s) => same(s.pago?.financiado, valor))
    ?? ok.find((s) => same(s.approvedAmount, valor))
    ?? (ok.filter((s) => s.status === 'APROVADA').length === 1 ? ok.find((s) => s.status === 'APROVADA')! : null)
}

export interface FichaCand {
  id: string
  status: string
  linked: boolean
  doc: string | null
  phone: string | null
  plate: string | null
  subs: SubLite[]
}
export interface VendaFaturada { valor: number; doc: string | null; phones: string[]; plate: string | null }

const paga = (f: FichaCand, v: VendaFaturada) => f.subs.some((s) => s.active && same(s.pago?.financiado, v.valor))
const aprovadaNoValor = (f: FichaCand, v: VendaFaturada) => f.subs.some((s) => s.active && s.status === 'APROVADA' && same(s.approvedAmount, v.valor))

function mesmaVenda(f: FichaCand, v: VendaFaturada): boolean {
  if (f.doc && v.doc && f.doc !== v.doc) return false
  return (!!f.doc && f.doc === v.doc) || (!!f.phone && v.phones.includes(f.phone)) || (!!f.plate && f.plate === v.plate)
}

/** Ficha F&I que financiou a venda faturada (null = nenhuma com segurança). */
export function fichaDaVenda(cands: FichaCand[], v: VendaFaturada): FichaCand | null {
  const vivas = cands.filter((f) => !['CANCELADA', 'RECUSADA'].includes(f.status))
  const linked = vivas.filter((f) => f.linked)
  const one = (xs: FichaCand[]) => (xs.length === 1 ? xs[0] : null)
  return one(linked.filter((f) => paga(f, v)))
    ?? one(vivas.filter((f) => !f.linked && paga(f, v) && mesmaVenda(f, v)))
    ?? one(linked.filter((f) => aprovadaNoValor(f, v)))
    // Uma só ficha já ligada à venda (CPF + placa, ou escolha da equipe): é ela.
    ?? one(linked)
}
