// =============================================================================
// Site da loja — vitrine (consultas). Só veículos visíveis pela regra de
// publicação (listing-core): ativos + Disponível/Em promoção + não escondidos.
// Publicados (com fotos) primeiro, destaques na frente; "Em breve" no fim.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { revalidateTag, unstable_cache } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { effectiveOrigin, type OriginType } from '@/lib/stock/origin-core'
import { classifyVideo } from '@/lib/publications/social/video-core'
import { brandLandings, type BrandLanding } from './seo-core'
import { brandCounts, brandVariants, type BrandCount } from './brands-core'
import { effectivePrice, fuelLabel, siteVehicleState, transmissionLabel, SITE_VISIBLE_STOCK, vehicleIdFromSlug, vehicleSlug, vehicleTitle, type SiteVehicleState } from './listing-core'
import { realPhotoUrls } from '@/lib/vehicle-placeholder'
import { BODY_TYPES, bodyCategory, colorKey, isAutomatic, queryScore, searchDoc, transmissionMatches, type SearchDoc } from './search-core'

export const SITE_PAGE_SIZE = 24

export interface SiteVehicle {
  id: string; slug: string; title: string
  brand: string; model: string; version: string
  year: number | null; modelYear: number | null; km: number | null
  fuel: string; transmission: string; color: string; doors: number | null; bodyType: string; vehicleType: string | null
  /** Carroceria unificada (slug de BODY_TYPES: suv, hatch, sedan...) — deduzida do modelo quando a loja não gravou. */
  body: string | null
  price: number | null; oldPrice: number | null
  state: SiteVehicleState; featured: boolean; promo: boolean
  /** Cautelar/perícia aprovada no estoque: selo Periciado. */
  inspected: boolean
  /** De quem é o carro — vira a tag pública (Estoque X / Lojista parceiro / Particular intermediado). */
  origin: OriginType
  photos: string[]; cover: string | null
  description: string; options: string[]; videoUrl: string
  seoTitle: string; seoDescription: string
  /** Onde o carro está (loja parceira com cidade/UF — ex.: lojas Unidas). */
  city: string | null; uf: string | null
}

export interface SiteFilters {
  q?: string; brand?: string; fuel?: string; transmission?: string
  yearMin?: number; yearMax?: number; priceMin?: number; priceMax?: number
  type?: 'cars' | 'motorcycles'; sort?: string; page?: number
  uf?: string; city?: string
  /** Carrocerias (slugs) — qualquer uma delas. */
  body?: string[]
  color?: string; kmMax?: number
  /** Só em promoção / só periciados. */
  promo?: boolean; inspected?: boolean
}

const SELECT = {
  id: true, brand: true, model: true, version: true, year: true, modelYear: true, km: true,
  fuel: true, transmission: true, color: true, doors: true, bodyType: true, vehicleType: true,
  salePrice: true, promoPrice: true, isPromo: true, promoStartsAt: true, promoEndsAt: true,
  active: true, stockStatus: true, createdAt: true, cautelarStatus: true,
  originType: true, partnerStoreId: true, stockType: true,
  photos: { select: { url: true, isMain: true, order: true }, orderBy: [{ isMain: 'desc' as const }, { order: 'asc' as const }] },
  siteListing: { select: { photosStatus: true, hidden: true, featured: true, description: true, options: true, videoUrl: true, seoTitle: true, seoDescription: true, title: true } },
  partnerStore: { select: { city: true, state: true } },
} satisfies Prisma.VehicleSelect

// Vitrine (lista em cache): só a foto de capa + contagem, sem textos longos —
// com ~1.600 carros de parceiro o cache precisa caber em 2 MB e a leitura do
// banco ficar pequena. O anúncio (findSiteVehicle) lê o carro completo.
const SELECT_LIST = {
  ...SELECT,
  photos: { ...SELECT.photos, take: 1 },
  _count: { select: { photos: true } },
  siteListing: { select: { photosStatus: true, hidden: true, featured: true, title: true } },
} satisfies Prisma.VehicleSelect

