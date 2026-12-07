// =============================================================================
// Biblioteca do vendedor no CRM: respostas prontas (WhatsApp), resumos curtos,
// resultados do contato e a "pergunta fatal" (última tentativa que faz o
// cliente sumido responder). Tudo em código — o resultado da interação é texto
// livre no banco (CrmLeadInteraction.result), então nada aqui pede migration.
//
// Variáveis aceitas nos textos: {nome} (1º nome do cliente), {vendedor}
// (1º nome do vendedor) e {carro} (veículo de interesse).
// =============================================================================

export interface ReplyContext { nome?: string | null; vendedor?: string | null; carro?: string | null }
export interface ReplyTemplate { id: string; title: string; text: string }
export interface ReplyCategory { id: string; label: string; templates: ReplyTemplate[] }

const firstName = (s?: string | null) => {
  const w = String(s ?? '').trim().split(/\s+/)[0] ?? ''
  return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''
}

/** Troca as variáveis; sem dado, o texto continua natural ("Oi, tudo bem?", "do carro"). */
export function fillReply(text: string, ctx: ReplyContext = {}): string {
  const nome = firstName(ctx.nome)
  const vendedor = firstName(ctx.vendedor)
  const carro = String(ctx.carro ?? '').trim()
  let out = text
  if (nome) out = out.replace(/\{nome\}/g, nome)
  else {
    out = out
      .replace(/,? \{nome\}/g, '')                                   // "Oi {nome}," / "Bom dia, {nome}!"
      .replace(/^\{nome\}, (\S)/gm, (_m, c: string) => c.toUpperCase()) // "{nome}, o carro…" → "O carro…"
      .replace(/\{nome\}/g, '')
  }
  return out
    .replace(/\{vendedor\}/g, vendedor || 'o consultor')
    .replace(/\{carro\}/g, carro || 'carro')
}

