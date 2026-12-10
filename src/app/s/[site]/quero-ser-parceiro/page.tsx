// Quero ser parceiro: lojistas se cadastram para oferecer estoque ou buscar
// carros com a loja → CRM (lead "partner"). O item do menu e o atalho da home
// trazem para cá; aparece enquanto o bloco "Parceiros" da home estiver ligado.
// Com "Lojistas podem oferecer veículos" desligado no bloco, a página é só de
// compra: nada de oferecer estoque.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getSiteContext } from '@/lib/site/context'
import { SitePartnerForm } from '@/components/site/SiteServiceForms'

export async function generateMetadata({ params }: { params: Promise<{ site: string }> }): Promise<Metadata> {
  const ctx = await getSiteContext((await params).site)
  const offer = ctx.config.homeBlocks.find((b) => b.type === 'partners')?.offerVehicles !== false
  return offer
    ? { title: 'Quero ser parceiro', description: 'Lojista: cadastre sua loja para oferecer veículos ou encontrar carros para o seu estoque.' }
    : { title: 'Para lojistas', description: `Lojista: cadastre sua loja para comprar veículos da ${ctx.config.identity.name}.` }
}

export default async function SitePartner({ params }: { params: Promise<{ site: string }> }) {
  const { site } = await params
  const ctx = await getSiteContext(site)
  if (!ctx.blockOn('partners')) notFound()
  const block = ctx.config.homeBlocks.find((b) => b.type === 'partners')
  const name = ctx.config.identity.name
  const offer = block?.offerVehicles !== false
  return (
    <>
      <section className="page-hero"><div className="shell"><p className="eyebrow">{block?.eyebrow || 'Para lojistas e profissionais do setor'}</p><h1>{offer ? `Seja parceiro da ${name}.` : `Lojista, compre com a ${name}.`}</h1><p>{block?.text || (offer ? 'Se você tem veículos para oferecer ou procura carros para completar seu estoque, cadastre-se como parceiro.' : 'Cadastre sua loja para comprar os carros do nosso estoque.')}</p></div></section>
      <section className="shell section content-grid">
        <div className="prose">
          <h2>{block?.title || (offer ? 'Uma rede feita para o estoque girar.' : 'Carros para o seu estoque.')}</h2>
          <ul>
            {(block?.bullets.length ? block.bullets : offer ? ['Ofereça veículos do seu estoque', 'Informe os modelos que procura', 'Negociação acompanhada pela equipe'] : ['Informe os modelos que procura', 'Negociação acompanhada pela equipe']).map((t) => <li key={t}>{t}</li>)}
          </ul>
          <p>Depois do cadastro, a equipe confere os dados e chama você pelo WhatsApp para {offer ? 'combinar como a parceria funciona' : 'apresentar os carros e as condições'}.</p>
          {offer
            ? <div className="notice"><strong>Parceria entre profissionais</strong><p>Cada negociação é acompanhada pela equipe da {name}, com a documentação conferida antes de fechar.</p></div>
            : <div className="notice"><strong>Venda para lojistas</strong><p>Cadastro para empresas do setor. Nesta página você compra os carros da {name}; no momento não recebemos ofertas de estoque de lojistas.</p></div>}
          {offer && ctx.on('atacado') && <div className="finance-service-alternative"><h3>Quer comprar no atacado?</h3><p>Lojistas com CNPJ recebem as oportunidades de repasse antes da vitrine.</p><Link href={ctx.href('/atacado')} className="button button-outline">Conhecer o atacado</Link></div>}
        </div>
        <SitePartnerForm apiUrl={ctx.apiUrl} privacyHref={ctx.href('/privacidade')} whatsappHref={ctx.whatsapp()} buyOnly={!offer} />
      </section>
    </>
  )
}
