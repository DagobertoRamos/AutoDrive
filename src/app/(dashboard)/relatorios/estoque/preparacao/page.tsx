import { redirect } from 'next/navigation'

// Endereço antigo: o relatório agora é um só, com filtros e abas.
export default function Page() {
  redirect('/relatorios/estoque?aba=preparacao')
}