// ── Respostas prontas ─────────────────────────────────────────────────────────
export const REPLY_CATEGORIES: ReplyCategory[] = [
  { id: 'primeiro', label: 'Primeiro contato', templates: [
    { id: 'p1', title: 'Apresentação', text: 'Oi {nome}, tudo bem? Aqui é {vendedor}, da loja. Vi seu interesse no {carro} e já separei as informações pra você. Prefere que eu te mande fotos e vídeo por aqui ou te ligo rapidinho?' },
    { id: 'p2', title: 'Direto ao ponto', text: '{nome}, o {carro} ainda está disponível! Me conta: você pensa em pagar à vista, financiar ou dar um carro na troca? Assim já te passo a melhor condição.' },
    { id: 'p3', title: 'Pergunta de qualificação', text: 'Oi {nome}! Obrigado pelo contato. Pra eu te ajudar do jeito certo: esse carro é pra você usar no dia a dia ou pra família? E tem uma data em mente pra trocar?' },
    { id: 'p4', title: 'Lead fora do horário', text: 'Bom dia, {nome}! Vi sua mensagem de ontem sobre o {carro}. Já estou com ele aqui na loja — quer que eu grave um vídeo agora pra você ver os detalhes?' },
  ]},
  { id: 'followup', label: 'Follow-up', templates: [
    { id: 'f1', title: 'Retomando', text: 'Oi {nome}, tudo certo? Passando pra saber se ficou alguma dúvida sobre o {carro}. Consigo te ajudar com valores, financiamento ou troca.' },
    { id: 'f2', title: 'Novidade', text: '{nome}, consegui uma condição nova pro {carro} hoje. Posso te passar os detalhes?' },
    { id: 'f3', title: 'Leve e curto', text: 'E aí, {nome}! Conseguiu ver as fotos que te mandei? O que achou do {carro}?' },
    { id: 'f4', title: 'Opções parecidas', text: '{nome}, separei mais 2 opções parecidas com o {carro}, caso queira comparar. Te mando aqui?' },
  ]},
  { id: 'financiamento', label: 'Financiamento', templates: [
    { id: 'fi1', title: 'Pedir dados para simular', text: 'Perfeito, {nome}! Pra eu simular o financiamento do {carro} nos bancos parceiros, preciso de: nome completo, CPF, data de nascimento, renda mensal aproximada e quanto quer dar de entrada. A simulação não compromete nada.' },
    { id: 'fi2', title: 'Pedir documentos', text: '{nome}, pra aprovar o crédito me envia por aqui: foto da CNH (ou RG e CPF), comprovante de residência e comprovante de renda. Assim que chegar já mando pros bancos.' },
    { id: 'fi3', title: 'Crédito aprovado', text: 'Boa notícia, {nome}! 🎉 Seu crédito foi aprovado pro {carro}. Quando você consegue vir assinar e já sair com ele?' },
    { id: 'fi4', title: 'Parcela que cabe', text: '{nome}, qual valor de parcela fica confortável pra você? Com isso eu monto a entrada e o prazo certinho pro {carro}.' },
  ]},
  { id: 'troca', label: 'Troca', templates: [
    { id: 't1', title: 'Pedir dados da troca', text: '{nome}, pra avaliar seu carro na troca me manda: modelo, ano, quilometragem, fotos (frente, traseira, laterais, painel e bancos) e se tem algum detalhe ou financiamento em aberto.' },
    { id: 't2', title: 'Avaliação presencial', text: '{nome}, a avaliação presencial sempre rende um valor melhor. Traz seu carro aqui que em 20 minutos te dou o número e já vemos o {carro} juntos. Qual dia fica bom?' },
    { id: 't3', title: 'Valor da troca', text: '{nome}, avaliamos seu carro e consegui um bom valor na troca pelo {carro}. Posso te ligar pra explicar a proposta?' },
  ]},
  { id: 'visita', label: 'Visita / test-drive', templates: [
    { id: 'v1', title: 'Convidar', text: '{nome}, nada como ver o {carro} pessoalmente e dar uma volta nele. Tenho horário hoje à tarde ou amanhã de manhã — qual fica melhor pra você?' },
    { id: 'v2', title: 'Confirmar visita', text: 'Oi {nome}! Confirmando sua visita pra ver o {carro}. Vou deixar ele separado e pronto pro test-drive. Te espero!' },
    { id: 'v3', title: 'Lembrete no dia', text: 'Bom dia, {nome}! Hoje é o dia de conhecer o {carro}. Já está separado aqui. Qualquer imprevisto me avisa que a gente remarca.' },
    { id: 'v4', title: 'Não compareceu', text: '{nome}, senti sua falta hoje! Aconteceu alguma coisa? Se quiser, remarcamos pra um horário melhor.' },
  ]},
  { id: 'posvisita', label: 'Pós-visita', templates: [
    { id: 'pv1', title: 'Agradecer', text: '{nome}, obrigado pela visita hoje! O que achou do {carro} no test-drive? Ficou alguma dúvida que eu possa resolver?' },
    { id: 'pv2', title: 'Proposta por escrito', text: '{nome}, como combinamos, segue a proposta do {carro}. Se fizer sentido, já consigo reservar pra você hoje.' },
    { id: 'pv3', title: 'O que falta', text: '{nome}, gostei muito de te atender! Me fala com sinceridade: o que falta pra gente fechar o {carro}?' },
  ]},
  { id: 'frio', label: 'Lead frio', templates: [
    { id: 'lf1', title: 'Retomada', text: 'Oi {nome}, tudo bem? Faz um tempo que conversamos. Ainda está procurando carro? Chegaram opções novas aqui na loja.' },
    { id: 'lf2', title: 'Chegou parecido', text: '{nome}, lembrei de você! Chegou um carro bem no perfil que você procurava. Quer que eu te mande fotos?' },
    { id: 'lf3', title: 'Mudou o momento?', text: '{nome}, da última vez o momento não era o ideal. Mudou alguma coisa? Se quiser, faço uma simulação nova sem compromisso.' },
  ]},
  { id: 'preco', label: 'Preço / negociação', templates: [
    { id: 'pr1', title: 'Valor + condição', text: '{nome}, o {carro} está com ótimo preço pra procedência dele. À vista ou financiado, me fala qual forma que eu monto a melhor condição.' },
    { id: 'pr2', title: 'Fechamento condicionado', text: '{nome}, se eu conseguir chegar nesse valor com meu gerente, a gente fecha hoje?' },
    { id: 'pr3', title: 'Valor percebido', text: '{nome}, além do preço, o {carro} sai revisado, com garantia e documentação em dia. Isso evita dor de cabeça depois da compra.' },
    { id: 'pr4', title: 'Reserva', text: '{nome}, pra garantir o {carro} pra você eu faço a reserva com um sinal. Assim ninguém leva ele enquanto a gente finaliza.' },
  ]},
  { id: 'objecoes', label: 'Objeções', templates: [
    { id: 'o1', title: '"Tá caro"', text: 'Entendo, {nome}. Caro comparado com qual carro? Me manda o anúncio que eu te mostro a diferença de quilometragem, estado e garantia — e vejo o que consigo fazer no valor.' },
    { id: 'o2', title: '"Vou pensar"', text: 'Claro, {nome}, é uma decisão importante. Só pra eu te ajudar: o que ainda está pesando — o valor, a parcela ou o carro em si?' },
    { id: 'o3', title: '"Achei outro"', text: 'Que bom que encontrou, {nome}! Antes de fechar, me manda o anúncio? Se eu conseguir uma condição melhor no {carro}, você ganha. Se não, te desejo boa compra.' },
    { id: 'o4', title: '"Vou falar com a família"', text: 'Faz todo sentido, {nome}. Que tal trazer a família pra ver o {carro} e dar uma volta? Fica muito mais fácil decidir juntos. Sábado de manhã funciona?' },
    { id: 'o5', title: '"Nome sujo / crédito"', text: '{nome}, fica tranquilo, trabalhamos com vários bancos e muitas vezes conseguimos aprovar mesmo com restrição. Me passa seu CPF que eu faço uma consulta sem compromisso.' },
    { id: 'o6', title: '"Sem entrada"', text: '{nome}, dá pra fazer com pouca entrada ou usar seu carro como entrada. Me fala quanto você consegue que eu simulo agora.' },
  ]},
]

