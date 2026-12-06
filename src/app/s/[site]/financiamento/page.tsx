// Financiamento (serviço padrão): simulação para os carros do estoque → CRM.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getSiteContext } from '@/lib/site/context'
import { listAllSiteVehicles, siteVehicleRef } from '@/lib/site/vehicles'
import { money } from '@/lib/site/listing-core'
import { SiteFinanceSimulator } from '@/components/site/SiteFinanceSimulator'
import { loadRateTable } from '@/lib/finance/fi/rate-table'
import { DEFAULT_RATE_TABLE } from '@/lib/finance/fi/rate-table-core'

export const metadata: Metadata = { title: 'Financiamento' }

export default async function SiteFinancing({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ veiculo?: string }> }) {
  const [{ site }, sp] = await Promise.all([params, searchParams])
  const ctx = await getSiteContext(site)
  if (!ctx.on('financiamento')) notFound()
  // Estoque inteiro do site (antes só a 1ª página da vitrine, 24 carros).
  const items = (await listAllSiteVehicles(ctx.tenantId).catch(() => [])).filter((v) => v.state !== 'HIDDEN').sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
  const choices = items.map((v) => ({ id: v.id, label: `${v.title}${v.modelYear ? ` ${v.modelYear}` : ''} — ${money(v.price)}`, price: v.price ?? null, modelYear: v.modelYear ?? v.year ?? null, search: [v.brand, v.model, v.version, v.title, v.modelYear, v.year].filter(Boolean).join(' ') }))
  // Veículo vindo do anúncio que não está visível no site (ex.: reservado).
  if (sp.veiculo && !choices.some((c) => c.id === sp.veiculo)) {
    const v = await siteVehicleRef(ctx.tenantId, sp.veiculo).catch(() => null)
    if (v) choices.unshift({ id: v.id, label: `${v.title}${v.modelYear ? ` ${v.modelYear}` : ''} — ${money(v.price)}`, price: v.price ?? null, modelYear: v.modelYear ?? v.year ?? null, search: v.title })
  }
  const rates = (await loadRateTable(ctx.tenantId).catch(() => null))?.table ?? DEFAULT_RATE_TABLE
  return (
    <>
      <section className="page-hero fin-hero">
        <div className="shell">
          <div className="fin-hero-head">
            <div>
              <p className="eyebrow">Crédito facilitado</p>
              <h1>Financiamento</h1>
              <p className="fin-hero-sub">Simule em poucos segundos, conheça o valor das parcelas e acompanhe sua proposta online. Tudo de forma rápida, simples e segura.</p>
            </div>
            <a className="button button-outline acp-cta" href={ctx.href('/financiamento/acompanhar')}>Já fez a ficha? Acompanhe seu financiamento →</a>
          </div>
          <ol className="fin-how fin-how-hero" aria-label="Como funciona">
            <li><b>Escolha o carro</b><span>Do nosso estoque, com entrada e prazo.</span></li>
            <li><b>Seus dados</b><span>Nome, CPF, nascimento, contato e a autorização de consulta de crédito.</span></li>
            <li><b>Ficha cadastral</b><span>Documento, endereço, renda e referências: o que os bancos exigem para aprovar.</span></li>
            <li><b>Análise nos bancos</b><span>Nossa equipe confere e envia. Você recebe o retorno pelo WhatsApp.</span></li>
          </ol>
          <p className="fin-hero-note">Valores estimados não são aprovação: as condições finais dependem da análise dos bancos. Seus dados são protegidos pela LGPD e usados só para a análise de crédito.</p>
        </div>
      </section>
      <section className="shell section">
        <SiteFinanceSimulator simulateUrl={`/api/site/${encodeURIComponent(site)}/fi/simulate`} vehicles={choices} preselected={sp.veiculo} privacyHref={ctx.href('/privacidade')} whatsappHref={ctx.whatsapp()} rates={rates} />
      </section>
    </>
  )
}
