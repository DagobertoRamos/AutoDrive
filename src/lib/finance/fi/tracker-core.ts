// =============================================================================
// F&I — acompanhamento da ficha em 5 etapas (o mesmo que o cliente vê no site):
// Análise → Pré-aprovado → Aprovação → Contrato → Finalizado.
// A "etapa" é a ÚLTIMA ATINGIDA (✓); a seguinte aparece "em andamento" — igual
// ao portal do cliente. Exceção: Análise = análise em andamento (nada atingido).
// PURO (testado). A etapa nasce automática (situação da ficha/bancos/contrato)
// e a equipe pode mudar arrastando. A escolha manual vale até a situação real
// AVANÇAR além do que era quando a equipe mexeu — aí o automático volta a mandar
// (nunca para trás do que a equipe marcou).
// Guardado em originMeta.acompanhamento (sem coluna nova).
// =============================================================================

export const TRACKER_STAGES = ['ANALISE', 'PRE_APROVADO', 'APROVACAO', 'CONTRATO', 'FINALIZADO'] as const
export type TrackerStage = (typeof TRACKER_STAGES)[number]

export const TRACKER_LABEL: Record<TrackerStage, string> = {
  ANALISE: 'Análise', PRE_APROVADO: 'Pré-aprovado', APROVACAO: 'Aprovação', CONTRATO: 'Contrato', FINALIZADO: 'Finalizado',
}

/** Texto para o cliente em cada etapa (e-mail e portal). */
export const TRACKER_CUSTOMER_TEXT: Record<TrackerStage, { headline: string; detail: string }> = {
  ANALISE: { headline: 'Sua ficha está em análise', detail: 'Enviamos os seus dados aos bancos parceiros. Avisamos assim que houver resposta.' },
  PRE_APROVADO: { headline: 'Seu crédito foi pré-aprovado', detail: 'O banco deu um retorno positivo e está concluindo a análise.' },
  APROVACAO: { headline: 'Seu crédito foi aprovado!', detail: 'A loja vai seguir com as condições e preparar o contrato.' },
  CONTRATO: { headline: 'Contrato assinado', detail: 'Agora é com o banco: avisamos quando o pagamento for concluído.' },
  FINALIZADO: { headline: 'Financiamento finalizado', detail: 'Tudo certo! O banco concluiu o pagamento do seu financiamento.' },
}

/**
 * Ficha recusada pelos bancos: a linha mostra "Recusada" (X vermelho) na etapa
 * em que parou e o cliente é perguntado se tem outra pessoa para financiar.
 */
export const TRACKER_REFUSED_LABEL = 'Recusada'
export const TRACKER_REFUSED_TEXT = {
  headline: 'Não foi possível aprovar no seu nome agora',
  detail: 'Você tem outra pessoa que possa financiar para você — cônjuge, pai, mãe, irmão(ã) ou amigo(a)? Indique a pessoa pelo link abaixo ou fale com a loja, que refazemos a ficha no nome dela.',
  whatsapp: 'Olá! Minha ficha de financiamento não foi aprovada. Tenho outra pessoa que pode financiar para mim.',
}

export const stageIndex = (s: TrackerStage) => TRACKER_STAGES.indexOf(s)

/** Onde a recusa aparece na linha: a etapa seguinte à última atingida (a que estava em andamento). */
export function refusedIndex(stage: TrackerStage): number {
  return Math.min(Math.max(stage === 'ANALISE' ? 0 : stageIndex(stage) + 1, 0), TRACKER_STAGES.length - 1)
}
export const isTrackerStage = (v: unknown): v is TrackerStage => typeof v === 'string' && (TRACKER_STAGES as readonly string[]).includes(v)

export interface TrackerSource {
  status: string
  formalizationStatus: string
  fundingStatus: string
  selectedSubmissionId?: string | null
}

/** Etapa pela situação real da ficha (mesma regra do portal do cliente). */
export function autoStage(p: TrackerSource): TrackerStage {
  if (p.fundingStatus === 'PAGO') return 'FINALIZADO'
  if (p.formalizationStatus === 'ASSINADA' || p.formalizationStatus === 'CONCLUIDA') return 'CONTRATO'
  if (p.status === 'APROVADA') return 'APROVACAO'
  if (p.status === 'PRE_APROVADA') return 'PRE_APROVADO'
  return 'ANALISE'
}

