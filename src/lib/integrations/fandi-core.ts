// =============================================================================
// FANDI (grupounidas.fandi.com.br) — ficha do AutoDrive → valores do cadastro
// do FANDI. PURO (testado). Quem preenche é a extensão (fandi.js), tela a tela.
// Regras do Beto (03/12/2026): departamento sempre SEMINOVOS; residência
// própria, valor 700.000, reside desde 01/01/2010, tipo CASA; complemento sempre
// preenchido ("CS" quando não informado).
// Regra do Beto (05/12/2026): os dados que os bancos não usam mais saíram do
// formulário do site e vão SEMPRE com os valores fixos de FANDI_FIXOS
// (referência bancária, nacionalidade/naturalidade, imóvel, PEP, referência
// pessoal e CNH) — vale para toda ficha, mesmo a que já tinha esses dados.
// =============================================================================

import { fandiCargo, fandiFontePublica, fandiOrgao, vinculoDef } from './fandi-options'

export const FANDI_DEFAULTS = {
  departamento: 'SEMINOVOS',
  tipoResidencia: 'PRÓPRIA',
  valorImovel: '700.000,00',
  residenteDesde: '01/01/2010',
  complementoVazio: 'CS',
} as const

/** Valores fixos que a extensão SEMPRE lança no FANDI (regra do Beto, 05/12/2026). */
export const FANDI_FIXOS = {
  nacionalidade: 'Brasil',
  naturalidade: 'SÃO PAULO',
  naturalidadeUf: 'SP',
  tipoResidencia: 'PRÓPRIA',
  tipoImovel: 'CASA',
  residenteDesde: '01/01/2010',
  pep: 'NAO' as const,
  possuiCnh: 'SIM' as const,
  referencias: [{ nome: 'ALAIDE SOUZA', telefone: '(11) 97022-5689', relacao: 'AMIGO' }],
  bancos: [{ banco: 'C6', tipoConta: 'Corrente', agencia: '1111', agenciaDigito: '0', conta: '111111', contaDigito: '1', desde: '01/01/2020' }],
}

export interface FandiFicha {
  /** Identificação da ficha no AutoDrive (FI-2026-000123) — só para o painel. */
  codigo: string | null
  cpf: string            // 000.000.000-00
  nome: string
  nascimento: string     // dd/mm/aaaa
  sexo: 'Masculino' | 'Feminino' | ''
  celular: string        // (11) 90000-0000
  email: string
  mae: string
  pai: string
  rg: string
  rgOrgao: string
  rgUf: string
  rgEmissao: string      // dd/mm/aaaa
  estadoCivil: string
  escolaridade: string
  nacionalidade: string
  naturalidade: string
  naturalidadeUf: string
  cep: string            // 00000-000
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  uf: string
  tipoResidencia: string
  tipoImovel: string
  valorImovel: string
  residenteDesde: string
  /** Campos em que a regra padrão do Beto foi usada porque a ficha não tinha o dado. */
  padroes: string[]
  ocupacao: string
  /** Pessoa/parente politicamente exposto: 'SIM' | 'NAO'. */
  pep: 'SIM' | 'NAO'
  /** Ramo de atividade (FANDI): AGROPECUÁRIA | COMÉRCIO | INDÚSTRIA | PRESTAÇÃO DE SERVIÇOS. */
  ramo: string
  /** Fonte de renda (FANDI): EMPRESA PRIVADA | ECONOMIA MISTA | GOVERNO FEDERAL / ESTADUAL / MUNICIPAL | PESSOA FÍSICA. */
  fonteRenda: string
  profissao: string
  empresa: string
  empresaTelefone: string
  empresaCep: string
  empresaNumero: string
  empresaComplemento: string
  /** Possui CNH? (resposta do cliente; null = não respondido → a extensão marca Sim). */
  possuiCnh?: 'SIM' | 'NAO' | null
  /** CNPJ da empresa (empresário/sócio): 00.000.000/0000-00. */
  empresaCnpj: string
  admissao: string
  renda: string          // 1.234,56
  referencias: { nome: string; telefone: string; relacao: string }[]
  /** Referências bancárias (FANDI: banco, tipo de conta, agência + dígito, conta + dígito, cliente desde). */
  bancos: { banco: string; tipoConta: string; agencia: string; agenciaDigito: string; conta: string; contaDigito: string; desde: string }[]
  /** Campos importantes que a ficha do AutoDrive ainda não tem. */
  faltando: string[]
  /** Dados do veículo (tela 3 da operação). */
  veiculo?: FandiVeiculo | null
}

