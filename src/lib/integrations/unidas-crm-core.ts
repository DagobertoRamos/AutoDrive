// =============================================================================
// Leads da Unidas Seminovos → AutoDrive — núcleo puro (sem banco, testável).
//
// A extensão do Chrome lê a ficha do lead no CRM da Unidas
// (vendaseminovos.unidas.com.br/crm/lead/<código>) e manda um "retrato" dela.
// Aqui ficam as regras que não dependem do banco:
//   • validar/normalizar o retrato;
//   • traduzir a etapa da Unidas para o LeadStatus do AutoDrive;
//   • os modelos de mensagem e o preenchimento das variáveis;
//   • a cadência (quando é o próximo contato, conforme o resultado);
//   • o texto do registro que volta para a observação do CRM da Unidas.
//
// Horários: tudo é calculado no fuso de São Paulo (UTC-3, sem horário de
// verão desde 2019), em horário comercial da loja (seg–sáb, 9h–18h).
// =============================================================================

export type LeadStatusCode = 'NEW' | 'ASSIGNED' | 'WORKING' | 'QUALIFIED' | 'CONVERTED' | 'LOST' | 'DISCARDED' | 'RECYCLED'

export interface UnidasLeadSnapshot {
  unidasId: string
  nome: string
  telefone: string | null
  email: string | null
  midia: string | null
  veiculo: string | null
  valorAnunciado: number | null
  veiculoVendido: boolean
  etapa: string | null
  responsavel: string | null
  loja: string | null
  financiar: string | null
  troca: string | null
  url: string | null
}

const txt = (v: unknown, max = 200): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/** "R$ 61.990,00" | "61990" | 61990 → 61990. */
export function parseBrl(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  const s = String(v ?? '').replace(/[^\d,.-]/g, '')
  if (!s) return null
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(/\.(?=\d{3}(\D|$))/g, ''))
  return Number.isFinite(n) && n > 0 ? n : null
}

export function formatBrl(n: number): string {
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Telefone BR em dígitos com DDI 55, ou null. */
export function phoneE164Digits(v: unknown): string | null {
  let d = String(v ?? '').replace(/\D/g, '')
  if (d.startsWith('0')) d = d.replace(/^0+/, '')
  if (d.length === 10 || d.length === 11) d = '55' + d
  return d.length === 12 || d.length === 13 ? d : null
}

/**
 * Nome do carro lido da ficha, ou null se não for um carro: a página da Unidas
 * tem ícones (setas do carrossel) cujo texto é "keyboard_arrow_left" etc., que
 * já foram lidos por engano quando a ficha ainda carregava.
 */
export function veiculoValido(v: unknown): string | null {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim()
  if (t.length < 3) return null
  if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(t)) return null // nome de ícone (keyboard_arrow_left, content_copy...)
  if (/^(carro|indefinido|vendido|-+)$/i.test(t)) return null
  return t
}

export function normalizeSnapshot(raw: unknown): { ok: true; data: UnidasLeadSnapshot } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Retrato do lead ausente.' }
  const r = raw as Record<string, unknown>
  const unidasId = String(r.unidasId ?? '').replace(/\D/g, '')
  if (!unidasId || unidasId.length > 12) return { ok: false, error: 'Código do lead da Unidas inválido.' }
  const nome = txt(r.nome, 180)
  if (!nome) return { ok: false, error: 'Nome do cliente não encontrado na ficha.' }
  const url = txt(r.url, 300)
  return {
    ok: true,
    data: {
      unidasId,
      nome,
      telefone: txt(r.telefone, 40),
      email: txt(r.email, 180),
      midia: txt(r.midia, 80),
      veiculo: veiculoValido(txt(r.veiculo, 160)),
      valorAnunciado: parseBrl(r.valorAnunciado),
      veiculoVendido: r.veiculoVendido === true,
      etapa: txt(r.etapa, 60),
      responsavel: txt(r.responsavel, 120),
      loja: txt(r.loja, 120),
      financiar: txt(r.financiar, 20),
      troca: txt(r.troca, 20),
      url: url && /^https:\/\/vendaseminovos\.unidas\.com\.br\//.test(url) ? url : null,
    },
  }
}

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Etapa exibida no CRM da Unidas → LeadStatus do AutoDrive. */
export function mapUnidasStage(etapa: string | null | undefined): LeadStatusCode {
  const s = sem(String(etapa ?? ''))
  if (!s) return 'ASSIGNED'
  if (s.includes('resgate')) return 'LOST' // finalizado pelo vendedor: foi para a fila de Resgate
  if (s.includes('aguardando contato')) return 'ASSIGNED'
  if (s.includes('qualifica') || s.includes('atendimento')) return 'WORKING'
  if (s.includes('negocia')) return 'QUALIFIED'
  if (s.includes('vend') || s.includes('faturad') || s.includes('ganho')) return 'CONVERTED'
  if (s.includes('insucesso') || s.includes('perdid') || s.includes('cancel')) return 'LOST'
  if (s.includes('stand by') || s.includes('standby')) return 'RECYCLED'
  return 'WORKING'
}

