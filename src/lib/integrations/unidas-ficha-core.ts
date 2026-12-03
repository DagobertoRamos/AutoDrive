// =============================================================================
// Ficha completa do lead na Ficha Única (Unidas) → AutoDrive. Regras puras:
//   • veículo de interesse (modelo, placa, ano, valor de tabela/anunciado)
//   • pré-análise de crédito (simulação de financiamento do site)
//   • histórico de interações (agendamentos, comentários) → interações do CRM
// A extensão manda o texto cru dos blocos; aqui ele é interpretado.
// =============================================================================

import { parseBrl } from '@/lib/integrations/unidas-crm-core'

/** "GTN-3G98" | "gtn3g98" → "GTN3G98" (para comparar com o estoque). */
export function normalizarPlaca(p: string | null | undefined): string | null {
  const s = String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(s) ? s : null
}

/** Linha do bloco do carro: "GTN-3G9824/24R$ 69.010,00" → placa, ano, valor. */
export function lerLinhaVeiculo(linhas: string[]): { placa: string | null; anoFab: number | null; anoMod: number | null; valorTabela: number | null } {
  for (const l of linhas) {
    const m = /([A-Z]{3}-?\d[A-Z0-9]\d{2})(\d{2})\/(\d{2})?\s*(R\$\s?[\d.,]+)?/.exec(l.toUpperCase())
    if (m) {
      return {
        placa: normalizarPlaca(m[1]),
        anoFab: m[2] ? 2000 + Number(m[2]) : null,
        anoMod: m[3] ? 2000 + Number(m[3]) : null,
        valorTabela: m[4] ? parseBrl(m[4]) : null,
      }
    }
  }
  return { placa: null, anoFab: null, anoMod: null, valorTabela: null }
}

/** "Onix MT 1.0 4P - Ano: 2425" → { modelo, anoFab 2024, anoMod 2025 }. */
export function lerInteresse(texto: string | null | undefined): { modelo: string | null; anoFab: number | null; anoMod: number | null } {
  const t = String(texto ?? '').trim()
  if (!t) return { modelo: null, anoFab: null, anoMod: null }
  const m = /\s*-\s*Ano:\s*(\d{2})(\d{2})\s*$/i.exec(t)
  return { modelo: t.replace(/\s*-\s*Ano:.*$/i, '').trim() || null, anoFab: m ? 2000 + Number(m[1]) : null, anoMod: m ? 2000 + Number(m[2]) : null }
}

const MARCAS: [RegExp, string][] = [
  [/\b(onix|tracker|spin|s10|cruze|montana|equinox|prisma|cobalt)\b/i, 'Chevrolet'],
  [/\b(hb20|creta|tucson|ix35|azera)\b/i, 'Hyundai'],
  [/\b(polo|virtus|nivus|t-?cross|gol|voyage|saveiro|amarok|taos|jetta|fox|up)\b/i, 'Volkswagen'],
  [/\b(argo|cronos|mobi|pulse|fastback|strada|toro|fiorino|uno|ducato|uno)\b/i, 'Fiat'],
  [/\b(compass|renegade|commander)\b/i, 'Jeep'],
  [/\b(corolla|yaris|hilux|etios|sw4|rav4)\b/i, 'Toyota'],
  [/\b(kwid|duster|sandero|logan|captur|oroch|stepway|kardian)\b/i, 'Renault'],
  [/\b(ka|ecosport|ranger|territory|fiesta|focus)\b/i, 'Ford'],
  [/\b(208|2008|3008|partner)\b/i, 'Peugeot'],
  [/\b(c3|c4|aircross)\b/i, 'Citroën'],
  [/\b(kicks|versa|frontier|sentra|march)\b/i, 'Nissan'],
  [/\b(hr-?v|city|civic|fit|wr-?v)\b/i, 'Honda'],
]
export function marcaDoModelo(modelo: string | null): string | null {
  for (const [re, marca] of MARCAS) if (modelo && re.test(modelo)) return marca
  return null
}

// ── Histórico ─────────────────────────────────────────────────────────────────