export type FandiEstoque = 'RAC' | 'FLEET'
/** Texto da opção "Estoque/Faturamento" no FANDI. */
export const FANDI_ESTOQUE: Record<FandiEstoque, string> = { RAC: 'ESTOQUE UNIDAS', FLEET: 'ESTOQUE OURO VERDE' }

export interface FandiVeiculo {
  estoque: string | null   // ESTOQUE UNIDAS | ESTOQUE OURO VERDE (escolhido no disparo)
  usado: boolean
  anoFabricacao: number | null
  anoModelo: number | null
  marca: string
  modelo: string
  versao: string
  titulo: string
  valor: string            // 1.234,56 — valor da ficha (o que o cliente simulou)
  /** Entrada lançada no FANDI: a real quando ≥ 20% do valor; senão 20% do valor (regra do Beto, 03/12/2026). */
  entrada: string
  /** Entrada que o cliente informou (para o relatório quando houve enquadramento). */
  entradaReal: string
  entradaEnquadrada: boolean
  /** Loja pediu para manter a entrada abaixo de 20% (vai a entrada do campo). */
  manterEntrada: boolean
  /** Prazo em meses (ficha.installments). */
  parcelas: number | null
  km: string
  placa: string
  cor: string
  chassi: string
  renavam: string
}

const num = (v: unknown) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }

/** Entrada mínima de 20% do valor do veículo (enquadramento). */
export function fandiEntrada(valor: unknown, entrada: unknown, manter = false): { entrada: string; entradaReal: string; entradaEnquadrada: boolean; manterEntrada: boolean } {
  const v = num(valor), e = num(entrada)
  const minimo = Math.ceil(v * 0.2 * 100) / 100
  // "Manter valor de entrada": vai a entrada do campo, mesmo abaixo de 20% (precisa ter entrada).
  if (manter && e > 0) return { entrada: fmtMoeda(e), entradaReal: fmtMoeda(e), entradaEnquadrada: false, manterEntrada: e < minimo }
  const enq = v > 0 && e < minimo
  return { entrada: fmtMoeda(enq ? minimo : e), entradaReal: fmtMoeda(e), entradaEnquadrada: enq, manterEntrada: false }
}

/** Ficha (proposal) + veículo do AutoDrive → tela "Dados do veículo" do FANDI. */
export function toFandiVeiculo(
  proposal: { vehicle?: string | null; vehicleValue?: unknown; downPayment?: unknown; installments?: number | null; manterEntrada?: boolean },
  v: { brand?: string | null; model?: string | null; version?: string | null; year?: number | null; modelYear?: number | null; km?: number | null; plate?: string | null; color?: string | null; chassi?: string | null; renavam?: string | null } | null,
  estoque: FandiEstoque | null,
): FandiVeiculo {
  const titulo = clean(proposal.vehicle) || [v?.brand, v?.model, v?.version].filter(Boolean).join(' ')
  const placa = clean(v?.plate).toUpperCase().replace(/[^A-Z0-9]/g, '')
  return {
    estoque: estoque ? FANDI_ESTOQUE[estoque] : null,
    usado: true,
    anoFabricacao: v?.year ?? null,
    anoModelo: v?.modelYear ?? v?.year ?? null,
    marca: upper(v?.brand),
    modelo: upper(v?.model),
    versao: upper(v?.version),
    titulo: upper(titulo),
    valor: fmtMoeda(proposal.vehicleValue),
    ...fandiEntrada(proposal.vehicleValue, proposal.downPayment, !!proposal.manterEntrada),
    parcelas: proposal.installments ?? null,
    km: v?.km ? String(Math.round(v.km)) : '',
    placa,
    cor: upper(v?.color),
    chassi: clean(v?.chassi).toUpperCase(),
    renavam: digits(v?.renavam),
  }
}

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()
const upper = (s: unknown) => clean(s).toLocaleUpperCase('pt-BR')

export function fmtCpf(v: unknown): string {
  const d = digits(v)
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d
}

export function fmtCep(v: unknown): string {
  const d = digits(v)
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d
}

/** Celular/telefone brasileiro: (11) 93471-8276 / (11) 4002-8922. Tira o 55 do começo. */
export function fmtFone(v: unknown): string {
  let d = digits(v)
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return d
}

