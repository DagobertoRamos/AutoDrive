// =============================================================================
// Listas do cadastro do cliente no FANDI (grupounidas.fandi.com.br), lidas do
// próprio FANDI em 29/12/2026 (Vínculo, Cargo, Ramo de atividade, Órgão emissor).
// O texto tem que ser IDÊNTICO ao de lá: a extensão escolhe a opção pelo texto.
// Os menus do site e do F&I saem daqui, e a ficha é convertida para estes nomes
// antes de ir ao robô. PURO (testado).
// =============================================================================

/** Sem acento, maiúsculas e só letras/números — para comparar textos. */
export const foldFandi = (s: unknown) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

/** Vínculo empregatício do FANDI e a natureza da ocupação equivalente no F&I (enum do banco). */
export const FANDI_VINCULOS = [
  { value: 'ASSALARIADO', label: 'ASSALARIADO', occupation: 'CLT' },
  { value: 'FUNCIONARIO_PUBLICO', label: 'FUNCIONÁRIO PÚBLICO', occupation: 'CLT' },
  { value: 'AUTONOMO', label: 'AUTÔNOMO', occupation: 'AUTONOMO' },
  { value: 'PROFISSIONAL_LIBERAL', label: 'PROFISSIONAL LIBERAL', occupation: 'AUTONOMO' },
  { value: 'EMPRESARIO', label: 'EMPRESÁRIO', occupation: 'EMPRESARIO' },
  { value: 'PRODUTOR_RURAL', label: 'PRODUTOR RURAL', occupation: 'AUTONOMO' },
  { value: 'APOSENTADO', label: 'APOSENTADO', occupation: 'APOSENTADO_PENSIONISTA' },
] as const
export type FandiVinculo = (typeof FANDI_VINCULOS)[number]['value']

export const vinculoDef = (v: unknown) => FANDI_VINCULOS.find((x) => x.value === v) ?? null

export const FANDI_RAMOS = ['COMÉRCIO', 'INDÚSTRIA', 'PRESTAÇÃO DE SERVIÇOS', 'AGROPECUÁRIA'] as const

export const FANDI_ORGAOS = [
  'SSP', 'SSP [NOVO RG]', 'DETRAN', 'OAB', 'MILITAR', 'CR', 'IFP', 'MAE', 'MEX', 'MMA', 'DPF', 'CRA', 'CRESS', 'CRB', 'CRC', 'CRECI', 'COREN', 'CREA',
  'CONRE', 'CRF', 'COFFITO', 'CRM', 'CRMV', 'OMB', 'CRN', 'CRO', 'CONFERP', 'CRP', 'CRQ', 'CONFERE', 'EST', 'CLA', 'DGPC', 'SPTC', 'SDS',
] as const

