// =============================================================================
// Busca do site — carroceria, cor, câmbio e texto livre (funções puras).
// A maior parte do estoque (parceiros) vem SEM carroceria e com grafias
// variadas (Preta/PRETA/preto, Flex/FLEX), então tudo é normalizado aqui.
// Carroceria: palavra-chave da versão > modelo conhecido > o que a loja gravou
// (o cadastro tem erros como "Virtus Hatch" e "Toro Hatch", por isso por último).
// =============================================================================

export interface BodyDef { slug: string; label: string; moto?: boolean; aliases: string[] }

export const BODY_TYPES: BodyDef[] = [
  { slug: 'suv', label: 'SUV', aliases: ['suv'] },
  { slug: 'hatch', label: 'Hatch', aliases: ['hatch', 'hatchback'] },
  { slug: 'sedan', label: 'Sedã', aliases: ['seda', 'sedan'] },
  { slug: 'picape', label: 'Picape', aliases: ['picape', 'pickup', 'caminhonete'] },
  { slug: 'utilitario', label: 'Van/Utilitário', aliases: ['utilitario', 'van', 'furgao'] },
  { slug: 'minivan', label: 'Minivan', aliases: ['minivan'] },
  { slug: 'perua', label: 'Perua/SW', aliases: ['perua', 'wagon'] },
  { slug: 'cupe', label: 'Cupê/Conversível', aliases: ['cupe', 'coupe', 'conversivel'] },
  { slug: 'scooter', label: 'Scooter', moto: true, aliases: ['scooter'] },
  { slug: 'street', label: 'Street', moto: true, aliases: ['street'] },
  { slug: 'trail', label: 'Trail', moto: true, aliases: ['trail'] },
  { slug: 'custom', label: 'Custom', moto: true, aliases: ['custom'] },
  { slug: 'esportiva', label: 'Esportiva', moto: true, aliases: ['esportiva'] },
]

const BODY_BY_SLUG = new Map(BODY_TYPES.map((b) => [b.slug, b]))
export const bodyLabel = (slug: string | null | undefined) => (slug ? BODY_BY_SLUG.get(slug)?.label ?? '' : '')
export const isBodySlug = (s: string) => BODY_BY_SLUG.has(s)

/** minúsculo, sem acento, só letras/números separados por espaço. */
export const norm = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim()

// Palavras na versão/modelo que decidem sozinhas (ex.: "Onix Plus", "Corolla Cross", "Palio Weekend").
const KEYWORDS: [RegExp, string][] = [
  [/\b(oroch|cabine (dupla|simples|estendida)|cab dupla|cd 4x4)\b/, 'picape'],
  [/\b(sw4|corolla cross|aircross|cactus|eclipse cross|cross ?over)\b/, 'suv'],
  [/\b(weekend|spacefox|space fox|parati|variant|sportwagon|station|perua)\b|\bsw\b/, 'perua'],
  [/\b(picasso|grand livina|livina|grand c4)\b/, 'minivan'],
  [/\b(conversivel|cabrio|cabriolet|roadster|spider|spyder|coupe|cupe)\b/, 'cupe'],
  [/\b(sedan|seda)\b|\bonix plus\b|\bka \+|\bka\+|\bprisma\b/, 'sedan'],
  [/\b(hatch|hatchback|sport6|sportback)\b/, 'hatch'],
]