// ── Modelos de mensagem ──────────────────────────────────────────────────────

export interface MessageTemplate {
  id: string
  title: string
  when: string
  body: string
}

// Cadência de 7 tentativas (1ª até a última): sempre com o nome do cliente e o
// carro que ele procura, e sempre terminando com uma pergunta — mensagem que
// pede resposta é mensagem que volta.
export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  { id: 'primeiro-contato', title: '1ª tentativa – primeiro contato', when: 'Até 5 min após o lead cair',
    body: '{saudacao}, {nome}! Tudo bem? Aqui é o {vendedor}, consultor da Unidas Seminovos.\n\nVi seu interesse no {veiculo}{preco}. Ele está disponível para você conhecer.\n\nPara eu já separar a melhor condição para você: a ideia é pagar à vista ou financiar? E tem algum carro para dar na troca?' },
  { id: 'tentativa-2', title: '2ª tentativa – mesmo dia', when: '+2 h, depois da ligação sem resposta',
    body: '{nome}, tentei te ligar agora há pouco, mas imagino que não era um bom momento.\n\nPara você não perder tempo, posso te mandar por aqui as fotos e um vídeo do {veiculo}, com todos os detalhes?' },
  { id: 'tentativa-3', title: '3ª tentativa – dia seguinte', when: 'D+1, de manhã',
    body: '{saudacao}, {nome}! Separei tudo sobre o {veiculo}{preco}: fotos, quilometragem e as condições de pagamento.\n\nPrefere que eu te ligue rapidinho, coisa de 2 minutos, ou te mando tudo por aqui mesmo?' },
  { id: 'tentativa-4', title: '4ª tentativa – visita', when: 'D+2 sem resposta',
    body: '{nome}, o {veiculo} está com bastante procura aqui na loja e eu não queria que você perdesse essa oportunidade.\n\nConsigo deixar um horário reservado para você ver o carro de perto, sem compromisso. Fica melhor para você durante a semana ou no sábado?' },
  { id: 'tentativa-5', title: '5ª tentativa – simulação', when: 'D+3 sem resposta',
    body: '{nome}, uma informação que pode te ajudar: dá para usar o seu carro atual na troca e financiar o restante numa parcela que caiba no seu bolso.\n\nPosso fazer uma simulação do {veiculo} sem compromisso? Quanto você pensa em dar de entrada?' },
  { id: 'tentativa-6', title: '6ª tentativa – opções parecidas', when: 'D+5 sem resposta',
    body: '{nome}, não quero te incomodar, só quero ter certeza de que você vai fazer um bom negócio. Se o {veiculo} não for exatamente o que você procura, tenho outras opções parecidas, revisadas e com procedência.\n\nO que pesa mais para você hoje: o preço, o ano ou a quilometragem?' },
  { id: 'ultima-tentativa', title: 'Última tentativa', when: 'D+7 sem resposta, antes de encerrar',
    body: '{nome}, como não consegui falar com você, esta é a minha última mensagem para não te incomodar.\n\nSe o {veiculo} ou outro seminovo da Unidas ainda fizer sentido, eu sigo à disposição e retomo na hora. Posso manter o seu atendimento aberto ou prefere que eu encerre por aqui?' },
  { id: 'retomar-combinado', title: 'Retomar (pediu para chamar depois)', when: 'No dia combinado com o cliente',
    body: '{saudacao}, {nome}! Como combinamos, estou voltando a falar com você sobre o {veiculo}. Ele continua disponível e consigo te passar todas as condições agora.\n\nFicou melhor para você conversar por aqui ou prefere que eu te ligue?' },
  { id: 'carro-vendido', title: 'Carro já vendido', when: 'Quando o anúncio já saiu do estoque',
    body: '{nome}, o {veiculo} que você viu acabou de ser vendido. Mas tenho opções parecidas na mesma faixa de preço, revisadas e com procedência.\n\nVocê prefere manter o mesmo modelo ou topa ver similares? Te mando as fotos agora.\n\nPosso te mandar?' },
  { id: 'qualificacao', title: 'Qualificação', when: 'Cliente respondeu, falta entender o perfil',
    body: 'Perfeito, {nome}! Para eu montar uma proposta certinha para o {veiculo}:\n\n1. Quanto pretende dar de entrada?\n2. Qual parcela fica confortável por mês?\n3. Vai dar algum carro na troca? Se sim, modelo, ano e km.\n\nConsegue me passar essas três informações para eu te retornar ainda hoje?' },
  { id: 'confirmar-visita', title: 'Confirmar visita', when: 'Assim que marcar o horário',
    body: 'Combinado, {nome}! Sua visita está confirmada {visita} na {loja}.\n\nVou deixar o {veiculo} separado para você. Se tiver carro na troca, traga junto que já avaliamos na hora. Você vem sozinho ou com mais alguém, para eu já deixar tudo pronto?' },
  { id: 'lembrete-visita', title: 'Lembrete no dia da visita', when: 'Manhã do dia agendado',
    body: '{saudacao}, {nome}! Passando para lembrar da sua visita {visita}. O {veiculo} já está separado te esperando.\n\nContinua de pé o nosso horário?' },
  { id: 'pos-visita', title: 'Pós-visita (não fechou)', when: 'Mesmo dia ou D+1 após a visita',
    body: '{nome}, obrigado pela visita! Fiquei pensando no que conversamos sobre o {veiculo}. Se for valor, entrada ou parcela, eu vejo o que consigo com a gerência.\n\nO que faltou para a gente fechar?' },
  { id: 'negociacao', title: 'Negociação / proposta', when: 'Cliente em negociação, esperando retorno',
    body: '{nome}, consegui avançar na sua proposta do {veiculo}. Tenho uma condição para te apresentar e ela vale por pouco tempo.\n\nQue horário fica bom para eu te ligar hoje?' },
  { id: 'pos-venda', title: 'Pós-venda e indicação', when: 'Após a entrega do carro',
    body: '{nome}, parabéns pelo {veiculo}! Foi um prazer te atender. Qualquer dúvida, conte comigo.\n\nTem algum amigo ou familiar procurando carro que eu possa ajudar com o mesmo cuidado?' },
]

