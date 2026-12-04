// Financiamento › Acompanhe seu financiamento (CPF + nascimento → andamento).
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getSiteContext } from '@/lib/site/context'
import { SiteAcompanhar } from '@/components/site/SiteAcompanhar'

export const metadata: Metadata = { title: 'Acompanhe seu financiamento', robots: { index: false } }

export default async function AcompanharFinanciamento({ params }: { params: Promise<{ site: string }> }) {
  const { site } = await params
  const ctx = await getSiteContext(site)
  if (!ctx.on('financiamento')) notFound()
  return (
    <>
      <section className="page-hero"><div className="shell"><p className="eyebrow">Financiamento</p><h1>Acompanhe seu financiamento</h1><p>Veja em que etapa está a sua análise de crédito e envie o que estiver faltando.</p></div></section>
      <section className="shell section acp-wrap">
        <SiteAcompanhar site={site} whatsappHref={ctx.whatsapp() || null} />
      </section>
    </>
  )
}
