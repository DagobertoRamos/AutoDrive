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
  /** Grupo na lista do painel. */
  grupo: string
  /** O que o vendedor vê na lista. */
  label: string
  /** Motivo que vai no menu "Motivos" da Ficha Única. */
  motivo: MotivoFichaUnica
  /** Resumo; {veiculo} = "o Onix 1.0" / "o carro", {doVeiculo} = "do Onix 1.0", {tentativas} = "5 tentativas". */
  texto: string
}

// Motivos de perda no padrão dos CRMs de concessionária (crédito, preço,
// estoque, comprou em outro lugar, sem contato, "não é a hora"), detalhados
// para seminovos. Cada um aponta o motivo mais próximo da Ficha Única.
const PAG: MotivoFichaUnica = 'Condição de pagamento não atende'
const FUT: MotivoFichaUnica = 'Vou fazer contato futuro'
const EST: MotivoFichaUnica = 'Estoque não atende'

export const SITUACOES_FINALIZACAO: SituacaoFinalizacao[] = [
  // ── Crédito e financiamento ──
  { grupo: 'Crédito e financiamento', id: 'financiamento-negado', label: 'Ficha recusada pelo banco', motivo: PAG,
    texto: 'Enviei a ficha de financiamento {doVeiculo} e o banco recusou o crédito. Sem outra forma de pagamento, o cliente não conseguiu seguir.' },
  { grupo: 'Crédito e financiamento', id: 'restricao-nome', label: 'Restrição no nome / score baixo', motivo: PAG,
    texto: 'O cliente está com restrição no nome e nenhum banco aprovou o financiamento {doVeiculo}. Combinamos de retomar quando ele regularizar a situação.' },
  { grupo: 'Crédito e financiamento', id: 'entrada-insuficiente', label: 'Entrada insuficiente', motivo: PAG,
    texto: 'O banco só aprovava {veiculo} com uma entrada maior, e o cliente não tem esse valor agora. Fiquei de chamá-lo quando ele juntar a entrada.' },
  { grupo: 'Crédito e financiamento', id: 'parcela-alta', label: 'Parcela alta e não quis um carro mais em conta', motivo: PAG,
    texto: 'A parcela {doVeiculo} ficou acima do que o cliente pode pagar. Ofereci um carro mais em conta, com parcela menor, mas ele não quis mudar de modelo.' },
  { grupo: 'Crédito e financiamento', id: 'entrada-parcela', label: 'Entrada e parcela não couberam no orçamento', motivo: PAG,
    texto: 'Fiz a simulação {doVeiculo} com o cliente, mas a entrada e a parcela não couberam no orçamento dele neste momento.' },
  { grupo: 'Crédito e financiamento', id: 'taxa-alta', label: 'Achou a taxa de juros alta', motivo: PAG,
    texto: 'O cliente achou a taxa do financiamento alta e preferiu não seguir com {veiculo} agora.' },
  { grupo: 'Crédito e financiamento', id: 'sem-comprovar-renda', label: 'Não conseguiu comprovar renda ou documentos', motivo: PAG,
    texto: 'O cliente não conseguiu comprovar renda nem enviar os documentos pedidos para o financiamento {doVeiculo}, e a ficha não andou.' },
  // ── Preço e troca ──
  { grupo: 'Preço e troca', id: 'preco-alto', label: 'Achou o preço alto', motivo: PAG,
    texto: 'O cliente gostou {doVeiculo}, mas achou o valor acima do que pode pagar. Apresentei as condições possíveis e não chegamos num acordo.' },
  { grupo: 'Preço e troca', id: 'desconto-negado', label: 'Pediu um desconto que não deu para dar', motivo: PAG,
    texto: 'O cliente pediu um desconto {doVeiculo} que não conseguimos dar. Apresentei a melhor condição possível, mas não houve acordo.' },
  { grupo: 'Preço e troca', id: 'avaliacao-troca', label: 'Não gostou da avaliação da troca', motivo: PAG,
    texto: 'Avaliamos o carro do cliente para a troca, mas o valor ficou abaixo do que ele esperava e a negociação {doVeiculo} não avançou.' },
  { grupo: 'Preço e troca', id: 'troca-nao-aceita', label: 'Carro da troca não aceito (leilão, sinistro, estado)', motivo: PAG,
    texto: 'Não conseguimos aceitar o carro do cliente na troca (histórico de leilão/sinistro ou estado de conservação), e ele depende da troca para comprar.' },
  // ── Já comprou ──
  { grupo: 'Já comprou', id: 'comprou-unidas', label: 'Já comprou na Unidas (outro atendimento)', motivo: FUT,
    texto: 'O cliente contou que já comprou o carro dele aqui na Unidas, com outro atendimento. Dei os parabéns pela compra e fico à disposição para a próxima troca.' },
  { grupo: 'Já comprou', id: 'comprou-outro', label: 'Já comprou em outra loja', motivo: FUT,
    texto: 'O cliente me contou que já fechou a compra em outra loja. Agradeci a atenção e deixei a porta aberta para a próxima troca.' },
  { grupo: 'Já comprou', id: 'comprou-particular', label: 'Comprou de particular', motivo: FUT,
    texto: 'O cliente comprou um carro direto de um particular. Agradeci a atenção e deixei meu contato para a próxima troca.' },
  { grupo: 'Já comprou', id: 'quer-zero', label: 'Decidiu comprar um 0 km', motivo: EST,
    texto: 'O cliente decidiu partir para um carro 0 km em vez de um seminovo. Deixei meu contato caso ele mude de ideia.' },
  // ── O carro ──
  { grupo: 'O carro', id: 'carro-vendido', label: 'O carro foi vendido e os similares não serviram', motivo: EST,
    texto: 'O carro que o cliente queria já foi vendido. Apresentei similares na mesma faixa de preço, mas ele só tinha interesse naquele carro.' },
  { grupo: 'O carro', id: 'outro-modelo', label: 'Quer outro modelo, ano ou km que não temos', motivo: EST,
    texto: 'O cliente procura um carro diferente do que temos hoje (modelo, ano ou quilometragem). Ofereci opções parecidas com {veiculo}, mas nenhuma atendeu o que ele quer.' },
  { grupo: 'O carro', id: 'nao-gostou-carro', label: 'Viu o carro e não gostou (estado, cor, itens)', motivo: EST,
    texto: 'O cliente viu {veiculo} e não gostou (estado, cor ou itens). Ofereci outras opções, mas nenhuma agradou.' },
  { grupo: 'O carro', id: 'longe-da-loja', label: 'Loja longe / carro em outra cidade', motivo: EST,
    texto: 'O cliente achou a loja longe e não temos {veiculo} disponível numa unidade mais perto dele. Sem como atender agora.' },
  // ── Ainda não é a hora ──
  { grupo: 'Ainda não é a hora', id: 'comprar-depois', label: 'Vai comprar mais para frente', motivo: FUT,
    texto: 'Conversei com o cliente sobre {veiculo} e ele contou que pretende comprar mais para frente, ainda não é o momento. Combinamos que eu retomo o contato no futuro.' },
  { grupo: 'Ainda não é a hora', id: 'so-pesquisando', label: 'Só pesquisando preço, sem pressa', motivo: FUT,
    texto: 'Falei com o cliente e ele está só pesquisando preços por enquanto, sem previsão de compra. Passei as informações {doVeiculo} e fiquei de retomar o contato mais para frente.' },
  { grupo: 'Ainda não é a hora', id: 'vender-o-dele-antes', label: 'Precisa vender o carro dele antes', motivo: FUT,
    texto: 'O cliente gostou {doVeiculo}, mas primeiro precisa vender o carro atual. Ofereci a avaliação na troca e ele preferiu vender por conta própria. Retomo quando ele tiver vendido.' },
  { grupo: 'Ainda não é a hora', id: 'decidir-familia', label: 'Vai decidir com a família', motivo: FUT,
    texto: 'O cliente vai conversar com a família antes de decidir sobre {veiculo}. Combinamos que eu retomo o contato para saber a decisão.' },
  { grupo: 'Ainda não é a hora', id: 'desistiu', label: 'Desistiu de comprar carro agora', motivo: FUT,
    texto: 'O cliente me contou que desistiu da compra por enquanto. Deixei meu contato e as condições {doVeiculo} com ele, para retomarmos se mudar de ideia.' },
  // ── Contato ──
  { grupo: 'Contato', id: 'parou-de-responder', label: 'Conversou e parou de responder', motivo: 'Cliente parou de responder',
    texto: 'Cheguei a conversar com o cliente sobre {veiculo}, mas ele parou de responder. Fiz {tentativas} por ligação e WhatsApp depois disso, sem retorno.' },
  { grupo: 'Contato', id: 'nunca-respondeu', label: 'Nunca respondeu (todas as tentativas)', motivo: 'Sem sucesso no contato após 3 dias',
    texto: 'Tentei falar com o cliente sobre {veiculo} por vários dias, com {tentativas} entre ligação e WhatsApp, e não tive nenhum retorno.' },
  { grupo: 'Contato', id: 'pediu-parar', label: 'Pediu para não receber mais contato', motivo: 'Cliente parou de responder',
    texto: 'O cliente pediu para não receber mais mensagens nem ligações sobre {veiculo}. Respeitei o pedido e encerro o atendimento por aqui.' },
  { grupo: 'Contato', id: 'telefone-errado', label: 'Número errado ou não existe', motivo: 'Telefone não existe',
    texto: 'O telefone do cadastro não existe ou é de outra pessoa. Não consegui falar com o cliente nem por ligação nem por WhatsApp.' },
  { grupo: 'Contato', id: 'lead-falso', label: 'Não fez cadastro / lead falso ou teste', motivo: 'Anúncio Falso',
    texto: 'A pessoa que atendeu disse que não fez cadastro nem procurou carro na Unidas. Lead sem interesse real de compra.' },
  // ── Outros ──
  { grupo: 'Outros', id: 'frota-empresa', label: 'Compra para empresa / frota', motivo: 'Insucesso RAC - Venda FLEET',
    texto: 'O cliente quer comprar para empresa/frota. O atendimento precisa seguir pelo time de venda FLEET.' },
  { grupo: 'Outros', id: 'varejo-no-fleet', label: 'Lead de frota, mas cliente é pessoa física', motivo: 'Insucesso FLEET - Venda RAC',
    texto: 'O lead chegou como frota, mas o cliente é pessoa física e quer um carro para uso próprio. O atendimento deve seguir pela venda de varejo (RAC).' },
  { grupo: 'Outros', id: 'sem-atendimento', label: 'Não consegui atender a tempo', motivo: 'Inatividade do vendedor',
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
