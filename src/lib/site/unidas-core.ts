// =============================================================================
// Unidas Seminovos → estoque de parceiro. PURO (testado).
// API pública do site deles (a mesma que a página usa):
//   GET https://seminovos.unidas.com.br/api/v1/site/VeiculosFiltros/buscar
//       ?Estado=sp&Ordenacao=Destaques&Pagina=N&ItensPorPagina=100&Offset=0
// Cada loja Unidas vira uma loja parceira (cidade/UF) — alimenta o filtro de
// estado/cidade do site. Preço no site = preço da Unidas + R$ 4.000 em cada carro
// (padrão desde 09/12/2026; faixas opcionais via config). O cron relê o preço da
// Unidas e reajusta quando muda.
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

/** Faixa de acréscimo: vale para preço da Unidas MENOR que `upTo` (null = sem teto). */
export interface UnidasMarkupTier { upTo: number | null; add: number }

/**
 * Regra padrão do Beto (09/12/2026): site AutoDrive = preço da Unidas + R$ 4.000 em CADA carro,
 * qualquer valor. (A regra por faixa — +2.500 / +4.000 / +7.000 — continua possível salvando
 * `markup` na config.)
 */
export const UNIDAS_FLAT_ADD = 4_000
export const DEFAULT_UNIDAS_MARKUP: UnidasMarkupTier[] = [{ upTo: null, add: UNIDAS_FLAT_ADD }]
/** Faixas por valor (regra anterior), para quem quiser voltar a usar. */
export const UNIDAS_MARKUP_FAIXAS: UnidasMarkupTier[] = [
  { upTo: 100_000, add: 2_500 }, // até 99.999,99
  { upTo: 200_000, add: 4_000 }, // 100.000,00 a 199.999,99
  { upTo: null, add: 7_000 },    // 200.000,00 ou mais
]

/**
 * `customMarkup: true` = acréscimo escolhido de propósito para a loja. Sem ele, vale sempre
 * o padrão do código — antes, a importação gravava o padrão da época na config e isso
 * travava mudanças de regra (ex.: R$ 0 continuava valendo depois do +R$ 4.000).
 */
export interface UnidasConfig { enabled: boolean; estado: string; markup: UnidasMarkupTier[]; customMarkup?: boolean }

function parseTiers(raw: unknown): UnidasMarkupTier[] | null {
  if (!Array.isArray(raw) || !raw.length) return null
  const tiers = raw.map((t) => ({
    upTo: t?.upTo === null || t?.upTo === undefined ? null : Number(t.upTo),
    add: Number(t?.add),
  }))
  if (tiers.some((t) => !Number.isFinite(t.add) || t.add < 0 || (t.upTo !== null && !(Number.isFinite(t.upTo) && t.upTo > 0)))) return null
  // Ordena por teto; a faixa sem teto vai por último (e precisa existir).
  tiers.sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity))
  return tiers[tiers.length - 1].upTo === null ? tiers : null
}

export function parseUnidasConfig(raw: unknown): UnidasConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const estado = String(r.estado ?? '').trim().toLowerCase()
  if (!/^[a-z]{2}$/.test(estado)) return null
  // `discount` (regra antiga, preço − R$ 100) não vale mais: sem faixas salvas, usa o padrão.
  const custom = r.customMarkup === true ? parseTiers(r.markup) : null
  return custom
    ? { enabled: r.enabled === true, estado, markup: custom, customMarkup: true }
    : { enabled: r.enabled === true, estado, markup: DEFAULT_UNIDAS_MARKUP }
}

/** Config como vai para o banco: o acréscimo só é gravado quando foi escolhido de propósito. */
export function serializeUnidasConfig(c: UnidasConfig): Record<string, unknown> {
  return c.customMarkup ? { enabled: c.enabled, estado: c.estado, markup: c.markup, customMarkup: true } : { enabled: c.enabled, estado: c.estado }
}

/** Acréscimo para um preço da Unidas. */
export function unidasMarkup(valor: number, tiers: UnidasMarkupTier[] = DEFAULT_UNIDAS_MARKUP): number {
  const t = tiers.find((x) => x.upTo === null || valor < x.upTo)
  return t ? t.add : 0
}

/** Preço que vai para o site e para o sistema: preço da Unidas + acréscimo (padrão: +R$ 4.000). */
export const unidasSitePrice = (valor: number, tiers: UnidasMarkupTier[] = DEFAULT_UNIDAS_MARKUP) =>
  Math.round(valor + unidasMarkup(valor, tiers))

/** Identifica a regra na assinatura — mudar a regra reajusta todos os carros. */
const markupSig = (tiers: UnidasMarkupTier[]) => tiers.map((t) => `${t.upTo ?? '∞'}:${t.add}`).join(',')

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

/**
 * A Unidas anuncia a mesma placa em várias lojas, cada uma com um preço. No
 * site fica UM anúncio por placa: o de menor preço (empate → o que já está no
 * ar, depois o menor id). Se o vencedor ainda não foi importado mas outro
 * anúncio da mesma placa já foi, reaproveita aquela ficha (mesmo link no site,
 * só troca loja/preço). Itens sem placa passam como estão.
 */
