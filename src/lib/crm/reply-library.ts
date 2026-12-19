// =============================================================================
// Biblioteca do vendedor no CRM: respostas prontas (WhatsApp), resumos curtos,
// resultados do contato e a "pergunta fatal" (última tentativa que faz o
// cliente sumido responder). Tudo em código — o resultado da interação é texto
// livre no banco (CrmLeadInteraction.result), então nada aqui pede migration.
//
// Variáveis aceitas nos textos: {nome} (1º nome do cliente), {vendedor}
// (nome completo do vendedor, ex.: "Dagoberto Ramos" — a apresentação é só
// pelo nome, sem citar a loja), {loja} (nome da loja, opcional) e {carro} (o veículo que o
// cliente pesquisou — marca, modelo, versão curta e ano).
//
// Padrão das respostas prontas: tom profissional e consultivo, sempre citando
// o carro do cliente, com um argumento de valor (exclusividade, procedência,
// condição) e SEMPRE terminando com uma pergunta — mensagem sem pergunta não
// pede resposta. O teste garante as duas regras.
//
// Primeiro contato: curto e direto, com o nome do cliente, o carro e a
// qualificação de pagamento (financia? entrada? carro na troca?).
// =============================================================================

export interface ReplyContext { nome?: string | null; vendedor?: string | null; carro?: string | null; loja?: string | null }
export interface ReplyTemplate { id: string; title: string; text: string }
export interface ReplyCategory { id: string; label: string; templates: ReplyTemplate[] }

const firstName = (s?: string | null) => {
  const w = String(s ?? '').trim().split(/\s+/)[0] ?? ''
  return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''
}