/** Date | ISO | dd/mm/aaaa → dd/mm/aaaa (data civil, sem fuso). */
export function fmtData(v: unknown): string {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(v.trim())) return v.trim()
  const iso = v instanceof Date ? v.toISOString() : String(v)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

export function fmtMoeda(v: unknown): string {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''
}

/** Complemento é obrigatório no FANDI: vazio → "CS". */
export const fandiComplemento = (v: unknown) => upper(v) || FANDI_DEFAULTS.complementoVazio

const SEXO: Record<string, FandiFicha['sexo']> = { M: 'Masculino', MASCULINO: 'Masculino', F: 'Feminino', FEMININO: 'Feminino' }

// Textos exatos das listas do FANDI (cadastro do cliente, mapeado em 03/12/2026).
const ESTADO_CIVIL: Record<string, string> = {
  SOLTEIRO: 'SOLTEIRO(A)', SOLTEIRA: 'SOLTEIRO(A)', CASADO: 'CASADO(A)', CASADA: 'CASADO(A)', DIVORCIADO: 'DIVORCIADO(A)', DIVORCIADA: 'DIVORCIADO(A)',
  VIUVO: 'VIÚVO(A)', VIUVA: 'VIÚVO(A)', SEPARADO: 'SEPARADO JUDICIALMENTE', SEPARADA: 'SEPARADO JUDICIALMENTE', UNIAO_ESTAVEL: 'UNIÃO ESTÁVEL',
}

const ESCOLARIDADE: Record<string, string> = {
  FUNDAMENTAL: 'ENSINO FUNDAMENTAL', MEDIO: 'ENSINO MÉDIO', SUPERIOR_INCOMPLETO: 'ENSINO SUPERIOR INCOMPLETO', SUPERIOR: 'ENSINO SUPERIOR COMPLETO', POS: 'PÓS-GRADUAÇÃO',
}

/** Tipo de imóvel (FANDI): apartamento quando o complemento indica, senão casa. */
export function fandiTipoImovel(complemento: unknown): 'APARTAMENTO' | 'CASA' {
  return /\b(AP|APTO|APT|APARTAMENTO|BL|BLOCO|TORRE|T\d+)\b/i.test(String(complemento ?? '')) ? 'APARTAMENTO' : 'CASA'
}