// Modelos conhecidos (primeira(s) palavra(s) do modelo, já normalizadas).
const MODELS: Record<string, string> = {}
const add = (slug: string, names: string) => names.split(',').forEach((n) => { MODELS[norm(n)] = slug })
add('hatch', 'polo,argo,onix,hb20,mobi,uno,palio,gol,fox,crossfox,cross fox,up,up!,ka,fiesta,new fiesta,kwid,sandero,stepway,208,207,206,308,c3,celta,corsa,agile,sonic,fit,i30,golf,punto,bravo,500,march,etios,yaris,clio,picanto,soul,astra,veloster,dolphin,fortwo,a1,a3,118i,120i,tiida,i10,mini,cooper,leblon,c4,peugeot 208,renault sandero,ix20,celer,qq,e-js1,ora,seagull,kona eletrico')
add('sedan', 'virtus,cronos,versa,sentra,city,corolla,civic,cruze,jetta,fluence,cerato,vectra,cobalt,voyage,hb20s,logan,siena,grand siena,linea,classic,a4,c180,c 180,c-180,c200,classe c,320i,320ia,328i,arrizo,accord,camry,fusion,sonata,elantra,azera,passat,bora,polo sedan,onix sedan,fiesta sedan,altima,optima,k5,lancer,seal,s60,s90,a6,a8,e250,c300,cla')
add('suv', 't-cross,t cross,tcross,nivus,kicks,compass,renegade,taos,duster,fastback,pulse,kardian,tracker,creta,commander,tera,q2,q3,q5,q7,q8,territory,equinox,cr-v,crv,hr-v,hrv,wr-v,wrv,zr-v,2008,3008,5008,ecosport,captur,sportage,tucson,ix35,pajero,pajero tr4,pajero sport,asx,outlander,tiguan,touareg,xc40,xc60,xc90,ex30,grand vitara,vitara,jimny,s-cross,tiggo,macan,cayenne,haval,h6,jolion,rav4,range rover,evoque,velar,discovery,defender,freelander,x1,x2,x3,x4,x5,x6,x7,song,yuan,tang,seal u,t40,trailblazer,blazer,captiva,bronco,edge,journey,cherokee,grand cherokee,wrangler,freemont,kona,santa fe,sorento,seltos,stonic,sportage,c5 aircross,koleos,arkana,kardian,gla,glb,glc,gle,ml,hilux sw4,sw4,4runner,yuan plus,tiggo 5x,tiggo 7,tiggo 8,niro,mustang mach-e,e-tron,id.4,id4,ioniq 5,cr v,hr v,xv,forester,outback,tribeca,montero,l200 outdoor')
add('picape', 'saveiro,toro,strada,s10,montana,ranger,f-250,f250,f 250,f-1000,f1000,f-150,f150,amarok,hilux,l200,l200 triton,triton,frontier,dakota,rampage,maverick,courier,hoggar,ram,ram 1500,ram 2500,gladiator,d20,silverado,titano,oroch,shark,poer,tacoma,tundra,colorado,sierra,f-4000,f4000')
add('utilitario', 'ducato,fiorino,doblo,doblo cargo,scudo,kangoo,master,sprinter,daily,boxer,jumper,jumpy,expert,partner,hr,bongo,trafic,transit,kombi,express,h100,h-100,iveco,accelo,delivery,vito,van,furgao,e-delivery,cargo')
add('minivan', 'spin,zafira,idea,meriva,livina,carens,sharan,touran,xsara picasso,picasso,c4 picasso,grand c4 picasso,odyssey,sienna,carnival,sedona,grand caravan,town country')
add('perua', 'spacefox,space fox,palio weekend,weekend,quantum,fielder,focus sw,207 sw,sw,variant,santana quantum,elba,marea weekend,astra sw')
add('cupe', 'tt,z4,911,mustang,camaro,86,gt86,brz,supra,boxster,cayman,f-type,mx-5,buggy,a5,rcz,eclipse,tigra,calibra,370z,beetle,new beetle,fusca')
add('scooter', 'biz,pop,elite,pcx,nmax,xmax,adv,burgman,lead,neo,fluo,citycom,downtown,eletrica,crypton,jet,dafra cityclass,sh,forza,x-adv')
add('street', 'cg,fan,titan,factor,fazer,cb,cb 300,cb 500,cb 650,mt,mt-03,mt 03,mt-07,mt-09,start,ybr,yes,twister,cbx,fz25,fz15,xj6,z300,z400,z900,duke,g 310 r,g310r,dk,rider,next,speed,gs 150')
add('trail', 'xtz,lander,bros,nxr,tenere,crosser,xre,xr,falcon,dr,v-strom,africa twin,gs,f 750 gs,f 850 gs,r 1250 gs,tiger,versys,nc 750x,sahara,himalayan,dt,tornado')
add('custom', 'shadow,meteor,boulevard,intruder,harley,softail,sportster,iron,fat boy,road king,classic 350,bobber,rebel,midnight,virago,drag star,mirage,horizon,bullet')
add('esportiva', 'r3,r1,r6,r15,yzf,cbr,ninja,gsx,gsx-r,s 1000 rr,s1000rr,panigale,daytona,hayabusa,zx')

const MODEL_KEYS = Object.keys(MODELS).sort((a, b) => b.length - a.length)
const MOTO_ONLY_BRANDS = new Set(['yamaha', 'harley davidson', 'harley', 'kawasaki', 'ducati', 'triumph', 'royal enfield', 'dafra', 'shineray', 'haojue', 'kasinski', 'ktm', 'moto', 'traxx', 'sundown', 'mottu', 'voltz'])
const MOTO_SLUGS = new Set(BODY_TYPES.filter((b) => b.moto).map((b) => b.slug))