type Row = Prisma.VehicleGetPayload<{ select: typeof SELECT }>
type ListRow = Prisma.VehicleGetPayload<{ select: typeof SELECT_LIST }>

const num = (d: Prisma.Decimal | null) => (d == null ? null : Number(d))

function toSiteVehicle(r: Row | ListRow): SiteVehicle {
  const l = r.siteListing as Partial<NonNullable<Row['siteListing']>> & { photosStatus: string | null; hidden: boolean } | null
  const photos = realPhotoUrls(r.photos.map((p) => p.url))
  const photoCount = '_count' in r ? Math.max(photos.length, r._count.photos) : photos.length
  const state = siteVehicleState({ active: r.active, stockStatus: r.stockStatus }, l as never, photoCount)
  const { price, oldPrice } = effectivePrice({ salePrice: num(r.salePrice), promoPrice: num(r.promoPrice), isPromo: r.isPromo, promoStartsAt: r.promoStartsAt, promoEndsAt: r.promoEndsAt })
  const options = Array.isArray(l?.options) ? (l!.options as unknown[]).filter((x): x is string => typeof x === 'string') : []
  const t = { id: r.id, brand: r.brand, model: r.model, version: r.version, modelYear: r.modelYear, year: r.year }
  return {
    id: r.id, slug: vehicleSlug(t), title: l?.title?.trim() || vehicleTitle(t),
    brand: r.brand ?? '', model: r.model ?? '', version: r.version ?? '',
    year: r.year, modelYear: r.modelYear, km: r.km,
    fuel: r.fuel ?? '', transmission: r.transmission ?? '', color: r.color ?? '', doors: r.doors, bodyType: r.bodyType ?? '', vehicleType: r.vehicleType,
    body: bodyCategory(r),
    price, oldPrice, state, featured: !!l?.featured, promo: oldPrice != null, inspected: r.cautelarStatus === 'APROVADA',
    origin: effectiveOrigin(r),
    photos, cover: photos[0] ?? null,
    description: l?.description ?? '', options, videoUrl: classifyVideo(l?.videoUrl)?.siteUrl ?? '',
    seoTitle: l?.seoTitle ?? '', seoDescription: l?.seoDescription ?? '',
    city: r.partnerStore?.city?.trim() || null, uf: r.partnerStore?.state?.trim().toUpperCase() || null,
  }
}

function baseWhere(tenantId: string): Prisma.VehicleWhereInput {
  return {
    tenantId, active: true, stockStatus: { in: [...SITE_VISIBLE_STOCK] },
    OR: [{ siteListing: { is: null } }, { siteListing: { is: { hidden: false } } }],
  }
}

// ── Vitrine em cache ────────────────────────────────────────────────────────
// Toda página do site (e cada robô de busca) precisava do estoque inteiro com
// fotos — ~0,5 MB do banco por página, e a transferência do banco é cobrada.
// O estoque visível de cada loja fica no cache de dados do Next (compartilhado
// entre as instâncias da Vercel) e é relido do banco a cada 6 h — decisão de
// 2026-10-14 p/ economizar. Listagem, marcas, filtros e anúncio saem daqui.
// Atualização antecipada: refreshSiteVehicles() (fim da importação de estoque
// e "Salvar" das configurações do site).
const SITE_REFRESH_S = 6 * 60 * 60

interface CatalogEntry { v: SiteVehicle; createdAt: number; rawBrand: string | null }

// Texto da busca livre de cada carro (calculado 1x por carro e reaproveitado).
const docCache = new WeakMap<SiteVehicle, SearchDoc>()
function doc(v: SiteVehicle): SearchDoc {
  let d = docCache.get(v)
  if (!d) {
    d = searchDoc({
      brand: v.brand, model: v.model, body: v.body, automatic: isAutomatic(v.transmission),
      others: [v.version, v.title, v.modelYear, v.year, colorKey(v.color), fuelLabel(v.fuel), transmissionLabel(v.transmission), v.city, v.uf],
    })
    docCache.set(v, d)
  }
  return d
}

