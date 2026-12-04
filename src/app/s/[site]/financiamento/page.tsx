// Financiamento (serviço padrão): simulação para os carros do estoque → CRM.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getSiteContext } from '@/lib/site/context'
import { listAllSiteVehicles, siteVehicleRef } from '@/lib/site/vehicles'
import { money } from '@/lib/site/listing-core'
import { SiteFinanceSimulator } from '@/components/site/SiteFinanceSimulator'

export const metadata: Metadata = { title: 'Financiamento' }

export default async function SiteFinancing({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ veiculo?: string }> }) {
  const [{ site }, sp] = await Promise.all([params, searchParams])
  const ctx = await getSiteContext(site)
  if (!ctx.on('financiamento')) notFound()
  // Estoque inteiro do site (antes só a 1ª página da vitrine, 24 carros).
  const items = (await listAllSiteVehicles(ctx.tenantId).catch(() => [])).filter((v) => v.state !== 'HIDDEN').sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
  const choices = items.map((v) => ({ id: v.id, label: `${v.title}${v.modelYear ? ` ${v.modelYear}` : ''} — ${money(v.price)}`, price: v.price ?? null, search: [v.brand, v.model, v.version, v.title, v.modelYear, v.year].filter(Boolean).join(' ') }))
  // Veículo vindo do anúncio que não está visível no site (ex.: reservado).
  if (sp.veiculo && !choices.some((c) => c.id === sp.veiculo)) {
    const v = await siteVehicleRef(ctx.tenantId, sp.veiculo).catch(() => null)
    if (v) choices.unshift({ id: v.id, label: `${v.title}${v.modelYear ? ` ${v.modelYear}` : ''} — ${money(v.price)}`, price: v.price ?? null, search: v.title })
  }
  return (
    <>
      <section className="page-hero"><div className="shell"><p className="eyebrow">Crédito facilitado</p><h1>Financiamento</h1><p>Simule em poucos segundos. Depois, nossa equipe busca as condições dos bancos parceiros para você.</p><p className="acp-cta-row"><a className="button button-outline acp-cta" href={ctx.href('/financiamento/acompanhar')}>Já fez a ficha? Acompanhe seu financiamento →</a></p></div></section>
      <section className="shell section fin-layout">
        <aside className="fin-aside">
          <h2>Como funciona</h2>
          <ol className="fin-how">
            <li><b>Escolha o carro</b><span>Do nosso estoque, com entrada e prazo.</span></li>
            <li><b>Seus dados</b><span>Nome, CPF, nascimento, contato e a autorização de consulta de crédito.</span></li>
            <li><b>Ficha cadastral</b><span>Documento, endereço, renda e referências: o que os bancos exigem para aprovar.</span></li>
            <li><b>Análise nos bancos</b><span>Nossa equipe confere e envia. Você recebe o retorno pelo WhatsApp.</span></li>
          </ol>
          <div className="notice"><strong>Crédito responsável</strong><p>Valores estimados não são aprovação. As condições finais dependem da análise dos bancos.</p></div>
          <a className="button acp-aside-btn" href={ctx.href('/financiamento/acompanhar')}>Acompanhe seu financiamento</a>
          <p className="fin-aside-safe">Dados protegidos pela LGPD e usados só para a sua análise de crédito.</p>
        </aside>
        <SiteFinanceSimulator simulateUrl={`/api/site/${encodeURIComponent(site)}/fi/simulate`} vehicles={choices} preselected={sp.veiculo} privacyHref={ctx.href('/privacidade')} whatsappHref={ctx.whatsapp()} />
      </section>
    </>
  )
}
