// Status da ficha na linguagem da loja + campos que podem estar errados (sem dependências de servidor: usado também na tela).

export const STATUS_LOJA = ['EM_ANALISE', 'APROVADO', 'REPROVADO', 'PRE_APROVADO', 'PENDENTE', 'FALHA', 'DADOS_INCOMPLETOS', 'DADOS_INVALIDOS', 'OUTROS'] as const
export type StatusLoja = typeof STATUS_LOJA[number]

export const STATUS_LOJA_LABEL: Record<StatusLoja, string> = {
  EM_ANALISE: 'Em análise', APROVADO: 'Aprovado', REPROVADO: 'Reprovado', PRE_APROVADO: 'Pré-aprovado', PENDENTE: 'Pendente',
  FALHA: 'Falha', DADOS_INCOMPLETOS: 'Dados incompletos', DADOS_INVALIDOS: 'Dados inválidos', OUTROS: 'Outros',
}

/** Campos que a loja pode apontar como errados/faltando. */
export const CAMPOS_FICHA: { key: string; label: string }[] = [
  { key: 'nome', label: 'Nome' }, { key: 'cpf', label: 'CPF' }, { key: 'rg', label: 'RG / documento' },
  { key: 'nascimento', label: 'Data de nascimento' }, { key: 'mae', label: 'Nome da mãe' },
  { key: 'telefone', label: 'Telefone / e-mail' }, { key: 'endereco', label: 'Endereço / CEP' },
  { key: 'comprovante_residencia', label: 'Comprovante de residência' }, { key: 'renda', label: 'Renda' },
  { key: 'comprovante_renda', label: 'Comprovante de renda' }, { key: 'empresa', label: 'Empresa / CNPJ / sócio desde' },
  { key: 'profissao', label: 'Profissão / ocupação' }, { key: 'referencias', label: 'Referências' },
  { key: 'banco', label: 'Dados bancários' }, { key: 'cnh', label: 'CNH' },
  { key: 'veiculo', label: 'Veículo / valor' }, { key: 'entrada', label: 'Entrada' }, { key: 'parcelas', label: 'Prazo / parcelas' },
]
export const CAMPO_LABEL = new Map(CAMPOS_FICHA.map((c) => [c.key, c.label]))

export function montarMotivo(status: StatusLoja, campos: string[], outroCampo?: string | null, observacao?: string | null): string {
  const nomes = [...campos.map((k) => CAMPO_LABEL.get(k) ?? k), outroCampo?.trim() || null].filter(Boolean) as string[]
  const partes: string[] = []
  if (nomes.length) partes.push(`${status === 'DADOS_INVALIDOS' ? 'Dados inválidos' : status === 'DADOS_INCOMPLETOS' ? 'Faltando' : 'Verificar'}: ${nomes.join(', ')}.`)
  if (observacao?.trim()) partes.push(observacao.trim())
  return partes.join(' ').slice(0, 500)
}