/** "No imóvel desde" (dd/mm/aaaa) a partir do tempo de residência em meses. */
export function fandiDesde(meses: unknown, hoje = new Date()): string {
  const m = Math.trunc(Number(meses))
  if (!Number.isFinite(m) || m < 0 || meses === null || meses === undefined || meses === '') return ''
  const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - m, 1))
  return `01/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
}

// Vínculo empregatício do FANDI: APOSENTADO, ASSALARIADO, AUTÔNOMO, EMPRESÁRIO,
// FUNCIONÁRIO PÚBLICO, PRODUTOR RURAL, PROFISSIONAL LIBERAL.
const OCUPACAO: Record<string, string> = {
  APOSENTADO_PENSIONISTA: 'APOSENTADO', CLT: 'ASSALARIADO', ASSALARIADO: 'ASSALARIADO', EMPRESARIO: 'EMPRESÁRIO', AUTONOMO: 'AUTÔNOMO', APOSENTADO: 'APOSENTADO',
  // O FANDI não tem "PENSIONISTA" no vínculo: vai como APOSENTADO.
  PENSIONISTA: 'APOSENTADO', FUNCIONARIO_PUBLICO: 'FUNCIONÁRIO PÚBLICO', PROFISSIONAL_LIBERAL: 'PROFISSIONAL LIBERAL', PRODUTOR_RURAL: 'PRODUTOR RURAL',
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, '_')

/** Proponente (linha do Prisma ou objeto equivalente) → ficha do FANDI. `vinculo`: opção exata escolhida na ficha. */
export function toFandiFicha(p: Record<string, unknown>, codigo: string | null = null, vinculo: string | null = null): FandiFicha {
  const profissao = p.profissao ?? p.cargo
  const f: FandiFicha = {
    codigo,
    cpf: fmtCpf(p.cpf),
    nome: upper(p.nomeCompleto ?? p.nome),
    nascimento: fmtData(p.dataNascimento ?? p.nascimento),
    sexo: SEXO[fold(clean(p.sexo))] ?? '',
    celular: fmtFone(p.celular ?? p.telefone),
    email: clean(p.email).toLowerCase(),
    mae: upper(p.nomeMae ?? p.mae),
    pai: upper(p.nomePai ?? p.pai),
    rg: digits(p.rg) || clean(p.rg).toUpperCase(),
    rgOrgao: fandiOrgao(p.rgOrgao) || upper(p.rgOrgao),
    rgUf: upper(p.rgUf),
    rgEmissao: fmtData(p.rgDataEmissao ?? p.rgEmissao),
    estadoCivil: ESTADO_CIVIL[fold(clean(p.estadoCivil))] ?? upper(p.estadoCivil),
    escolaridade: ESCOLARIDADE[fold(clean(p.escolaridade))] ?? upper(p.escolaridade),
    nacionalidade: FANDI_FIXOS.nacionalidade,
    naturalidade: FANDI_FIXOS.naturalidade,
    naturalidadeUf: FANDI_FIXOS.naturalidadeUf,
    cep: fmtCep(p.cep),
    logradouro: upper(p.logradouro),
    numero: clean(p.numero).toUpperCase() || 'SN',
    complemento: fandiComplemento(p.complemento),
    bairro: upper(p.bairro),
    cidade: upper(p.cidade),
    uf: upper(p.estado ?? p.uf),
    tipoResidencia: FANDI_FIXOS.tipoResidencia,
    tipoImovel: FANDI_FIXOS.tipoImovel,
    valorImovel: FANDI_DEFAULTS.valorImovel,
    residenteDesde: FANDI_FIXOS.residenteDesde,
    padroes: [],
    ocupacao: vinculoDef(vinculo)?.label ?? OCUPACAO[fold(clean(p.occupation ?? p.ocupacao))] ?? upper(p.occupation ?? p.ocupacao),
    ramo: fandiRamo(p.atividade),
    fonteRenda: 'EMPRESA PRIVADA',
    pep: FANDI_FIXOS.pep,
    possuiCnh: FANDI_FIXOS.possuiCnh,
    profissao: fandiCargo(profissao) || upper(profissao),
    empresa: upper(p.empresaNome ?? p.empresa),
    empresaTelefone: fmtFone(p.empresaTelefone),
    empresaCep: fmtCep(p.empresaCep),
    empresaNumero: clean(p.empresaNumero).toUpperCase(),
    empresaComplemento: upper(p.empresaComplemento),
    empresaCnpj: fmtCnpj(p.empresaCnpj),
    admissao: fmtData(p.dataAdmissao ?? p.admissao),
    renda: fmtMoeda(p.renda),
    bancos: FANDI_FIXOS.bancos.map((b) => ({ ...b })),
    referencias: FANDI_FIXOS.referencias.map((r) => ({ ...r })),
    faltando: [],
  }
  const need: [keyof FandiFicha, string][] = [
    ['cpf', 'CPF'], ['nome', 'nome'], ['nascimento', 'nascimento'], ['sexo', 'sexo'], ['celular', 'celular'], ['email', 'e-mail'],
    ['mae', 'nome da mãe'], ['pai', 'nome do pai'], ['escolaridade', 'escolaridade'],
    ['rg', 'RG'], ['rgOrgao', 'órgão emissor'], ['rgUf', 'UF do RG'], ['rgEmissao', 'emissão do RG'], ['estadoCivil', 'estado civil'], ['cep', 'CEP'],
    ['renda', 'renda'], ['ocupacao', 'ocupação'], ['ramo', 'ramo de atividade'],
  ]
  f.faltando = need.filter(([k]) => !f[k]).map(([, label]) => label)
  if (f.profissao && !fandiCargo(f.profissao)) f.faltando.push(`profissão da lista do FANDI ("${f.profissao}" não existe lá)`)
  if (f.ocupacao === 'EMPRESÁRIO') { if (!f.empresaCnpj) f.faltando.push('CNPJ da empresa'); if (!f.admissao) f.faltando.push('sócio desde') }
  if (f.ocupacao === 'FUNCIONÁRIO PÚBLICO') {
    f.fonteRenda = fandiFontePublica(f.profissao, f.empresa)
    // Sem a esfera na ficha: vai como municipal (a mais comum) e o relatório do robô avisa para conferir.
    if (!f.fonteRenda) { f.fonteRenda = 'GOVERNO MUNICIPAL'; f.padroes.push('fonte de renda (GOVERNO MUNICIPAL — a ficha não diz se é municipal, estadual ou federal; confira)') }
  }
  if (!clean(p.complemento)) f.padroes.push('complemento (CS)')
  if (f.cpf.length !== 14) f.faltando = [...new Set(['CPF', ...f.faltando])]
  return f
}

const TIPO_CONTA: Record<string, string> = { CORRENTE: 'Corrente', POUPANCA: 'Poupança', SALARIO: 'Salário' }

/** Relação da referência pessoal (FANDI: AMIGO | PARENTE). */
export function fandiRelacao(v: unknown): 'AMIGO' | 'PARENTE' {
  return /(parent|m[aã]e|pai|irm|tio|tia|prim|filh|av[oóô]|esposa|esposo|marido|mulher|c[oô]njuge|sogr|cunhad|genro|nora|sobrinh|neto|neta)/i.test(String(v ?? '')) ? 'PARENTE' : 'AMIGO'
}

/** Ramo de atividade (FANDI) a partir do texto livre da ficha. */
/** 00.000.000/0000-00 (vazio se não tiver 14 dígitos). */
export function fmtCnpj(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : ''
}

export function fandiRamo(v: unknown): string {
  const t = fold(clean(v))
  if (!t) return ''
  if (/AGRO|RURAL|FAZENDA|PECUAR|AGRIC/.test(t)) return 'AGROPECUÁRIA'
  if (/INDUST|FABRIC|MANUFAT|METALUR/.test(t)) return 'INDÚSTRIA'
  if (/COMERC|LOJA|VAREJ|ATACAD|REVENDA|SUPERMERC|MERCADO/.test(t)) return 'COMÉRCIO'
  return 'PRESTAÇÃO DE SERVIÇOS'
}

/** "1234-5" → ["1234", "5"]; sem hífen, o dígito fica vazio. */
function splitDigito(v: unknown): [string, string] {
  const t = clean(v).replace(/\s/g, '')
  const m = /^(\d+)[-.\/](\w)$/.exec(t)
  return m ? [m[1], m[2].toUpperCase()] : [digits(t), '']
}

/** Data "cliente desde": aceita 2015, 01/2015 ou dd/mm/aaaa → dd/mm/aaaa. */
export function fandiDesdeTexto(v: unknown): string {
  const t = clean(v)
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t); if (m) return t
  m = /^(\d{1,2})\/(\d{4})$/.exec(t); if (m) return `01/${m[1].padStart(2, '0')}/${m[2]}`
  m = /^(\d{4})$/.exec(t); if (m) return `01/01/${m[1]}`
  return fmtData(v)
}

export function fandiBanco(r: Record<string, unknown>) {
  const [agencia, agenciaDigito] = splitDigito(r?.agencia)
  const [conta, contaDigito] = splitDigito(r?.conta)
  return { banco: upper(r?.banco), tipoConta: TIPO_CONTA[fold(clean(r?.tipo))] ?? 'CORRENTE', agencia, agenciaDigito, conta, contaDigito, desde: fandiDesdeTexto(r?.desde) }
}

/**
 * Texto "campo: valor" (uma linha por campo) → objeto de proponente. Serve para
 * o painel da extensão quando o cliente ainda não tem ficha no AutoDrive.
 */
export function parseFichaTexto(txt: string): Record<string, string> {
  const KEYS: Record<string, string> = {
    cpf: 'cpf', nome: 'nomeCompleto', nascimento: 'dataNascimento', nasc: 'dataNascimento', sexo: 'sexo', celular: 'celular', tel: 'celular', telefone: 'celular',
    email: 'email', 'e-mail': 'email', mae: 'nomeMae', 'mãe': 'nomeMae', pai: 'nomePai', rg: 'rg', 'estado civil': 'estadoCivil', escolaridade: 'escolaridade',
    cep: 'cep', numero: 'numero', 'número': 'numero', complemento: 'complemento', renda: 'renda', 'ocupação': 'occupation', ocupacao: 'occupation',
    profissao: 'profissao', 'profissão': 'profissao', empresa: 'empresaNome', admissao: 'dataAdmissao', 'admissão': 'dataAdmissao',
  }
  const out: Record<string, string> = {}
  for (const line of txt.split(/\r?\n/)) {
    const m = /^\s*([^:=]+?)\s*[:=]\s*(.*)$/.exec(line)
    if (!m) continue
    const k = KEYS[m[1].toLowerCase()]
    if (k && m[2].trim()) out[k] = m[2].trim()
  }
  return out
}