const siteVehiclesTag = (tenantId: string) => `site-vehicles:${tenantId}`

async function loadCatalog(tenantId: string): Promise<CatalogEntry[]> {
  const rows = await prisma.vehicle.findMany({ where: baseWhere(tenantId), select: SELECT_LIST, orderBy: { createdAt: 'desc' }, take: 6000 })
  // photos: [] — a listagem usa só a capa (cover); cada byte conta p/ o cache caber em 2 MB.
  return rows.map((r) => { const v = toSiteVehicle(r); return { v: { ...v, photos: [] }, createdAt: r.createdAt.getTime(), rawBrand: r.brand } })
}

// Segunda proteção: se o cache de dados recusar (entrada > 2 MB) ou falhar,
// cada instância ainda guarda a vitrine 10 min em memória — o banco nunca é
// lido a cada página (foi o que estourou a cota em out/2026).
const MEMO_MS = 10 * 60_000
const memo = new Map<string, { at: number; data: Promise<CatalogEntry[]> }>()

function catalog(tenantId: string): Promise<CatalogEntry[]> {
  const hit = memo.get(tenantId)
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.data
  const data = unstable_cache(() => loadCatalog(tenantId), ['site-catalog-v4', tenantId], { revalidate: SITE_REFRESH_S, tags: [siteVehiclesTag(tenantId)] })()
    .catch(() => loadCatalog(tenantId)) // fora do Next (scripts/testes) ou cache indisponível
  memo.set(tenantId, { at: Date.now(), data })
  data.catch(() => { if (memo.get(tenantId)?.data === data) memo.delete(tenantId) })
  return data
}

/** Força o site da loja a reler o estoque na próxima visita. */
export function refreshSiteVehicles(tenantId: string) {
  memo.delete(tenantId)
  try { revalidateTag(siteVehiclesTag(tenantId), { expire: 0 }) } catch (e) { console.warn('[site] atualizar vitrine', e instanceof Error ? e.message : e) }
}

const eqi = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function matches(e: CatalogEntry, f: SiteFilters, brandIn: string[] | null, skipBody = false): boolean {
  const v = e.v
  if (!skipBody && f.body?.length && !(v.body && f.body.includes(v.body))) return false
  if (f.color && colorKey(v.color) !== f.color) return false
  if (f.kmMax && !(v.km != null && v.km <= f.kmMax)) return false
  if (f.promo && !v.promo) return false
  if (f.inspected && !v.inspected) return false
  // Marca: todas as grafias do estoque que são a mesma marca ("VW - VolksWagen" = Volkswagen).
  if (f.brand && !(brandIn?.length ? brandIn.includes(e.rawBrand ?? '') : eqi(v.brand, f.brand))) return false
  if (f.fuel && !eqi(v.fuel, f.fuel)) return false
  if (f.transmission && !transmissionMatches(f.transmission, v.transmission)) return false
  if (f.yearMin && !(v.modelYear != null && v.modelYear >= f.yearMin)) return false
  if (f.yearMax && !(v.modelYear != null && v.modelYear <= f.yearMax)) return false
  if (f.type === 'motorcycles' && v.vehicleType !== 'MOTORCYCLE') return false
  if (f.type === 'cars' && v.vehicleType === 'MOTORCYCLE') return false
  if (f.uf && !eqi(v.uf ?? '', f.uf)) return false
  if (f.city && !eqi(v.city ?? '', f.city)) return false
  return true
}

