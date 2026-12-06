// Estoque do site da loja (porta de /veiculos do dagobertoeasycar).
import type { Metadata } from 'next'
import Link from 'next/link'
import { getSiteContext } from '@/lib/site/context'
import { listSiteVehicles, siteBrandCounts, siteFilterOptions, SITE_PAGE_SIZE, type SiteFilters } from '@/lib/site/vehicles'
import { canonicalBrand } from '@/lib/site/brands-core'
import { SiteBrandStrip } from '@/components/site/SiteBrandStrip'
import { SiteVehicleCard } from '@/components/site/SiteVehicleCard'
import { SiteDropdownAutoClose } from '@/components/site/SiteDropdownAutoClose'
import { Suspense } from 'react'
import { fuelLabel, money, transmissionLabel } from '@/lib/site/listing-core'
import { bodyLabel, isAutomatic, parseBodies } from '@/lib/site/search-core'

export const metadata: Metadata = { title: 'Estoque' }

const PRICE_OPTIONS = [20000, 30000, 40000, 50000, 60000, 70000, 80000, 90000, 100000, 120000, 150000, 200000, 250000, 300000, 500000]
const KM_OPTIONS = [10000, 20000, 30000, 50000, 70000, 100000, 150000]
const priceLabel = (p: number) => `R$ ${(p / 1000).toLocaleString('pt-BR')} mil`
const SORT_OPTIONS = [
  { value: 'recent', label: 'Mais recentes' }, { value: 'price_asc', label: 'Menor preço' }, { value: 'price_desc', label: 'Maior preço' },
  { value: 'year_desc', label: 'Ano mais novo' }, { value: 'year_asc', label: 'Ano mais antigo' }, { value: 'km_asc', label: 'Menor km' }, { value: 'name', label: 'Marca/Modelo' },
]
const int = (v?: string) => (v && /^\d+$/.test(v) ? parseInt(v, 10) : undefined)
/** Páginas a mostrar: 1, …, atual±2, …, última (0 = reticências). Com ~70 páginas, listar todas quebra a barra. */
function pageWindow(page: number, total: number): number[] {
  const set = new Set([1, total, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= total))
  const sorted = [...set].sort((a, b) => a - b)
  return sorted.flatMap((n, i) => (i && n - sorted[i - 1] > 1 ? [0, n] : [n]))
}

