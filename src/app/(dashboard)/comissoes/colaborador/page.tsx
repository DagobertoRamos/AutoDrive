'use client'

// Ficha de pagamentos do colaborador — /comissoes/colaborador?earner=…&aba=…
// (a tela mora em FichaColaborador; a gestão chega aqui pela lista).
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import FichaColaborador, { type Aba } from '@/components/comissoes/FichaColaborador'

function Conteudo() {
  const sp = useSearchParams()
  return <FichaColaborador key={sp.get('earner') ?? ''} earner={sp.get('earner') ?? ''} abaInicial={(sp.get('aba') as Aba | null) ?? 'extrato'} />
}

export default function ColaboradorPage() {
  return <Suspense fallback={null}><Conteudo /></Suspense>
}
