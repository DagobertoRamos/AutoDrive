// Interpreta o que foi digitado na busca de leads (puro, sem banco).
// Só números → telefone, CPF, nº do lead, código externo ou ano/modelo do carro.
// Com letras → todas as palavras precisam aparecer em algum campo do lead.

const PREFIX = /^\s*(?:cpf|cnpj|telefone|tel|celular|whatsapp|placa|lead|n[º°])\s*[:.]?\s+(?=\S)/i

/** Sem acento, minúsculo e sem - . / ( ) + — igual ao que o SQL faz com os campos. */
export function foldSearch(v: string): string {
  return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-./()+]/g, '')
}

export type LeadSearch =
  | { kind: 'number'; digits: string; phone: string | null; leadNumber: number | null; onlyNumber: boolean }
  | { kind: 'words'; words: string[] }

export function parseLeadSearch(raw: string | null | undefined): LeadSearch | null {
  let q = String(raw ?? '').trim().slice(0, 120)
  q = q.replace(PREFIX, '').trim()
  if (!q) return null
  if (/^[\d\s().+/#-]+$/.test(q)) {
    const digits = q.replace(/\D/g, '')
    if (!digits) return null
    // Telefone compara pelos 8 últimos dígitos: ignora DDI, zero do DDD e 9º dígito.
    const isPhone = digits.length >= 8 && digits.length <= 13
    const n = Number(digits)
    return {
      kind: 'number', digits, phone: isPhone ? digits.slice(-8) : null,
      leadNumber: n > 0 && n <= 2147483647 ? n : null,
      onlyNumber: q.startsWith('#'),
    }
  }
  const words = [...new Set(foldSearch(q).replace(/#/g, '').split(/\s+/).filter(Boolean))].slice(0, 8)
  return words.length ? { kind: 'words', words } : null
}
