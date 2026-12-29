// =============================================================================
// Robô do FANDI — fila de disparos executada pela extensão de UM PC da loja.
//
// "Disparar análise no FANDI" de qualquer lugar (celular, outro PC) com a opção
// "Robô" não abre o FANDI no navegador de quem clicou: a tentativa entra na fila
// (terms.robo.estado = AGUARDANDO). A extensão do PC com o robô ligado consulta
// /api/integrations/fandi/fila a cada ~30 s, pega a próxima (EXECUTANDO), abre o
// FANDI, preenche, envia e avisa o resultado em /retorno (CONCLUIDA / FALHOU).
//
// Sem migration: o estado da fila mora no JSON da tentativa (terms.robo) e o
// "visto por último" do robô numa SystemSetting por loja.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { notify } from '@/services/notification.service'
import { recordFandiResult } from './fandi-dispatch'
import { temPedidoLeitura, tomarPedidoLeitura } from './fandi-leitura'

export type RoboEstado = 'AGUARDANDO' | 'EXECUTANDO' | 'CONCLUIDA' | 'FALHOU'
export interface RoboInfo { estado: RoboEstado; url: string; pedidoEm: string; pegoEm?: string | null; maquina?: string | null; fimEm?: string | null; pedidoPor?: string | null }

const OPEN = ['ENVIANDO', 'VERIFICANDO', 'ENVIADA', 'EM_ANALISE', 'PENDENTE', 'PRE_APROVADA', 'APROVADA']
/** Sem retorno da extensão depois disto, a execução é dada como falha (não repete sozinha: o FANDI pode ter recebido). */
export const ROBO_EXECUCAO_MAX_MS = 25 * 60 * 1000
/** Robô "online" se consultou a fila neste intervalo. */
export const ROBO_ONLINE_MS = 2 * 60 * 1000

const heartbeatKey = (tenantId: string) => `fandi:robo:${tenantId}`

export const roboOf = (terms: unknown): RoboInfo | null => {
  const r = (terms as { robo?: RoboInfo } | null)?.robo
  return r && typeof r === 'object' && r.estado ? r : null
}

/** Coloca a tentativa na fila do robô. */
export async function queueFandiRobo(submissionId: string, url: string, pedidoPor: string | null) {
  const sub = await prisma.financeProposalSubmission.findUniqueOrThrow({ where: { id: submissionId }, select: { terms: true } })
  if (roboOf(sub.terms)) return // repetição do mesmo clique (idempotência): já está na fila
  const robo: RoboInfo = { estado: 'AGUARDANDO', url, pedidoEm: new Date().toISOString(), pedidoPor }
  const terms = { ...((sub.terms as Record<string, unknown>) ?? {}), robo }
  await prisma.financeProposalSubmission.update({ where: { id: submissionId }, data: { terms: terms as unknown as Prisma.InputJsonValue } })
}

interface Heartbeat {
  vistoEm: string; maquina: string | null; ocupado: boolean; tentativa: string | null; versao: string | null
  /** Por que o robô não pega ficha (LOGIN_RECUSADO = parado até resolver o login). */
  motivo?: string | null
  /** Último aviso de "robô parado" (guardado entre consultas para não repetir). */
  avisadoEm?: string | null
}

export const MOTIVO_LOGIN = 'LOGIN_RECUSADO'
/** Parado pelo mesmo motivo: avisa de novo só depois deste intervalo. */
export const ROBO_AVISO_MS = 12 * 60 * 60 * 1000

const lerHeartbeat = (value: string | null | undefined): Partial<Heartbeat> => {
  try { const v = value ? JSON.parse(value) : null; return v && typeof v === 'object' ? v : {} } catch { return {} }
}