function sortRows(list: SiteVehicle[], sort: string | undefined, created: Map<string, number>): SiteVehicle[] {
  const rank = (v: SiteVehicle) => (v.state === 'PUBLICADO' ? 0 : 1)
  const by: Record<string, (a: SiteVehicle, b: SiteVehicle) => number> = {
    recent: (a, b) => (created.get(b.id) ?? 0) - (created.get(a.id) ?? 0),
    price_asc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
    price_desc: (a, b) => (b.price ?? -1) - (a.price ?? -1),
    year_desc: (a, b) => (b.modelYear ?? 0) - (a.modelYear ?? 0),
    year_asc: (a, b) => (a.modelYear ?? 9999) - (b.modelYear ?? 9999),
    km_asc: (a, b) => (a.km ?? Infinity) - (b.km ?? Infinity),
    name: (a, b) => a.title.localeCompare(b.title),
  }
  const cmp = by[sort ?? 'recent'] ?? by.recent
  return [...list].sort((a, b) => rank(a) - rank(b) || Number(b.featured) - Number(a.featured) || cmp(a, b))
}

/** Lista paginada. A ordenação (publicado → destaque → critério) é feita em memória: estoque de loja é pequeno. */
export async function listSiteVehicles(tenantId: string, f: SiteFilters = {}): Promise<{ items: SiteVehicle[]; total: number; bodies: BodyCount[] }> {
  const entries = await catalog(tenantId)
  const brandIn = f.brand ? brandVariants(f.brand, entries.map((e) => e.rawBrand ?? '')) : null
  // Faixa de preço sobre o preço exibido (promoção vigente), não o de venda.
  const inPrice = (v: SiteVehicle) => (!f.priceMin || (v.price != null && v.price >= f.priceMin)) && (!f.priceMax || (v.price != null && v.price <= f.priceMax))
  // Sem o filtro de carroceria: dá a contagem de cada carroceria com os demais filtros (atalhos "SUV (120)").
  // Busca digitada: pontua cada carro (marca/modelo valem mais) e, na ordem padrão, os mais parecidos vêm primeiro.
  const q = f.q?.trim()
  const score = new Map<string, number>()
  const byQuery = (e: CatalogEntry) => { if (!q) return true; const sc = queryScore(doc(e.v), q); if (sc) score.set(e.v.id, sc); return sc > 0 }
  const base = entries.filter((e) => e.v.state !== 'HIDDEN' && inPrice(e.v) && matches(e, f, brandIn, true) && byQuery(e))
  const rows = f.body?.length ? base.filter((e) => e.v.body && f.body!.includes(e.v.body)) : base
  const created = new Map(rows.map((e) => [e.v.id, e.createdAt]))
  let all = sortRows(rows.map((e) => e.v), f.sort, created)
  if (q && (!f.sort || f.sort === 'recent')) {
    // Só os mais relevantes na frente: um "polo" exato vem antes de quem só tem "polo" na versão.
    const top = Math.max(0, ...score.values())
    const rel = (v: SiteVehicle) => ((score.get(v.id) ?? 0) >= top * 0.8 ? 0 : 1)
    all = all.map((v, i) => [v, i] as const).sort((a, b) => rel(a[0]) - rel(b[0]) || a[1] - b[1]).map(([v]) => v)
  }
  const page = Math.max(1, f.page ?? 1)
  return { items: all.slice((page - 1) * SITE_PAGE_SIZE, page * SITE_PAGE_SIZE), total: all.length, bodies: countBodies(base.map((e) => e.v)) }
}

export interface BodyCount { slug: string; label: string; count: number; moto: boolean }

function countBodies(list: SiteVehicle[]): BodyCount[] {
  const n = new Map<string, number>()
  for (const v of list) if (v.body) n.set(v.body, (n.get(v.body) ?? 0) + 1)
  return BODY_TYPES.filter((b) => n.has(b.slug)).map((b) => ({ slug: b.slug, label: b.label, count: n.get(b.slug)!, moto: !!b.moto }))
}

/** Carrocerias com carro no site (atalhos da página inicial). */
export async function siteBodyCounts(tenantId: string): Promise<BodyCount[]> {
  return countBodies((await catalog(tenantId)).map((e) => e.v).filter((v) => v.state !== 'HIDDEN'))
}

/** Marcas com carro no site, já unificadas, com logo e quantidade (carrossel de marcas). */
export async function siteBrandCounts(tenantId: string): Promise<BrandCount[]> {
  return brandCounts((await catalog(tenantId)).map((e) => e.rawBrand ?? ''))
}