/** Modelos antigos (tarefas já criadas) → modelo atual. */
export const TEMPLATE_ALIASES: Record<string, string> = { 'sem-resposta-2h': 'tentativa-2', 'sem-resposta-d1': 'tentativa-3' }

/** Modelo da N-ésima tentativa (1 = primeiro contato, 7 = última). */
export function templateDaTentativa(n: number): string {
  if (n <= 1) return 'primeiro-contato'
  if (n >= 7) return 'ultima-tentativa'
  return `tentativa-${n}`
}

/** Lista de modelos válida vinda da configuração do tenant, ou os padrões. */
export function sanitizeTemplates(raw: unknown): MessageTemplate[] {
  if (!Array.isArray(raw)) return DEFAULT_TEMPLATES
  const out: MessageTemplate[] = []
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue
    const r = t as Record<string, unknown>
    const id = String(r.id ?? '').trim().slice(0, 60)
    const title = txt(r.title, 80)
    const body = String(r.body ?? '').trim().slice(0, 2000)
    if (id && title && body) out.push({ id, title, when: txt(r.when, 120) ?? '', body })
  }
  return out.length ? out : DEFAULT_TEMPLATES
}

export function firstName(nome: string | null | undefined): string {
  const p = String(nome ?? '').trim().split(/\s+/)[0] ?? ''
  if (!p) return ''
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()
}

/** Parte de hora em São Paulo (0–23). */
function spHour(now: Date): number {
  return (now.getUTCHours() + 24 - 3) % 24
}

