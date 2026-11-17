// =============================================================================
// Unidas Seminovos → estoque de parceiro. PURO (testado).
// API pública do site deles (a mesma que a página usa):
//   GET https://seminovos.unidas.com.br/api/v1/site/VeiculosFiltros/buscar
//       ?Estado=sp&Ordenacao=Destaques&Pagina=N&ItensPorPagina=100&Offset=0
// Cada loja Unidas vira uma loja parceira (cidade/UF) — alimenta o filtro de
// estado/cidade do site. Preço = preço da Unidas − desconto (padrão R$ 100).
// Config + vínculos em SystemSetting `t:<tenantId>:site:unidas:v1`.
// =============================================================================

import { normalizeFuel, normalizePlate, normalizeTransmission, type FeedVehicle } from './feed-import-core'

export const UNIDAS_ORIGIN = 'https://seminovos.unidas.com.br'
export const UNIDAS_PARTNER_NAME = 'Unidas Seminovos'
/** Ref de pausa (Site › Configurações › Parceiros) — mesmo formato de partnerRefFromName. */
export const UNIDAS_REF = 'nome:unidas-seminovos'
/** sourceRef das lojas parceiras criadas para cada loja Unidas. */
export const UNIDAS_STORE_PREFIX = 'unidas:'
export const UNIDAS_MAX_PHOTOS = 20

export const unidasStateKey = (tenantId: string) => `t:${tenantId}:site:unidas:v1`

export interface UnidasConfig { enabled: boolean; estado: string; discount: number }

export function parseUnidasConfig(raw: unknown): UnidasConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const estado = String(r.estado ?? '').trim().toLowerCase()
  if (!/^[a-z]{2}$/.test(estado)) return null
  const discount = Number(r.discount ?? 100)
  return { enabled: r.enabled === true, estado, discount: Number.isFinite(discount) && discount >= 0 ? discount : 100 }
}

/**
 * A API pagina pelo Offset (Pagina é ignorada com ItensPorPagina ≠ 23 e sempre
 * devolve o começo) — e páginas vizinhas repetem 1 carro. Quem chama deduplica.
 */
export const unidasSearchUrl = (estado: string, offset: number, perPage = 100, order = 'Destaques') =>
  `${UNIDAS_ORIGIN}/api/v1/site/VeiculosFiltros/buscar?Estado=${encodeURIComponent(estado)}&Ordenacao=${order}&Pagina=1&ItensPorPagina=${perPage}&Offset=${offset}`

/** Remove repetidos (mesmo extId), mantendo o primeiro. */
export function dedupeUnidas<T extends { extId: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((i) => (seen.has(i.extId) ? false : (seen.add(i.extId), true)))
}

/** Item como a API devolve (só o que usamos). */
export interface UnidasApiCar {
  id: number
  placa?: string | null
  veiculo?: string | null
  valor?: number | null
  fotos?: { ordem?: number; uri?: string }[] | null
  ativo?: boolean
  updatedAt?: string | null
  anoModelo?: number | null
  anoFabricacao?: number | null
  quilometragem?: number | null
  codigoLoja?: string | null
  tituloLoja?: string | null
  cidadeLoja?: string | null
  ufEstadoLoja?: string | null
  slug?: string | null
  corVeiculo?: { nome?: string | null } | null
}

export interface UnidasStore { code: string; name: string; city: string | null; uf: string | null }

export interface UnidasItem extends FeedVehicle {
  plate: string | null
  year: number | null
  store: UnidasStore
  unidasPrice: number
  sourceUrl: string
  /** Muda quando algo relevante muda (evita regravar 1.600 carros a cada 6 h). */
  sig: string
}

// Marcas com mais de uma palavra no título da Unidas.
const MULTI_WORD_BRANDS = ['LAND ROVER', 'MERCEDES BENZ', 'MERCEDES-BENZ', 'ALFA ROMEO', 'ASTON MARTIN', 'ROLLS ROYCE', 'GREAT WALL', 'CAOA CHERY']
const BRAND_NAME: Record<string, string> = { VW: 'Volkswagen', GM: 'Chevrolet', 'MERCEDES BENZ': 'Mercedes-Benz', 'MERCEDES-BENZ': 'Mercedes-Benz', 'CAOA CHERY': 'Caoa Chery' }

