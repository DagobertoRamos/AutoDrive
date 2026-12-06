// =============================================================================
// FANDI (Grupo Unidas) como "banco" do F&I.
//
// Cada "Disparar análise no FANDI" é uma tentativa nova (FinanceProposalSubmission
// em modo MANUAL), com o retrato da operação naquele momento (carro, valor,
// entrada, prazo, estoque RAC/FLEET). Assim:
//   - trocar o carro / as condições e disparar de novo abre OUTRA análise no FANDI;
//     a anterior fica no histórico como "Substituída por nova versão";
//   - a análise aparece na tabela de bancos da ficha, nos Relatórios (envios por
//     banco) e na Visão geral (propostas hoje, em análise, respostas a registrar);
//   - a extensão avisa o resultado do envio (enviada com 48x de R$ … / não enviada).
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { pedirLeituraMonitor } from './fandi-leitura'
import { addTimeline, notifyWatchers, reflectOnCrm } from './events'
import { manterEntradaOf, withManterEntrada } from './cnh'
import { FiError, sendToBanks, type Actor } from './orchestrator'

export const FANDI_BANK_CODE = 'FANDI'
export const FANDI_BANK_NAME = 'FANDI — Grupo Unidas'
export const FANDI_URL = 'https://grupounidas.fandi.com.br/operacao/cadastrar/financiada?Cna_Codigo=5&embed=fandi-one'
export type FandiEstoqueKey = 'RAC' | 'FLEET'
const ESTOQUE_LABEL: Record<FandiEstoqueKey, string> = { RAC: 'Estoque Unidas (RAC)', FLEET: 'Estoque Ouro Verde (FLEET)' }

/** O "banco" FANDI da loja (criado na primeira vez; acompanhamento manual, sem conector). */
export async function ensureFandiBank(tenantId: string) {
  const found = await prisma.financeBank.findFirst({ where: { tenantId, code: FANDI_BANK_CODE }, select: { id: true, name: true, active: true } })
  if (found) {
    if (!found.active) await prisma.financeBank.update({ where: { id: found.id }, data: { active: true } })
    return found
  }
  return prisma.financeBank.create({
    data: { tenantId, name: FANDI_BANK_NAME, code: FANDI_BANK_CODE, active: true, adapterKey: null, notes: 'Análises disparadas pela extensão do AutoDrive no FANDI da Unidas.' },
    select: { id: true, name: true, active: true },
  })
}

const OPEN = ['ENVIANDO', 'VERIFICANDO', 'ENVIADA', 'EM_ANALISE', 'PENDENTE', 'PRE_APROVADA', 'APROVADA']

export interface FandiDispatchInput {
  proposalId: string
  tenantId: string
  estoque: FandiEstoqueKey
  idempotencyKey: string
  actor: Actor
  consent: { confirmed: boolean; ip?: string | null; userAgent?: string | null }
  /** "Manter valor de entrada" (abaixo de 20%). undefined = mantém o que está na ficha. */
  manterEntrada?: boolean
}

/**
 * Abre uma análise NOVA no FANDI para a ficha: a análise FANDI em aberto (se houver)
 * vira "Substituída", e nasce uma tentativa com as condições atuais da ficha.
 * Devolve o link do FANDI que a extensão usa para preencher e enviar.
 */