export function greeting(now: Date): string {
  const h = spHour(now)
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

export interface TemplateVars {
  nome?: string | null
  veiculo?: string | null
  valor?: number | null
  vendedor?: string | null
  loja?: string | null
  visita?: string | null
  now?: Date
}

/** Frase do 1º contato quando não se sabe o carro: pergunta o tipo. */
export const FRASE_SEM_VEICULO = 'Vi que você tem interesse em um seminovo da Unidas. Que tipo de carro você procura: hatch, sedã, SUV ou utilitário?'

export function renderTemplate(body: string, v: TemplateVars): string {
  const veiculo = veiculoValido(v.veiculo)
  let texto = body
  if (!veiculo) {
    // sem carro: no 1º contato pergunta o tipo; nos demais fala só "carro" e sem preço
    texto = texto.replace(/Vi seu interesse n[oa] \{veiculo\}\{preco\}\.(\s*Ele está disponível para você conhecer\.)?/g, FRASE_SEM_VEICULO)
  }
  const map: Record<string, string> = {
    nome: firstName(v.nome) || 'tudo bem',
    veiculo: veiculo || 'carro que você procurou',
    preco: veiculo && v.valor ? `, anunciado por R$ ${formatBrl(v.valor)}` : '',
    vendedor: firstName(v.vendedor) || 'seu consultor',
    loja: v.loja?.trim() || 'nossa loja',
    visita: v.visita?.trim() || 'no horário combinado',
    saudacao: greeting(v.now ?? new Date()),
  }
  return texto.replace(/\{(\w+)\}/g, (m, k: string) => (k in map ? map[k] : m))
}

// ── Cadência ─────────────────────────────────────────────────────────────────

export const CONTACT_RESULTS = {
  WHATSAPP_ENVIADO: 'WhatsApp enviado',
  LIGACAO_SEM_RESPOSTA: 'Ligação sem resposta',
  LIGACAO_MAL_SUCEDIDA: 'Ligação não completou',
  CONVERSOU: 'Conversou com o cliente',
  PEDIU_DEPOIS: 'Pediu para chamar depois',
  VISITA_AGENDADA: 'Visita agendada',
  PROPOSTA_ENVIADA: 'Proposta enviada',
  PEDIU_PARAR: 'Pediu para não receber mais contato',
  COMPROU_UNIDAS: 'Já comprou na Unidas',
  COMPROU_CONCORRENTE: 'Já comprou em outra loja',
  TELEFONE_ERRADO: 'Telefone errado ou inexistente',
  SEM_INTERESSE: 'Sem interesse',
} as const
export type ContactResult = keyof typeof CONTACT_RESULTS

export function isContactResult(v: unknown): v is ContactResult {
  return typeof v === 'string' && v in CONTACT_RESULTS
}

/** Tentativa sem retorno: conta na cadência das 7 tentativas. */
export const RESULTADOS_SEM_RESPOSTA: ContactResult[] = ['WHATSAPP_ENVIADO', 'LIGACAO_SEM_RESPOSTA', 'LIGACAO_MAL_SUCEDIDA']
/** Encerra o atendimento (lead perdido/descartado). */
export const RESULTADOS_QUE_ENCERRAM: ContactResult[] = ['SEM_INTERESSE', 'PEDIU_PARAR', 'COMPROU_UNIDAS', 'COMPROU_CONCORRENTE', 'TELEFONE_ERRADO']

const H = 3600_000
const SP_OFFSET = -3 * H

/** Data/hora em São Paulo → instante UTC. */
function spToUtc(y: number, m: number, d: number, h: number, min = 0): Date {
  return new Date(Date.UTC(y, m, d, h, min) - SP_OFFSET)
}
function spParts(t: Date) {
  const s = new Date(t.getTime() + SP_OFFSET)
  return { y: s.getUTCFullYear(), m: s.getUTCMonth(), d: s.getUTCDate(), h: s.getUTCHours(), min: s.getUTCMinutes(), dow: s.getUTCDay() }
}

const OPEN_H = 9
const CLOSE_H = 18

/** Empurra um instante para dentro do horário comercial (seg–sáb, 9h–18h, SP). */
export function intoBusinessHours(t: Date): Date {
  let p = spParts(t)
  let out = t
  if (p.h < OPEN_H) out = spToUtc(p.y, p.m, p.d, OPEN_H)
  else if (p.h >= CLOSE_H) out = spToUtc(p.y, p.m, p.d + 1, OPEN_H)
  p = spParts(out)
  if (p.dow === 0) out = spToUtc(p.y, p.m, p.d + 1, OPEN_H) // domingo → segunda 9h
  return out
}

/** Dia N a partir de hoje, às `hora` (SP), ajustado ao horário comercial. */
function dayAt(now: Date, plusDays: number, hora: number): Date {
  const p = spParts(now)
  return intoBusinessHours(spToUtc(p.y, p.m, p.d + plusDays, hora))
}

export interface NextStep {
  dueAt: Date
  title: string
  type: 'CALL' | 'WHATSAPP' | 'FOLLOW_UP'
  templateId: string | null
}

/**
 * Próximo contato conforme o resultado. `tentativasSemResposta` conta as
 * tentativas sem retorno ANTES desta (0 = esta é a primeira).
 * Retorna null quando a cadência acabou (sem interesse, ou as 7 tentativas esgotadas).
 * São 7 tentativas: 1ª (lead novo), +2h, D+1, D+2, D+3, D+5 e D+7.
 */
export function nextStep(result: ContactResult, tentativasSemResposta: number, now: Date, visitaEm?: Date | null): NextStep | null {
  switch (result) {
    case 'WHATSAPP_ENVIADO':
    case 'LIGACAO_SEM_RESPOSTA':
    case 'LIGACAO_MAL_SUCEDIDA': {
      const n = Math.max(0, tentativasSemResposta)
      // n = tentativas sem retorno antes desta; esta foi a (n+1)ª, a próxima é a (n+2)ª.
      if (n === 0) return { dueAt: intoBusinessHours(new Date(now.getTime() + 2 * H)), title: '2ª tentativa (+2h)', type: 'CALL', templateId: 'tentativa-2' }
      if (n === 1) return { dueAt: dayAt(now, 1, 10), title: '3ª tentativa (D+1, manhã)', type: 'CALL', templateId: 'tentativa-3' }
      if (n === 2) return { dueAt: dayAt(now, 1, 10), title: '4ª tentativa (D+2): visita', type: 'WHATSAPP', templateId: 'tentativa-4' }
      if (n === 3) return { dueAt: dayAt(now, 1, 10), title: '5ª tentativa (D+3): simulação', type: 'CALL', templateId: 'tentativa-5' }
      if (n === 4) return { dueAt: dayAt(now, 2, 10), title: '6ª tentativa (D+5): opções parecidas', type: 'WHATSAPP', templateId: 'tentativa-6' }
      if (n === 5) return { dueAt: dayAt(now, 2, 10), title: 'Última tentativa (D+7)', type: 'WHATSAPP', templateId: 'ultima-tentativa' }
      return null
    }
    case 'CONVERSOU':
      return { dueAt: dayAt(now, 1, 10), title: 'Retomar conversa (D+1)', type: 'WHATSAPP', templateId: 'qualificacao' }
    case 'PEDIU_DEPOIS':
      return { dueAt: dayAt(now, 2, 10), title: 'Retomar: cliente pediu para chamar depois', type: 'WHATSAPP', templateId: 'retomar-combinado' }
    case 'PROPOSTA_ENVIADA':
      return { dueAt: dayAt(now, 1, 11), title: 'Cobrar retorno da proposta', type: 'CALL', templateId: 'negociacao' }
    case 'VISITA_AGENDADA': {
      if (!visitaEm || Number.isNaN(visitaEm.getTime())) return { dueAt: dayAt(now, 1, 9), title: 'Confirmar visita', type: 'WHATSAPP', templateId: 'confirmar-visita' }
      const v = spParts(visitaEm)
      const lembrete = spToUtc(v.y, v.m, v.d, OPEN_H)
      // Visita hoje (ou lembrete já passou): lembrete 1h antes; senão às 9h do dia.
      const due = lembrete.getTime() > now.getTime() && visitaEm.getTime() - lembrete.getTime() >= H
        ? lembrete
        : new Date(Math.max(now.getTime(), visitaEm.getTime() - H))
      return { dueAt: due, title: 'Lembrete da visita', type: 'WHATSAPP', templateId: 'lembrete-visita' }
    }
    case 'SEM_INTERESSE':
    case 'PEDIU_PARAR':
    case 'COMPROU_UNIDAS':
    case 'COMPROU_CONCORRENTE':
    case 'TELEFONE_ERRADO':
      return null
  }
}

/** Dia seguinte (fuso de SP) às 23:00, no formato dd/mm 23:00. */
export function proximoContatoUnidas(now: Date): string {
  const p = spParts(now)
  const d = new Date(Date.UTC(p.y, p.m, p.d + 1))
  const z = (n: number) => String(n).padStart(2, '0')
  return `${z(d.getUTCDate())}/${z(d.getUTCMonth() + 1)} 23:00`
}

export function fmtSp(t: Date): string {
  const p = spParts(t)
  const z = (n: number) => String(n).padStart(2, '0')
  return `${z(p.d)}/${z(p.m + 1)} ${z(p.h)}:${z(p.min)}`
}

/** Nº da tentativa por extenso curto: 1 → "1ª tentativa", 7 → "última tentativa". */
export function rotuloTentativa(n: number): string {
  return n >= 7 ? 'última tentativa' : `${Math.max(1, n)}ª tentativa`
}

/**
 * Texto para colar na observação/agendamento do CRM da Unidas — escrito como
 * o vendedor escreveria: o que fez, o carro que o cliente procura, o que ele
 * disse e o próximo passo.
 */
export function buildCrmRecord(a: {
  now: Date
  result: ContactResult
  templateTitle?: string | null
  snapshot: Pick<UnidasLeadSnapshot, 'veiculo' | 'valorAnunciado' | 'veiculoVendido'>
  observacao?: string | null
  next: NextStep | null
  /** Nº desta tentativa sem retorno (1 a 7), quando for o caso. */
  tentativa?: number | null
  /** Resumo do encerramento (situação escolhida); substitui a frase padrão do resultado. */
  abertura?: string | null
}): string {
  const parts: string[] = []
  const t = a.tentativa ? ` (${rotuloTentativa(a.tentativa)})` : ''
  const acao: Record<ContactResult, string> = {
    WHATSAPP_ENVIADO: `Mandei mensagem no WhatsApp${t} e aguardo o retorno do cliente.`,
    LIGACAO_SEM_RESPOSTA: `Liguei para o cliente${t}, mas ele não atendeu.`,
    LIGACAO_MAL_SUCEDIDA: `Tentei ligar${t}, mas a ligação não completou (caixa postal, ocupado ou caiu).`,
    CONVERSOU: 'Conversei com o cliente.',
    PEDIU_DEPOIS: 'Falei com o cliente e ele pediu para eu chamar outro dia, que agora não consegue conversar.',
    VISITA_AGENDADA: 'Conversei com o cliente e agendamos uma visita à loja.',
    PROPOSTA_ENVIADA: 'Enviei a proposta para o cliente e aguardo o retorno.',
    PEDIU_PARAR: 'O cliente pediu para não receber mais mensagens nem ligações. Respeitei o pedido.',
    COMPROU_UNIDAS: 'O cliente contou que já comprou o carro dele aqui na Unidas, com outro atendimento.',
    COMPROU_CONCORRENTE: 'O cliente contou que já fechou a compra em outra loja.',
    TELEFONE_ERRADO: 'O número do cadastro está errado ou não existe; não consegui falar com o cliente.',
    SEM_INTERESSE: 'O cliente informou que não tem interesse no momento.',
  }
  parts.push(a.abertura?.trim() || acao[a.result])
  if (a.snapshot.veiculo && !(a.abertura && a.abertura.includes(a.snapshot.veiculo))) {
    const valor = a.snapshot.valorAnunciado ? `, anunciado por R$ ${formatBrl(a.snapshot.valorAnunciado)}` : ''
    parts.push(a.snapshot.veiculoVendido
      ? `Ele procura o ${a.snapshot.veiculo}${valor}; essa unidade já foi vendida e ofereci opções parecidas.`
      : RESULTADOS_QUE_ENCERRAM.includes(a.result) ? `Ele tinha interesse no ${a.snapshot.veiculo}${valor}.` : `Ele procura o ${a.snapshot.veiculo}${valor}.`)
  }
  const obs = a.observacao?.replace(/\s+/g, ' ').trim()
  if (obs) parts.push(`${obs.charAt(0).toUpperCase()}${obs.slice(1, 400)}${/[.!?]$/.test(obs) ? '' : '.'}`)
  // Na Unidas o agendamento é sempre Ligação no dia seguinte às 23:00 (regra do
  // vendedor); a cadência interna do AutoDrive segue nas tarefas.
  parts.push(a.next
    ? `Próximo contato: ligação em ${proximoContatoUnidas(a.now).replace(' ', ' às ')}.`
    : (RESULTADOS_QUE_ENCERRAM.includes(a.result) ? 'Encerro o atendimento.' : 'Fiz todas as tentativas sem retorno; encerro o atendimento.'))
  return parts.join(' ')
}
