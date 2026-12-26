// =============================================================================
// Fichas de Venda da Ficha Única (Unidas) — leitura PURA do texto da tela de
// detalhe (/ficha/minha-ficha-detalhamento/<código>). A extensão manda o
// innerText da página (número do cartão já mascarado) e as chaves liga/desliga
// de "Produtos Agregados"; aqui vira um retrato estruturado. Sem banco.
//
// A API da Unidas exige o token da sessão (não lido de propósito), por isso a
// leitura é pela tela, como nos leads.
// =============================================================================

export const UNIDAS_DEAL_SOURCE = 'UNIDAS'
export const dealExternalId = (codigo: string) => `UNIDAS:${codigo}`
export const dealNumberOf = (codigo: string) => `UNIDAS-${codigo}`

/** Etapas da barra, na ordem. */
export const ETAPAS_FICHA = [
  'Pend. Alçadas', 'Aguardando Documentação', 'Pendente BackOffice', 'Pendente F&I', 'Pend. Financeiro', 'Aprovada',
  'Pendente Emissão NF', 'Pendente Emissão CRV', 'Pendente Recebimento CRV', 'Pendente Transferência', 'CRV Entregue',
]

export interface ToggleIn { label: string; checked: boolean }
export interface FichaVendaIn { codigo: string; unidade?: string | null; texto: string; toggles?: ToggleIn[]; url?: string | null }

export interface ParcelaFicha {
  forma: string // texto da tela: "Pix", "Cartão Crédito - 2x", "Financiamento Interno"…
  tipo: 'PIX' | 'CARTAO_CREDITO' | 'CARTAO_DEBITO' | 'FINANCIAMENTO' | 'BOLETO' | 'TROCA' | 'DINHEIRO' | 'TRANSFERENCIA' | 'OUTRO'
  valor: number
  parcelas: number | null
  quitadoEm: string | null // ISO (dia)
  vencimento: string | null
  banco: string | null
  taxaRetorno: string | null // ex.: "R3" (tabela de retorno do financiamento)
  prestamista: number | null // Valor Seguro Prestamista
  autorizacao: string | null
  transacao: string | null
  antecipacao: boolean
  paraDespachante: boolean // parcela que paga o despachante (fora do valor do carro)
  troca: { placa: string | null; modelo: string | null; parceiro: string | null; cnpj: string | null } | null
}

export interface ProdutoFicha { nome: string; incluso: boolean; gratuito: boolean }
export interface NotaFicha { referencia: string; numero: string | null; serie: string | null; status: string | null }
export interface EtapaFicha { etapa: string; em: string } // em = "dd/mm/aaaa hh:mm"

