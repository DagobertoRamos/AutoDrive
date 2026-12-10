'use client'

// =============================================================================
// Meu Extrato — AutoDrive
//   Gestão (vê a loja toda): lista dos colaboradores com o valor a pagar e a
//   provisão; clicar abre a ficha de cada um.
//   Demais: a própria ficha — extrato bancário (data, hora, descrição, saldo),
//   provisão das fichas não faturadas, prévia, trimestral e histórico.
// =============================================================================

import Link from 'next/link'
import { useSession } from 'next-auth/react'
import ColaboradoresLista from '@/components/comissoes/ColaboradoresLista'
import FichaColaborador from '@/components/comissoes/FichaColaborador'

// espelha VE_TODOS (src/lib/commission/alvo.ts)
const VE_TODOS = new Set(['MASTER', 'ADM', 'GERENTE_GERAL', 'FINANCEIRO'])

export default function ExtratoComissoesPage() {
  const { data: session, status } = useSession()
  if (status === 'loading') return <div className="space-y-3"><div className="h-6 w-60 animate-pulse rounded bg-gray-200" /><div className="h-40 animate-pulse rounded-xl bg-gray-100" /></div>

  if (VE_TODOS.has(String(session?.user?.role ?? ''))) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Pagamentos dos colaboradores</h1>
            <p className="mt-0.5 text-sm text-gray-500">Clique no colaborador para ver o extrato, o resumo, o trimestral e o histórico.</p>
          </div>
          <Link href="/comissoes/lancamentos" className="btn-secondary text-xs">Todos os lançamentos</Link>
        </div>
        <ColaboradoresLista />
      </div>
    )
  }
  return <FichaColaborador voltar={false} />
}
