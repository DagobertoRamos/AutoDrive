// =============================================================================
// F&I — visão do CLIENTE (link seguro). Linguagem simples; nada interno:
// sem retorno, comissão, ranking comercial, ids externos ou nome de vendedor.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { customerMessage, readResult } from './site-auto-core'
import { formalizationLinkOf } from './bank-actions'
import { trackerViewOf } from './tracker'
import { progressOf, TRACKER_CUSTOMER_TEXT, TRACKER_REFUSED_TEXT } from './tracker-core'
import { customerSignUrl, readSignatureState } from './signature/state-core'

export interface PortalView {
  store: string
  code: string | null
  customerFirstName: string
  vehicle: string | null
  headline: string
  detail: string | null
  /** Link para assinar o contrato: assinatura eletrônica da loja ou formalização digital do banco. */
  signUrl: string | null
  step: 'PREPARANDO' | 'ANALISE' | 'DOCUMENTOS' | 'PRE_APROVADO' | 'APROVADO' | 'ASSINATURA' | 'CONTRATO_ASSINADO' | 'CONCLUIDO' | 'ENCERRADO'
  /** Linha do tempo do cliente: 0 Análise · 1 Pré-aprovado · 2 Aprovação · 3 Contrato · 4 Finalizado. `reached` = última etapa concluída (-1 nenhuma); `current` = etapa em andamento (null = nada em andamento). */
  progress: { reached: number; current: number | null; /** Ficha recusada: etapa em que parou (X vermelho). */ refused?: number | null }
  /** Recusada pelos bancos: o cliente pode indicar outra pessoa para financiar. */
  refused: boolean
  documents: { id: string; type: string; status: string; label: string; canUpload: boolean }[]
  offer: null | { bank: string; amount: number | null; downPayment: number | null; installments: number | null; installmentValue: number | null; rateMonthly: number | null; cetMonthly: number | null; cetYearly: number | null; total: number | null }
  expiresAt: string | null
  /** Simulação automática do site: respostas dos bancos (estimativa, não aprovação). */
  simulation: null | { status: string; headline: string; detail: string; at: string; pending: number; quotes: { bank: string; installments: number; installmentValue: number; rateMonthly: number | null }[] }
  /** Situação da ficha em cada banco (atualiza conforme a equipe/banco responde). */
  banks: { bank: string; status: string; label: string; installments: number | null; installmentValue: number | null }[]
  /** Simulações anteriores do cliente pelo site (esta ficha e outras). */
  history: { at: string; code: string | null; vehicle: string | null; vehicleValue: number; downPayment: number; installments: number; bestInstallment: number | null; current: boolean }[]
}

// Situação no banco em linguagem do cliente.
const BANK_LABEL: Record<string, string> = {
  ENVIANDO: 'Enviando ao banco', VERIFICANDO: 'Em análise', ENVIADA: 'Em análise', EM_ANALISE: 'Em análise', PENDENTE: 'Banco pediu informações',
  PRE_APROVADA: 'Pré-aprovado', APROVADA: 'Aprovado', RECUSADA: 'Não aprovado', EXPIRADA: 'Prazo encerrado', FALHA_ENVIO: 'Em análise',
}

const num = (v: unknown) => (v == null ? null : Number(v))
// Rótulos para o CLIENTE (sem jargão interno de conferência).
const CUSTOMER_DOC_LABEL: Record<string, string> = { PENDENTE: 'Pendente', ENVIADO: 'Recebido', APROVADO: 'Aprovado', REPROVADO: 'Precisa enviar de novo' }