/** O robô está parado pelo login e ainda não avisamos (ou o último aviso já venceu)? */
export function deveAvisarParada(motivo: string | null | undefined, avisadoEm: string | null | undefined, agora = Date.now()): boolean {
  if (motivo !== MOTIVO_LOGIN) return false
  const t = avisadoEm ? new Date(avisadoEm).getTime() : 0
  return !(t > 0) || agora - t >= ROBO_AVISO_MS
}

/** Avisa quem tem ficha esperando na fila e os administradores/gerentes da loja que o robô parou. */
async function avisarParada(tenantId: string, maquina: string | null, naFila: Prisma.FinanceProposalSubmissionWhereInput) {
  try {
    const [gestores, fila] = await Promise.all([
      prisma.user.findMany({ where: { tenantId, status: 'ATIVO', role: { in: ['ADM', 'GERENTE_GERAL', 'GERENTE'] } }, select: { id: true }, take: 50 }),
      prisma.financeProposalSubmission.findMany({ where: naFila, select: { proposal: { select: { createdById: true } } }, take: 50 }),
    ])
    const ids = new Set([...gestores.map((u) => u.id), ...fila.map((f) => f.proposal.createdById).filter((x): x is string => !!x)])
    await Promise.all([...ids].map((userId) => notify({
      userId, tenantId, type: 'ERRO_INTEGRACAO', title: 'Robô FANDI parado: senha recusada',
      message: `O FANDI recusou o login salvo${maquina ? ` no ${maquina}` : ' no PC do robô'}.${fila.length ? ` ${fila.length} ficha(s) esperando na fila.` : ''} Entre no FANDI nesse PC ou salve a senha certa na extensão (aba FANDI). As fichas saem sozinhas depois.`,
      actionUrl: '/financiamento/fichas', metadata: { module: 'fi', entityType: 'FandiRobo' },
    })))
  } catch (err) {
    console.error('[fandi/robo] falha ao avisar parada', { tenantId, err: err instanceof Error ? err.message : err })
  }
}

async function saveHeartbeat(tenantId: string, hb: Heartbeat) {
  await prisma.systemSetting.upsert({
    where: { key: heartbeatKey(tenantId) },
    create: { key: heartbeatKey(tenantId), tenantId, value: JSON.stringify(hb), group: 'fandi', description: 'Robô FANDI (extensão): visto por último' },
    update: { value: JSON.stringify(hb) },
  })
}

/** Tentativas que o robô pegou e não devolveu a tempo → falha (sem repetir). */
async function expirarTravadas(tenantId: string) {
  const rows = await prisma.financeProposalSubmission.findMany({
    where: { tenantId, active: true, terms: { path: ['robo', 'estado'], equals: 'EXECUTANDO' } },
    select: { id: true, terms: true }, take: 20,
  })
  const agora = Date.now()
  for (const r of rows) {
    const robo = roboOf(r.terms)
    if (!robo?.pegoEm || agora - new Date(robo.pegoEm).getTime() < ROBO_EXECUCAO_MAX_MS) continue
    await recordFandiResult(tenantId, { tentativa: r.id, enviado: false, motivo: `o robô${robo.maquina ? ` (${robo.maquina})` : ''} não concluiu o envio em ${Math.round(ROBO_EXECUCAO_MAX_MS / 60000)} min. Confira no FANDI se a proposta entrou antes de disparar de novo.` }).catch(() => {})
  }
}

export interface RoboTarefa { tentativa: string; proposalId: string; url: string; codigo: string | null; cliente: string | null }

/**
 * Consulta da extensão: registra o "visto por último" e, se o robô estiver livre,
 * entrega a próxima ficha da fila (a mais antiga) já marcada como EXECUTANDO.
 */