export interface FichaVenda {
  codigo: string
  unidade: 'VAUT' | 'VAUF' | null
  unidadeTexto: string | null
  empresa: string | null
  situacao: string | null
  tipoVenda: string | null
  emissao: string | null // ISO (dia)
  vendedor: string | null
  aprovacao: string | null
  responsavelAprovacao: string | null
  liberacaoFinanceira: string | null
  preenchimentoDut: string | null
  liberacaoCrv: string | null
  veiculo: { placa: string | null; modelo: string | null; cor: string | null; ano: string | null; anoModelo: number | null; km: number | null }
  valor: number | null // valor da venda
  chamada: number | null // preço anunciado (chamada) na data da venda
  cupom: { codigo: string; valor: number | null } | null
  cliente: { nome: string | null; documento: string | null; rg: string | null; nascimento: string | null; sap: string | null; celular: string | null; telefones: string[]; email: string | null; endereco: string | null }
  produtos: ProdutoFicha[]
  despachanteValor: number | null
  parcelas: ParcelaFicha[]
  notas: NotaFicha[]
  etapas: EtapaFicha[]
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

export function brl(s: string | null | undefined): number | null {
  if (!s) return null
  const m = String(s).match(/-?\s*R?\$?\s*([\d.]+,\d{2})/)
  if (!m) return null
  const n = Number(m[1].replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** dd/mm/aaaa → aaaa-mm-dd. */
export function isoDia(s: string | null | undefined): string | null {
  const m = String(s ?? '').match(/(\d{2})\/(\d{2})\/(\d{2,4})/)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${y}-${m[2]}-${m[1]}`
}

const vazio = (v: string | null | undefined) => !v || v.trim() === '' || v.trim() === '-'

function linhas(texto: string): string[] {
  return texto.split(/\r?\n/).map((l) => l.replace(/ /g, ' ').trim())
}

/** Valor da 1ª linha não vazia depois do rótulo (rótulo = linha inteira, sem acento/caixa). */
function campo(ls: string[], rotulo: string | RegExp, de = 0, ate = ls.length): string | null {
  for (let i = de; i < ate; i++) {
    const ok = typeof rotulo === 'string' ? fold(ls[i]) === fold(rotulo) : rotulo.test(ls[i])
    if (!ok) continue
    for (let j = i + 1; j < Math.min(ate, i + 6); j++) if (ls[j] !== '') return vazio(ls[j]) ? null : ls[j]
    return null
  }
  return null
}

function indice(ls: string[], re: RegExp, de = 0): number {
  for (let i = de; i < ls.length; i++) if (re.test(ls[i])) return i
  return -1
}

export function tipoDaForma(forma: string): ParcelaFicha['tipo'] {
  const f = fold(forma)
  if (f.includes('troca')) return 'TROCA'
  if (f.includes('financiamento')) return 'FINANCIAMENTO'
  if (f.includes('credito')) return 'CARTAO_CREDITO'
  if (f.includes('debito')) return 'CARTAO_DEBITO'
  if (f.includes('pix')) return 'PIX'
  if (f.includes('boleto')) return 'BOLETO'
  if (f.includes('dinheiro')) return 'DINHEIRO'
  if (f.includes('ted') || f.includes('transfer')) return 'TRANSFERENCIA'
  return 'OUTRO'
}

const etapaNorm = (s: string) => fold(s).replace(/[^a-z0-9&]/g, '')
const ETAPAS_NORM = new Map(ETAPAS_FICHA.map((e) => [etapaNorm(e), e]))
// a tela escreve sem acento algumas etapas ("Aguardando Documentaçao", "Pendente Emissao CRV")
const etapaCanon = (s: string) => ETAPAS_NORM.get(etapaNorm(s)) ?? null

function parseParcelas(ls: string[], ini: number, fim: number): { parcelas: ParcelaFicha[]; despachante: number | null } {
  const parcelas: ParcelaFicha[] = []
  let despachante: number | null = null
  const marcos: number[] = []
  for (let i = ini; i < fim; i++) if (ls[i] === 'Parcela') marcos.push(i)
  // "Despachante" fora de parcela (depois da última): valor do serviço
  for (let i = ini; i < fim; i++) {
    if (ls[i] === 'Despachante') {
      const v = brl(campo(ls, 'Despachante', i, fim))
      if (v != null) { despachante = v; break }
    }
  }
  marcos.forEach((m, k) => {
    // Na tela o VALOR da parcela vem no fim do bloco (antes do próximo "Parcela").
    const fimBloco = k + 1 < marcos.length ? marcos[k + 1] : fim
    let forma = ''
    for (let j = m + 1; j < fimBloco; j++) if (ls[j]) { forma = ls[j]; break }
    const bloco = ls.slice(m + 1, fimBloco)
    const txt = bloco.join('\n')
    // O valor fica no fim do bloco. Se vier rotulado "Despachante", a parcela
    // paga o despachante (não o carro).
    let valor: number | null = null
    let paraDespachante = false
    for (let j = bloco.length - 1; j >= 0; j--) {
      const l = bloco[j]
      if (/^R\$\s*[\d.]+,\d{2}$/.test(l)) {
        const anterior = bloco.slice(0, j).filter(Boolean).pop() ?? ''
        // rótulo sozinho na linha de cima → o valor é do prestamista, não da parcela.
        // "Valor Seguro Prestamista: Não possui seguro Prestamista" NÃO é rótulo sozinho.
        if (/Prestamista:\s*$/i.test(anterior)) continue
        paraDespachante = anterior === 'Despachante'
        valor = brl(l); break
      }
    }
    const tipo = tipoDaForma(forma)
    const nParc = forma.match(/(\d+)\s*x/i)
    const g = (re: RegExp) => txt.match(re)?.[1]?.trim() || null
    parcelas.push({
      forma, tipo, valor: valor ?? 0,
      parcelas: nParc ? Number(nParc[1]) : null,
      quitadoEm: isoDia(g(/Pagamento Quitado em\s+(\d{2}\/\d{2}\/\d{4})/)),
      vencimento: isoDia(campo(bloco, 'DATA DE VENCIMENTO')),
      banco: g(/Banco:\s*([^\n]+)/),
      taxaRetorno: g(/Taxa de Retorno:\s*([^\n]+)/),
      prestamista: brl(g(/Valor Seguro Prestamista:\s*([^\n]+)/)),
      autorizacao: campo(bloco, 'CÓDIGO DE AUTORIZAÇÃO'),
      transacao: campo(bloco, 'CÓDIGO DA TRANSAÇÃO'),
      antecipacao: /\(Antecipa[çc][ãa]o\)/i.test(txt),
      paraDespachante,
      troca: tipo === 'TROCA'
        ? { placa: campo(bloco, 'PLACA'), modelo: campo(bloco, 'MODELO'), parceiro: campo(bloco, 'NOME PARCEIRO'), cnpj: campo(bloco, 'CNPJ') }
        : null,
    })
  })
  return { parcelas, despachante }
}

function parseNotas(ls: string[], ini: number): NotaFicha[] {
  const out: NotaFicha[] = []
  for (let i = ini; i < ls.length; i++) {
    if (!/^NF\b/.test(ls[i])) continue
    // a referência vem logo depois ("Placa: XXX" ou "Despachante")
    let ref = ''
    for (let j = i + 1; j < Math.min(ls.length, i + 4); j++) if (ls[j] && ls[j] !== 'arrow_downward') { ref = ls[j]; break }
    let fim = ls.length
    for (let j = i + 1; j < ls.length; j++) if (/^NF\b/.test(ls[j])) { fim = j; break }
    const numero = campo(ls, 'Número', i, fim)
    out.push({
      referencia: /^Placa:/i.test(ref) ? 'VEICULO' : fold(ref).includes('despachante') ? 'DESPACHANTE' : ref || 'OUTRA',
      numero: numero ?? (ls[i].replace(/^NF\s*/, '').trim() || null),
      serie: campo(ls, 'Série', i, fim),
      status: campo(ls, 'Status', i, fim),
    })
    if (out[out.length - 1].numero === '-') out[out.length - 1].numero = null
  }
  return out
}

function parseEtapas(ls: string[]): EtapaFicha[] {
  const out: EtapaFicha[] = []
  for (let i = 0; i < ls.length - 1; i++) {
    const e = etapaCanon(ls[i])
    if (!e) continue
    const d = ls[i + 1].match(/^(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2})$/)
    if (d) out.push({ etapa: e, em: d[1] })
  }
  return out
}

/**
 * Onde começa o bloco do cliente. O título já mudou uma vez ("Cliente Pagador" →
 * "Comprador", dez/2026) e a ficha passou a vir sem nome e CPF; se mudar de novo,
 * acha pelo "edit" (lápis) logo acima do CPF/CNPJ.
 */
function inicioCliente(ls: string[]): number {
  const titulo = indice(ls, /^(Cliente Pagador|Comprador)$/i)
  if (titulo >= 0) return titulo
  const cpf = indice(ls, /^CPF\/CNPJ$/i)
  for (let j = cpf - 1; j >= Math.max(0, cpf - 10); j--) if (ls[j] === 'edit') return j
  return -1
}

export function parseFichaVenda(input: FichaVendaIn): FichaVenda {
  const ls = linhas(input.texto)
  const iCliente = inicioCliente(ls)
  const iProdutos = indice(ls, /^Produtos Agregados$/)
  const iPagamento = indice(ls, /^Pagamento$/, Math.max(0, iProdutos))
  const iNota = indice(ls, /^Nota Fiscal$/, Math.max(0, iPagamento))
  const cab = (r: string) => campo(ls, r, 0, iCliente > 0 ? iCliente : ls.length)

  const situacao = cab('SITUAÇÃO ATUAL') ?? ls.find((l) => /^Situação atual:/i.test(l))?.replace(/^Situação atual:\s*/i, '') ?? null
  const placa = ls.find((l) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(l)) ?? null
  const iPlaca = placa ? ls.indexOf(placa) : -1
  const unidadeTexto = iPlaca >= 0 ? ls.slice(iPlaca + 1).find(Boolean) ?? null : null
  const unidade = /VAUF/i.test(unidadeTexto ?? input.unidade ?? '') ? 'VAUF' : /VAUT/i.test(unidadeTexto ?? input.unidade ?? '') ? 'VAUT' : null
  const empresa = unidadeTexto && iPlaca >= 0 ? ls.slice(ls.indexOf(unidadeTexto, iPlaca) + 1).find(Boolean) ?? null : null
  const ano = cab('ANO')
  const anoM = ano?.match(/(\d{2,4})\s*\/\s*(\d{2,4})/)
  const anoModelo = anoM ? Number(anoM[2].length === 2 ? `20${anoM[2]}` : anoM[2]) : ano && /^\d{4}$/.test(ano) ? Number(ano) : null
  const iCupom = indice(ls, /^CUPOM DE DESCONTO:/i)
  const cupom = iCupom >= 0 && !vazio(ls[iCupom].replace(/^CUPOM DE DESCONTO:\s*/i, ''))
    ? { codigo: ls[iCupom].replace(/^CUPOM DE DESCONTO:\s*/i, '').trim(), valor: brl(ls.slice(iCupom + 1, iCupom + 4).find((l) => /R\$/.test(l))) }
    : null

  // Cliente
  const fimCli = iProdutos > 0 ? iProdutos : ls.length
  let nome: string | null = null
  if (iCliente >= 0) {
    for (let j = iCliente + 1; j < Math.min(fimCli, iCliente + 5); j++) {
      if (ls[j] && !['edit', 'done'].includes(ls[j])) { nome = ls[j]; break }
    }
  }
  const telefones: string[] = []
  for (let j = Math.max(0, iCliente); j < fimCli; j++) if (/^\(\d{2}\)\s*\d{4,5}-\d{4}$/.test(ls[j]) && !telefones.includes(ls[j])) telefones.push(ls[j])
  const cc = (r: string) => (iCliente >= 0 ? campo(ls, r, iCliente, fimCli) : null)

  // Produtos agregados: pares "X incluso?" / "Gratuito?" na ordem da tela
  const produtos: ProdutoFicha[] = []
  const tg = input.toggles ?? []
  for (let k = 0; k < tg.length; k++) {
    const l = tg[k].label.replace(/\s*incluso\?\s*$/i, '').replace(/\?\s*$/, '').trim()
    if (/^gratuito/i.test(l)) continue
    const prox = tg[k + 1]
    produtos.push({ nome: l, incluso: !!tg[k].checked, gratuito: !!(prox && /^gratuito/i.test(prox.label) && prox.checked) })
  }

  const { parcelas, despachante } = iPagamento >= 0 ? parseParcelas(ls, iPagamento, iNota > 0 ? iNota : ls.length) : { parcelas: [], despachante: null }

  return {
    codigo: String(input.codigo).trim(),
    unidade,
    unidadeTexto,
    empresa,
    situacao,
    tipoVenda: cab('TIPO DE VENDA'),
    emissao: isoDia(cab('EMISSÃO')),
    vendedor: cab('VENDEDOR'),
    aprovacao: cab('APROVAÇÃO'),
    responsavelAprovacao: cab('RESPONSÁVEL PELA ÚLTIMA APROVAÇÃO'),
    liberacaoFinanceira: isoDia(cab('DATA LIBERAÇÃO FINANCEIRA')),
    preenchimentoDut: isoDia(cab('DATA DE PREECHIMENTO DO DUT') ?? cab('DATA DE PREENCHIMENTO DO DUT')),
    liberacaoCrv: isoDia(cab('DATA LIBERAÇÃO CRV')),
    veiculo: {
      placa,
      modelo: campo(ls, 'Detalhes do Veículo'),
      cor: cab('COR'),
      ano,
      anoModelo: anoModelo && anoModelo > 1950 && anoModelo < 2100 ? anoModelo : null,
      km: (() => { const k = cab('KM'); const n = k ? Number(k.replace(/\D/g, '')) : NaN; return Number.isFinite(n) && k ? n : null })(),
    },
    valor: brl(cab('VALOR')),
    chamada: brl(cab('CHAMADA')),
    cupom,
    cliente: {
      nome,
      documento: cc('CPF/CNPJ')?.replace(/\D/g, '') || null,
      rg: cc('IDENTIDADE'),
      nascimento: isoDia(cc('Data de Nascimento')),
      sap: cc('Cód. SAP'),
      celular: cc('PRINCIPAL'),
      telefones,
      email: cc('E-MAIL'),
      endereco: cc('ENDEREÇO'),
    },
    produtos,
    despachanteValor: despachante,
    parcelas,
    notas: iNota >= 0 ? parseNotas(ls, iNota) : [],
    etapas: parseEtapas(ls),
  }
}

// ─── Situação da Unidas → status da negociação ────────────────────────────────

export type DealStatusUnidas = 'AGUARDANDO_APROVACAO' | 'AGUARDANDO_DOCUMENTACAO' | 'AGUARDANDO_FINANCEIRO' | 'APROVADA' | 'FINALIZADA' | 'CANCELADA' | 'DESAPROVADA'

export function statusDaSituacao(situacao: string | null | undefined): DealStatusUnidas {
  const s = fold(situacao ?? '')
  if (s.includes('cancel')) return 'CANCELADA'
  if (s.includes('reprov') || s.includes('recus')) return 'DESAPROVADA'
  if (s.includes('crv entregue')) return 'FINALIZADA'
  if (s === 'aprovada' || s.includes('emissao nf') || s.includes('emissao crv') || s.includes('recebimento crv') || s.includes('transferencia')) return 'APROVADA'
  if (s.includes('financeiro')) return 'AGUARDANDO_FINANCEIRO'
  if (s.includes('documenta') || s.includes('liberacao doc')) return 'AGUARDANDO_DOCUMENTACAO'
  return 'AGUARDANDO_APROVACAO'
}

// ─── Faturamento (NF do veículo) ──────────────────────────────────────────────
// Ficha FATURADA = a NF do veículo tem número e status 100 (autorizada na SEFAZ).
// Data do faturamento = quando a ficha saiu de "Pendente Emissão NF" (início da
// etapa seguinte). Sem essa marca: liberação financeira → emissão da ficha.
const quandoEtapa = (s: string): Date | null => {
  const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/)
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00`) : null
}

export interface FaturamentoFicha { faturada: boolean; nf: string | null; em: Date | null }

export function faturamentoDaFicha(f: Pick<FichaVenda, 'notas' | 'etapas' | 'liberacaoFinanceira' | 'emissao'> | null | undefined): FaturamentoFicha {
  if (!f) return { faturada: false, nf: null, em: null }
  const nf = (f.notas ?? []).find((n) => fold(n.referencia ?? '') === 'veiculo')
  const autorizada = !!nf?.numero && /^100$|autoriz/i.test(String(nf?.status ?? '').trim())
  if (!autorizada) return { faturada: false, nf: nf?.numero ?? null, em: null }
  const etapas = f.etapas ?? []
  const i = etapas.findIndex((e) => /emissao nf/.test(fold(e.etapa)))
  const depois = i >= 0 ? etapas[i + 1] : undefined
  const dia = (iso: string | null | undefined) => (iso ? new Date(`${iso}T12:00:00-03:00`) : null)
  const em = (depois ? quandoEtapa(depois.em) : null) ?? dia(f.liberacaoFinanceira) ?? dia(f.emissao)
  return { faturada: true, nf: nf!.numero, em }
}

/**
 * Quando a venda conta: faturamento (mesmo mês da comissão) → etapa "Aprovada" →
 * liberação financeira → emissão. A "data de liberação financeira" da tela vem
 * com um dia a mais quando a aprovação é à noite, e jogava a venda para o mês seguinte.
 */
export function dataDaVenda(f: Pick<FichaVenda, 'notas' | 'etapas' | 'liberacaoFinanceira' | 'emissao'>): Date | null {
  const aprovada = (f.etapas ?? []).find((e) => fold(e.etapa) === 'aprovada')
  const dia = (iso: string | null | undefined) => (iso ? new Date(`${iso}T12:00:00-03:00`) : null)
  return faturamentoDaFicha(f).em ?? (aprovada ? quandoEtapa(aprovada.em) : null) ?? dia(f.liberacaoFinanceira) ?? dia(f.emissao)
}

/**
 * Status da negociação no AutoDrive: ficha FATURADA está finalizada, mesmo com o
 * CRV ainda em andamento na Unidas (a extensão continua lendo até o CRV: situacaoFinal).
 */
export function statusDaFicha(f: Pick<FichaVenda, 'situacao' | 'notas' | 'etapas' | 'liberacaoFinanceira' | 'emissao'>): DealStatusUnidas {
  const s = statusDaSituacao(f.situacao)
  return s !== 'CANCELADA' && s !== 'DESAPROVADA' && faturamentoDaFicha(f).faturada ? 'FINALIZADA' : s
}

/** Situações em que a ficha não muda mais (a extensão não precisa reler todo dia). */
export function situacaoFinal(situacao: string | null | undefined): boolean {
  return ['CANCELADA', 'DESAPROVADA', 'FINALIZADA'].includes(statusDaSituacao(situacao))
}

// ─── Montagem dos dados da negociação (puro) ──────────────────────────────────

export interface ServicoDeal { name: string; value: number; kind: string; notes: string | null }
export interface PagamentoDeal {
  type: string; status: string; value: number; bank: string | null; installments: number | null; authorizationCode: string | null
  paidAt: string | null; dueDate: string | null; notes: string | null; addOns: Record<string, unknown> | null; externalId: string
}

const PAG_TYPE: Record<ParcelaFicha['tipo'], string> = {
  PIX: 'PIX', CARTAO_CREDITO: 'CARTAO_CREDITO', CARTAO_DEBITO: 'CARTAO_DEBITO', FINANCIAMENTO: 'FINANCIAMENTO',
  BOLETO: 'BOLETO', TROCA: 'TROCA', DINHEIRO: 'DINHEIRO', TRANSFERENCIA: 'TRANSFERENCIA', OUTRO: 'OUTRO',
}

const brlTxt = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Serviços colocados na negociação (base das comissões por produto). */
export function servicosDaFicha(f: FichaVenda): ServicoDeal[] {
  const out: ServicoDeal[] = []
  for (const p of f.produtos) {
    if (!p.incluso) continue
    const n = fold(p.nome)
    const tag = p.gratuito ? 'Gratuito (cortesia).' : 'Pago pelo cliente.'
    if (n.includes('despachante')) {
      out.push({ name: 'Despachante', value: p.gratuito ? 0 : f.despachanteValor ?? 0, kind: 'DOCUMENTACAO', notes: `${tag}${f.despachanteValor != null ? ` Valor na Ficha Única: ${brlTxt(f.despachanteValor)}.` : ''}` })
    } else if (n.includes('garantia')) {
      out.push({ name: 'Garantia: Garantia Estendida Unidas', value: 0, kind: 'GARANTIA', notes: `${tag} A Ficha Única não mostra o valor da garantia.${f.cupom ? ` Cupom ${f.cupom.codigo}${f.cupom.valor != null ? ` (${brlTxt(f.cupom.valor)})` : ''}.` : ''}` })
    } else if (n.includes('seguro')) {
      out.push({ name: 'Cotação Seguro Auto', value: 0, kind: 'SEGURO', notes: `${tag} Só a cotação; a Ficha Única não mostra apólice nem valor.` })
    } else {
      out.push({ name: p.nome, value: 0, kind: 'OUTRO', notes: tag })
    }
  }
  for (const p of f.parcelas) {
    if (p.prestamista && p.prestamista > 0) {
      out.push({ name: 'Seguro Prestamista', value: p.prestamista, kind: 'SEGURO', notes: `No financiamento${p.banco ? ` (${p.banco})` : ''}.` })
    }
  }
  return out
}

/** Formas de pagamento (sem a troca, que vira veículo da negociação). */
export function pagamentosDaFicha(f: FichaVenda): PagamentoDeal[] {
  const cancelada = statusDaSituacao(f.situacao) === 'CANCELADA'
  return f.parcelas
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.tipo !== 'TROCA')
    .map(({ p, i }) => {
      const notas = [
        p.forma,
        p.paraDespachante ? 'Pagamento do despachante' : '',
        p.taxaRetorno ? `Taxa de retorno ${p.taxaRetorno}` : '',
        p.prestamista ? `Seguro prestamista ${brlTxt(p.prestamista)}` : '',
        p.antecipacao ? 'Antecipação' : '',
        p.transacao ? `Transação ${p.transacao}` : '',
      ].filter(Boolean).join(' · ')
      return {
        type: PAG_TYPE[p.tipo],
        status: cancelada ? 'CANCELADO' : p.quitadoEm ? 'CONFIRMADO' : 'PENDENTE',
        value: p.valor,
        bank: p.banco,
        installments: p.parcelas,
        authorizationCode: p.autorizacao,
        paidAt: p.quitadoEm,
        dueDate: p.vencimento,
        notes: notas || null,
        addOns: p.taxaRetorno || p.prestamista ? { taxaRetorno: p.taxaRetorno, seguroPrestamista: p.prestamista } : null,
        externalId: `${dealExternalId(f.codigo)}:p${i + 1}`,
      }
    })
}

export function resumoValores(f: FichaVenda) {
  const trocas = f.parcelas.filter((p) => p.tipo === 'TROCA')
  const pags = f.parcelas.filter((p) => p.tipo !== 'TROCA' && !p.paraDespachante)
  const fin = f.parcelas.filter((p) => p.tipo === 'FINANCIAMENTO')
  const tipos = [...new Set(pags.map((p) => p.tipo))]
  const tradeValue = trocas.reduce((s, p) => s + p.valor, 0)
  const totalPayments = pags.reduce((s, p) => s + p.valor, 0)
  const sale = f.valor ?? tradeValue + totalPayments
  return {
    saleAmount: sale,
    vehicleValue: sale,
    tradeValue: tradeValue || null,
    totalPayments,
    balance: Math.round((sale - tradeValue - totalPayments) * 100) / 100,
    financedAmount: fin.reduce((s, p) => s + p.valor, 0) || null,
    paymentBank: fin.find((p) => p.banco)?.banco ?? null,
    paymentType: tipos.length > 1 || (tipos.length === 1 && trocas.length) ? 'MISTO' : tipos[0] === 'FINANCIAMENTO' ? 'FINANCIAMENTO' : tipos[0] === 'PIX' ? 'PIX' : tipos[0]?.startsWith('CARTAO') ? 'CARTAO' : tipos[0] ?? null,
    discountAmount: f.chamada != null && f.valor != null && f.chamada > f.valor ? Math.round((f.chamada - f.valor) * 100) / 100 : null,
    documentationFee: f.produtos.some((p) => /despachante/i.test(p.nome) && p.incluso) ? f.despachanteValor : null,
    documentationPaidBy: (() => { const d = f.produtos.find((p) => /despachante/i.test(p.nome) && p.incluso); return d ? (d.gratuito ? 'LOJA' : 'CLIENTE') : null })(),
    warrantyPaidBy: (() => { const d = f.produtos.find((p) => /garantia/i.test(p.nome) && p.incluso); return d ? (d.gratuito ? 'LOJA' : 'CLIENTE') : null })(),
  }
}

/** Texto curto para as observações da negociação. */
export function notasDaFicha(f: FichaVenda): string {
  const l = [
    `Ficha de Venda ${f.codigo} da Ficha Única (Unidas ${f.unidade ?? ''}${f.empresa ? ` · ${f.empresa}` : ''}).`,
    f.situacao ? `Situação na Unidas: ${f.situacao}.` : '',
    (() => { const fat = faturamentoDaFicha(f); return fat.faturada ? `Faturada: NF do veículo nº ${fat.nf}${fat.em ? ` em ${fat.em.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ''}.` : 'Aguardando faturamento (NF do veículo ainda não autorizada) — comissão só depois de faturada.' })(),
    f.chamada != null ? `Chamada (anúncio) na data da venda: ${brlTxt(f.chamada)}.` : '',
    f.cupom ? `Cupom de desconto ${f.cupom.codigo}${f.cupom.valor != null ? ` de ${brlTxt(f.cupom.valor)}` : ''}.` : '',
    ...f.parcelas.filter((p) => p.tipo === 'TROCA' && p.troca?.parceiro).map((p) => `Troca ${p.troca?.placa ?? ''} vendida ao parceiro ${p.troca?.parceiro}${p.troca?.cnpj ? ` (${p.troca.cnpj})` : ''}.`),
    ...f.notas.filter((n) => n.numero).map((n) => `NF ${n.referencia === 'VEICULO' ? 'do veículo' : n.referencia === 'DESPACHANTE' ? 'do despachante' : n.referencia} nº ${n.numero}${n.serie ? ` série ${n.serie}` : ''}${n.status ? ` (${n.status})` : ''}.`),
  ]
  return l.filter(Boolean).join('\n')
}

/** Assinatura do conteúdo: igual = nada mudou, a gravação é pulada. */
export function assinatura(f: FichaVenda): string {
  const s = JSON.stringify(f)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return `v1:${(h >>> 0).toString(36)}:${s.length}`
}

export const soDigitos = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')
/** Celular comparável: últimos 11 (ou 10) dígitos, sem o 55. */
export function telChave(s: string | null | undefined): string | null {
  let d = soDigitos(s)
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  return d.length >= 10 ? d.slice(-11) : null
}
export const nomeChave = (s: string | null | undefined) => fold(String(s ?? '')).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * A ficha é deste vendedor? Compara o VENDEDOR da ficha com o nome do vendedor no
 * AutoDrive: iguais, ou mesmo 1º nome e todos os nomes do mais curto contidos no
 * mais longo ("Dagoberto Ramos" × "Dagoberto Ramos De Francisco").
 */
export function mesmoVendedor(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = nomeChave(a), y = nomeChave(b)
  if (!x || !y) return false
  if (x === y) return true
  const [curto, longo] = x.split(' ').length <= y.split(' ').length ? [x.split(' '), y.split(' ')] : [y.split(' '), x.split(' ')]
  return curto.length >= 2 && curto[0] === longo[0] && curto.every((w) => longo.includes(w))
}
