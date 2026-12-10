// =============================================================================
// DANFE das Fichas de Venda (Unidas) — regras puras.
// A Ficha Única mostra cada NF com o botão "Download DANFE"; a página chama
// /api/v2/ficha-venda/<código>/notas-fiscais/danfe/<id> e recebe um link
// assinado (Azure Blob, vale ~1 h) do PDF. A extensão captura esse link e o
// AutoDrive baixa o PDF e anexa à negociação (categoria NFE). O marcador
// `[unidas-nf:<número>]` nas notas do anexo evita baixar a mesma nota de novo.
// =============================================================================
import type { NotaFicha } from './unidas-fichas-venda-core'

export const DANFE_MARCA = '[unidas-nf:'
export const danfeMarcador = (numero: string) => `${DANFE_MARCA}${normNumeroNf(numero)}]`

/** "000012345" e "12345" são a mesma nota. */
export const normNumeroNf = (s: string | null | undefined) => String(s ?? '').trim().replace(/^0+(?=\d)/, '')

/** Número da nota de dentro das notas do anexo (ou null se não é DANFE da Unidas). */
export function numeroDoMarcador(notes: string | null | undefined): string | null {
  const m = String(notes ?? '').match(/\[unidas-nf:([^\]]+)\]/)
  return m ? m[1] : null
}

/** Nota autorizada na SEFAZ (status 100 / "autorizado"), com número. */
export const notaAutorizada = (n: Pick<NotaFicha, 'numero' | 'status'>) =>
  !!n.numero && /^100$|autoriz/i.test(String(n.status ?? '').trim())

/** Notas autorizadas da ficha que ainda não têm o PDF anexado. */
export function notasSemDanfe(notas: NotaFicha[] | null | undefined, anexadas: string[]): NotaFicha[] {
  const tem = new Set(anexadas.map(normNumeroNf))
  return (notas ?? []).filter((n) => notaAutorizada(n) && !tem.has(normNumeroNf(n.numero)))
}

/** Só baixa de link HTTPS do Azure Blob da Unidas (nada de URL arbitrária no servidor). */
export function urlDanfeValida(u: string): boolean {
  try {
    const url = new URL(u)
    return url.protocol === 'https:' && /^[a-z0-9]+\.blob\.core\.windows\.net$/i.test(url.hostname) && !url.username && !url.password && (url.port === '' || url.port === '443')
  } catch { return false }
}

const ROTULO: Record<string, string> = { VEICULO: 'do veículo', DESPACHANTE: 'do despachante' }

export function rotuloNota(referencia: string | null | undefined): string {
  const r = String(referencia ?? '')
  return ROTULO[r] ?? (r && r !== 'OUTRA' ? `(${r.toLowerCase()})` : '')
}

/** Nome do arquivo: NF_000012345_veiculo.pdf */
export function nomeArquivoDanfe(numero: string, referencia: string | null | undefined): string {
  const ref = String(referencia ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `NF_${String(numero).replace(/[^0-9A-Za-z-]/g, '')}${ref && ref !== 'outra' ? `_${ref}` : ''}.pdf`
}

/** O arquivo baixado é mesmo um PDF? */
export const parecePdf = (b: Uint8Array) => b.length > 100 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 // %PDF