export function onePerPlate<T extends { extId: string; plate: string | null; unidasPrice: number }>(
  items: T[], map: Record<string, string>, activeIds: Set<string> = new Set(),
): { items: T[]; map: Record<string, string> } {
  const out = { ...map }
  const groups = new Map<string, T[]>()
  const keep: T[] = []
  for (const it of items) {
    if (!it.plate) { keep.push(it); continue }
    const g = groups.get(it.plate)
    if (g) g.push(it); else groups.set(it.plate, [it])
  }
  const rank = (it: T) => (out[it.extId] ? (activeIds.has(out[it.extId]) ? 0 : 1) : 2)
  const num = (it: T) => Number(it.extId.replace(/\D/g, '')) || 0
  for (const g of groups.values()) {
    const [win, ...rest] = [...g].sort((a, b) => a.unidasPrice - b.unidasPrice || rank(a) - rank(b) || num(a) - num(b))
    if (!out[win.extId]) {
      const reuse = rest.filter((r) => out[r.extId]).sort((a, b) => rank(a) - rank(b))[0]
      if (reuse) out[win.extId] = out[reuse.extId]
    }
    keep.push(win)
  }
  const order = new Map(items.map((it, i) => [it.extId, i]))
  return { items: keep.sort((a, b) => order.get(a.extId)! - order.get(b.extId)!), map: out }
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

/**
 * Câmbio escrito no nome do carro. A Unidas às vezes cadastra o campo câmbio
 * errado ("HB20 … COMFORT PLUS MANUAL" com câmbio Automático; "… AUTOMÁTICO"
 * com Manual) — o nome é o que o cliente lê no anúncio, então ele manda.
 */
export function transmissionFromTitle(title: string): string | null {
  const t = title.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  if (/\bMANUAL\b/.test(t)) return 'MANUAL'
  if (/\b(CVT|X-?TRONIC|MULTIDRIVE)\b/.test(t)) return 'CVT'
  if (/\bAUTOMATIZAD[OA]\b|\b(DUALOGIC|I-?MOTION|EASYTRONIC|POWERSHIFT)\b/.test(t)) return 'AUTOMATIZADO'
  if (/\bAUT(OMATIC[OA])?\b|\b(DCT|DSG|TIPTRONIC|STEPTRONIC)\b/.test(t)) return 'AUTOMATICO'
  return null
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
export function unidasItem(c: UnidasApiCar, tiers: UnidasMarkupTier[] = DEFAULT_UNIDAS_MARKUP): UnidasItem | null {
  if (!c || !Number.isFinite(c.id) || !c.veiculo?.trim() || !c.valor || c.valor <= 0 || c.ativo === false) return null
  const { brand, model, version } = splitUnidasTitle(c.veiculo)
  const tail = slugTail(c.slug)
  const color = c.corVeiculo?.nome?.trim() || null
  const price = unidasSitePrice(c.valor, tiers)
  const photos = unidasPhotos(c.fotos)
  const code = String(c.codigoLoja ?? '').trim() || 'SEM-LOJA'
  const title = [brand, model, version].filter(Boolean).join(' ')
  const transmission = transmissionFromTitle(c.veiculo) ?? (tail.transmission ? normalizeTransmission(tail.transmission) : null)
  const sourceUrl = `${UNIDAS_ORIGIN}/veiculo/${slugify([c.veiculo, c.anoFabricacao ?? c.anoModelo ?? '', tail.transmission, tail.fuel, color ?? '', c.id].join(' '))}`
  return {
    extId: `unidas:${c.id}`,
    brand, model, version,
    modelYear: c.anoModelo ?? c.anoFabricacao ?? null,
    year: c.anoFabricacao ?? c.anoModelo ?? null,
    km: c.quilometragem && c.quilometragem > 0 ? Math.round(c.quilometragem) : null,
    price,
    fuel: tail.fuel ? normalizeFuel(tail.fuel) : null,
    transmission,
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
    sig: [c.updatedAt ?? '', c.valor, c.quilometragem ?? '', photos.length, code, markupSig(tiers), transmission ?? ''].join('|'),
  }
}

/** Nome da loja parceira de uma loja Unidas. */
export const unidasStoreName = (s: UnidasStore) => `Unidas - ${s.name}`

/** Preço manual (Estoque › Precificação) segue valendo enquanto não ficar abaixo do custo na Unidas. */
export function keepManualPrice(
  cur: { pricedAt?: Date | null; salePrice?: unknown; promoPrice?: unknown; isPromo?: boolean | null },
  unidasPrice: number,
): boolean {
  if (!cur.pricedAt) return false
  const sale = Number(cur.salePrice ?? 0)
  const promo = Number(cur.promoPrice ?? 0)
  const final = cur.isPromo && promo > 0 ? promo : sale
  return final > 0 && (!(unidasPrice > 0) || final >= unidasPrice)
}