export const FANDI_CARGOS: readonly string[] = [
  'AÇOUGUEIRO', 'ACUPUNTURISTA', 'ADMINISTRADOR', 'ADOLESCENTE TRABALHADOR - BB', 'ADVOGADO', 'AERONAUTA', 'AEROVIÁRIO', 'AGENCIADOR DE PROPAGANDA',
  'AGENTE ADMINISTRATIVO', 'AGENTE COMUNITÁRIO DE SAÚDE', 'AGENTE DE SERVIÇOS FUNERÁRIOS E EMBALSAMADOR', 'AGENTE DE VIAGEM E GUIA DE TURISMO', 'AGRICULTOR',
  'AGRIMENSOR', 'AGRÔNOMO', 'AGROPECUARISTA', 'ALFAIATE', 'AMBULANTE', 'ANALISTA', 'ANALISTA DE SISTEMA', 'ANTIQUÁRIO', 'ANTROPÓLOGO', 'APICULTOR', 'APOSENTADO',
  'AQUICULTOR', 'ARMEIRO', 'ARQUEÓLOGO E MUSEÓLOGO', 'ARQUITETO OU PAISAGISTA', 'ARTESÃO', 'ARTISTA PLÁSTICO', 'ASSEMELHADOS', 'ASSISTENTE ADMINISTRATIVO',
  'ASSISTENTE SOCIAL', 'ASTRÓLOGO', 'ASTRÔNOMO', 'ATLETA PROFISSIONAL E TÉCNICO EM DESPORTOS', 'ATOR E DIRETOR DE ESPETÁCULOS PÚBLICOS', 'AUXILIAR DE ENFERMAGEM',
  'AUXILIAR DE ESCRITÓRIO E ASSEMELHADOS', 'AUXILIAR DE LABORATÓRIO E RAIOS X', 'AUXILIAR DE NUTRIÇÃO', 'AUXILIAR DE SERVIÇOS GERAIS', 'AVICULTOR',
  'BANCÁRIO E ECONOMIÁRIO', 'BIBLIOTECÁRIO OU ARQUIVISTA', 'BIOFÍSICO', 'BIÓLOGO OU BIOMÉDICO', 'BIOQUÍMICO', 'BOLSISTA MESTRADO/DOUTORADO', 'BOLSISTA OUTROS',
  'BOMBEIRO E INSTALADOR DE GÁS, ÁGUA, ESGOTO E ASSEMELHADOS', 'BORRACHEIRO', 'CABELEIREIRO', 'CANTOR E COMPOSITOR', 'CAPITALISTA/RENTISTA', 'CARTEIRO', 'CENÓGRAFO',
  'CERAMISTA', 'CHAVEIRO', 'COBRADOR DE TRANSPORTE COLETIVO', 'COMERCIÁRIO', 'COMUNICÓLOGO', 'CONSTRUTOR CIVIL', 'CONSULTOR LEGISLATIVO', 'CONTADOR',
  'COREÓGRAFO E BAILARINO', 'CORREGEDOR', 'CORRETOR', 'COSTUREIRO', 'COURO', 'COZINHEIRO, COPEIRO, GARÇOM, BARMEN E CAMAREIRO', 'DECORADOR', 'DEFENSOR PÚBLICO',
  'DELEGADO DE POLÍCIA', 'DEPUTADO ESTADUAL/DISTRITAL', 'DEPUTADO FEDERAL', 'DESEMBARGADOR', 'DESENHISTA', 'DESENHISTA COMERCIAL', 'DESENHISTA INDUSTRIAL',
  'DESENHISTA TÉCNICO', 'DESPACHANTE, INCLUSIVE O ADUANEIRO', 'DETETIVE PARTICULAR', 'DIPLOMATA', 'DIRETOR', 'DO LAR', 'ECOLOGISTA', 'ECONOMISTA',
  'ELETRICISTA E ASSEMELHADOS', 'ELETRICITÁRIO', 'EMPREGADO DOMÉSTICO', 'EMPRESÁRIO', 'EMPRESÁRIO E PRODUTOR DE ESPETÁCULOS PÚBLICOS', 'ENFERMEIRO', 'ENGENHEIRO',
  'ESCREVENTE/AUXILIAR DE CARTÓRIO', 'ESCRITOR', 'ESCULTOR/PINTOR OU ASSEMELHADO', 'ESTAGIÁRIO E ASSEMELHADOS', 'ESTATÍSTICO', 'ESTETICISTA',
  'ESTIVADOR, CARREGADOR, EMBALADOR E ASSEMELHADOS', 'ESTUDANTE', 'FARMACÊUTICO', 'FAXINEIRO', 'FEIRANTE', 'FERRAMENTEIRO', 'FERROVIÁRIO', 'FILÓLOGO',
  'FISCAL, AUDITOR E ASSEMELHADOS', 'FÍSICO', 'FISIOTERAPEUTA OU TERAPEUTA OCUPACIONAL', 'FLORICULTOR', 'FONOAUDIÓLOGO', 'FOTÓGRAFO', 'FRENTISTA', 'FUNILEIRO',
  'GARI OU VARREDOR DE LOGRADOUROS PÚBLICOS', 'GARIMPEIRO', 'GEÓGRAFO', 'GEÓLOGO', 'GERENTE', 'GOVERNADOR DE ESTADO/DISTRITO FEDERAL', 'HISTORIADOR', 'INDUSTRIÁRIO',
  'INSTRUTOR', 'JOALHEIRO E OURIVES', 'JORNALEIRO', 'JORNALISTA', 'JUIZ DE COMARCA/ELEITORAL', 'JUIZ DE DIREITO/DO TRABALHO', 'LANTERNEIRO E PINTOR DE VEÍCULOS',
  'LEILOEIRO, AVALIADOR E ASSEMELHADOS', 'LOCUTOR E COMENTARISTA DE RÁDIO E TELEVISÃO E RADIALISTA', 'MANICURE',
  'MAQUINISTA E FOGUISTA DE EMBARCAÇÕES, LOCOMOTIVAS E ASSEMELHADOS', 'MARCENEIRO E TRAB. ARTEFATOS DE MADEIRA', 'MARINHEIRO', 'MASSAGISTA', 'MATEMÁTICO E ATUÁRIO',
  'MECÂNICO DE MANUTENÇÃO DE MÁQUINAS INDUSTRIAIS', 'MECÂNICO DE MANUTENÇÃO DE VEÍCULOS AUTOMOTORES', 'MÉDICO', 'MENOR SEM ATIVIDADE', 'MERGULHADOR',
  'MESTRE E CONTRAMESTRE', 'METALÚRGICO E SIDERÚRGICO', 'METEOROLOGISTA', 'MILITAR EM GERAL', 'MINISTRO DE ESTADO', 'MISSIONÁRIO', 'MODELISTA E/OU CORTADOR - VESTUÁRIO',
  'MODELO DE MODAS', 'MODISTA', 'MOTOCICLISTA (TRANSP. DE MERCADORIAS) E/OU ASSEMELHADOS', 'MOTORISTA', 'MOTORISTA DE VEÍCULOS DE TRANSPORTE DE CARGA',
  'MOTORISTA DE VEÍCULOS DE TRANSPORTE DE PASSAGEIROS', 'MOTORISTA/OPERADOR DE MÁQUINAS PESADAS', 'MÚSICO', 'NUTRICIONISTA', 'OCEANÓGRAFO', 'ODONTÓLOGO',
  'OFICIAL DAS FORÇAS ARMADAS E FORÇAS AUXILIARES', 'OFICIAL DE JUSTIÇA', 'OLEIRO', 'OPERADOR DE COMPUTADORES', 'OPERADOR DE MÁQUINAS AGROPECUÁRIAS',
  'OPERADOR DE TELEMARKETING', 'ÓPTICO', 'ORNITÓLOGO', 'PADEIRO E CONFEITEIRO', 'PASTOR', 'PECUARISTA', 'PEDAGOGO', 'PEDREIRO', 'PENSIONISTA', 'PESCADOR',
  'PESCADOR COM FINS COMERCIAIS', 'PESQ./PRODUC. DE MUDAS OU SEMENTES FISCALIZADAS/CERTIFICADAS', 'PESQ./PRODUC. DE SÊMEM PARA INSEMINAÇÃO ARTIFICIAL',
  'PILOTO DE AERONAVES', 'PINTOR', 'POLICIAL CIVIL', 'PORTEIRO DE EDIFÍCIO, ASSESSORISTA E GARAGISTA', 'PORTUÁRIO', 'PREFEITO MUNICIPAL', 'PRESIDENTE DA REPÚBLICA',
  'PREST. SERV. DE INSEMINAÇÃO ARTIFICIAL EM IMÓVEL RURAL', 'PREST. SERV. MECANIZAD,NATURAL,RURAL INCLUSIVE PROTEÇÃO SOLO', 'PROCURADOR DA JUSTIÇA E ASSEMELHADOS',
  'PROFESSOR DE ENSINO DE PRIMEIRO E SEGUNDO GRAUS', 'PROFESSOR DE ENSINO SUPERIOR', 'PROFESSOR/DEMAIS', 'PROFISSIONAL DE LETRAS E ARTES', 'PROGRAMADOR DE SISTEMA',
  'PROMOTOR DE JUSTIÇA', 'PROMOTOR DE VENDAS E DEMONSTRADOR', 'PROTÉTICO', 'PSICÓLOGO', 'PUBLICITÁRIO', 'QUÍMICO', 'RADIOTÉCNICO', 'REDATOR', 'RELAÇÕES PÚBLICAS',
  'RELOJOEIRO', 'REPRESENTANTE COMERCIAL', 'RODOVIÁRIO', 'SACERDOTE', 'SALVA-VIDAS OU BOMBEIRO PARTICULAR/AUTÔNOMO',
  'SAPATEIRO E DEMAIS TRAB. DE CALÇADOS E ARTEFATOS DE COURO', 'SECRETÁRIO ESTADUAL', 'SECRETÁRIO FEDERAL', 'SECRETÁRIO MUNICIPAL',
  'SECRETÁRIO/ESTENÓGRAFO/DÁTIL/RECEP./TELEF. TRAB. E ASSEMELHADOS', 'SECURITÁRIO', 'SEGURANÇA/VIGILANTE', 'SENADOR DA REPÚBLICA', 'SERRALHEIRO',
  'SERVENTUÁRIO DE JUSTIÇA', 'SERVIDOR PÚBLICO ESTADUAL', 'SERVIDOR PÚBLICO FEDERAL', 'SERVIDOR PÚBLICO MUNICIPAL', 'SOCIÓLOGO', 'SUCATEIRO',
  'SUPERVISOR, INSPETOR E AGENTE DE COMPRAS E VENDAS', 'TABELIÃO/OFICIAL DE REGISTRO', 'TAPECEIRO', 'TAQUÍGRAFO', 'TAXISTA', 'TÉCNICO AGRÍCOLA', 'TÉCNICO DE BIOLOGIA',
  'TÉCNICO DE CONTABILIDADE E DE ESTATÍSTICA', 'TÉCNICO DE EDIFICAÇÕES', 'TÉCNICO DE ELETRICIDADE, ELETRÔNICA E TELECOMUNICAÇÕES', 'TÉCNICO DE ENFERMAGEM',
  'TÉCNICO DE INFORMÁTICA', 'TÉCNICO DE LABORATÓRIO E RAIOS-X', 'TÉCNICO DE MECÂNICA', 'TÉCNICO DE QUÍMICA', 'TÉCNICO EM ÁUDIO E CENOGRAFIA',
  'TÉCNICO EM SEGURANÇA DO TRABALHO', 'TÉCNICO INSTRUMENTISTA', 'TECNÓLOGO', 'TINTUREIRO', 'TIPÓGRAFO E DEMAIS TRABALHADORES DE ARTES GRÁFICAS', 'TOPÓGRAFO',
  'TORNEIRO MECÂNICO', 'TRAB. DE SERVIÇOS DE CONTABILIDADE, CAIXA E ASSEMELHADOS', 'TRABALHADOR DE CONSTRUÇÃO CIVIL', 'TRABALHADOR DE EXTRAÇÃO DE MINÉRIOS',
  'TRABALHADOR DE EXTRAÇÃO VEGETAL', 'TRABALHADOR DE FABRICAÇÃO DE PAPEL E PAPELÃO', 'TRABALHADOR DE FABRICAÇÃO DE PRODUTOS DE BORRACHA E PLÁSTICO',
  'TRABALHADOR DE FABRICAÇÃO DE ROUPAS', 'TRABALHADOR DE FABRICAÇÃO E PREPARAÇÃO DE ALIMENTOS E BEBIDA', 'TRABALHADOR DE INSTALAÇÕES DE PROCESSAMENTO QUÍMICO',
  'TRABALHADOR DE USINAGEM DE METAIS', 'TRABALHADOR FLORESTAL', 'TRABALHADOR INFORMAL', 'TRABALHADOR RURAL', 'TRADUTOR', 'VENDEDOR',
  'VENDEDOR DE COMÉRCIO VAREJISTA E ATACADISTA', 'VENDEDOR PRACISTA, REPRESENT. COMERCIAL E CAIXEIRO', 'VEREADOR', 'VETERINÁRIO OU ZOOTECNISTA', 'VIAJANTE',
  'VICE-GOVERNADOR DE ESTADO/DISTRITO FEDERAL', 'VICE-PREFEITO MUNICIPAL', 'VICE-PRESIDENTE DA REPÚBLICA', 'VIDRACEIRO', 'ZELADOR DE EDIFÍCIO',
]

