// commission/extrato-filtro.ts — recorte do extrato por mês (puro, testável).
// Com mês escolhido, os totais e o saldo contam só os lançamentos daquele mês
// (saldo começa em zero); sem mês, é o extrato inteiro.

export type TipoExtrato = 'COMISSAO' | 'AGREGADOS' | 'ESTORNO' | 'PAGAMENTO'
interface LancBase { em: string; tipo: TipoExtrato; valor: number; saldo: number }
export interface TotaisExtrato { comissoes: number; agregados: number; estornos: number; pagamentos: number; saldo: number }

const r2 = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100

/** Mês do lançamento no horário de Brasília ('AAAA-MM'). */
export const mesDoLancamento = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 7)

/** `lancamentos` do mais novo para o mais antigo (ordem da tela), que é mantida. */
export function extratoDoMes<T extends LancBase>(lancamentos: T[], mes: string): { lancamentos: T[]; totais: TotaisExtrato } {
  const doMes = mes ? lancamentos.filter((l) => mesDoLancamento(l.em) === mes) : lancamentos
  const totais: TotaisExtrato = { comissoes: 0, agregados: 0, estornos: 0, pagamentos: 0, saldo: 0 }
  const campo = { COMISSAO: 'comissoes', AGREGADOS: 'agregados', ESTORNO: 'estornos', PAGAMENTO: 'pagamentos' } as const
  const out: T[] = new Array(doMes.length)
  for (let i = doMes.length - 1; i >= 0; i--) {
    const l = doMes[i]
    totais[campo[l.tipo]] = r2(totais[campo[l.tipo]] + l.valor)
    totais.saldo = r2(totais.saldo + l.valor)
    out[i] = { ...l, saldo: totais.saldo }
  }
  return { lancamentos: out, totais }
}