/** Tipo de carroceria a partir do que a loja gravou ("SUV / Utilitário Esportivo", "Sedã", "Picapes"...). */
export function bodyFromStored(raw: string | null | undefined): string | null {
  const s = norm(raw)
  if (!s) return null
  if (/\bsuv\b|esportivo|crossover/.test(s)) return 'suv'
  if (/hatch/.test(s)) return 'hatch'
  if (/\bseda|sedan/.test(s)) return 'sedan'
  if (/picape|pick ?up|caminhonete/.test(s)) return 'picape'
  if (/minivan|monovolume/.test(s)) return 'minivan'
  if (/\bvan\b|utilit|furg|carga/.test(s)) return 'utilitario'
  if (/perua|wagon|\bsw\b|station/.test(s)) return 'perua'
  if (/convers|cupe|coupe|cabrio/.test(s)) return 'cupe'
  if (/scooter|motoneta|ciclomotor/.test(s)) return 'scooter'
  if (/trail|off ?road|enduro|motocross/.test(s)) return 'trail'
  if (/custom|chopper/.test(s)) return 'custom'
  if (/esportiva|sport/.test(s)) return 'esportiva'
  if (/street|naked|urbana/.test(s)) return 'street'
  return null
}

function bodyFromModel(text: string, minInner = 3): string | null {
  const padded = ` ${text} `
  for (const k of MODEL_KEYS) if (padded.startsWith(` ${k} `)) return MODELS[k]
  // Modelo com a marca na frente ("Honda CG 150", "GM - Chevrolet Spin ...") → tenta cada posição.
  for (const k of MODEL_KEYS) if (k.length >= minInner && padded.includes(` ${k} `)) return MODELS[k]
  return null
}

export interface BodyInput { vehicleType?: string | null; bodyType?: string | null; brand?: string | null; model?: string | null; version?: string | null }

/** Categoria de carroceria (slug de BODY_TYPES) ou null se não der pra saber. */
export function bodyCategory(v: BodyInput): string | null {
  const brand = norm(v.brand)
  const model = norm(v.model)
  const full = `${model} ${norm(v.version)}`.trim()
  const isMoto = v.vehicleType === 'MOTORCYCLE' || MOTO_ONLY_BRANDS.has(brand) || MOTO_ONLY_BRANDS.has(model.split(' ')[0])
  const stored = bodyFromStored(v.bodyType)
  if (isMoto) {
    const m = bodyFromModel(full, 2)
    if (m && MOTO_SLUGS.has(m)) return m
    if (stored && MOTO_SLUGS.has(stored)) return stored
    return null
  }
  for (const [re, slug] of KEYWORDS) if (re.test(full)) return slug
  const m = bodyFromModel(model) ?? bodyFromModel(full)
  if (m && !MOTO_SLUGS.has(m)) return m
  return stored && !MOTO_SLUGS.has(stored) ? stored : null
}

// ── Cor ─────────────────────────────────────────────────────────────────────
const COLORS: Record<string, string> = {
  branco: 'Branco', branca: 'Branco', 'branco perola': 'Branco', perola: 'Branco',
  preto: 'Preto', preta: 'Preto',
  prata: 'Prata', prateado: 'Prata', prateada: 'Prata',
  cinza: 'Cinza', grafite: 'Cinza', chumbo: 'Cinza',
  azul: 'Azul', vermelho: 'Vermelho', vermelha: 'Vermelho', vinho: 'Vinho', bordo: 'Vinho',
  verde: 'Verde', amarelo: 'Amarelo', amarela: 'Amarelo', laranja: 'Laranja',
  bege: 'Bege', marrom: 'Marrom', dourado: 'Dourado', dourada: 'Dourado', rosa: 'Rosa', roxo: 'Roxo', roxa: 'Roxo',
}
/** Cor unificada ("PRETA", "preta", "Preto" → "Preto"); null se vazia. */
export function colorKey(raw: string | null | undefined): string | null {
  const s = norm(raw)
  if (!s) return null
  if (COLORS[s]) return COLORS[s]
  const first = COLORS[s.split(' ')[0]]
  if (first) return first
  return s.replace(/(^|\s)\S/g, (c) => c.toUpperCase())
}

// ── Câmbio ───────────────────────────────────────────────────────────────────
/** Câmbio automático em sentido amplo (automático, CVT, automatizado, DCT...). */
export function isAutomatic(raw: string | null | undefined): boolean {
  const s = norm(raw)
  return !!s && s !== 'manual' && /auto|cvt|dct|dsg|tiptronic|sequencial/.test(s)
}

/** Valor de câmbio do filtro: "auto" (qualquer automático), "manual" ou o código exato. */
export function transmissionMatches(filter: string, raw: string | null | undefined): boolean {
  if (filter === 'auto') return isAutomatic(raw)
  return norm(raw).replace(/ /g, '_') === norm(filter).replace(/ /g, '_')
}

// ── Texto livre ──────────────────────────────────────────────────────────────
// Busca por palavras, não por pedaço de texto: "t" ou "1" soltos não podem
// casar com qualquer carro. Hífen/ponto juntam ("T-Cross" = "tcross", "1.0" = "10").

