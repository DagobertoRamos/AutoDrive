// =============================================================================
// FANDI (grupounidas.fandi.com.br) — ficha do AutoDrive → valores do cadastro
// do FANDI. PURO (testado). Quem preenche é a extensão (fandi.js), tela a tela.
// Regras do Beto (03/12/2026): departamento sempre SEMINOVOS; residência
// sempre própria, valor 600.000, reside desde 01/01/2010; complemento sempre
// preenchido ("CS" quando não informado).
// =============================================================================

export const FANDI_DEFAULTS = {
  departamento: 'SEMINOVOS',
  tipoResidencia: 'PRÓPRIA',
  valorImovel: '600.000,00',
  residenteDesde: '01/01/2010',
  complementoVazio: 'CS',
} as const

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
  valorImovel: string
  residenteDesde: string
  ocupacao: string
  profissao: string
  empresa: string
  empresaTelefone: string
  admissao: string
  renda: string          // 1.234,56
  referencias: { nome: string; telefone: string; relacao: string }[]
  /** Campos importantes que a ficha do AutoDrive ainda não tem. */
  faltando: string[]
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

const ESTADO_CIVIL: Record<string, string> = {
  SOLTEIRO: 'SOLTEIRO', SOLTEIRA: 'SOLTEIRO', CASADO: 'CASADO', CASADA: 'CASADO', DIVORCIADO: 'DIVORCIADO', DIVORCIADA: 'DIVORCIADO',
  VIUVO: 'VIÚVO', VIUVA: 'VIÚVO', SEPARADO: 'SEPARADO', SEPARADA: 'SEPARADO', UNIAO_ESTAVEL: 'UNIÃO ESTÁVEL', 'UNIAO ESTAVEL': 'UNIÃO ESTÁVEL',
}

const OCUPACAO: Record<string, string> = {
  CLT: 'ASSALARIADO', ASSALARIADO: 'ASSALARIADO', EMPRESARIO: 'EMPRESÁRIO', AUTONOMO: 'AUTÔNOMO', APOSENTADO: 'APOSENTADO',
  PENSIONISTA: 'PENSIONISTA', FUNCIONARIO_PUBLICO: 'FUNCIONÁRIO PÚBLICO', PROFISSIONAL_LIBERAL: 'PROFISSIONAL LIBERAL',
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, '_')

/** Proponente (linha do Prisma ou objeto equivalente) → ficha do FANDI. */
export function toFandiFicha(p: Record<string, unknown>, codigo: string | null = null): FandiFicha {
  const refs = Array.isArray(p.referencias) ? (p.referencias as Record<string, unknown>[]) : []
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
    rgOrgao: upper(p.rgOrgao),
    rgUf: upper(p.rgUf),
    rgEmissao: fmtData(p.rgDataEmissao ?? p.rgEmissao),
    estadoCivil: ESTADO_CIVIL[fold(clean(p.estadoCivil))] ?? upper(p.estadoCivil),
    escolaridade: upper(p.escolaridade),
    nacionalidade: upper(p.nacionalidade) || 'BRASILEIRA',
    naturalidade: upper(p.naturalidade),
    naturalidadeUf: upper(p.naturalidadeUf),
    cep: fmtCep(p.cep),
    logradouro: upper(p.logradouro),
    numero: clean(p.numero).toUpperCase() || 'SN',
    complemento: fandiComplemento(p.complemento),
    bairro: upper(p.bairro),
    cidade: upper(p.cidade),
    uf: upper(p.estado ?? p.uf),
    // Regra fixa (não usa o que a ficha disser).
    tipoResidencia: FANDI_DEFAULTS.tipoResidencia,
    valorImovel: FANDI_DEFAULTS.valorImovel,
    residenteDesde: FANDI_DEFAULTS.residenteDesde,
    ocupacao: OCUPACAO[fold(clean(p.occupation ?? p.ocupacao))] ?? upper(p.occupation ?? p.ocupacao),
    profissao: upper(p.profissao ?? p.cargo),
    empresa: upper(p.empresaNome ?? p.empresa),
    empresaTelefone: fmtFone(p.empresaTelefone),
    admissao: fmtData(p.dataAdmissao ?? p.admissao),
    renda: fmtMoeda(p.renda),
    referencias: refs.slice(0, 3).map((r) => ({ nome: upper(r?.nome), telefone: fmtFone(r?.telefone), relacao: upper(r?.relacao) })).filter((r) => r.nome),
    faltando: [],
  }
  const need: [keyof FandiFicha, string][] = [
    ['cpf', 'CPF'], ['nome', 'nome'], ['nascimento', 'nascimento'], ['sexo', 'sexo'], ['celular', 'celular'], ['email', 'e-mail'],
    ['mae', 'nome da mãe'], ['rg', 'RG'], ['estadoCivil', 'estado civil'], ['cep', 'CEP'], ['renda', 'renda'], ['ocupacao', 'ocupação'],
  ]
  f.faltando = need.filter(([k]) => !f[k]).map(([, label]) => label)
  if (f.cpf.length !== 14) f.faltando = [...new Set(['CPF', ...f.faltando])]
  return f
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