/** Nome completo como no cadastro, com maiúsculas certas: "DAGOBERTO RAMOS" → "Dagoberto Ramos" ("da", "de"… minúsculos). */
const fullName = (s?: string | null) =>
  String(s ?? '').trim().split(/\s+/).filter(Boolean)
    .map((w, i) => (i > 0 && /^(da|de|do|das|dos|e)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ')

/** "CHEVROLET" → "Chevrolet"; siglas curtas (BMW, VW, GWM) ficam como estão. */
const brandCase = (s: string) => (s.length > 3 && s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s)

/**
 * Nome do carro para a mensagem: marca, modelo, versão curta e ano
 * ("Chevrolet Onix Premier 1.0 2022"). A versão fica nas 3 primeiras palavras
 * — a ficha completa ("1.0 TURBO FLEX PREMIER AUTOMÁTICO") pesa no WhatsApp.
 */
export function vehicleLabel(v?: { brand?: string | null; model?: string | null; version?: string | null; year?: number | string | null; modelYear?: number | string | null } | null): string {
  if (!v) return ''
  const brand = brandCase(String(v.brand ?? '').trim())
  const model = String(v.model ?? '').trim()
  const version = String(v.version ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join(' ')
  const year = String(v.modelYear ?? v.year ?? '').trim()
  const parts = [brand, model, version, year].filter(Boolean)
  // Modelo já traz a marca ("Onix" vs "Chevrolet Onix"): não repete.
  if (brand && model.toLowerCase().startsWith(brand.toLowerCase())) parts.shift()
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

/** Carro que o cliente pesquisou, gravado no lead pela entrada (portal, canal, site, novo pedido). */
export function searchedVehicleFromMeta(meta: unknown): string {
  if (!meta || typeof meta !== 'object') return ''
  const m = meta as Record<string, unknown>
  const details = (m.details && typeof m.details === 'object' ? m.details : {}) as Record<string, unknown>
  for (const v of [m.lastReturnVehicle, m.vehicleInterest, details.desiredVehicle, details.vehicle]) {
    const t = typeof v === 'string' ? v.trim() : ''
    if (t) return t
  }
  return ''
}

/** Troca as variáveis; sem dado, o texto continua natural ("Olá, tudo bem?", "o carro"). */
export function fillReply(text: string, ctx: ReplyContext = {}): string {
  const nome = firstName(ctx.nome)
  const vendedor = fullName(ctx.vendedor)
  const carro = String(ctx.carro ?? '').trim()
  const loja = String(ctx.loja ?? '').trim()
  let out = text
  if (nome) out = out.replace(/\{nome\}/g, nome)
  else {
    out = out
      .replace(/,? \{nome\}/g, '')                                   // "Olá, {nome}!" / "Bom dia, {nome}."
      .replace(/^\{nome\}, (\S)/gm, (_m, c: string) => c.toUpperCase()) // "{nome}, o carro…" → "O carro…"
      .replace(/\{nome\}/g, '')
  }
  return out
    .replace(/\{vendedor\}/g, vendedor || 'o consultor')
    .replace(/\{loja\}/g, loja || 'loja')
    .replace(/\{carro\}/g, carro || 'carro')
}

// ── Respostas prontas ─────────────────────────────────────────────────────────
export const REPLY_CATEGORIES: ReplyCategory[] = [
  { id: 'primeiro', label: 'Primeiro contato', templates: [
    { id: 'p1', title: 'Apresentação', text: 'Olá, {nome}! Aqui é {vendedor}. O {carro} que você pesquisou está disponível e já separei ele para você. Para te passar a melhor condição agora: vai ser à vista ou financiado? Se for financiar, tem valor de entrada e carro para dar na troca?' },
    { id: 'p2', title: 'Direto ao ponto', text: '{nome}, o {carro} continua disponível e consigo fechar sua proposta ainda hoje. Me responde rapidinho: vai financiar? Se sim, quanto pretende dar de entrada e tem carro na troca?' },
    { id: 'p3', title: 'Atendimento exclusivo', text: 'Olá, {nome}! Sou {vendedor} e vou cuidar pessoalmente do seu atendimento no {carro}. Ele tem muita procura, então quero te passar os valores ainda hoje. A compra será financiada? Se for, qual valor de entrada e tem carro para avaliar na troca?' },
    { id: 'p4', title: 'Lead fora do horário', text: 'Bom dia, {nome}! Aqui é {vendedor}. Vi seu interesse no {carro} e seu atendimento é o primeiro da minha agenda hoje. Já deixo a simulação pronta: pretende financiar? Tem entrada e algum carro para colocar na troca?' },
    { id: 'p5', title: 'Escolha rápida', text: '{nome}, aqui é {vendedor}. Para eu te mandar agora a proposta do {carro}, como você prefere pagar?\n1) À vista\n2) Financiado com entrada\n3) Financiado com entrada + carro na troca\n4) Financiado sem entrada' },
  ]},
  { id: 'followup', label: 'Follow-up', templates: [
    { id: 'f1', title: 'Retomando', text: '{nome}, tudo bem? Aqui é {vendedor}. Estou acompanhando seu atendimento do {carro} e quero garantir que nenhuma dúvida fique sem resposta. Posso te ajudar com valores, financiamento ou avaliação do seu carro na troca: qual desses pontos é mais importante para você hoje?' },
    { id: 'f2', title: 'Condição nova', text: '{nome}, consegui hoje uma condição especial para o {carro}, mas ela tem prazo curto e não consigo segurar por muito tempo. Posso te passar os detalhes agora?' },
    { id: 'f3', title: 'Opinião sobre o carro', text: '{nome}, conseguiu ver as fotos e o vídeo do {carro} que te enviei? Quero muito saber sua opinião: ele está dentro do que você procura?' },
    { id: 'f4', title: 'Opções parecidas', text: '{nome}, além do {carro}, separei mais duas opções no mesmo perfil para você comparar com tranquilidade e decidir com segurança. Posso te enviar por aqui?' },
  ]},
  { id: 'financiamento', label: 'Financiamento', templates: [
    { id: 'fi1', title: 'Pedir dados para simular', text: 'Perfeito, {nome}! Vou simular o {carro} em vários bancos parceiros ao mesmo tempo para buscar a menor taxa para você. Preciso de: nome completo, CPF, data de nascimento, renda mensal aproximada e o valor de entrada. A simulação é gratuita e não compromete nada. Pode me enviar agora para eu já colocar na frente da fila?' },
    { id: 'fi2', title: 'Pedir documentos', text: '{nome}, estamos a um passo da aprovação do {carro}. Me envia por aqui: foto da CNH (ou RG e CPF), comprovante de residência e comprovante de renda. Assim que chegar eu já encaminho aos bancos com prioridade. Consegue me mandar ainda hoje?' },
    { id: 'fi3', title: 'Crédito aprovado', text: 'Parabéns, {nome}! 🎉 Seu crédito para o {carro} foi aprovado. Agora é só formalizar para ele ser seu. Qual o melhor dia e horário para você vir assinar e já sair dirigindo?' },
    { id: 'fi4', title: 'Parcela que cabe', text: '{nome}, quero montar o financiamento do {carro} do jeito que cabe no seu bolso, sem aperto. Qual valor de parcela fica confortável para você no mês?' },
  ]},
  { id: 'troca', label: 'Troca', templates: [
    { id: 't1', title: 'Pedir dados da troca', text: '{nome}, seu carro atual pode ser a entrada do {carro} e deixar a parcela bem mais leve. Para eu avaliar com precisão, me envia: modelo, ano, quilometragem, fotos (frente, traseira, laterais, painel e bancos) e se há algum financiamento em aberto. Consegue me mandar agora?' },
    { id: 't2', title: 'Avaliação presencial', text: '{nome}, a avaliação presencial sempre rende um valor melhor no seu carro. Em cerca de 20 minutos te passo o número e você já aproveita para conhecer o {carro} pessoalmente. Qual dia e horário ficam bons para você?' },
    { id: 't3', title: 'Valor da troca', text: '{nome}, avaliamos seu carro e consegui um valor muito interessante na troca pelo {carro}. Prefiro te explicar a proposta pessoalmente para não ficar nenhuma dúvida. Posso te ligar agora?' },
  ]},
  { id: 'visita', label: 'Visita / test-drive', templates: [
    { id: 'v1', title: 'Convidar', text: '{nome}, foto nenhuma substitui a experiência de dirigir o {carro}. Vou deixar ele separado e pronto para o seu test-drive. Tenho horário hoje à tarde ou amanhã pela manhã: qual fica melhor para você?' },
    { id: 'v2', title: 'Confirmar visita', text: 'Olá, {nome}! Confirmando sua visita para conhecer o {carro}. Ele já está separado e pronto para o test-drive, e vou te receber pessoalmente. Posso confirmar o horário combinado?' },
    { id: 'v3', title: 'Lembrete no dia', text: 'Bom dia, {nome}! Hoje é o dia de conhecer o {carro}. Ele já está separado e te esperando aqui na loja. Está tudo certo para o nosso horário?' },
    { id: 'v4', title: 'Não compareceu', text: '{nome}, senti sua falta hoje aqui na loja! O {carro} continua separado para você, mas tenho outros clientes perguntando por ele. Aconteceu algum imprevisto? Qual o melhor horário para remarcarmos?' },
  ]},
  { id: 'posvisita', label: 'Pós-visita', templates: [
    { id: 'pv1', title: 'Agradecer', text: '{nome}, obrigado pela visita hoje! Foi um prazer te apresentar o {carro}. Como foi a sensação de dirigir ele no test-drive, e ficou alguma dúvida que eu possa esclarecer?' },
    { id: 'pv2', title: 'Proposta por escrito', text: '{nome}, conforme combinamos, segue a proposta do {carro}. Se fizer sentido para você, consigo reservar o carro no seu nome ainda hoje, antes que outro cliente feche. Posso seguir com a reserva?' },
    { id: 'pv3', title: 'O que falta', text: '{nome}, foi um prazer te atender! Quero muito que o {carro} seja seu e vou buscar a melhor solução para isso. Me fala com sinceridade: o que falta para fecharmos negócio?' },
  ]},
  { id: 'frio', label: 'Lead frio', templates: [
    { id: 'lf1', title: 'Retomada', text: 'Olá, {nome}, tudo bem? Aqui é {vendedor}. Conversamos um tempo atrás sobre o {carro} e lembrei de você. Ainda está procurando um carro nesse perfil?' },
    { id: 'lf2', title: 'Chegou parecido', text: '{nome}, lembrei de você! Chegou aqui na loja um carro no mesmo perfil do {carro} que você procurava, em ótimo estado. Posso te enviar fotos antes de anunciarmos?' },
    { id: 'lf3', title: 'Mudou o momento?', text: '{nome}, da última vez o momento para o {carro} não era o ideal. As condições de financiamento mudaram e posso fazer uma simulação nova, sem compromisso. Faz sentido conversarmos de novo?' },
  ]},
  { id: 'preco', label: 'Preço / negociação', templates: [
    { id: 'pr1', title: 'Valor + condição', text: '{nome}, o {carro} está com um preço muito competitivo para o estado e a procedência dele. Me diz qual forma de pagamento você prefere, à vista ou financiado, que eu monto a melhor condição possível. Qual seria?' },
    { id: 'pr2', title: 'Fechamento condicionado', text: '{nome}, vou levar sua proposta para o meu gerente e brigar por ela. Se eu conseguir chegar nesse valor no {carro}, fechamos hoje?' },
    { id: 'pr3', title: 'Valor percebido', text: '{nome}, mais do que o preço, o que pesa é a segurança da compra: o {carro} sai com procedência verificada e documentação em dia, e isso evita dor de cabeça depois. Posso te enviar o histórico completo dele?' },
    { id: 'pr4', title: 'Reserva', text: '{nome}, o {carro} tem bastante procura. Para garantir ele para você enquanto finalizamos, faço a reserva com um sinal e ninguém mais leva. Quer que eu reserve no seu nome?' },
  ]},
  { id: 'objecoes', label: 'Objeções', templates: [
    { id: 'o1', title: '"Tá caro"', text: 'Entendo, {nome}, e quero que você faça um bom negócio. Me manda o anúncio que você está comparando? Te mostro a diferença de quilometragem, estado e procedência em relação ao {carro} e vejo o que consigo melhorar no valor. Combinado?' },
    { id: 'o2', title: '"Vou pensar"', text: 'Claro, {nome}, é uma decisão importante e faz todo sentido pensar com calma. Para eu te ajudar a decidir pelo {carro}: o que ainda pesa mais hoje, o valor, a parcela ou o carro em si?' },
    { id: 'o3', title: '"Achei outro"', text: 'Que bom que encontrou uma opção, {nome}! Antes de fechar, me dá uma chance de comparar? Se eu conseguir uma condição melhor no {carro}, quem ganha é você. Pode me enviar o anúncio?' },
    { id: 'o4', title: '"Vou falar com a família"', text: 'Faz todo sentido, {nome}. Que tal trazer a família para conhecer o {carro} e fazer um test-drive juntos? Fica muito mais fácil decidir vendo o carro de perto. Sábado pela manhã funciona para vocês?' },
    { id: 'o5', title: '"Nome sujo / crédito"', text: '{nome}, sem preocupação: trabalhamos com vários bancos e muitas vezes conseguimos aprovação mesmo com restrição. A consulta é sem compromisso e não afeta seu score. Posso fazer uma análise para o {carro} com seu CPF?' },
    { id: 'o6', title: '"Sem entrada"', text: '{nome}, dá para sair com o {carro} com pouca entrada ou usando seu carro atual como entrada. Quanto você consegue dar hoje, para eu simular agora mesmo?' },
  ]},
]

// ── Pergunta fatal (última tentativa) ─────────────────────────────────────────
export const FATAL_QUESTIONS: ReplyTemplate[] = [
  { id: 'fq1', title: 'Clássica', text: '{nome}, posso encerrar seu atendimento do {carro} ou ainda faz sentido para você?' },
  { id: 'fq2', title: 'Responde com um número', text: '{nome}, uma pergunta rápida sobre o {carro}. Pode me responder só com o número?\n1) Ainda quero, pode me chamar\n2) Agora não, me procure mais para frente\n3) Já resolvi, pode encerrar' },
  { id: 'fq3', title: 'Desistiu?', text: '{nome}, você desistiu do {carro}? Sem problema nenhum, só me avisa para eu não te incomodar mais. Posso encerrar?' },
  { id: 'fq4', title: 'O que faltou', text: '{nome}, vou finalizar seu atendimento hoje. Antes disso, me ajuda com uma coisa: o que faltou para o {carro} ser seu?' },
  { id: 'fq5', title: 'Liberar o carro', text: '{nome}, tenho outros clientes interessados no {carro}. Posso liberar ele ou ainda quer que eu segure para você?' },
  { id: 'fq6', title: 'Leve', text: '{nome}, você sumiu! 😄 Encontrou outro carro ou o {carro} ainda está nos seus planos?' },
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
