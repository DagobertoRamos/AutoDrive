// =============================================================================
// "Acompanhe seu financiamento" (site da loja).
//
// O cliente digita CPF + data de nascimento → achamos a ficha mais recente dele
// nesta loja e devolvemos um acesso curto (2 h) só para ver o ANDAMENTO:
// etapa, mensagem, pendências para enviar. Nenhum dado pessoal volta na tela.
//   - Aprovado / pré-aprovado: "vamos entrar em contato".
//   - Reprovado: pedimos outra pessoa que possa financiar (vira lead no CRM).
//   - Pendências: documentos (upload) e informações (texto) que faltam.
// O acesso usa o mesmo mecanismo do link seguro (hash SHA-256 no originMeta).
// =============================================================================

import { randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { hashPortalToken } from './orchestrator'
import { buildPortalView, type PortalView } from './portal'
import { docWhere, openProponent, PII_SELECT } from './pii'

export const ACOMPANHAR_TTL_MS = 2 * 60 * 60 * 1000

const onlyDigits = (s: unknown) => String(s ?? '').replace(/\D/g, '')
const fmtCpf = (d: string) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`
/** Datas gravadas à meia-noite local (−03) ou ao meio-dia UTC: aceita as duas leituras. */
const sameDay = (d: Date | null, ymd: string) => !!d && (d.toISOString().slice(0, 10) === ymd || new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10) === ymd)

/** Ficha mais recente (não cancelada) do cliente com este CPF + nascimento, nesta loja. */
export async function findProposalForCustomer(tenantId: string, cpfRaw: string, nascimento: string) {
  const cpf = onlyDigits(cpfRaw)
  if (cpf.length !== 11 || !/^\d{4}-\d{2}-\d{2}$/.test(nascimento)) return null
  // CPF cifrado em repouso (LGPD): busca pelo índice cego (docWhere) + legado formatado
  // ainda não migrado; nascimento é decifrado para comparar.
  const people = await prisma.financeProponent.findMany({
    where: { tenantId, OR: [docWhere('cpf', cpf), { cpf: fmtCpf(cpf) }] },
    select: { id: true, dataNascimento: true, ...PII_SELECT }, take: 10,
  })
  const ids = people.map((p) => openProponent(p)).filter((p) => sameDay(p.dataNascimento, nascimento)).map((p) => p.id)
  if (!ids.length) return null
  return prisma.financeProposal.findFirst({
    where: { tenantId, proponentId: { in: ids }, status: { not: 'CANCELADA' } },
    orderBy: { createdAt: 'desc' }, select: { id: true, originMeta: true, code: true, tenantId: true },
  })
}

/** Acesso curto para acompanhar (não troca o link que a loja já mandou ao cliente). */
export async function issueAcompanharToken(proposalId: string, originMeta: unknown): Promise<string> {
  const token = randomBytes(24).toString('base64url')
  const meta = (originMeta && typeof originMeta === 'object' && !Array.isArray(originMeta) ? originMeta : {}) as Record<string, unknown>
  await prisma.financeProposal.update({
    where: { id: proposalId },
    data: { originMeta: { ...meta, acompanhar: { hash: hashPortalToken(token), exp: new Date(Date.now() + ACOMPANHAR_TTL_MS).toISOString() } } as Prisma.InputJsonValue },
  })
  return token
}

export type Situacao = 'ANALISE' | 'PENDENTE' | 'PRE_APROVADO' | 'APROVADO' | 'REPROVADO' | 'CONTRATO' | 'CONCLUIDO' | 'ENCERRADO' | 'PREPARANDO'

export interface StatusView {
  store: string
  code: string | null
  situacao: Situacao
  titulo: string
  mensagem: string
  progress: PortalView['progress']
  documentos: { id: string; type: string; label: string; canUpload: boolean }[]
  informacoes: { key: string; label: string }[]
  signUrl: string | null
  podeIndicar: boolean
}

/** Só o andamento (sem nome, CPF, endereço, valores ou carro). */
export async function buildStatusView(proposalId: string): Promise<StatusView> {
  const v = await buildPortalView(proposalId)
  const subs = await prisma.financeProposalSubmission.findMany({ where: { proposalId, active: true }, select: { status: true, pendingItems: true } })
  const informacoes: StatusView['informacoes'] = []
  for (const s of subs) {
    if (s.status !== 'PENDENTE' || !Array.isArray(s.pendingItems)) continue
    for (const it of s.pendingItems as { key?: string; label?: string; kind?: string; done?: boolean }[]) {
      if (it?.kind === 'DOCUMENTO' || it?.done || !it?.label) continue
      if (!informacoes.some((x) => x.label === it.label)) informacoes.push({ key: String(it.key ?? it.label).slice(0, 60), label: String(it.label).slice(0, 120) })
    }
  }
  const documentos = v.documents.filter((d) => d.canUpload).map((d) => ({ id: d.id, type: d.type, label: d.label, canUpload: d.canUpload }))
  const statuses = subs.map((s) => s.status)
  const recusada = v.step === 'ENCERRADO' && v.headline.startsWith('Não foi possível')

  let situacao: Situacao
  let titulo: string
  let mensagem: string
  if (v.step === 'CONCLUIDO') { situacao = 'CONCLUIDO'; titulo = 'Financiamento concluído'; mensagem = 'Tudo certo! O banco já concluiu o pagamento. Qualquer dúvida, fale com a nossa equipe.' }
  else if (v.step === 'ASSINATURA' || v.step === 'CONTRATO_ASSINADO') { situacao = 'CONTRATO'; titulo = v.step === 'ASSINATURA' ? 'Falta assinar o contrato' : 'Contrato assinado'; mensagem = v.detail ?? 'Nossa equipe vai entrar em contato.' }
  else if (documentos.length || informacoes.length || statuses.includes('PENDENTE')) { situacao = 'PENDENTE'; titulo = 'Falta pouco: precisamos de algumas informações'; mensagem = 'O banco pediu os itens abaixo para continuar a análise. Envie por aqui mesmo.' }
  else if (v.step === 'APROVADO') { situacao = 'APROVADO'; titulo = 'Crédito aprovado! 🎉'; mensagem = 'Parabéns! Nossa equipe vai entrar em contato com você para os próximos passos.' }
  else if (v.step === 'PRE_APROVADO') { situacao = 'PRE_APROVADO'; titulo = 'Crédito pré-aprovado!'; mensagem = 'Ótima notícia! Nossa equipe vai entrar em contato com você para concluir a aprovação.' }
  else if (recusada) { situacao = 'REPROVADO'; titulo = 'Não foi possível aprovar no seu nome agora'; mensagem = 'Você tem outra pessoa que possa financiar para você (cônjuge, pai, mãe, irmão, amigo)? Informe abaixo e a nossa equipe entra em contato com ela.' }
  else if (v.step === 'ENCERRADO') { situacao = 'ENCERRADO'; titulo = 'Esta ficha foi encerrada'; mensagem = 'Fale com a nossa equipe para continuar.' }
  else if (v.step === 'ANALISE') { situacao = 'ANALISE'; titulo = 'Sua ficha está em análise'; mensagem = 'Os bancos estão analisando. Assim que houver resposta, você vê aqui e a nossa equipe avisa você.' }
  else { situacao = 'PREPARANDO'; titulo = 'Recebemos a sua ficha'; mensagem = 'Nossa equipe está conferindo os dados para enviar aos bancos.' }

  return {
    store: v.store, code: v.code, situacao, titulo, mensagem, progress: v.progress,
    documentos: situacao === 'PENDENTE' ? documentos : [], informacoes: situacao === 'PENDENTE' ? informacoes : [],
    signUrl: v.signUrl, podeIndicar: situacao === 'REPROVADO',
  }
}