export interface EntradaHistorico {
  titulo: string
  campos: Record<string, string>
}

const ehRotulo = /^([A-Za-zÀ-ú ]{3,45}):\s*(.*)$/

/** Linhas do bloco "Histórico de interações com o cliente" → entradas. */
export function separarHistorico(linhas: string[]): EntradaHistorico[] {
  const out: EntradaHistorico[] = []
  let atual: EntradaHistorico | null = null
  for (const bruta of linhas) {
    const l = bruta.trim()
    if (!l || /^thumb_(up|down)$/.test(l) || /^Histórico de interações/i.test(l)) continue
    const m = ehRotulo.exec(l)
    if (m && atual) {
      // "Data de confirmação da Ação: 02/12/2026 23:53 | Inserido por: Fulano"
      for (const parte of l.split(/\s+\|\s+/)) {
        const p = ehRotulo.exec(parte.trim())
        if (p) atual.campos[p[1].trim()] = p[2].trim()
      }
      continue
    }
    if (m && !atual) continue
    atual = { titulo: l, campos: {} }
    out.push(atual)
  }
  return out
}

/** "02/12/2026 23:53" (São Paulo) → Date. */
export function dataSp(s: string | null | undefined): Date | null {
  const m = /(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(String(s ?? ''))
  if (!m) return null
  return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] ?? 12) + 3, Number(m[5] ?? 0)))
}

/** Chave estável para não importar o mesmo item duas vezes. */
export function chaveHistorico(e: EntradaHistorico): string {
  const base = [e.titulo, e.campos['Data de cadastro de agendamento'] ?? e.campos['Registrado em'] ?? e.campos['Enviado em'] ?? '', (e.campos['Observação'] ?? '').slice(0, 60)].join('|')
  let h = 0
  for (let i = 0; i < base.length; i++) h = (Math.imul(31, h) + base.charCodeAt(i)) | 0
  return `${(h >>> 0).toString(36)}${base.length.toString(36)}`
}

export interface InteracaoImportada {
  chave: string
  type: string
  result: string | null
  summary: string
  occurredAt: Date
  authorName: string | null
}

/** Entrada do histórico → interação do CRM (rotulada como vinda da Ficha Única). */
export function interacaoDoHistorico(e: EntradaHistorico, agora: Date): InteracaoImportada {
  const c = e.campos
  const forma = (c['Forma Contato'] ?? e.titulo).toLowerCase()
  const type = /visita/.test(forma) ? 'VISIT' : /liga/.test(forma) ? 'CALL' : /whats/.test(forma) ? 'WHATSAPP' : /e-?mail/.test(forma) ? 'EMAIL' : 'NOTE'
  const status = /- *(Pendente|Realizado|Não Realizado|Nao Realizado)\s*$/i.exec(e.titulo)?.[1] ?? null
  const result = status ? (/não|nao/i.test(status) ? 'NO_CONTACT' : /realizado/i.test(status) ? 'CONTACT_MADE' : 'PENDING') : null
  const partes = [
    `[Ficha Única] ${e.titulo}.`,
    c['Detalhe da negociação'] ? `Detalhe: ${c['Detalhe da negociação']}.` : '',
    c['Observação'] ? `Obs.: ${c['Observação']}` : '',
    c['Data escolhida para agendamento'] ? `Agendado para ${c['Data escolhida para agendamento']}.` : '',
    c['Responsável'] ? `Responsável: ${c['Responsável']}.` : '',
  ].filter(Boolean)
  const quando = dataSp(c['Data de confirmação da Ação']) ?? dataSp(c['Data de cadastro de agendamento']) ?? dataSp(c['Registrado em']) ?? dataSp(c['Enviado em']) ?? agora
  return {
    chave: chaveHistorico(e),
    type: status && /pendente/i.test(status) ? 'NOTE' : type,
    result,
    summary: partes.join(' ').slice(0, 4000),
    occurredAt: quando,
    authorName: (c['Inserido por'] ?? c['Registrado por'] ?? c['Enviado por'] ?? c['Responsável'] ?? null)?.slice(0, 120) ?? null,
  }
}