/** Como o cliente costuma chamar a profissão → cargo do FANDI (ajuda a busca e converte fichas antigas). */
export const CARGO_APELIDOS: Record<string, string[]> = {
  'MOTOCICLISTA (TRANSP. DE MERCADORIAS) E/OU ASSEMELHADOS': ['motoboy', 'motofretista', 'entregador', 'mototaxista'],
  'MOTORISTA DE VEÍCULOS DE TRANSPORTE DE PASSAGEIROS': ['motorista de aplicativo', 'uber', 'motorista de ônibus'],
  'MOTORISTA DE VEÍCULOS DE TRANSPORTE DE CARGA': ['caminhoneiro', 'carreteiro', 'motorista de caminhão'],
  'ODONTÓLOGO': ['dentista'],
  'MECÂNICO DE MANUTENÇÃO DE VEÍCULOS AUTOMOTORES': ['mecânico', 'mecânico de automóveis'],
  'PROGRAMADOR DE SISTEMA': ['programador', 'desenvolvedor', 'desenvolvedor de software'],
  'TÉCNICO DE INFORMÁTICA': ['técnico em informática', 'técnico de ti'],
  'TÉCNICO DE ENFERMAGEM': ['técnico em enfermagem'],
  'SEGURANÇA/VIGILANTE': ['segurança', 'vigilante', 'vigia'],
  'DO LAR': ['dona de casa'],
  'EMPREGADO DOMÉSTICO': ['doméstica', 'empregada doméstica', 'diarista', 'babá'],
  'CABELEIREIRO': ['barbeiro', 'cabeleireira'],
  'PROFESSOR/DEMAIS': ['professor', 'professora'],
  'SECRETÁRIO/ESTENÓGRAFO/DÁTIL/RECEP./TELEF. TRAB. E ASSEMELHADOS': ['secretária', 'recepcionista', 'telefonista'],
  'TRAB. DE SERVIÇOS DE CONTABILIDADE, CAIXA E ASSEMELHADOS': ['caixa', 'operador de caixa'],
  'COZINHEIRO, COPEIRO, GARÇOM, BARMEN E CAMAREIRO': ['cozinheiro', 'cozinheira', 'garçom', 'garçonete', 'copeira', 'chef de cozinha'],
  'PORTEIRO DE EDIFÍCIO, ASSESSORISTA E GARAGISTA': ['porteiro', 'ascensorista', 'manobrista'],
  'BANCÁRIO E ECONOMIÁRIO': ['bancário', 'bancária'],
  'ELETRICISTA E ASSEMELHADOS': ['eletricista'],
  'TRABALHADOR DE CONSTRUÇÃO CIVIL': ['servente de pedreiro', 'ajudante de obras'],
  'SUPERVISOR, INSPETOR E AGENTE DE COMPRAS E VENDAS': ['supervisor', 'comprador'],
  'ESTIVADOR, CARREGADOR, EMBALADOR E ASSEMELHADOS': ['carregador', 'embalador', 'ajudante geral'],
  'PADEIRO E CONFEITEIRO': ['padeiro', 'confeiteira', 'confeiteiro'],
  'MARCENEIRO E TRAB. ARTEFATOS DE MADEIRA': ['marceneiro', 'carpinteiro'],
  'LANTERNEIRO E PINTOR DE VEÍCULOS': ['pintor automotivo', 'lanterneiro'],
  'ARQUITETO OU PAISAGISTA': ['arquiteto', 'arquiteta', 'paisagista'],
  'FISIOTERAPEUTA OU TERAPEUTA OCUPACIONAL': ['fisioterapeuta', 'terapeuta ocupacional'],
  'VETERINÁRIO OU ZOOTECNISTA': ['veterinário', 'veterinária'],
  'MILITAR EM GERAL': ['militar', 'policial militar', 'soldado'],
  'ESTAGIÁRIO E ASSEMELHADOS': ['estagiário', 'estagiária'],
  'AUXILIAR DE ESCRITÓRIO E ASSEMELHADOS': ['auxiliar administrativo', 'auxiliar de escritório'],
  'ANALISTA DE SISTEMA': ['analista de sistemas'],
  'EMPRESÁRIO': ['sócio', 'proprietário', 'empresária', 'comerciante'],
  'MÉDICO': ['médica'], 'ADVOGADO': ['advogada'], 'VENDEDOR': ['vendedora', 'consultor de vendas'], 'ENFERMEIRO': ['enfermeira'],
}