export async function buildPortalView(proposalId: string): Promise<PortalView> {
  const p = await prisma.financeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    include: { proponent: { select: { nomeCompleto: true, razaoSocial: true, personType: true, email: true } } },
  })
  const [tenant, docs, selected, active] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: p.tenantId! }, select: { name: true } }),
    prisma.financeProposalDocument.findMany({ where: { proposalId }, orderBy: { createdAt: 'asc' }, select: { id: true, type: true, status: true } }),
    p.selectedSubmissionId ? prisma.financeProposalSubmission.findUnique({ where: { id: p.selectedSubmissionId } }) : null,
    prisma.financeProposalSubmission.findMany({ where: { proposalId, active: true }, select: { status: true } }),
  ])
  const pendingDocs = docs.filter((d) => d.status === 'PENDENTE' || d.status === 'REPROVADO')
  const name = (p.proponent.personType === 'PJ' ? p.proponent.razaoSocial : p.proponent.nomeCompleto) ?? ''
  // Contrato da loja em assinatura eletrônica tem prioridade sobre o link do banco.
  const storeSignUrl = customerSignUrl(readSignatureState(p.originMeta))
  const signLink = formalizationLinkOf(p.originMeta)
  let step: PortalView['step'] = 'PREPARANDO'
  let headline = 'Estamos preparando a sua ficha de financiamento.'
  let detail: string | null = null
  if (p.status === 'CANCELADA' || p.status === 'EXPIRADA') { step = 'ENCERRADO'; headline = 'Esta ficha foi encerrada.'; detail = 'Fale com a loja para continuar.' }
  // Recusada: não pede documento nem assinatura; pergunta por outra pessoa para financiar.
  else if (p.status === 'RECUSADA') { step = 'ENCERRADO'; headline = `${TRACKER_REFUSED_TEXT.headline}.`; detail = 'Você tem outra pessoa que possa financiar para você — cônjuge, pai, mãe, irmão(ã) ou amigo(a)? Indique abaixo que a loja refaz a ficha no nome dela.' }
  else if (p.fundingStatus === 'PAGO') { step = 'CONCLUIDO'; headline = 'Financiamento concluído.'; detail = 'O banco já realizou o pagamento.' }
  else if (p.formalizationStatus === 'ASSINADA' || p.formalizationStatus === 'CONCLUIDA') { step = 'CONTRATO_ASSINADO'; headline = 'Contrato assinado.'; detail = 'Agora é com o banco: avisamos quando o pagamento for concluído.' }
  else if (p.formalizationStatus === 'AGUARDANDO_ASSINATURA') { step = 'ASSINATURA'; headline = 'Falta a sua assinatura no contrato.'; detail = storeSignUrl ? 'Assine pelo botão abaixo, no ambiente seguro de assinatura eletrônica.' : signLink ? 'Assine pelo botão abaixo, no ambiente seguro do banco.' : 'A loja vai orientar como assinar.' }
  else if (pendingDocs.length) { step = 'DOCUMENTOS'; headline = pendingDocs.length === 1 ? 'Precisamos de 1 documento.' : `Precisamos de ${pendingDocs.length} documentos.`; detail = 'Envie por aqui mesmo, com foto ou PDF.' }
  else if (p.status === 'APROVADA') { step = 'APROVADO'; headline = 'Crédito aprovado!'; detail = 'A loja vai seguir com o contrato.' }
  else if (p.status === 'PRE_APROVADA') { step = 'PRE_APROVADO'; headline = 'Crédito pré-aprovado!'; detail = 'O banco está concluindo a aprovação. Avisamos assim que sair.' }
  else if (active.length) { step = 'ANALISE'; headline = 'Sua ficha está em análise.'; detail = 'Avisamos assim que houver resposta.' }
  else { const sim = readResult(p.simulationResult); if (sim) { const m = customerMessage(sim); headline = m.headline; detail = m.detail } }

  // Etapas que o cliente vê (independe de documento pendente, que aparece à parte).
  const analysing = active.length > 0 || ['ENVIADA', 'EM_ANALISE', 'PRE_APROVADA', 'APROVADA'].includes(p.status) || p.fundingStatus === 'PAGO' || p.formalizationStatus === 'ASSINADA' || p.formalizationStatus === 'CONCLUIDA'
  // Etapa ajustada pela equipe na ficha (arrastando) manda; senão vale a situação real (mesma regra).
  const tracker = trackerViewOf(p)
  const progress = { ...progressOf(tracker.stage, analysing || tracker.manual, step === 'ENCERRADO'), refused: tracker.refusedIndex }
  if (tracker.manual && !tracker.closed && step !== 'DOCUMENTOS' && step !== 'ASSINATURA' && step !== 'ENCERRADO') {
    headline = TRACKER_CUSTOMER_TEXT[tracker.stage].headline.replace(/([^.!?])$/, '$1.')
    detail = TRACKER_CUSTOMER_TEXT[tracker.stage].detail
  }

  const bank = selected?.bankId ? await prisma.financeBank.findUnique({ where: { id: selected.bankId }, select: { name: true } }) : null
  return {
    store: tenant?.name ?? 'Loja', code: p.code, customerFirstName: name.split(' ')[0] ?? '', vehicle: p.vehicle,
    headline, detail, step, progress, refused: tracker.refused, signUrl: step === 'ASSINATURA' ? storeSignUrl ?? signLink?.url ?? null : null,
    documents: docs.map((d) => ({ id: d.id, type: d.type, status: d.status, label: CUSTOMER_DOC_LABEL[d.status] ?? d.status, canUpload: step !== 'ENCERRADO' && step !== 'CONCLUIDO' && (d.status === 'PENDENTE' || d.status === 'REPROVADO') })),
    offer: selected ? {
      bank: bank?.name ?? 'Banco', amount: num(selected.approvedAmount ?? p.approvedValue), downPayment: num(selected.offerDownPayment ?? p.downPayment),
      installments: selected.offerInstallments ?? p.installments, installmentValue: num(selected.installmentValue ?? p.monthlyPayment),
      rateMonthly: num(selected.rateMonthly), cetMonthly: num(selected.cetMonthly), cetYearly: num(selected.cetYearly), total: num(selected.totalAmount),
    } : null,
    expiresAt: p.portalTokenExpiresAt?.toISOString() ?? null,
    ...(await customerExtras(p)),
  }
}