export default async function SiteStock({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ site }, rawSp] = await Promise.all([params, searchParams])
  // Caixas de seleção repetem a chave (body=suv&body=sedan): vira "suv,sedan".
  const sp: Record<string, string> = Object.fromEntries(Object.entries(rawSp).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v ?? '']))
  const ctx = await getSiteContext(site)
  const listHref = ctx.href('/veiculos')
  const filters: SiteFilters = {
    q: sp.q || '', brand: (sp.brand && canonicalBrand(sp.brand)?.slug) || sp.brand || '', fuel: sp.fuel || '', transmission: sp.transmission || '',
    yearMin: int(sp.yearMin), yearMax: int(sp.yearMax), priceMin: int(sp.priceMin), priceMax: int(sp.priceMax),
    type: sp.type === 'cars' || sp.type === 'motorcycles' ? sp.type : undefined, sort: sp.sort || 'recent', page: int(sp.p) ?? 1,
    uf: (sp.uf || '').toUpperCase().slice(0, 2), city: (sp.city || '').slice(0, 80),
    body: parseBodies(sp.body), color: (sp.color || '').slice(0, 30), kmMax: int(sp.kmMax), promo: sp.promo === '1', inspected: sp.inspected === '1',
  }
  if (filters.body?.length) sp.body = filters.body.join(',')
  const [{ items, total, bodies }, opts, brands] = await Promise.all([
    listSiteVehicles(ctx.tenantId, filters).catch(() => ({ items: [], total: 0, bodies: [] })),
    siteFilterOptions(ctx.tenantId).catch(() => ({ brands: [], fuels: [], transmissions: [], years: [], ufs: [] as string[], cities: [] as { city: string; uf: string }[], hasAutomatic: false, colors: [] as string[], hasPromo: false, hasInspected: false, hasKm: false })),
    siteBrandCounts(ctx.tenantId).catch(() => []),
  ])
  const totalPages = Math.ceil(total / SITE_PAGE_SIZE)
  const page = filters.page ?? 1
  const hasFilters = !!(filters.brand || filters.fuel || filters.transmission || filters.yearMin || filters.yearMax || filters.priceMin || filters.priceMax || filters.type || filters.uf || filters.city
    || filters.body?.length || filters.color || filters.kmMax || filters.promo || filters.inspected)
  // Câmbio: "Automático (todos)" junta automático, CVT, automatizado...; os específicos só se houver mais de um tipo.
  const specificAuto = opts.transmissions.filter((t) => isAutomatic(t))
  const brandLabel = opts.brands.find((b) => b.value === filters.brand)?.label || filters.brand || ''
  // Cidade depende do estado (como no site da Unidas): sem estado, lista todas com a UF.
  const cityOpts = opts.cities.filter((c) => !filters.uf || c.uf === filters.uf)
  const buildHref = (over: Record<string, string>) => {
    const merged: Record<string, string> = { ...sp, ...over }
    Object.keys(merged).forEach((k) => { if (!merged[k] || merged[k] === '0') delete merged[k] })
    const qs = new URLSearchParams(merged).toString()
    return `${listHref}${qs ? `?${qs}` : ''}`
  }
  const hidden = (names: string[]) => names.map((n) => sp[n] ? <input key={n} type="hidden" name={n} value={sp[n]} /> : null)
  const toggleBody = (slug: string) => {
    const cur = filters.body ?? []
    return buildHref({ body: (cur.includes(slug) ? cur.filter((b) => b !== slug) : [...cur, slug]).join(','), p: '1' })
  }
  // Filtros ativos em "etiquetas" com × para tirar um de cada vez.
  const chips: { label: string; href: string }[] = [
    ...(filters.q ? [{ label: `"${filters.q}"`, href: buildHref({ q: '', p: '1' }) }] : []),
    ...(filters.body ?? []).map((b) => ({ label: bodyLabel(b), href: toggleBody(b) })),
    ...(filters.brand ? [{ label: brandLabel, href: buildHref({ brand: '', p: '1' }) }] : []),
    ...(filters.uf ? [{ label: filters.uf, href: buildHref({ uf: '', city: '', p: '1' }) }] : []),
    ...(filters.city ? [{ label: filters.city, href: buildHref({ city: '', p: '1' }) }] : []),
    ...(filters.transmission ? [{ label: filters.transmission === 'auto' ? 'Automático' : transmissionLabel(filters.transmission), href: buildHref({ transmission: '', p: '1' }) }] : []),
    ...(filters.fuel ? [{ label: fuelLabel(filters.fuel), href: buildHref({ fuel: '', p: '1' }) }] : []),
    ...(filters.color ? [{ label: filters.color, href: buildHref({ color: '', p: '1' }) }] : []),
    ...(filters.priceMin ? [{ label: `A partir de ${money(filters.priceMin)}`, href: buildHref({ priceMin: '', p: '1' }) }] : []),
    ...(filters.priceMax ? [{ label: `Até ${money(filters.priceMax)}`, href: buildHref({ priceMax: '', p: '1' }) }] : []),
    ...(filters.yearMin ? [{ label: `Ano a partir de ${filters.yearMin}`, href: buildHref({ yearMin: '', p: '1' }) }] : []),
    ...(filters.yearMax ? [{ label: `Ano até ${filters.yearMax}`, href: buildHref({ yearMax: '', p: '1' }) }] : []),
    ...(filters.kmMax ? [{ label: `Até ${filters.kmMax.toLocaleString('pt-BR')} km`, href: buildHref({ kmMax: '', p: '1' }) }] : []),
    ...(filters.promo ? [{ label: 'Em promoção', href: buildHref({ promo: '', p: '1' }) }] : []),
    ...(filters.inspected ? [{ label: 'Periciados', href: buildHref({ inspected: '', p: '1' }) }] : []),
  ]

  return (
    <>
      <section className="page-hero"><div className="shell"><p className="eyebrow">Estoque {ctx.config.identity.name}</p><h1>Encontre seu próximo veículo</h1><p>Use a busca e os filtros para encontrar a melhor oportunidade.</p></div></section>
      <section className="shell section">
        <SiteBrandStrip items={brands.map((b) => ({ ...b, active: filters.brand === b.slug, href: buildHref({ brand: filters.brand === b.slug ? '' : b.slug, p: '1' }) }))} />
        {bodies.length > 1 && (
          <nav className="body-chips" aria-label="Carroceria">
            <Link href={buildHref({ body: '', p: '1' })} className={!filters.body?.length ? 'active' : ''}>Todas</Link>
            {bodies.map((b) => (
              <Link key={b.slug} href={toggleBody(b.slug)} className={filters.body?.includes(b.slug) ? 'active' : ''} aria-pressed={filters.body?.includes(b.slug)}>
                {b.label}<span>{b.count}</span>
              </Link>
            ))}
          </nav>
        )}
        <div className="filter-bar">
          <nav className="vehicle-type-switch" aria-label="Tipo de veículo">
            <Link href={buildHref({ type: '', p: '1' })} className={!filters.type ? 'active' : ''}>Todos</Link>
            <Link href={buildHref({ type: 'cars', p: '1' })} className={filters.type === 'cars' ? 'active' : ''}>Carros</Link>
            <Link href={buildHref({ type: 'motorcycles', p: '1' })} className={filters.type === 'motorcycles' ? 'active' : ''}>Motos</Link>
          </nav>
          <form className="search-box" action={listHref}>
            <input name="q" defaultValue={filters.q} placeholder="Pesquisar..." aria-label="Buscar veículo" />
            <button type="submit" className="search-btn" aria-label="Buscar">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
            </button>
            {hidden(['brand', 'fuel', 'transmission', 'type', 'yearMin', 'yearMax', 'priceMin', 'priceMax', 'uf', 'city', 'body', 'color', 'kmMax', 'promo', 'inspected'])}
            {filters.sort && filters.sort !== 'recent' && <input type="hidden" name="sort" value={filters.sort} />}
          </form>
          <details className="filter-dropdown">
            <summary className={`filter-btn${hasFilters ? ' active' : ''}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
              Filtrar{hasFilters ? ' *' : ''}
            </summary>
            <div className="filter-panel filter-panel-wide">
              <form action={listHref}>
                {hidden(['q', 'type'])}
                {filters.sort && filters.sort !== 'recent' && <input type="hidden" name="sort" value={filters.sort} />}
                {bodies.length > 0 && (
                  <fieldset className="filter-group filter-checks">
                    <legend>Carroceria</legend>
                    <div className="check-pills">
                      {bodies.map((b) => (
                        <label key={b.slug} className="check-pill"><input type="checkbox" name="body" value={b.slug} defaultChecked={filters.body?.includes(b.slug)} /><span>{b.label}</span></label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <div className="filter-grid">
                  {opts.ufs.length > 0 && <div className="filter-group"><label>Estado</label><select name="uf" defaultValue={filters.uf}><option value="">Todos</option>{opts.ufs.map((u) => <option key={u} value={u}>{u}</option>)}</select></div>}
                  {opts.ufs.length > 0 && <div className="filter-group"><label>Cidade</label><select name="city" defaultValue={filters.city}><option value="">Todas</option>{cityOpts.map((c) => <option key={`${c.uf}-${c.city}`} value={c.city}>{filters.uf ? c.city : `${c.city} - ${c.uf}`}</option>)}</select></div>}
                  <div className="filter-group"><label>Marca</label><select name="brand" defaultValue={filters.brand}><option value="">Todas</option>{opts.brands.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</select></div>
                  <div className="filter-group"><label>Câmbio</label><select name="transmission" defaultValue={filters.transmission}>
                    <option value="">Todos</option>
                    {opts.hasAutomatic && <option value="auto">Automático (todos)</option>}
                    {opts.transmissions.filter((t) => !isAutomatic(t)).map((t) => <option key={t} value={t}>{transmissionLabel(t)}</option>)}
                    {specificAuto.length > 1 && specificAuto.map((t) => <option key={t} value={t}>Só {transmissionLabel(t)}</option>)}
                  </select></div>
                  <div className="filter-group"><label>Combustível</label><select name="fuel" defaultValue={filters.fuel}><option value="">Todos</option>{opts.fuels.map((f) => <option key={f} value={f}>{fuelLabel(f)}</option>)}</select></div>
                  {opts.colors.length > 0 && <div className="filter-group"><label>Cor</label><select name="color" defaultValue={filters.color}><option value="">Todas</option>{opts.colors.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>}
                  <div className="filter-group"><label>Preço mínimo</label><select name="priceMin" defaultValue={filters.priceMin?.toString() ?? ''}><option value="">Sem mín.</option>{PRICE_OPTIONS.map((p) => <option key={p} value={p}>{priceLabel(p)}</option>)}</select></div>
                  <div className="filter-group"><label>Preço máximo</label><select name="priceMax" defaultValue={filters.priceMax?.toString() ?? ''}><option value="">Sem máx.</option>{PRICE_OPTIONS.map((p) => <option key={p} value={p}>{priceLabel(p)}</option>)}</select></div>
                  <div className="filter-group"><label>Ano mínimo</label><select name="yearMin" defaultValue={filters.yearMin?.toString() ?? ''}><option value="">Sem mín.</option>{opts.years.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>
                  <div className="filter-group"><label>Ano máximo</label><select name="yearMax" defaultValue={filters.yearMax?.toString() ?? ''}><option value="">Sem máx.</option>{opts.years.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>
                  {opts.hasKm && <div className="filter-group"><label>Quilometragem</label><select name="kmMax" defaultValue={filters.kmMax?.toString() ?? ''}><option value="">Qualquer</option>{KM_OPTIONS.map((k) => <option key={k} value={k}>Até {k.toLocaleString('pt-BR')} km</option>)}</select></div>}
                </div>
                {(opts.hasPromo || opts.hasInspected) && (
                  <div className="check-pills filter-toggles">
                    {opts.hasPromo && <label className="check-pill"><input type="checkbox" name="promo" value="1" defaultChecked={filters.promo} /><span>Só em promoção</span></label>}
                    {opts.hasInspected && <label className="check-pill"><input type="checkbox" name="inspected" value="1" defaultChecked={filters.inspected} /><span>Só periciados</span></label>}
                  </div>
                )}
                <div className="filter-actions"><button type="submit" className="button">Aplicar filtros</button><Link href={listHref} className="button button-outline">Limpar</Link></div>
              </form>
            </div>
          </details>
          <Suspense fallback={null}><SiteDropdownAutoClose /></Suspense>
          <details className="filter-dropdown sort-dropdown">
            <summary className="filter-btn">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5h10M11 9h7M11 13h4M3 17l3 3 3-3M6 18V4" /></svg>
              Ordenar por
            </summary>
            <div className="filter-panel sort-panel">
              {SORT_OPTIONS.map((o) => <Link key={o.value} href={buildHref({ sort: o.value, p: '1' })} className={`sort-option${filters.sort === o.value ? ' active' : ''}`}>{o.label}</Link>)}
            </div>
          </details>
        </div>

        {chips.length > 0 && (
          <div className="active-filters">
            {chips.map((c) => <Link key={c.label} href={c.href} className="active-filter" aria-label={`Remover filtro ${c.label}`}>{c.label}<span aria-hidden="true">×</span></Link>)}
            {chips.length > 1 && <Link href={listHref} className="active-filter-clear">Limpar tudo</Link>}
          </div>
        )}
        {total > 0 && <p className="results-count"><strong>{total}</strong> {total === 1 ? 'veículo encontrado' : 'veículos encontrados'}</p>}
        {items.length ? (
          <>
            <div className="vehicle-grid">{items.map((v, i) => <SiteVehicleCard key={v.id} vehicle={v} base={ctx.base} index={i} originTags={ctx.originTags} placeholder={ctx.config.identity.comingSoonImage} />)}</div>
            {totalPages > 1 && (
              <nav className="pagination" aria-label="Páginas">
                {page > 1 && <Link href={buildHref({ p: String(page - 1) })} className="pagination-link">&#8249; Anterior</Link>}
                {pageWindow(page, totalPages).map((n, i) => n === 0
                  ? <span key={`gap-${i}`} className="pagination-link" aria-hidden="true">…</span>
                  : <Link key={n} href={buildHref({ p: String(n) })} className={`pagination-link${n === page ? ' active' : ''}`}>{n}</Link>)}
                {page < totalPages && <Link href={buildHref({ p: String(page + 1) })} className="pagination-link">Próxima &#8250;</Link>}
              </nav>
            )}
          </>
        ) : (
          <div className="empty-state">
            <h2>Nenhum veículo encontrado</h2>
            <p>{hasFilters || filters.q ? 'Tente outros filtros ou limpe a busca.' : 'O estoque está sendo atualizado.'}</p>
            {(hasFilters || filters.q) && <Link className="button" href={listHref}>Limpar filtros</Link>}
          </div>
        )}
      </section>
    </>
  )
}