const capital = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
// Siglas curtas ficam em maiúsculas (TSI, GTS, BYD); com número fica igual; "T-CROSS" → "T-Cross".
const titleWord = (w: string) => (w.length <= 3 && !/\d/.test(w) ? w.toUpperCase() : /\d/.test(w) ? w : w.split('-').map(capital).join('-'))
const titleCase = (s: string) => s.split(/\s+/).filter(Boolean).map(titleWord).join(' ')

/** "CHEVROLET ONIX 1.0 FLEX MANUAL" → { brand: Chevrolet, model: Onix, version: 1.0 Flex Manual }. */
export function splitUnidasTitle(title: string): { brand: string; model: string; version: string } {
  const t = title.replace(/\s+/g, ' ').trim().toUpperCase()
  const multi = MULTI_WORD_BRANDS.find((b) => t.startsWith(`${b} `))
  const brandRaw = multi ?? t.split(' ')[0] ?? ''
  const rest = t.slice(brandRaw.length).trim().split(' ')
  const brand = BRAND_NAME[brandRaw] ?? titleCase(brandRaw.replace(/-/g, ' '))
  return { brand, model: titleCase(rest[0] ?? ''), version: titleCase(rest.slice(1).join(' ')) }
}

const slugify = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Partes do fim do slug da API: …-<câmbio>-<combustível>-<cor>-<id>. */
function slugTail(slug: string | null | undefined): { transmission: string; fuel: string } {
  const p = String(slug ?? '').split('-')
  return { transmission: p[p.length - 4] ?? '', fuel: p[p.length - 3] ?? '' }
}

/** Fotos em ordem, sem as versões com selo (duplicadas) e sem repetir. */
export function unidasPhotos(fotos: UnidasApiCar['fotos']): string[] {
  const seen = new Set<string>()
  return [...(fotos ?? [])]
    .filter((f) => typeof f?.uri === 'string' && /^https:\/\//i.test(f.uri) && !/selo/i.test(f.uri))
    .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
    .map((f) => f.uri!)
    .filter((u) => (seen.has(u.split('?')[0]) ? false : (seen.add(u.split('?')[0]), true)))
    .slice(0, UNIDAS_MAX_PHOTOS)
}

/** Converte um carro da API; null quando falta o essencial (id, título, preço). */
export function unidasItem(c: UnidasApiCar, discount: number): UnidasItem | null {
  if (!c || !Number.isFinite(c.id) || !c.veiculo?.trim() || !c.valor || c.valor <= 0 || c.ativo === false) return null
  const { brand, model, version } = splitUnidasTitle(c.veiculo)
  const tail = slugTail(c.slug)
  const color = c.corVeiculo?.nome?.trim() || null
  const price = Math.max(1, Math.round(c.valor - discount))
  const photos = unidasPhotos(c.fotos)
  const code = String(c.codigoLoja ?? '').trim() || 'SEM-LOJA'
  const title = [brand, model, version].filter(Boolean).join(' ')
  const sourceUrl = `${UNIDAS_ORIGIN}/veiculo/${slugify([c.veiculo, c.anoFabricacao ?? c.anoModelo ?? '', tail.transmission, tail.fuel, color ?? '', c.id].join(' '))}`
  return {
    extId: `unidas:${c.id}`,
    brand, model, version,
    modelYear: c.anoModelo ?? c.anoFabricacao ?? null,
    year: c.anoFabricacao ?? c.anoModelo ?? null,
    km: c.quilometragem && c.quilometragem > 0 ? Math.round(c.quilometragem) : null,
    price,
    fuel: tail.fuel ? normalizeFuel(tail.fuel) : null,
    transmission: tail.transmission ? normalizeTransmission(tail.transmission) : null,
    bodyType: null,
    color,
    vehicleType: 'CAR',
    title,
    description: '',
    photos,
    legacySlug: null,
    inspected: false,
    plate: normalizePlate(c.placa),
    store: { code, name: String(c.tituloLoja ?? '').trim() || code, city: c.cidadeLoja?.trim() || null, uf: c.ufEstadoLoja?.trim().toUpperCase() || null },
    unidasPrice: c.valor,
    sourceUrl,
    sig: [c.updatedAt ?? '', c.valor, c.quilometragem ?? '', photos.length, code, discount].join('|'),
  }
}

/** Nome da loja parceira de uma loja Unidas. */
export const unidasStoreName = (s: UnidasStore) => `Unidas - ${s.name}`
