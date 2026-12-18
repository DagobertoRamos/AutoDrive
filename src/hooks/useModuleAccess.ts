'use client'

// =============================================================================
// useModuleAccess — permissão EFETIVA do colaborador nas telas.
// Cargo + liberação individual (ADM em Cadastros › Colaboradores) − bloqueio
// individual/da loja. Espelha canAccessModuleForUser das APIs, usando o mesmo
// /api/me/modules do menu (uma busca por carregamento de página).
// =============================================================================

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { canAccessModule, type Module } from '@/lib/permissions'

type MeModules = { disabled: string[]; open: string[] }

let cache: Promise<MeModules | null> | null = null

function loadMeModules(): Promise<MeModules | null> {
  if (!cache) {
    cache = fetch('/api/me/modules', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => (d?.success ? { disabled: d.disabled ?? [], open: d.open ?? [] } : null))
      .catch(() => null)
      .finally(() => { setTimeout(() => { cache = null }, 30_000) })
  }
  return cache
}

/** true se o usuário logado pode usar o módulo (cargo ou liberação individual). */
export function useModuleAccess(module: Module): boolean {
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role ?? ''
  const byRole = canAccessModule(role, module)
  const [me, setMe] = useState<MeModules | null>(null)

  useEffect(() => {
    if (!role) return
    let alive = true
    loadMeModules().then((m) => { if (alive) setMe(m) })
    return () => { alive = false }
  }, [role])

  if (!role) return false
  if (role === 'MASTER' || !me) return byRole
  if (me.disabled.includes(module)) return false
  return byRole || me.open.includes(module)
}