export async function dispatchFandi(input: FandiDispatchInput): Promise<{ submissionId: string; url: string; version: number; replaced: number }> {
  const bank = await ensureFandiBank(input.tenantId)
  const p = await prisma.financeProposal.findFirst({
    where: { id: input.proposalId, tenantId: input.tenantId },
    select: { id: true, status: true, selectedSubmissionId: true, vehicle: true, vehicleId: true, installments: true, originMeta: true },
  })
  if (!p) throw new FiError('Ficha não encontrada.', 404)
  if (p.status === 'CANCELADA' || p.status === 'EXPIRADA') throw new FiError('Esta ficha está encerrada. Crie uma nova ficha.', 409)
  if (p.selectedSubmissionId) throw new FiError('Já existe uma proposta escolhida para esta ficha. Desfaça a escolha para abrir outra análise.', 409)
  if (!p.vehicle && !p.vehicleId) throw new FiError('Escolha o carro da ficha (Editar operação) antes de disparar no FANDI.', 422)
  if (!p.installments) throw new FiError('Informe o prazo (parcelas) da ficha antes de disparar no FANDI.', 422)

  // Escolha da loja no disparo: manter (ou não) a entrada abaixo de 20%.
  if (input.manterEntrada !== undefined && input.manterEntrada !== manterEntradaOf(p.originMeta)) {
    await prisma.financeProposal.update({ where: { id: p.id }, data: { originMeta: withManterEntrada(p.originMeta, input.manterEntrada) } })
  }
  const manter = input.manterEntrada ?? manterEntradaOf(p.originMeta)

  // 1) Análise FANDI em aberto → substituída (fica no histórico).
  const open = await prisma.financeProposalSubmission.findMany({
    where: { proposalId: p.id, bankId: bank.id, active: true, status: { in: OPEN } },
    select: { id: true, status: true, statusReason: true, active: true },
  })
  if (open.length) {
    await prisma.$transaction(async (tx) => {
      for (const o of open) {
        await tx.financeProposalSubmission.update({ where: { id: o.id }, data: { status: 'SUBSTITUIDA', active: false, statusReason: 'Nova análise aberta no FANDI.' } })
        await addTimeline(tx, { tenantId: input.tenantId, proposalId: p.id, submissionId: o.id, type: 'STATUS_CHANGE', status: 'SUBSTITUIDA', source: 'MANUAL', actorId: input.actor.id, message: 'Análise anterior no FANDI substituída por uma nova.' })
      }
    })
  }

  // 2) Nova tentativa (mesmas regras do envio aos bancos: ficha completa + autorização do cliente).
  let res: Awaited<ReturnType<typeof sendToBanks>>
  try {
    res = await sendToBanks({
      proposalId: p.id, bankIds: [bank.id], idempotencyKey: input.idempotencyKey, actor: input.actor,
      consent: { confirmed: input.consent.confirmed, ip: input.consent.ip ?? null, userAgent: input.consent.userAgent ?? null, origin: 'INTERNO' },
    })
  } catch (err) {
    // Não abriu a nova: a anterior volta a valer como estava.
    if (open.length) {
      await prisma.$transaction(open.map((o) => prisma.financeProposalSubmission.update({ where: { id: o.id }, data: { status: o.status, active: o.active, statusReason: o.statusReason } })))
    }
    throw err
  }
  const att = res.attempts.find((a) => a.bankId === bank.id)
  if (!att) throw new FiError('Não foi possível registrar a análise no FANDI.', 500)

  // 3) Retrato do disparo (estoque e carro) na tentativa.
  const sub = await prisma.financeProposalSubmission.findUniqueOrThrow({ where: { id: att.id }, select: { terms: true, requestPayload: true, attemptVersion: true } })
  const terms = { ...((sub.terms as Record<string, unknown>) ?? {}), estoque: input.estoque, estoqueLabel: ESTOQUE_LABEL[input.estoque], vehicleId: p.vehicleId, manterEntrada: manter }
  const payload = { ...((sub.requestPayload as Record<string, unknown>) ?? {}), canal: 'FANDI', estoque: input.estoque }
  await prisma.financeProposalSubmission.update({ where: { id: att.id }, data: { terms: terms as Prisma.InputJsonValue, requestPayload: payload as Prisma.InputJsonValue } })
  if (!att.duplicate) {
    await addTimeline(prisma, {
      tenantId: input.tenantId, proposalId: p.id, submissionId: att.id, type: 'NOTE', source: 'MANUAL', actorId: input.actor.id,
      message: `Análise ${sub.attemptVersion > 1 ? `nº ${sub.attemptVersion} ` : ''}disparada no FANDI (${ESTOQUE_LABEL[input.estoque]}) — ${p.vehicle ?? 'veículo da ficha'}, ${p.installments}x.`,
      data: { version: sub.attemptVersion, estoque: input.estoque },
    })
  }
  const url = `${FANDI_URL}#autodrive=${encodeURIComponent(p.id)}&estoque=${input.estoque}&tentativa=${encodeURIComponent(att.id)}`
  return { submissionId: att.id, url, version: sub.attemptVersion, replaced: open.length }
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Resultado avisado pela extensão ao fim do preenchimento no FANDI. */
export async function recordFandiResult(tenantId: string, d: { tentativa: string; enviado: boolean; parcelas?: number | null; valorParcela?: number | null; motivo?: string | null; operacaoId?: number | null }) {
  const sub = await prisma.financeProposalSubmission.findFirst({
    where: { id: d.tentativa, tenantId },
    select: { id: true, proposalId: true, status: true, terms: true, attemptVersion: true, externalId: true },
  })
  if (!sub) throw new FiError('Análise não encontrada.', 404)
  // Código da operação no FANDI: o robô de acompanhamento lê o status por ele.
  const externalId = d.enviado && d.operacaoId && !sub.externalId
    ? ((await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(d.operacaoId), id: { not: sub.id } }, select: { id: true } })) ? null : String(d.operacaoId))
    : null
  const terms = { ...((sub.terms as Record<string, unknown>) ?? {}), fandi: { enviado: d.enviado, parcelas: d.parcelas ?? null, valorParcela: d.valorParcela ?? null, em: new Date().toISOString() } }
  // Robô da loja (fila): a execução terminou.
  const robo = (terms as { robo?: { estado?: string } }).robo
  if (robo && typeof robo === 'object' && robo.estado) Object.assign(terms, { robo: { ...robo, estado: d.enviado ? 'CONCLUIDA' : 'FALHOU', fimEm: new Date().toISOString() } })
  if (d.enviado) {
    await prisma.financeProposalSubmission.update({
      where: { id: sub.id },
      data: { terms: terms as Prisma.InputJsonValue, errorMessage: null, ...(externalId ? { externalId } : {}), ...(d.parcelas ? { offerInstallments: d.parcelas } : {}), ...(d.valorParcela ? { installmentValue: d.valorParcela } : {}) },
    })
    await addTimeline(prisma, {
      tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'STATUS_CHANGE', status: sub.status, source: 'SISTEMA',
      message: `Ficha enviada para análise no FANDI${externalId ? ` (operação ${externalId})` : ''}${d.parcelas ? ` — ${d.parcelas}x${d.valorParcela ? ` de ${brl(d.valorParcela)}` : ''}` : ''}. O robô do FANDI acompanha a resposta e atualiza a ficha sozinho.`,
    })
    await reflectOnCrm(sub.proposalId, 'ANALISE_FANDI', d.parcelas ? `${d.parcelas}x${d.valorParcela ? ` de ${brl(d.valorParcela)}` : ''}` : null)
    await notifyWatchers(sub.proposalId, 'Ficha enviada ao FANDI', `A ficha entrou no FANDI${externalId ? ` (operação ${externalId})` : ''}. Você será avisado a cada resposta dos bancos.`)
    // Lê o monitor já: liga a operação e mostra "na fila / em análise" sem esperar o ciclo.
    await pedirLeituraMonitor(tenantId, 'ficha acabou de entrar no FANDI').catch(() => {})
  } else {
    const motivo = (d.motivo ?? 'A extensão não concluiu o envio.').slice(0, 280)
    await prisma.financeProposalSubmission.update({ where: { id: sub.id }, data: { terms: terms as Prisma.InputJsonValue, status: 'FALHA_ENVIO', errorMessage: motivo, statusReason: motivo } })
    await addTimeline(prisma, { tenantId, proposalId: sub.proposalId, submissionId: sub.id, type: 'STATUS_CHANGE', status: 'FALHA_ENVIO', source: 'SISTEMA', message: `FANDI: ficha NÃO enviada — ${motivo}` })
    await reflectOnCrm(sub.proposalId, 'FALHA_ENVIO', `FANDI: ${motivo}`)
    await notifyWatchers(sub.proposalId, 'Ficha não foi enviada ao FANDI', motivo, 'ERRO_ENVIO')
    // Pode ter entrado no FANDI mesmo assim (janela fechada depois do Enviar, travou na volta…): o robô confere no monitor.
    await pedirLeituraMonitor(tenantId, `falha no envio: ${motivo}`).catch(() => {})
  }
  return { ok: true }
}