/** Marcas com carro visível no site (páginas por marca, rodapé). */
export async function siteBrandLandings(tenantId: string): Promise<BrandLanding[]> {
  return brandLandings((await catalog(tenantId)).map((e) => ({ brand: e.rawBrand ?? '', price: e.v.price })))
}

/** Todos os carros visíveis no site (feed do catálogo, sitemap), mais novos primeiro. */
export async function listAllSiteVehicles(tenantId: string, max = 2000): Promise<SiteVehicle[]> {
  return (await catalog(tenantId)).slice(0, max).map((e) => e.v)
}

export async function findSiteVehicle(tenantId: string, slug: string): Promise<SiteVehicle | null> {
  const id = vehicleIdFromSlug(slug)
  if (!id) return null
  const load = async () => {
    const row = await prisma.vehicle.findFirst({ where: { ...baseWhere(tenantId), id }, select: SELECT })
    return row ? toSiteVehicle(row) : null
  }
  const v = await unstable_cache(load, ['site-vehicle-v2', tenantId, id], { revalidate: SITE_REFRESH_S, tags: [siteVehiclesTag(tenantId)] })()
  return v && v.state !== 'HIDDEN' ? v : null
}

/** Todos os carros visíveis com fotos e textos (catálogo da Meta). Sem cache de dados (passa de 2 MB): a rota do catálogo fica 6 h na CDN. */
export async function listSiteVehiclesForFeed(tenantId: string, maxPhotos = 10): Promise<SiteVehicle[]> {
  const rows = await prisma.vehicle.findMany({
    where: baseWhere(tenantId), orderBy: { createdAt: 'desc' }, take: 6000,
    select: { ...SELECT, photos: { ...SELECT.photos, take: maxPhotos } },
  })
  return rows.map(toSiteVehicle)
}

export async function siteFilterOptions(tenantId: string) {
  const rows = await catalog(tenantId)
  const uniq = (xs: (string | number | null)[]) => [...new Set(xs.filter((x): x is string | number => x != null && x !== ''))]
  return {
    brands: brandCounts(rows.map((e) => e.rawBrand)).map((b) => ({ value: b.slug, label: b.label })),
    // Uma opção por combustível/câmbio mesmo com grafias diferentes ("Flex" e "FLEX").
    fuels: [...new Map(rows.filter((e) => e.v.fuel).map((e) => [e.v.fuel.toUpperCase(), e.v.fuel])).values()].sort(),
    transmissions: [...new Map(rows.filter((e) => e.v.transmission).map((e) => [e.v.transmission.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(), e.v.transmission])).values()].sort(),
    hasAutomatic: rows.some((e) => isAutomatic(e.v.transmission)),
    colors: [...new Set(rows.map((e) => colorKey(e.v.color)).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    hasPromo: rows.some((e) => e.v.promo),
    hasInspected: rows.some((e) => e.v.inspected),
    hasKm: rows.some((e) => e.v.km != null),
    years: (uniq(rows.map((e) => e.v.modelYear)) as number[]).sort((a, b) => b - a),
    ufs: (uniq(rows.map((e) => e.v.uf)) as string[]).sort(),
    cities: [...new Map(rows.filter((e) => e.v.city && e.v.uf).map((e) => [`${e.v.uf}|${e.v.city!.toLowerCase()}`, { city: e.v.city!, uf: e.v.uf! }])).values()]
      .sort((a, b) => a.uf.localeCompare(b.uf) || a.city.localeCompare(b.city, 'pt-BR')),
  }
}

/** Veículo do formulário de lead (valida que pertence à loja e está no site). Leitura direta, sem cache. */
export async function siteVehicleRef(tenantId: string, vehicleId: string) {
  const row = await prisma.vehicle.findFirst({ where: { ...baseWhere(tenantId), id: vehicleId }, select: SELECT })
  return row ? toSiteVehicle(row) : null
}