async function customerExtras(p: { id: string; tenantId: string | null; proponentId: string; origin: string | null; code: string | null; vehicle: string | null; simulationResult: unknown; selectedSubmissionId: string | null; createdAt: Date }) {
  const sim = readResult(p.simulationResult)
  const [subs, others] = await Promise.all([
    prisma.financeProposalSubmission.findMany({ where: { proposalId: p.id, active: true }, select: { bankId: true, status: true, offerInstallments: true, installmentValue: true }, orderBy: { submittedAt: 'asc' } }),
    prisma.financeProposal.findMany({ where: { tenantId: p.tenantId, proponentId: p.proponentId, origin: 'SITE', id: { not: p.id } }, select: { code: true, vehicle: true, vehicleValue: true, downPayment: true, installments: true, createdAt: true, simulationResult: true }, orderBy: { createdAt: 'desc' }, take: 10 }),
  ])
  const bankNames = new Map((await prisma.financeBank.findMany({ where: { id: { in: subs.map((s) => s.bankId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]))
  const history = [
    ...(sim?.history ?? []).map((h) => ({ at: h.at, code: p.code, vehicle: p.vehicle, vehicleValue: h.terms.vehicleValue, downPayment: h.terms.downPayment, installments: h.terms.installments, bestInstallment: h.bestInstallment, current: true })),
    ...others.map((o) => ({ at: o.createdAt.toISOString(), code: o.code, vehicle: o.vehicle, vehicleValue: Number(o.vehicleValue ?? 0), downPayment: Number(o.downPayment ?? 0), installments: Number(o.installments ?? 0), bestInstallment: readResult(o.simulationResult)?.quotes[0]?.installmentValue ?? null, current: false })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20)
  return {
    // Depois que a loja escolhe a oferta, vale a oferta (não a estimativa).
    simulation: sim && !p.selectedSubmissionId ? {
      status: sim.status, ...customerMessage(sim), at: sim.at, pending: sim.pending.length,
      quotes: sim.quotes.map((q) => ({ bank: q.bank, installments: q.installments, installmentValue: q.installmentValue, rateMonthly: q.rateMonthly })),
    } : null,
    banks: subs.map((s) => ({ bank: (s.bankId && bankNames.get(s.bankId)) || 'Banco', status: s.status, label: BANK_LABEL[s.status] ?? 'Em análise', installments: s.offerInstallments ?? null, installmentValue: s.installmentValue == null ? null : Number(s.installmentValue) })),
    history,
  }
}
