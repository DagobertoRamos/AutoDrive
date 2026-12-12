// =============================================================================
// Busca a FIPE de uma avaliação pelo que ela já tem (marca, modelo, versão,
// ano modelo, combustível) navegando o catálogo Parallelum:
//   marca → modelo/versão → ano-combustível → preço.
// Quando a versão ou o ano-combustível é ambíguo, devolve as opções para o
// usuário escolher (status 'choose') em vez de chutar.
// =============================================================================

import { getBrands, getModels, getModelsByYear, getYears, getPrice, getYearsByCode, getPriceByCodeYear } from '@/lib/fipe/parallelum'
import {
  normalizeBrandName, normalizeModelName, tokenizeVehicleName, bestFipeMatch, topFipeMatches, rankFipeMatches, pickFipeYear, parseFipePrice, fipeFuelCodes, FIPE_FUEL_CODES,
} from './fipe-match'

export interface FipeOptionChoice {
  tipo:      string
  brandId:   string
  modelId:   string
  yearId:    string
  label:     string   // "TIIDA S 1.8 Flex 16V Aut. · 2013 Flex"
  modelName?: string  // nome FIPE do modelo/versão
}

export interface FipeFound {
  fipeCode:  string
  fipeValue: number
  month:     string
  label:     string
  /** de onde veio o preço — a tela usa para trocar o modelo pela versão certa */
  brandId?:   string
  modelId?:   string
  yearId?:    string
  modelName?: string
}

export type FipeResolveResult =
  | { status: 'found'; fipe: FipeFound }
  | { status: 'choose'; options: FipeOptionChoice[] }
  | { status: 'not_found'; reason: string }

export interface FipeResolveInput {
  vehicleType?:     string | null
  brand?:           string | null
  model?:           string | null
  version?:         string | null
  modelYear?:       number | null
  manufactureYear?: number | null
  fuel?:            string | null
}

export function tipoFromVehicleType(vt: string | null | undefined): 'carros' | 'motos' | 'caminhoes' {
  const v = String(vt ?? '').toUpperCase()
  if (v === 'MOTORCYCLE' || v === 'MOTO' || v === 'MOTOS') return 'motos'
  if (v === 'TRUCK' || v === 'CAMINHAO' || v === 'CAMINHOES') return 'caminhoes'
  return 'carros'
}

/** Preço de uma opção escolhida (marca/modelo/ano FIPE). */
export async function fetchFipePrice(o: Omit<FipeOptionChoice, 'label' | 'modelName'> & { modelName?: string }): Promise<FipeFound | null> {
  const r = await getPrice(o.tipo, o.brandId, o.modelId, o.yearId)
  if (!r.ok || !r.data) return null
  const value = parseFipePrice(r.data.price)
  if (!value || !r.data.codeFipe) return null
  return {
    fipeCode: r.data.codeFipe,
    fipeValue: value,
    month: (r.data.referenceMonth ?? '').trim(),
    label: `${r.data.model} · ${r.data.modelYear}`,
    brandId: o.brandId, modelId: o.modelId, yearId: o.yearId,
    modelName: o.modelName ?? r.data.model,
  }
}

const MAX_MODEL_CANDIDATES = 4
const MAX_BASE_CANDIDATES  = 15
const MAX_OPTIONS          = 12

export async function resolveFipe(input: FipeResolveInput): Promise<FipeResolveResult> {
  const year = input.modelYear ?? input.manufactureYear ?? null
  if (!input.brand || !input.model) return { status: 'not_found', reason: 'Sem marca/modelo.' }
  if (!year) return { status: 'not_found', reason: 'Sem ano modelo.' }
  const tipo = tipoFromVehicleType(input.vehicleType)

  const brands = await getBrands(tipo)
  if (!brands.ok || !brands.data?.length) return { status: 'not_found', reason: 'Catálogo FIPE indisponível.' }
  const target = normalizeBrandName(input.brand)
  const brand =
    brands.data.find((b) => normalizeBrandName(b.name) === target) ??
    brands.data.find((b) => { const c = normalizeBrandName(b.name); return c.startsWith(target) || target.startsWith(c) }) ??
    bestFipeMatch(brands.data, input.brand)
  if (!brand) return { status: 'not_found', reason: `Marca "${input.brand}" não encontrada na FIPE.` }

  // 1º: lista da FIPE dos modelos da marca QUE EXISTEM no ano do carro —
  // escolhe a versão mais parecida só entre elas.
  const byYear = await resolveFromYearList(tipo, brand.code, input.model, [input.model, input.version].filter(Boolean).join(' '), year, input.fuel)
  if (byYear) return byYear

  // Reserva: navega modelo a modelo (catálogo sem a lista por ano).
  const models = await getModels(tipo, brand.code)
  if (!models.ok || !models.data?.length) return { status: 'not_found', reason: 'Modelos FIPE indisponíveis.' }
  // Camadas: nome exato (avaliação criada pelo seletor FIPE) → melhor casamento
  // por modelo+versão → versões do mesmo modelo base ("ONIX …") da mais
  // parecida para a menos. Fica na primeira camada que tem preço para o ano —
  // o nome escolhido pode ser de outra geração (ex.: "ONIX HATCH LT 1.0 12V"
  // só existe de 2020 em diante; o 2019 é "ONIX HATCH LT 1.0 8V FlexPower").
  const fullName = [input.model, input.version].filter(Boolean).join(' ')
  const baseToken = tokenizeVehicleName(input.model)[0]
  const baseModels = baseToken ? models.data.filter((m) => tokenizeVehicleName(m.name)[0] === baseToken) : []
  const scoreOf = new Map(rankFipeMatches(models.data, fullName, Number.MAX_SAFE_INTEGER).map((x) => [x.item.code, x.score]))
  const tiers = [
    models.data.filter((m) => normalizeModelName(m.name) === normalizeModelName(input.model)),
    topFipeMatches(models.data, fullName, MAX_MODEL_CANDIDATES),
    rankFipeMatches(baseModels, fullName, MAX_BASE_CANDIDATES).map((x) => x.item),
  ]
  if (!tiers.some((t) => t.length)) return { status: 'not_found', reason: `Modelo "${input.model}" não encontrado na FIPE.` }

  const tried = new Set<string>()
  let options: FipeOptionChoice[] = []
  for (const tier of tiers) {
    let tierOptions: (FipeOptionChoice & { score: number })[] = []
    for (const m of tier) {
      if (tried.has(m.code)) continue
      tried.add(m.code)
      const years = await getYears(tipo, brand.code, m.code)
      if (!years.ok || !years.data?.length) continue
      const { pick, options: yOpts } = pickFipeYear(years.data, year, input.fuel)
      for (const y of (pick ? [pick] : yOpts)) {
        tierOptions.push({ tipo, brandId: brand.code, modelId: m.code, yearId: y.code, label: `${m.name} · ${y.name}`, modelName: m.name, score: scoreOf.get(m.code) ?? 0 })
      }
    }
    if (tierOptions.length) {
      // Entre as versões que existem no ano, só as mais parecidas com o nome.
      const best = Math.max(...tierOptions.map((o) => o.score))
      tierOptions = tierOptions.filter((o) => o.score === best)
      options = tierOptions.map(({ score: _s, ...o }) => o)
      break
    }
  }
  options = options.slice(0, MAX_OPTIONS)
  if (!options.length) return { status: 'not_found', reason: `Sem preço FIPE para ${year}.` }
  if (options.length > 1) return { status: 'choose', options }

  const found = await fetchFipePrice(options[0])
  return found ? { status: 'found', fipe: found } : { status: 'not_found', reason: 'Preço FIPE indisponível.' }
}