const CARGO_IDX = FANDI_CARGOS.map((name) => ({ name, key: foldFandi(name) }))
const APELIDO_IDX = new Map(Object.entries(CARGO_APELIDOS).flatMap(([name, l]) => l.map((a) => [foldFandi(a), name] as const)))

/** Texto da profissão → nome exato do FANDI, ou '' quando não dá para ter certeza. */
export function fandiCargo(v: unknown): string {
  const s = foldFandi(v)
  if (!s) return ''
  const igual = CARGO_IDX.find((c) => c.key === s)?.name ?? APELIDO_IDX.get(s)
  if (igual) return igual
  // "Vendedor de carros" → VENDEDOR: vale o cargo mais longo que é o começo do texto.
  return CARGO_IDX.filter((c) => s.startsWith(`${c.key} `)).sort((a, b) => b.key.length - a.key.length)[0]?.name ?? ''
}

/**
 * "Fonte de renda" do FANDI para FUNCIONÁRIO PÚBLICO: a esfera sai da profissão
 * escolhida e, se ela não diz, do nome do órgão. '' quando não dá para saber.
 */
export function fandiFontePublica(profissao: unknown, empresa: unknown): string {
  for (const s of [foldFandi(profissao), foldFandi(empresa)]) {
    if (/\b(MUNICIPAL|MUNICIPIO|PREFEITURA|PREFEITO|VEREADOR|CAMARA DE VEREADORES)\b/.test(s)) return 'GOVERNO MUNICIPAL'
    if (/\b(BANCO DO BRASIL|PETROBRAS|ECONOMIA MISTA)\b/.test(s)) return 'ECONOMIA MISTA'
    // O Distrito Federal é governo de estado; "ministro de Estado" é federal.
    if (/\b(DISTRITO FEDERAL|GDF)\b/.test(s)) return 'GOVERNO ESTADUAL'
    if (/\b(FEDERAL|MINISTRO|MINISTERIO|INSS|UNIAO|EXERCITO|MARINHA|AERONAUTICA|FORCA AEREA|FORCAS ARMADAS|SENADOR|SENADO|DIPLOMATA|PRESIDENTE DA REPUBLICA|CORREIOS)\b/.test(s)) return 'GOVERNO FEDERAL'
    if (/\b(ESTADUAL|ESTADO|GOVERNADOR|POLICIA MILITAR|POLICIAL MILITAR|POLICIA CIVIL|POLICIAL CIVIL|DETRAN|TRIBUNAL DE JUSTICA)\b/.test(s)) return 'GOVERNO ESTADUAL'
  }
  return ''
}