// ── Pergunta fatal (última tentativa) ─────────────────────────────────────────
export const FATAL_QUESTIONS: ReplyTemplate[] = [
  { id: 'fq1', title: 'Clássica', text: '{nome}, posso encerrar seu atendimento ou ainda faz sentido pra você?' },
  { id: 'fq2', title: 'Responde com um número', text: '{nome}, pergunta rápida — me responde só com o número:\n1) Ainda quero o {carro}, me chama\n2) Agora não, me procura mais pra frente\n3) Já resolvi, pode encerrar' },
  { id: 'fq3', title: 'Desistiu?', text: '{nome}, você desistiu do {carro}? 😅 Sem problema nenhum, só me fala pra eu não te incomodar mais.' },
  { id: 'fq4', title: 'O que faltou', text: '{nome}, vou fechar sua ficha aqui hoje. Antes disso, me ajuda com uma coisa: o que faltou pra gente fechar negócio?' },
  { id: 'fq5', title: 'Liberar o carro', text: '{nome}, posso liberar o {carro} pra outros clientes ou ainda quer que eu segure ele pra você?' },
  { id: 'fq6', title: 'Bem-humorada', text: 'Oi {nome}! Você sumiu 😄 Foi abduzido ou achou outro carro? Qualquer uma das duas, me conta!' },
]

// ── Resultado do contato ──────────────────────────────────────────────────────
export interface ContactResult { value: string; label: string }
export interface ContactResultGroup { id: string; label: string; results: ContactResult[] }

export const CONTACT_RESULT_GROUPS: ContactResultGroup[] = [
  { id: 'sem_resposta', label: 'Cliente não responde', results: [
    { value: 'NO_ANSWER', label: 'Não atende a ligação' },
    { value: 'VOICEMAIL', label: 'Caixa postal' },
    { value: 'SEEN_NO_REPLY', label: 'Visualizou e não respondeu' },
    { value: 'NOT_DELIVERED', label: 'Mensagem não entregue' },
    { value: 'STOPPED_REPLYING', label: 'Parou de responder' },
    { value: 'INVALID_NUMBER', label: 'Número errado / inexistente' },
  ]},
  { id: 'andamento', label: 'Em andamento', results: [
    { value: 'MESSAGE_SENT', label: 'Mensagem enviada' },
    { value: 'AWAITING_RESPONSE', label: 'Aguardando resposta' },
    { value: 'CALLBACK_LATER', label: 'Pediu retorno depois' },
    { value: 'CONTACT_MADE', label: 'Contato realizado' },
    { value: 'INFO_SENT', label: 'Enviei fotos / vídeo' },
    { value: 'PROPOSAL_SENT', label: 'Proposta enviada' },
    { value: 'NEGOTIATING', label: 'Negociando valores' },
    { value: 'TRADE_IN_EVAL', label: 'Avaliando a troca' },
    { value: 'FINANCING_STARTED', label: 'Financiamento iniciado' },
    { value: 'VISIT_SCHEDULED', label: 'Visita agendada' },
    { value: 'VISIT_DONE', label: 'Visita realizada' },
  ]},
  { id: 'sem_avanco', label: 'Sem avanço', results: [
    { value: 'JUST_RESEARCHING', label: 'Só pesquisando' },
    { value: 'NOT_NOW', label: 'Sem interesse agora (compra futura)' },
    { value: 'PRICE_OBJECTION', label: 'Achou caro' },
    { value: 'CREDIT_DENIED', label: 'Crédito recusado' },
    { value: 'NO_INTEREST', label: 'Sem interesse' },
    { value: 'ALREADY_BOUGHT', label: 'Já comprou' },
    { value: 'LOST', label: 'Perdido para concorrente' },
  ]},
  { id: 'fechamento', label: 'Fechamento', results: [
    { value: 'CONVERTED', label: 'Vendido / convertido' },
    { value: 'OTHER', label: 'Outro' },
  ]},
]

export const CONTACT_RESULT_LABELS: Record<string, string> = Object.fromEntries(
  CONTACT_RESULT_GROUPS.flatMap((g) => g.results.map((r) => [r.value, r.label])),
)