/**
 * FIPE oficial de um código no ano do carro — o servidor grava este valor em
 * vez do que veio da tela quando quem avalia não pode precificar.
 */
export async function fipeByCode(input: {
  vehicleType?: string | null
  fipeCode:     string
  modelYear:    number | null | undefined
  fuel?:        string | null
}): Promise<FipeFound | null> {
  if (!input.fipeCode || !input.modelYear) return null
  const tipo = tipoFromVehicleType(input.vehicleType)
  const years = await getYearsByCode(tipo, input.fipeCode)
  if (!years.ok || !years.data?.length) return null
  const { pick, options } = pickFipeYear(years.data, input.modelYear, input.fuel)
  const y = pick ?? (options.length === 1 ? options[0] : null)
  if (!y) return null
  const r = await getPriceByCodeYear(tipo, input.fipeCode, y.code)
  if (!r.ok || !r.data) return null
  const value = parseFipePrice(r.data.price)
  if (!value) return null
  return {
    fipeCode: r.data.codeFipe || input.fipeCode,
    fipeValue: value,
    month: (r.data.referenceMonth ?? '').trim(),
    label: `${r.data.model} · ${r.data.modelYear}`,
    yearId: y.code,
    modelName: r.data.model,
  }
}

async function resolveFromYearList(
  tipo: string, brandId: string, model: string, fullName: string, year: number, fuel: string | null | undefined,
): Promise<FipeResolveResult | null> {
  const base = tokenizeVehicleName(model)[0]
  const sameBase = <T extends { name: string }>(l: T[]) => (base ? l.filter((m) => tokenizeVehicleName(m.name)[0] === base) : l)
  const fetchCodes = async (codes: string[]) => {
    const out: { code: string; name: string; yearId: string }[] = []
    for (const c of codes) {
      const r = await getModelsByYear(tipo, brandId, `${year}-${c}`)
      if (r.ok && r.data) for (const m of r.data) out.push({ ...m, yearId: `${year}-${c}` })
    }
    return out
  }
  const primary = fipeFuelCodes(fuel)
  let cands = await fetchCodes(primary)
  // Combustível diferente do cadastro (ex.: flex que a FIPE lista como gasolina).
  if (!sameBase(cands).length) cands = cands.concat(await fetchCodes(Object.keys(FIPE_FUEL_CODES).filter((c) => !primary.includes(c))))
  const pool = sameBase(cands)
  if (!pool.length) return null
  const ranked = rankFipeMatches(pool, fullName, Number.MAX_SAFE_INTEGER)
  if (!ranked.length) return null
  const top = ranked[0].score
  const seen = new Set<string>()
  const options: FipeOptionChoice[] = []
  for (const { item, score } of ranked) {
    // Diferença de só meio ponto (um detalhe genérico como "Mec.") não basta
    // para escolher sozinho: o usuário confere no documento.
    if (score < top - 0.5 || seen.has(item.code)) continue
    seen.add(item.code)
    const fuelName = FIPE_FUEL_CODES[item.yearId.split('-')[1]] ?? ''
    options.push({ tipo, brandId, modelId: item.code, yearId: item.yearId, label: `${item.name} · ${year} ${fuelName}`.trim(), modelName: item.name })
    if (options.length >= MAX_OPTIONS) break
  }
  if (options.length > 1) return { status: 'choose', options }
  const found = await fetchFipePrice(options[0])
  return found ? { status: 'found', fipe: found } : null
}