/**
 * Linha do tempo para desenhar: `reached` = última etapa concluída (-1 nenhuma);
 * `current` = etapa em andamento (null = nada em andamento).
 */
export function progressOf(stage: TrackerStage, analysing = true, closed = false): { reached: number; current: number | null } {
  const reached = stage === 'ANALISE' ? -1 : stageIndex(stage)
  if (closed) return { reached, current: null }
  if (reached >= TRACKER_STAGES.length - 1) return { reached, current: null }
  return { reached, current: reached >= 0 || analysing ? reached + 1 : null }
}

/** Ficha encerrada (cancelada, recusada, vencida): o acompanhamento para. */
export const isClosed = (status: string) => status === 'CANCELADA' || status === 'RECUSADA' || status === 'EXPIRADA'

export interface TrackerHistoryItem { stage: TrackerStage; at: string; by: string | null; manual: boolean; emailed: boolean | null; emailError?: string | null; /** Aviso de ficha recusada (pergunta por outra pessoa para financiar). */ refused?: boolean }

export interface TrackerState {
  /** Etapa marcada pela equipe (null = segue o automático). */
  manual: TrackerStage | null
  /** Etapa automática no momento em que a equipe marcou. */
  autoAt: TrackerStage | null
  /** Última etapa avisada ao cliente (evita e-mail repetido). */
  notified: TrackerStage | null
  /** Quando o cliente foi avisado da recusa (ISO). Evita repetir o aviso. */
  refusedAt: string | null
  history: TrackerHistoryItem[]
}

export function readTracker(originMeta: unknown): TrackerState {
  const meta = originMeta && typeof originMeta === 'object' && !Array.isArray(originMeta) ? (originMeta as Record<string, unknown>) : {}
  const t = meta.acompanhamento && typeof meta.acompanhamento === 'object' ? (meta.acompanhamento as Record<string, unknown>) : {}
  const history = Array.isArray(t.history)
    ? (t.history as unknown[]).filter((h): h is TrackerHistoryItem => !!h && typeof h === 'object' && isTrackerStage((h as TrackerHistoryItem).stage))
    : []
  return {
    manual: isTrackerStage(t.manual) ? t.manual : null,
    autoAt: isTrackerStage(t.autoAt) ? t.autoAt : null,
    notified: isTrackerStage(t.notified) ? t.notified : null,
    refusedAt: typeof t.refusedAt === 'string' ? t.refusedAt : null,
    history,
  }
}

/** Etapa que vale: manual enquanto o automático não passar do que era quando a equipe mexeu. */
export function effectiveStage(auto: TrackerStage, t: Pick<TrackerState, 'manual' | 'autoAt'>): TrackerStage {
  if (!t.manual) return auto
  const snap = t.autoAt ?? 'ANALISE'
  if (stageIndex(auto) <= stageIndex(snap)) return t.manual
  return stageIndex(auto) >= stageIndex(t.manual) ? auto : t.manual
}

// ── E-mail ao cliente ────────────────────────────────────────────────────────

export const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export interface TrackerEmailContext {
  storeName: string
  brandColor: string
  firstName: string
  code: string | null
  vehicle: string | null
  stage: TrackerStage
  /** Link seguro para o cliente acompanhar (portal). */
  portalUrl: string | null
  whatsappUrl?: string | null
  /** Ficha recusada: X vermelho na linha + pergunta se tem outra pessoa para financiar. */
  refused?: boolean
}

const RED = '#dc2626'

function stepsHtml(stage: TrackerStage, color: string, refused = false): string {
  const { reached, current } = progressOf(stage, true, refused)
  const stop = refused ? refusedIndex(stage) : -1
  const cells = TRACKER_STAGES.map((s, i) => {
    const done = i <= reached, active = i === current, no = i === stop
    const bg = done ? color : no ? RED : '#ffffff'
    const border = done || active ? color : no ? RED : '#cbd5e1'
    const fg = done || no ? '#ffffff' : active ? color : '#64748b'
    return `<td align="center" style="padding:0 2px;vertical-align:top;width:20%">
<div style="width:30px;height:30px;line-height:30px;border-radius:15px;border:2px solid ${border};background:${bg};color:${fg};font-weight:bold;font-size:13px;margin:0 auto">${done ? '&#10003;' : no ? '&#10005;' : i + 1}</div>
<div style="margin-top:6px;font-size:11px;font-weight:${active || no ? 'bold' : 'normal'};color:${no ? RED : active ? '#111827' : '#6b7280'}">${esc(no ? TRACKER_REFUSED_LABEL : TRACKER_LABEL[s])}</div>
${active ? `<div style="font-size:10px;color:${color}">em andamento</div>` : ''}</td>`
  }).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 8px"><tr>${cells}</tr></table>`
}