const NO_RESPONSE = new Set(CONTACT_RESULT_GROUPS.find((g) => g.id === 'sem_resposta')!.results.map((r) => r.value))
/** Resultado de "cliente não responde" — hora da pergunta fatal (número errado não tem para quem mandar). */
export function isNoResponseResult(result: string | null | undefined): boolean {
  return !!result && NO_RESPONSE.has(result) && result !== 'INVALID_NUMBER'
}

export function contactResultLabel(result: string | null | undefined): string | null {
  if (!result) return null
  return CONTACT_RESULT_LABELS[result] ?? result
}

// ── Resumos curtos ────────────────────────────────────────────────────────────
/** Resumo sugerido para a interação, a partir do resultado escolhido. */
export const RESULT_SUMMARIES: Record<string, string> = {
  NO_ANSWER: 'Liguei e o cliente não atendeu. Deixei mensagem no WhatsApp.',
  VOICEMAIL: 'Ligação caiu na caixa postal. Enviei mensagem no WhatsApp.',
  SEEN_NO_REPLY: 'Cliente visualizou a mensagem e não respondeu. Enviei a pergunta fatal.',
  NOT_DELIVERED: 'Mensagem não foi entregue (um tique só). Tentar ligação.',
  STOPPED_REPLYING: 'Cliente parou de responder no meio da conversa. Enviei a pergunta fatal.',
  INVALID_NUMBER: 'Número errado ou inexistente. Buscar outro contato do cliente.',
  MESSAGE_SENT: 'Enviei mensagem com as informações do {carro}.',
  AWAITING_RESPONSE: 'Aguardando retorno do cliente.',
  CALLBACK_LATER: 'Cliente pediu para retornar em outro horário.',
  CONTACT_MADE: 'Falei com o cliente sobre o {carro}.',
  INFO_SENT: 'Enviei fotos e vídeo do {carro}.',
  PROPOSAL_SENT: 'Enviei proposta do {carro}. Aguardando resposta.',
  NEGOTIATING: 'Cliente negociando valor do {carro}.',
  TRADE_IN_EVAL: 'Cliente tem carro na troca. Pedi fotos e dados para avaliação.',
  FINANCING_STARTED: 'Cliente quer financiar. Pedi dados para a ficha.',
  VISIT_SCHEDULED: 'Visita agendada para ver o {carro}.',
  VISIT_DONE: 'Cliente visitou a loja e viu o {carro}.',
  JUST_RESEARCHING: 'Cliente só pesquisando, sem data para comprar.',
  NOT_NOW: 'Cliente sem interesse agora. Retomar mais para frente.',
  PRICE_OBJECTION: 'Cliente achou caro. Mostrei o valor percebido e ofereci condição.',
  CREDIT_DENIED: 'Crédito recusado nos bancos.',
  NO_INTEREST: 'Cliente sem interesse.',
  ALREADY_BOUGHT: 'Cliente já comprou outro carro.',
  LOST: 'Cliente fechou com concorrente.',
  CONVERTED: 'Venda fechada.',
}

/** Resumos rápidos avulsos (o vendedor escolhe e ajusta). */
export const QUICK_SUMMARIES: string[] = [
  'Liguei, não atendeu. Mandei WhatsApp.',
  'Cliente pediu fotos e vídeo do {carro}. Enviado.',
  'Cliente quer financiar. Aguardando documentos.',
  'Cliente tem troca. Aguardando fotos para avaliar.',
  'Cliente vai conversar com a família e me retorna.',
  'Cliente achou caro. Ofereci condição melhor.',
  'Cliente comparando com outro anúncio.',
  'Visita agendada. Carro separado para test-drive.',
  'Enviei a pergunta fatal. Aguardando resposta.',
]

/** Modelos para o "Resumo comercial" (visão do lead para quem pegar depois). */
export const COMMERCIAL_SUMMARY_TEMPLATES: ReplyTemplate[] = [
  { id: 'rc1', title: 'Ficha completa', text: 'Procura: {carro}\nUso: \nForma de pagamento: à vista / financiado\nEntrada / parcela: \nTroca: não / sim — \nPrazo para comprar: \nObjeção principal: \nPróximo passo: ' },
  { id: 'rc2', title: 'Curto', text: 'Cliente interessado no {carro}. Pagamento: . Troca: . Próximo passo: .' },
  { id: 'rc3', title: 'Financiamento', text: 'Quer financiar o {carro}.\nEntrada: \nParcela desejada: \nRenda: \nDocumentos: pendentes / enviados\nBancos: ' },
  { id: 'rc4', title: 'Sem resposta', text: 'Cliente sem resposta desde __/__.\nTentativas: ligação / WhatsApp\nPergunta fatal enviada em __/__.\nPróximo passo: encerrar se não responder até __/__.' },
]
