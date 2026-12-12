// =============================================================================
// Lead criado no AutoDrive → Ficha Única (Unidas). Regras puras, sem banco.
// A extensão abre "Adicionar Leads → Cadastrar Lead", digita o celular e:
//   • a Unidas avisa "Já existe um lead com esse celular" → SIM → só vincula e
//     acrescenta as informações como comentário no lead que já existe;
//   • não existe → preenche o formulário (nome, mídia, estado, município, tipo
//     de lead, observações...) e salva.
// O código do lead na Unidas volta para o AutoDrive e o lead passa a ser um
// lead UNIDAS (o que for feito depois segue pela fila de sempre).
// =============================================================================

export interface DadosCriacaoUnidas {
  celular: string // 11 dígitos (DDD + número), sem +55
  nome: string
  email: string | null
  cpf: string | null
  midia: string // texto exato da opção "Mídia" da Unidas
  tipoLead: 'Telefone' | 'Presencial' | 'E-mail Cadastro Manual'
  uf: string
  municipio: string
  formaPagamento: 'A Vista' | 'Financiamento' | null
  financiar: boolean
  troca: boolean
  observacao: string
}

export interface PedidoCriacaoUnidas {
  pedidoEm: string
  tentativas: number
  ultimoErro: string | null
  dados: DadosCriacaoUnidas
}

export const MAX_TENTATIVAS_CRIAR = 5

/** Origem do lead no AutoDrive → opção "Mídia" da Ficha Única. */
const MIDIA_DA_ORIGEM: Record<string, string> = {
  INSTAGRAM: 'Instagram Vendedor',
  FACEBOOK: 'Facebook Vendedor',
  TIKTOK: 'TikTok Vendedor',
  OLX: 'OLX Vendedor',
  MERCADO_LIVRE: 'Mercado Livre Vendedor',
  WEBMOTORS: 'WebMotors',
  ICARROS: 'Icarros',
  MOBIAUTO: 'Mobi Auto',
  USADOSBR: 'UsadosBR',
  CHAVES_NA_MAO: 'Chaves na Mão',
  SOCARRAO: 'So Carrao',
  AUTOLINE: 'Autoline',
  SEMINOVOSBH: 'SeminovosBH',
  MEUCARRONOVO: 'Meu Carro Novo',
  COMPRECAR: 'CompreCar',
  WHATSAPP: 'Whatsapp',
  INDICACAO: 'Indicação',
  FEIRAO: 'Feirão',
  CLIENTE_NA_LOJA: 'Showroom',
  CLIENTE_LOJA: 'Recompra',
  POS_VENDA: 'Recompra',
  CARTEIRA: 'Prospecção Ativa',
  PLACA_FACHADA: 'Showroom',
  FILA_ATENDIMENTO: 'Showroom',
}
export const MIDIA_PADRAO = 'Loja Vendedor'

const PRESENCIAL = new Set(['CLIENTE_NA_LOJA', 'FILA_ATENDIMENTO', 'PLACA_FACHADA', 'FEIRAO'])

export function midiaDaOrigem(source: string | null | undefined): string {
  return MIDIA_DA_ORIGEM[String(source ?? '').toUpperCase()] ?? MIDIA_PADRAO
}

export function tipoLeadDaOrigem(source: string | null | undefined, temTelefone: boolean, temEmail: boolean): DadosCriacaoUnidas['tipoLead'] {
  if (PRESENCIAL.has(String(source ?? '').toUpperCase())) return 'Presencial'
  if (!temTelefone && temEmail) return 'E-mail Cadastro Manual'
  return 'Telefone'
}

/** Celular brasileiro com DDD (11 dígitos, começa com 9 depois do DDD); senão null. */
export function celularUnidas(phone: string | null | undefined): string | null {
  let d = String(phone ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2)
  if (d.length === 12 && d.startsWith('0')) d = d.slice(1)
  return /^[1-9]{2}9\d{8}$/.test(d) ? d : null
}

const limpa = (s: string | null | undefined, max = 900) => (s ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)

export function montarDadosCriacao(l: {
  name: string | null; phone: string | null; email: string | null; source: string | null
  cpf?: string | null; notes?: string | null; veiculo?: string | null; troca?: string | null
  financiar?: boolean; uf?: string | null; municipio?: string | null
}): DadosCriacaoUnidas | null {
  const celular = celularUnidas(l.phone)
  if (!celular) return null // a Ficha Única procura o lead pelo celular
  const email = (l.email ?? '').trim() || null
  const cpf = String(l.cpf ?? '').replace(/\D/g, '')
  const obs = [
    l.veiculo ? `Procura: ${limpa(l.veiculo, 120)}.` : '',
    l.troca ? `Tem carro para a troca: ${limpa(l.troca, 160)}.` : '',
    limpa(l.notes, 600),
  ].filter(Boolean).join(' ')
  return {
    celular,
    nome: limpa(l.name, 80) || 'Cliente',
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    cpf: cpf.length === 11 ? cpf : null,
    midia: midiaDaOrigem(l.source),
    tipoLead: tipoLeadDaOrigem(l.source, true, !!email),
    uf: (l.uf ?? '').trim().toUpperCase().slice(0, 2) || 'SP',
    municipio: limpa(l.municipio, 60) || 'Osasco',
    formaPagamento: l.financiar ? 'Financiamento' : null,
    financiar: !!l.financiar,
    troca: !!l.troca,
    observacao: obs.slice(0, 900),
  }
}

/** Comentário para o lead que já existia na Ficha Única (só acrescenta, não troca nada). */
export function comentarioLeadExistente(d: DadosCriacaoUnidas, vendedor?: string | null): string {
  const partes = [
    `${vendedor ? `${vendedor.split(/\s+/)[0]}: o` : 'O'} cliente ${d.nome} entrou em contato de novo.`,
    d.observacao,
    d.email ? `E-mail: ${d.email}.` : '',
  ].filter(Boolean)
  return partes.join(' ').slice(0, 480)
}

export function parsePedidoCriacao(raw: unknown): PedidoCriacaoUnidas | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as PedidoCriacaoUnidas
  return p.dados && typeof p.dados.celular === 'string' ? p : null
}

/** Resultado da extensão: sucesso encerra; erro conta tentativa e desiste no limite. */
export function aplicarResultadoCriacao(p: PedidoCriacaoUnidas, ok: boolean, erro: string | null): { pedido: PedidoCriacaoUnidas | null; desistiu: boolean } {
  if (ok) return { pedido: null, desistiu: false }
  const tentativas = p.tentativas + 1
  if (tentativas >= MAX_TENTATIVAS_CRIAR) return { pedido: null, desistiu: true }
  return { pedido: { ...p, tentativas, ultimoErro: (erro ?? '').slice(0, 200) || null }, desistiu: false }
}
