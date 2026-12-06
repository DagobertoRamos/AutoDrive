'use client'

// =============================================================================
// Configurações da Loja > F&I — hub (estrutura Fase 2).
// Reúne as áreas de configuração do F&I da loja. RBAC: financing.config
// (ADM/gestão/financeiro). A persistência real (credenciais criptografadas,
// prioridades, retornos) é a Fase 2b — depende dos models da Fase 4 + migration.
// =============================================================================

import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { Landmark, KeyRound, ListOrdered, Percent, Package, FileCheck2, ShieldCheck, Lock, ClipboardList, MailCheck, Calculator } from 'lucide-react'

const CONFIG_ROLES = ['MASTER', 'ADM', 'GERENTE_GERAL', 'GERENTE_ADMINISTRATIVO', 'FINANCEIRO']

const AREAS = [
  { href: '/financiamento/bancos', title: 'Bancos', desc: 'Bancos da loja, canal e conexão.', icon: Landmark },
  { href: '/configuracoes/fi/integracoes', title: 'Credenciais', desc: 'Acesso da loja a cada banco.', icon: KeyRound },
  { href: '/configuracoes/fi/taxas', title: 'Taxas e simulação', desc: 'Taxa por prazo, política, prestamista, tarifas e IOF.', icon: Calculator },
  { href: '/configuracoes/fi/regras', title: 'Exigências e privacidade', desc: 'Dados por banco e LGPD.', icon: ClipboardList },
  { href: '/configuracoes/fi/retornos', title: 'Regras comerciais', desc: 'Retorno por banco e prazo.', icon: Percent },
  { href: '/configuracoes/fi/prioridades', title: 'Prioridade dos bancos', desc: 'Ordem sugerida de envio.', icon: ListOrdered },
  { href: '/configuracoes/fi/produtos', title: 'Produtos F&I', desc: 'Garantia, seguro, proteção, rastreador.', icon: Package },
  { href: '/configuracoes/fi/documentos', title: 'Documentos', desc: 'Documentos pedidos por perfil.', icon: FileCheck2 },
  { href: '/configuracoes/fi/avisos', title: 'Avisos ao cliente', desc: 'E-mail de acompanhamento da ficha.', icon: MailCheck },
  { href: '/configuracoes/fi/permissoes', title: 'Permissões', desc: 'Quem pode cada ação do F&I.', icon: ShieldCheck },
]

export default function FiConfigHub() {
  const { data: session } = useSession()
  const role = (session?.user as { role?: string })?.role
  const allowed = !role || CONFIG_ROLES.includes(role)

  if (session && !allowed) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600"><Lock size={24} /></div>
        <div>
          <p className="text-lg font-semibold text-gray-800">Configuração restrita</p>
          <p className="mt-1 max-w-md text-sm text-gray-500">Acesso restrito à administração, gerência e financeiro.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Configurações do F&amp;I</h1>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {AREAS.map((a) => (
          <Link key={a.href} href={a.href} className="group rounded-xl border border-gray-200 bg-white p-4 shadow-card transition-colors hover:border-brand-300 hover:bg-brand-50/30">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><a.icon size={18} /></div>
            <p className="font-semibold text-gray-900 group-hover:text-brand-800">{a.title}</p>
            <p className="mt-0.5 text-xs text-gray-500">{a.desc}</p>
          </Link>
        ))}
      </div>
    </div>
  )
}