/** Normaliza p/ busca: sem acento, minúsculo, junta hífen/ponto/barra, resto vira espaço. */
export const searchNorm = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-./']+/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

// Apelidos de marca que o cliente digita ("vw polo", "gm onix").
const BRAND_SYNONYMS: [RegExp, string][] = [
  [/volks|\bvw\b/, 'vw volks volkswagen'], [/chevrolet|\bgm\b/, 'gm chevrolet chevy'], [/mercedes|benz/, 'mercedes benz mb'],
  [/land ?rover/, 'landrover land rover'], [/chery/, 'chery caoa'], [/citroen/, 'citroen'], [/mitsubishi/, 'mitsubishi mitsu'],
  [/\bram\b|dodge/, 'ram dodge'], [/harley/, 'harley davidson'], [/byd/, 'byd'], [/\bgwm\b|great wall|haval/, 'gwm haval'],
]

export interface SearchDoc { primary: Set<string>; words: string[]; joined: string[] }

/**
 * Documento de busca do carro. primary = marca + modelo (valem mais na ordem);
 * words = tudo (versão, ano, cor, câmbio, combustível, carroceria, cidade).
 */
export function searchDoc(v: { brand: string; model: string; others: (string | number | null | undefined)[]; body: string | null; automatic: boolean }): SearchDoc {
  const brand = searchNorm(v.brand)
  const syn = BRAND_SYNONYMS.filter(([re]) => re.test(brand)).map(([, w]) => w).join(' ')
  const primaryText = `${brand} ${syn} ${searchNorm(v.model)}`
  const extra = [...(v.body ? BODY_BY_SLUG.get(v.body)?.aliases ?? [] : []), v.automatic ? 'automatico automatica' : '']
  const allText = `${primaryText} ${v.others.map((o) => searchNorm(o == null ? '' : String(o))).join(' ')} ${extra.join(' ')}`
  const seq = allText.split(' ').filter(Boolean)
  const words = [...new Set(seq)]
  // Só 2–3 palavras vizinhas coladas ("hb 20" → "hb20"); colar o texto todo criava
  // falsos acertos ("TSI 1.0" → "tsi10" contém "s10").
  const joined = [...new Set(seq.flatMap((w, i) => [seq.slice(i, i + 2), seq.slice(i, i + 3)].filter((g) => g.length > 1).map((g) => g.join(''))))]
  return { primary: new Set(primaryText.split(' ').filter(Boolean)), words, joined }
}

/** Distância de edição ≤ 1 (uma letra trocada, sobrando ou faltando): "corola" ~ "corolla". */
function oneEdit(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0, j = 0, diff = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++diff > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else { i++; j++ }
  }
  return diff + (a.length - i) + (b.length - j) <= 1
}

function tokenScore(doc: SearchDoc, t: string): number {
  const num = /^\d+$/.test(t)
  let best = 0
  for (const w of doc.words) {
    const p = doc.primary.has(w)
    let sc = 0
    if (w === t) sc = p ? 10 : 6
    else if (t.length > 1 && w.startsWith(t)) sc = p ? 7 : 4
    // Pedaço de palavra e erro de digitação só na marca/modelo: na cidade/versão
    // davam falso acerto ("mobi" ~ "Mogi das Cruzes").
    else if (p && !num && t.length >= 3 && w.includes(t)) sc = 4
    else if (p && !num && t.length >= 4 && !/\d/.test(w) && oneEdit(w, t)) sc = 3
    if (sc > best) best = sc
    if (best === 10) break
  }
  return best
}

/**
 * Pontuação da busca (0 = não serve). Todas as palavras precisam casar.
 * Se não casar palavra a palavra, tenta palavras vizinhas coladas ("hb 20" = "hb20", "t cross" = "tcross").
 */
export function queryScore(doc: SearchDoc, q: string | null | undefined): number {
  const tokens = searchNorm(q).split(' ').filter(Boolean)
  if (!tokens.length) return 1
  let total = 0
  for (const t of tokens) {
    const sc = tokenScore(doc, t)
    if (!sc) { total = 0; break }
    total += sc
  }
  if (total) return total
  const compact = tokens.join('')
  return compact.length >= 3 && doc.joined.some((j) => j.startsWith(compact)) ? 5 : 0
}

/** Lista de carrocerias da URL ("suv,sedan" ou repetido) só com slugs válidos. */
export function parseBodies(raw: string | string[] | null | undefined): string[] {
  const list = (Array.isArray(raw) ? raw.join(',') : String(raw ?? '')).split(',').map((s) => s.trim().toLowerCase())
  return [...new Set(list.filter(isBodySlug))]
}