export async function roboConsultar(tenantId: string, d: { maquina?: string | null; ocupado: boolean; motivo?: string | null; tentativa?: string | null; versao?: string | null }): Promise<{ tarefa: RoboTarefa | null; naFila: number; lerMonitor: boolean }> {
  const maquina = (d.maquina ?? '').trim().slice(0, 60) || null
  const motivo = d.ocupado ? (d.motivo ?? null) : null
  const antes = lerHeartbeat((await prisma.systemSetting.findUnique({ where: { key: heartbeatKey(tenantId) }, select: { value: true } }))?.value)
  const avisar = deveAvisarParada(motivo, antes.avisadoEm)
  await saveHeartbeat(tenantId, {
    vistoEm: new Date().toISOString(), maquina, ocupado: d.ocupado, motivo, tentativa: d.tentativa ?? null, versao: d.versao ?? null,
    avisadoEm: avisar ? new Date().toISOString() : (antes.avisadoEm ?? null),
  })
  await expirarTravadas(tenantId)

  const where: Prisma.FinanceProposalSubmissionWhereInput = { tenantId, active: true, status: { in: OPEN }, terms: { path: ['robo', 'estado'], equals: 'AGUARDANDO' } }
  if (avisar) await avisarParada(tenantId, maquina, where)
  if (d.ocupado) return { tarefa: null, naFila: await prisma.financeProposalSubmission.count({ where }), lerMonitor: false }

  const fila = await prisma.financeProposalSubmission.findMany({
    where, orderBy: { submittedAt: 'asc' }, take: 5,
    select: { id: true, terms: true, proposal: { select: { id: true, code: true, proponent: { select: { nomeCompleto: true, razaoSocial: true, personType: true } } } } },
  })
  for (const s of fila) {
    const robo = roboOf(s.terms)
    if (!robo) continue
    const terms = { ...((s.terms as Record<string, unknown>) ?? {}), robo: { ...robo, estado: 'EXECUTANDO', pegoEm: new Date().toISOString(), maquina } }
    // UPDATE ... WHERE estado = AGUARDANDO: se dois PCs pedirem juntos, só um leva.
    const { count } = await prisma.financeProposalSubmission.updateMany({
      where: { id: s.id, terms: { path: ['robo', 'estado'], equals: 'AGUARDANDO' } },
      data: { terms: terms as Prisma.InputJsonValue },
    })
    if (!count) continue
    const pp = s.proposal.proponent
    return {
      tarefa: { tentativa: s.id, proposalId: s.proposal.id, url: robo.url, codigo: s.proposal.code ?? null, cliente: (pp.personType === 'PJ' ? (pp.razaoSocial ?? pp.nomeCompleto) : pp.nomeCompleto) ?? null },
      naFila: Math.max(0, fila.length - 1),
      lerMonitor: false, // primeiro envia a ficha; a leitura fica pedida para quando ficar livre
    }
  }
  // Livre e sem ficha para enviar: atende a leitura forçada do monitor (falha de envio / botão da ficha).
  return { tarefa: null, naFila: 0, lerMonitor: await tomarPedidoLeitura(tenantId) }
}

export interface RoboStatus { online: boolean; vistoEm: string | null; maquina: string | null; ocupado: boolean; motivo: string | null; naFila: number; versao: string | null; leituraPedida: boolean }

/** Situação do robô para a tela (modal de disparo e ficha). */
export async function roboStatus(tenantId: string): Promise<RoboStatus> {
  const [row, naFila, leituraPedida] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: heartbeatKey(tenantId) }, select: { value: true } }).catch(() => null),
    prisma.financeProposalSubmission.count({ where: { tenantId, active: true, status: { in: OPEN }, terms: { path: ['robo', 'estado'], equals: 'AGUARDANDO' } } }),
    temPedidoLeitura(tenantId),
  ])
  const hb = lerHeartbeat(row?.value)
  const visto = hb.vistoEm ? new Date(hb.vistoEm).getTime() : 0
  return { online: !!visto && Date.now() - visto < ROBO_ONLINE_MS, vistoEm: hb.vistoEm ?? null, maquina: hb.maquina ?? null, ocupado: !!hb.ocupado, motivo: hb.motivo ?? null, naFila, versao: hb.versao ?? null, leituraPedida }
}
