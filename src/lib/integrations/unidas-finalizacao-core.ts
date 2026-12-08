// =============================================================================
// Finalização de lead na Ficha Única (Unidas) — motivos e resumos.
//
// Na Ficha Única, finalizar é: Realizar Agendamento → Resultado da Negociação
// → "Motivos" → Enviar para fila de Resgate → texto obrigatório → CONFIRMAR.
// Motivos que a Ficha Única mostra ao vendedor (lidos em 06/12 e conferidos no
// código da página em 08/12/2026): os 8 de Resgate + os 2 de RAC/FLEET.
//
// O vendedor não escolhe o motivo da Unidas direto: escolhe o que aconteceu
// de verdade ("Já comprou outro carro", "Financiamento não aprovado"...). Cada
// situação aponta o motivo certo da Unidas e um resumo escrito como gente —
// primeira pessoa, com o carro e as tentativas, sem citar sistema nenhum.
// =============================================================================

export const MOTIVOS_FICHA_UNICA = [
  'Vou fazer contato futuro', 'Cliente parou de responder', 'Sem sucesso no contato após 3 dias', 'Estoque não atende',
  'Condição de pagamento não atende', 'Telefone não existe', 'Anúncio Falso', 'Inatividade do vendedor',
  'Insucesso RAC - Venda FLEET', 'Insucesso FLEET - Venda RAC',
] as const
export type MotivoFichaUnica = (typeof MOTIVOS_FICHA_UNICA)[number]

export interface SituacaoFinalizacao {
  id: string
  /** O que o vendedor vê na lista. */
  label: string
  /** Motivo que vai no menu "Motivos" da Ficha Única. */
  motivo: MotivoFichaUnica
  /** Resumo; {veiculo} = "o Onix 1.0" / "o carro", {tentativas} = "5 tentativas". */
  texto: string
}

export const SITUACOES_FINALIZACAO: SituacaoFinalizacao[] = [
  // ── Ainda pode comprar ──
  { id: 'comprar-depois', label: 'Vai comprar mais para frente', motivo: 'Vou fazer contato futuro',
    texto: 'Conversei com o cliente sobre {veiculo} e ele contou que pretende comprar mais para frente, ainda não é o momento. Combinamos que eu retomo o contato no futuro.' },
  { id: 'so-pesquisando', label: 'Só pesquisando preço, sem pressa', motivo: 'Vou fazer contato futuro',
    texto: 'Falei com o cliente e ele está só pesquisando preços por enquanto, sem previsão de compra. Passei as informações {doVeiculo} e fiquei de retomar o contato mais para frente.' },
  { id: 'vender-o-dele-antes', label: 'Precisa vender o carro dele antes', motivo: 'Vou fazer contato futuro',
    texto: 'O cliente gostou {doVeiculo}, mas primeiro precisa vender o carro atual. Ofereci a avaliação na troca e ele preferiu vender por conta própria. Retomo quando ele tiver vendido.' },
  { id: 'desistiu', label: 'Desistiu de comprar carro agora', motivo: 'Vou fazer contato futuro',
    texto: 'O cliente me contou que desistiu da compra por enquanto. Deixei meu contato e as condições {doVeiculo} com ele, para retomarmos se mudar de ideia.' },
  { id: 'comprou-outro', label: 'Já comprou em outra loja', motivo: 'Vou fazer contato futuro',
    texto: 'O cliente me contou que já fechou a compra em outra loja. Agradeci a atenção e deixei a porta aberta para a próxima troca.' },
  { id: 'comprou-unidas', label: 'Já comprou na Unidas (outro atendimento)', motivo: 'Vou fazer contato futuro',
    texto: 'O cliente contou que já comprou o carro dele aqui na Unidas, com outro atendimento. Dei os parabéns pela compra e fico à disposição para a próxima troca.' },
  { id: 'pediu-parar', label: 'Pediu para não receber mais contato', motivo: 'Cliente parou de responder',
    texto: 'O cliente pediu para não receber mais mensagens nem ligações sobre {veiculo}. Respeitei o pedido e encerro o atendimento por aqui.' },
  // ── Não conseguimos falar ──
  { id: 'parou-de-responder', label: 'Conversou e parou de responder', motivo: 'Cliente parou de responder',
    texto: 'Cheguei a conversar com o cliente sobre {veiculo}, mas ele parou de responder. Fiz {tentativas} por ligação e WhatsApp depois disso, sem retorno.' },
  { id: 'nunca-respondeu', label: 'Nunca respondeu (cadência completa)', motivo: 'Sem sucesso no contato após 3 dias',
    texto: 'Tentei falar com o cliente sobre {veiculo} por vários dias, com {tentativas} entre ligação e WhatsApp, e não tive nenhum retorno.' },
  { id: 'telefone-errado', label: 'Telefone não existe ou é de outra pessoa', motivo: 'Telefone não existe',
    texto: 'O telefone do cadastro não existe ou é de outra pessoa. Não consegui falar com o cliente nem por ligação nem por WhatsApp.' },
  { id: 'lead-falso', label: 'Não fez cadastro / lead falso ou teste', motivo: 'Anúncio Falso',
    texto: 'A pessoa que atendeu disse que não fez cadastro nem procurou carro na Unidas. Lead sem interesse real de compra.' },
  // ── Estoque ──
  { id: 'outro-modelo', label: 'Quer outro modelo, ano ou km que não temos', motivo: 'Estoque não atende',
    texto: 'O cliente procura um carro diferente do que temos hoje (modelo, ano ou quilometragem). Ofereci opções parecidas com {veiculo}, mas nenhuma atendeu o que ele quer.' },
  { id: 'carro-vendido', label: 'O carro dele foi vendido e similares não serviram', motivo: 'Estoque não atende',
    texto: 'O carro que o cliente queria já foi vendido. Apresentei similares na mesma faixa de preço, mas ele só tinha interesse naquele carro.' },
  { id: 'longe-da-loja', label: 'Carro em outra cidade / loja longe', motivo: 'Estoque não atende',
    texto: 'O cliente achou a loja longe e não temos {veiculo} disponível numa unidade mais perto dele. Sem como atender agora.' },
  // ── Dinheiro ──
  { id: 'preco-alto', label: 'Achou o preço alto', motivo: 'Condição de pagamento não atende',
    texto: 'O cliente gostou {doVeiculo}, mas achou o valor acima do que pode pagar. Apresentei as condições possíveis e não chegamos num acordo.' },
  { id: 'entrada-parcela', label: 'Entrada ou parcela não couberam', motivo: 'Condição de pagamento não atende',
    texto: 'Fiz a simulação {doVeiculo} com o cliente, mas a entrada e a parcela não couberam no orçamento dele neste momento.' },
  { id: 'financiamento-negado', label: 'Financiamento não aprovado', motivo: 'Condição de pagamento não atende',
    texto: 'Enviei a ficha de financiamento {doVeiculo} e o crédito não foi aprovado. Sem outra forma de pagamento, o cliente não conseguiu seguir.' },
  { id: 'avaliacao-troca', label: 'Não gostou da avaliação da troca', motivo: 'Condição de pagamento não atende',
    texto: 'Avaliamos o carro do cliente para a troca, mas o valor ficou abaixo do que ele esperava e a negociação {doVeiculo} não avançou.' },
  // ── Outros ──
  { id: 'frota-empresa', label: 'Compra para empresa / frota', motivo: 'Insucesso RAC - Venda FLEET',
    texto: 'O cliente quer comprar para empresa/frota. O atendimento precisa seguir pelo time de venda FLEET.' },
  { id: 'varejo-no-fleet', label: 'Lead de frota, mas cliente é pessoa física', motivo: 'Insucesso FLEET - Venda RAC',
    texto: 'O lead chegou como frota, mas o cliente é pessoa física e quer um carro para uso próprio. O atendimento deve seguir pela venda de varejo (RAC).' },
  { id: 'sem-atendimento', label: 'Não consegui atender a tempo', motivo: 'Inatividade do vendedor',
    texto: 'Não consegui dar sequência a este atendimento a tempo. Encerro para que o lead possa ser atendido por outro consultor.' },
]