/** Últimas análises no FANDI (Visão geral do F&I). */
export async function listFandiAnalyses(tenantId: string, scope: Prisma.FinanceProposalWhereInput, take = 12) {
  const rows = await prisma.financeProposalSubmission.findMany({
    where: { tenantId, proposal: { AND: [{ tenantId }, scope] }, requestPayload: { path: ['canal'], equals: 'FANDI' } },
    orderBy: { submittedAt: 'desc' }, take,
    select: {
      id: true, status: true, active: true, attemptVersion: true, submittedAt: true, terms: true, offerInstallments: true, installmentValue: true, errorMessage: true,
      proposal: { select: { id: true, code: true, vehicle: true, proponent: { select: { nomeCompleto: true, razaoSocial: true, personType: true } } } },
    },
  })
  return rows.map((r) => {
    const t = (r.terms ?? {}) as { installments?: number; downPayment?: number; vehicleValue?: number; estoque?: string; vehicle?: { description?: string } }
    return {
      id: r.id, proposalId: r.proposal.id, code: r.proposal.code,
      customer: r.proposal.proponent.personType === 'PJ' ? (r.proposal.proponent.razaoSocial ?? r.proposal.proponent.nomeCompleto) : r.proposal.proponent.nomeCompleto,
      vehicle: t.vehicle?.description ?? r.proposal.vehicle, vehicleValue: t.vehicleValue ?? null, downPayment: t.downPayment ?? null,
      installments: r.offerInstallments ?? t.installments ?? null, installmentValue: r.installmentValue ? Number(r.installmentValue) : null,
      estoque: t.estoque ?? null, status: r.status, active: r.active, version: r.attemptVersion, submittedAt: r.submittedAt, error: r.errorMessage,
    }
  })
}
