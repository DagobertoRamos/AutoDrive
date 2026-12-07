// =============================================================================
// F&I — Relatório "fichas × clientes" (puro, sem banco).
// Responde: "quantas fichas passaram no período e quantas são do MESMO cliente?"
// Cliente = CPF (PF) ou CNPJ (PJ) só com dígitos; sem documento, conta o
// cadastro (proponentId) para não juntar pessoas diferentes.
// Ficha refeita (originMeta.refeita.fromId) = alteração de uma ficha anterior.
// =============================================================================

const TZ = 'America/Sao_Paulo'
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

export interface FichaClienteRow {
  id: string
  code: string | null
  createdAt: Date
  status: string
  originMeta: unknown
  proponentId: string
  nome: string | null
  cpf: string | null
  cnpj: string | null
  personType: string | null
}

export type Granularidade = 'dia' | 'semana' | 'mes'

export interface SerieItem { chave: string; rotulo: string; fichas: number; clientes: number; repetidas: number }
export interface ClienteRepetido {
  chave: string
  nome: string
  documento: string // mascarado
  tipoDocumento: 'CPF' | 'CNPJ' | 'SEM_DOCUMENTO'
  fichas: number
  refeitas: number
  primeira: string
  ultima: string
  lista: { id: string; code: string | null; createdAt: string; status: string; refeita: boolean }[]
}
export interface RelatorioClientes {
  totalFichas: number
  clientesUnicos: number
  /** Fichas além da primeira de cada cliente (total − clientes). */
  fichasRepetidas: number
  /** Clientes que tiveram 2 ou mais fichas no período. */
  clientesComRepeticao: number
  /** Todas as fichas desses clientes (inclui a primeira de cada um). */
  fichasDeClientesRepetidos: number
  /** Fichas repetidas que vieram de "refazer ficha" (alteração de condição). */
  refeitas: number
  /** Fichas repetidas abertas do zero para um cliente que já tinha ficha. */
  novasDoMesmoCliente: number
  semDocumento: number
  granularidade: Granularidade
  serie: SerieItem[]
  repetidos: ClienteRepetido[]
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

/** YYYY-MM-DD no fuso de SP. */
export function spYmd(d: Date): string {
  const p = Object.fromEntries(dayFmt.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

const ymdToUtc = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`)
const utcToYmd = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (ymd: string, n: number) => { const d = ymdToUtc(ymd); d.setUTCDate(d.getUTCDate() + n); return utcToYmd(d) }
const daysBetween = (a: string, b: string) => Math.round((ymdToUtc(b).getTime() - ymdToUtc(a).getTime()) / 86_400_000)
/** Segunda-feira da semana do dia. */
const weekStart = (ymd: string) => { const dow = (ymdToUtc(ymd).getUTCDay() + 6) % 7; return addDays(ymd, -dow) }
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const dm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`

/** Até 31 dias → por dia; até ~6 meses → por semana; acima → por mês. */
export function escolherGranularidade(from: string, to: string): Granularidade {
  const dias = daysBetween(from, to) + 1
  if (dias <= 31) return 'dia'
  if (dias <= 186) return 'semana'
  return 'mes'
}

function bucketOf(ymd: string, g: Granularidade): string {
  if (g === 'dia') return ymd
  if (g === 'semana') return weekStart(ymd)
  return ymd.slice(0, 7)
}

function rotuloOf(chave: string, g: Granularidade): string {
  if (g === 'dia') return dm(chave)
  if (g === 'semana') return `${dm(chave)} a ${dm(addDays(chave, 6))}`
  return `${MESES[Number(chave.slice(5, 7)) - 1]}/${chave.slice(0, 4)}`
}

function nextBucket(chave: string, g: Granularidade): string {
  if (g === 'dia') return addDays(chave, 1)
  if (g === 'semana') return addDays(chave, 7)
  const y = Number(chave.slice(0, 4)), m = Number(chave.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** CPF ***.456.789-** ; CNPJ **.345.678/0001-** (LGPD: nunca o número inteiro). */
export function mascararDocumento(doc: string): string {
  if (doc.length === 11) return `***.${doc.slice(3, 6)}.${doc.slice(6, 9)}-**`
  if (doc.length === 14) return `**.${doc.slice(2, 5)}.${doc.slice(5, 8)}/${doc.slice(8, 12)}-**`
  return doc ? `***${doc.slice(-3)}` : '—'
}

function clienteDe(r: FichaClienteRow): { chave: string; doc: string; tipo: ClienteRepetido['tipoDocumento'] } {
  const pj = (r.personType ?? 'PF') === 'PJ'
  const cnpj = digits(r.cnpj), cpf = digits(r.cpf)
  if (pj && cnpj.length === 14) return { chave: `CNPJ:${cnpj}`, doc: cnpj, tipo: 'CNPJ' }
  if (cpf.length === 11) return { chave: `CPF:${cpf}`, doc: cpf, tipo: 'CPF' }
  if (cnpj.length === 14) return { chave: `CNPJ:${cnpj}`, doc: cnpj, tipo: 'CNPJ' }
  return { chave: `CAD:${r.proponentId}`, doc: '', tipo: 'SEM_DOCUMENTO' }
}

function foiRefeita(originMeta: unknown): boolean {
  if (!originMeta || typeof originMeta !== 'object' || Array.isArray(originMeta)) return false
  const r = (originMeta as Record<string, unknown>).refeita
  return !!r && typeof r === 'object' && typeof (r as Record<string, unknown>).fromId === 'string'
}

export function montarRelatorioClientes(rows: FichaClienteRow[], opts: { from?: string | null; to?: string | null; limiteLista?: number } = {}): RelatorioClientes {
  const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const grupos = new Map<string, { cli: ReturnType<typeof clienteDe>; nome: string; fichas: FichaClienteRow[] }>()
  let semDocumento = 0
  for (const r of ordered) {
    const cli = clienteDe(r)
    if (cli.tipo === 'SEM_DOCUMENTO') semDocumento++
    const g = grupos.get(cli.chave) ?? { cli, nome: r.nome?.trim() || 'Sem nome', fichas: [] }
    g.fichas.push(r)
    grupos.set(cli.chave, g)
  }

  let refeitas = 0, novasDoMesmoCliente = 0, clientesComRepeticao = 0, fichasDeClientesRepetidos = 0
  const repetidos: ClienteRepetido[] = []
  for (const [chave, g] of grupos) {
    if (g.fichas.length < 2) continue
    clientesComRepeticao++
    fichasDeClientesRepetidos += g.fichas.length
    // A primeira ficha do cliente no período é a "original"; as demais são repetições.
    const extras = g.fichas.slice(1)
    const ref = extras.filter((f) => foiRefeita(f.originMeta)).length
    refeitas += ref
    novasDoMesmoCliente += extras.length - ref
    repetidos.push({
      chave,
      nome: g.nome,
      documento: g.cli.tipo === 'SEM_DOCUMENTO' ? 'sem CPF/CNPJ' : mascararDocumento(g.cli.doc),
      tipoDocumento: g.cli.tipo,
      fichas: g.fichas.length,
      refeitas: ref,
      primeira: g.fichas[0].createdAt.toISOString(),
      ultima: g.fichas[g.fichas.length - 1].createdAt.toISOString(),
      lista: g.fichas.map((f) => ({ id: f.id, code: f.code, createdAt: f.createdAt.toISOString(), status: f.status, refeita: foiRefeita(f.originMeta) })),
    })
  }
  repetidos.sort((a, b) => b.fichas - a.fichas || b.ultima.localeCompare(a.ultima))

  // ── Série no tempo ──────────────────────────────────────────────────────────
  const days = ordered.map((r) => spYmd(r.createdAt))
  const inicio = opts.from || days[0] || null
  const fim = opts.to || days[days.length - 1] || null
  const granularidade: Granularidade = inicio && fim ? escolherGranularidade(inicio, fim) : 'dia'
  const porBucket = new Map<string, { fichas: number; clientes: Set<string> }>()
  ordered.forEach((r, i) => {
    const k = bucketOf(days[i], granularidade)
    const b = porBucket.get(k) ?? { fichas: 0, clientes: new Set<string>() }
    b.fichas++
    b.clientes.add(clienteDe(r).chave)
    porBucket.set(k, b)
  })
  const chaves: string[] = []
  if (inicio && fim && inicio <= fim) {
    const last = bucketOf(fim, granularidade)
    for (let k = bucketOf(inicio, granularidade); k <= last && chaves.length < 400; k = nextBucket(k, granularidade)) chaves.push(k)
  }
  for (const k of porBucket.keys()) if (!chaves.includes(k)) chaves.push(k)
  chaves.sort()
  const serie = chaves.map((k) => {
    const b = porBucket.get(k)
    const fichas = b?.fichas ?? 0, clientes = b?.clientes.size ?? 0
    return { chave: k, rotulo: rotuloOf(k, granularidade), fichas, clientes, repetidas: fichas - clientes }
  })

  const totalFichas = ordered.length
  const clientesUnicos = grupos.size
  return {
    totalFichas,
    clientesUnicos,
    fichasRepetidas: totalFichas - clientesUnicos,
    clientesComRepeticao,
    fichasDeClientesRepetidos,
    refeitas,
    novasDoMesmoCliente,
    semDocumento,
    granularidade,
    serie,
    repetidos: repetidos.slice(0, opts.limiteLista ?? 100),
  }
}
