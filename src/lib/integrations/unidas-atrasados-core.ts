// =============================================================================
// Leads atrasados da Ficha Única (Unidas) — regra pura de "atrasado NOVO".
// A extensão, a cada rodada (10 min, 7h–21h), lê a lista com o filtro
// "Atrasados" e manda os códigos. Avisamos só quem entrou na lista desde a
// última leitura; quem sai e volta depois é um atraso novo e avisa de novo.
// Estado: { ids: { <unidasId>: <ISO de quando apareceu atrasado> } }.
// =============================================================================

export interface LeadAtrasadoIn { unidasId: string; nome?: string | null; telefone?: string | null; midia?: string | null; etapa?: string | null }
export interface AtrasadosState { ids: Record<string, string> }

/** Acima disso numa rodada só, vira UM aviso de resumo (não lota o celular). */
export const MAX_AVISOS_INDIVIDUAIS = 5

export function parseAtrasados(raw: unknown): AtrasadosState {
  const ids: Record<string, string> = {}
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).ids : null
  if (src && typeof src === 'object') for (const [k, v] of Object.entries(src as Record<string, unknown>)) if (typeof v === 'string') ids[k] = v
  return { ids }
}

export function normalizarAtrasados(raw: unknown): LeadAtrasadoIn[] {
  if (!Array.isArray(raw)) return []
  const vistos = new Set<string>()
  const out: LeadAtrasadoIn[] = []
  for (const r of raw.slice(0, 1000)) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const id = String(o.unidasId ?? '').replace(/\D/g, '')
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null)
    out.push({ unidasId: id, nome: s(o.nome), telefone: s(o.telefone), midia: s(o.midia), etapa: s(o.etapa) })
  }
  return out
}

/** Compara a lista atual com a anterior: devolve o próximo estado e os atrasados novos. */
export function diffAtrasados(prev: AtrasadosState, atuais: LeadAtrasadoIn[], now: Date): { next: AtrasadosState; novos: LeadAtrasadoIn[] } {
  const ids: Record<string, string> = {}
  const novos: LeadAtrasadoIn[] = []
  for (const l of atuais) {
    if (prev.ids[l.unidasId]) ids[l.unidasId] = prev.ids[l.unidasId]
    else { ids[l.unidasId] = now.toISOString(); novos.push(l) }
  }
  return { next: { ids }, novos }
}

export interface AvisoAtrasado { title: string; message: string; unidasIds: string[] }

/** Até 5 → um aviso por lead; mais que isso → um resumo com os primeiros nomes. */
export function montarAvisosAtrasados(novos: LeadAtrasadoIn[]): AvisoAtrasado[] {
  if (!novos.length) return []
  const nome = (l: LeadAtrasadoIn) => l.nome || `lead ${l.unidasId}`
  if (novos.length <= MAX_AVISOS_INDIVIDUAIS) {
    return novos.map((l) => ({
      title: 'Chegou um novo lead atrasado',
      message: `${nome(l)} está atrasado na Ficha Única da Unidas${l.midia ? ` (${l.midia})` : ''}. Faça o contato o quanto antes.`,
      unidasIds: [l.unidasId],
    }))
  }
  const primeiros = novos.slice(0, 5).map(nome).join(', ')
  return [{
    title: `Chegaram ${novos.length} novos leads atrasados`,
    message: `${primeiros} e mais ${novos.length - 5} estão atrasados na Ficha Única da Unidas. Faça o contato o quanto antes.`,
    unidasIds: novos.map((l) => l.unidasId),
  }]
}