/** Busca do menu de profissões: todas as palavras digitadas, no nome ou no apelido. */
export function buscarCargos(q: string): readonly string[] {
  const words = foldFandi(q).split(' ').filter(Boolean)
  if (!words.length) return FANDI_CARGOS
  const first = words.join(' ')
  const peso = (name: string) => (foldFandi(name).startsWith(first) ? 0 : (CARGO_APELIDOS[name] ?? []).some((a) => foldFandi(a).startsWith(first)) ? 1 : 2)
  return FANDI_CARGOS
    .filter((name) => { const t = foldFandi(`${name} ${(CARGO_APELIDOS[name] ?? []).join(' ')}`); return words.every((w) => t.includes(w)) })
    .map((name) => ({ name, p: peso(name) })).sort((a, b) => a.p - b.p).map((x) => x.name)
}

/** Órgão emissor → opção do FANDI. Institutos de identificação/secretarias de segurança estaduais entram como SSP. */
export function fandiOrgao(v: unknown): string {
  const s = foldFandi(v)
  if (!s) return ''
  const igual = FANDI_ORGAOS.find((o) => foldFandi(o) === s)
  if (igual) return igual
  const sigla = s.split(' ')[0]
  if (['SSP', 'SESP', 'SEJUSP', 'SSPDS', 'IIRGD', 'PC', 'SJS', 'SEDS'].includes(sigla)) return 'SSP'
  return FANDI_ORGAOS.find((o) => o === sigla) ?? ''
}