export function buildTrackerEmail(c: TrackerEmailContext): { subject: string; html: string; text: string } {
  const t = c.refused ? TRACKER_REFUSED_TEXT : TRACKER_CUSTOMER_TEXT[c.stage]
  const color = /^#[0-9a-f]{3,8}$/i.test(c.brandColor) ? c.brandColor : '#0f766e'
  const subject = `${t.headline}${c.code ? ` — ficha ${c.code}` : ''} · ${c.storeName}`
  const btn = (href: string, label: string, bg: string) => `<a href="${esc(href)}" style="display:inline-block;background:${bg};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold">${esc(label)}</a>`
  const inner = [
    `<p style="margin:0 0 12px">Olá${c.firstName ? `, ${esc(c.firstName)}` : ''}!</p>`,
    `<p style="margin:0 0 4px;font-size:17px;font-weight:bold;color:#111827">${esc(t.headline)}</p>`,
    `<p style="margin:0 0 4px">${esc(t.detail)}</p>`,
    c.vehicle || c.code ? `<p style="margin:8px 0 0;color:#6b7280;font-size:13px">${esc([c.code ? `Ficha ${c.code}` : '', c.vehicle ?? ''].filter(Boolean).join(' · '))}</p>` : '',
    stepsHtml(c.stage, color, c.refused),
    c.refused ? `<p style="margin:14px 0 0;padding:12px 14px;background:#fef2f2;border-radius:8px;color:#7f1d1d;font-weight:bold">Você tem outra pessoa que possa financiar para você?</p>` : '',
    `<p style="margin:18px 0 0">${[c.portalUrl ? btn(c.portalUrl, c.refused ? 'Indicar outra pessoa' : 'Acompanhar minha ficha', color) : '', c.whatsappUrl ? btn(c.whatsappUrl, c.refused ? 'Tenho outra pessoa — falar com a loja' : 'Falar com a loja', '#16a34a') : ''].filter(Boolean).join(' &nbsp; ')}</p>`,
  ].join('')
  const html = `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${color};color:#ffffff;padding:18px 24px;font-size:18px;font-weight:bold">${esc(c.storeName)}</td></tr>
<tr><td style="padding:20px 24px;font-size:14px;line-height:1.55">${inner}</td></tr>
<tr><td style="padding:14px 24px;background:#f9fafb;color:#6b7280;font-size:12px">Você recebeu este aviso porque fez uma ficha de financiamento com ${esc(c.storeName)}. Este é um e-mail automático.</td></tr>
</table></td></tr></table></body></html>`
  const text = [
    `Olá${c.firstName ? `, ${c.firstName}` : ''}!`, '', t.headline, t.detail,
    ...(c.code ? [`Ficha ${c.code}${c.vehicle ? ` · ${c.vehicle}` : ''}`] : []), '',
    `Etapas: ${TRACKER_STAGES.map((s, i) => { const pr = progressOf(c.stage, true, c.refused); return i <= pr.reached ? `${TRACKER_LABEL[s]} ✓` : c.refused && i === refusedIndex(c.stage) ? `[${TRACKER_REFUSED_LABEL} ✗]` : i === pr.current ? `[${TRACKER_LABEL[s]} em andamento]` : TRACKER_LABEL[s] }).join(' > ')}`,
    ...(c.refused ? ['', 'Você tem outra pessoa que possa financiar para você?'] : []),
    ...(c.portalUrl ? ['', `${c.refused ? 'Indique a pessoa' : 'Acompanhe'}: ${c.portalUrl}`] : []),
    ...(c.refused && c.whatsappUrl ? [`Ou fale com a loja: ${c.whatsappUrl}`] : []),
  ].join('\n')
  return { subject, html, text }
}