export function situacaoPorId(id: string | null | undefined): SituacaoFinalizacao | null {
  return SITUACOES_FINALIZACAO.find((s) => s.id === id) ?? null
}

/** Situação padrão de cada motivo (quando só se sabe o motivo da Unidas). */
const PADRAO_DO_MOTIVO: Record<MotivoFichaUnica, string> = {
  'Vou fazer contato futuro': 'comprar-depois',
  'Cliente parou de responder': 'parou-de-responder',
  'Sem sucesso no contato após 3 dias': 'nunca-respondeu',
  'Estoque não atende': 'outro-modelo',
  'Condição de pagamento não atende': 'entrada-parcela',
  'Telefone não existe': 'telefone-errado',
  'Anúncio Falso': 'lead-falso',
  'Inatividade do vendedor': 'sem-atendimento',
  'Insucesso RAC - Venda FLEET': 'frota-empresa',
  'Insucesso FLEET - Venda RAC': 'varejo-no-fleet',
}
export function situacaoDoMotivo(motivo: string): SituacaoFinalizacao {
  return situacaoPorId(PADRAO_DO_MOTIVO[motivo as MotivoFichaUnica]) ?? situacaoPorId('parou-de-responder')!
}

/**
 * Resumo final, em primeira pessoa. `veiculo` é o carro de interesse (ou null),
 * `tentativas` quantas tentativas sem retorno, `obs` o que o vendedor anotou.
 */
export function resumoFinalizacao(s: Pick<SituacaoFinalizacao, 'texto'>, v: { veiculo?: string | null; tentativas?: number | null; obs?: string | null }): string {
  const carro = String(v.veiculo ?? '').replace(/\s+/g, ' ').trim()
  const n = Math.max(1, Math.round(Number(v.tentativas) || 0))
  let t = s.texto
    .replace(/\{veiculo\}/g, carro ? `o ${carro}` : 'o carro que ele procurou')
    .replace(/\{doVeiculo\}/g, carro ? `do ${carro}` : 'do carro')
    .replace(/\{tentativas\}/g, n === 1 ? '1 tentativa' : `${n} tentativas`)
  const obs = String(v.obs ?? '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')
  if (obs) t += ` ${obs.charAt(0).toUpperCase()}${obs.slice(1)}.`
  return t.slice(0, 480)
}
