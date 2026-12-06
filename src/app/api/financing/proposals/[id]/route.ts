// =============================================================================
// /api/financing/proposals/[id] — ver / editar dados da operação / excluir rascunho.
// A situação (aprovada, recusada, paga…) NÃO muda por aqui: só pelas ações da
// ficha (envio, resposta do banco, formalização, cancelamento).
// =============================================================================

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { createSafeAuditLog } from '@/lib/auth-guards'
import { updateProposalSchema } from '@/lib/validators/financing'
import { num } from '@/lib/finance/finance-service'
import { tenantRefError } from '@/lib/finance/tenant-refs'
import { addTimeline, reflectOnCrm } from '@/lib/finance/fi/events'
import { parseCnh, withCnh, withManterEntrada } from '@/lib/finance/fi/cnh'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { maskDoc } from '@/lib/finance/fi/read-model'
import { openProponent } from '@/lib/finance/fi/pii'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req)
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const p = await prisma.financeProposal.findUniqueOrThrow({ where: { id }, include: { proponent: true, bank: true } })
    // CPF/CNPJ, RG e renda só inteiros para quem pode acessar documentos (LGPD).
    const person = openProponent(p.proponent)
    const full = await isFiAllowed(auth.tenantId, 'acessarDocumentos', auth.user.role)
    const proponent = full
      ? { ...person, renda: person.renda == null ? null : num(person.renda) }
      : { ...person, cpf: maskDoc(person.cpf), cnpj: maskDoc(person.cnpj), rg: null, renda: null, conjugeCpf: maskDoc(person.conjugeCpf), representanteCpf: maskDoc(person.representanteCpf) }
    return NextResponse.json({ success: true, data: { ...p, proponent, portalTokenHash: undefined, amountRequested: num(p.amountRequested), downPayment: num(p.downPayment), approvedValue: num(p.approvedValue), monthlyPayment: num(p.monthlyPayment), vehicleValue: num(p.vehicleValue) } })
  } catch (err) { return fiErrorResponse(err) }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'editarFicha' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    const existing = await findScopedProposal(auth, id)
    if (!existing) return notFoundFicha()
    const body = (await req.json()) as Record<string, unknown>
    // "Possui CNH?" (fica na ficha). Pode vir sozinho ou junto com os dados da operação.
    if ('possuiCnh' in body) {
      const cnh = parseCnh(body.possuiCnh)
      if (!cnh) return NextResponse.json({ success: false, error: 'Informe se o cliente possui CNH (Sim ou Não).' }, { status: 400 })
      const cur = await prisma.financeProposal.findUniqueOrThrow({ where: { id }, select: { originMeta: true } })
      await prisma.financeProposal.update({ where: { id }, data: { originMeta: withCnh(cur.originMeta, cnh), revision: { increment: 1 } } })
      await addTimeline(prisma, { tenantId: auth.tenantId, proposalId: id, type: 'NOTE', source: 'MANUAL', actorId: auth.user.id, message: `Possui CNH: ${cnh === 'SIM' ? 'Sim' : 'Não'}.` })
      await reflectOnCrm(id, 'FI_ATUALIZACAO', `Possui CNH: ${cnh === 'SIM' ? 'Sim' : 'Não'}`)
      delete body.possuiCnh
      if (body.revision != null) body.revision = Number(body.revision) + 1
      if (Object.keys(body).filter((k) => k !== 'revision').length === 0) return NextResponse.json({ success: true })
    }
    // "Manter valor de entrada" (abaixo de 20%): vai ao FANDI a entrada do campo.
    if ('manterEntrada' in body) {
      const manter = body.manterEntrada === true
      const cur = await prisma.financeProposal.findUniqueOrThrow({ where: { id }, select: { originMeta: true } })
      await prisma.financeProposal.update({ where: { id }, data: { originMeta: withManterEntrada(cur.originMeta, manter), revision: { increment: 1 } } })
      await addTimeline(prisma, { tenantId: auth.tenantId, proposalId: id, type: 'NOTE', source: 'MANUAL', actorId: auth.user.id, message: manter ? 'Manter valor de entrada: ligado (vai ao FANDI a entrada do campo, mesmo abaixo de 20%).' : 'Manter valor de entrada: desligado (entrada abaixo de 20% é enquadrada em 20%).' })
      delete body.manterEntrada
      if (body.revision != null) body.revision = Number(body.revision) + 1
      if (Object.keys(body).filter((k) => k !== 'revision').length === 0) return NextResponse.json({ success: true })
    }
    if ('status' in body) return NextResponse.json({ success: false, error: 'A situação da ficha muda pelas ações da ficha (enviar, registrar resposta, cancelar).' }, { status: 400 })
    const d = updateProposalSchema.parse(body)
    const refErr = await tenantRefError(auth.tenantId, d)
    if (refErr) return NextResponse.json({ success: false, error: refErr }, { status: 400 })
    if (existing.status === 'CANCELADA') return NextResponse.json({ success: false, error: 'Ficha cancelada não pode ser alterada.' }, { status: 409 })
    const termsKeys = ['vehicle', 'vehicleId', 'vehicleValue', 'downPayment', 'amountRequested', 'installments', 'coProponentId', 'proponentId'] as const
    const touchesTerms = termsKeys.some((k) => d[k] !== undefined)
    if (touchesTerms && existing.selectedSubmissionId) return NextResponse.json({ success: false, error: 'A proposta já foi escolhida. Para mudar as condições, desfaça a escolha.' }, { status: 409 })
    // Ficha já enviada: pode mudar carro/condições. As análises já feitas guardam o
    // retrato do envio (histórico preservado); as novas condições valem para a
    // próxima análise (ex.: "Disparar análise no FANDI" abre outra análise).
    const sent = await prisma.financeProposalSubmission.count({ where: { proposalId: id, active: true } })
    const { revision, ...fields } = d
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) data[k] = v
    if (d.coProponentId && d.coProponentId === (d.proponentId ?? existing.proponentId)) return NextResponse.json({ success: false, error: 'O co-comprador precisa ser outra pessoa.' }, { status: 400 })
    // Trava otimista: duas abas/dois usuários não sobrescrevem um ao outro.
    const res = await prisma.financeProposal.updateMany({
      where: { id, tenantId: auth.tenantId, ...(revision != null ? { revision } : {}) },
      data: { ...data, revision: { increment: 1 } },
    })
    if (res.count === 0) return NextResponse.json({ success: false, error: 'Esta ficha foi alterada por outra pessoa. Atualize a página.', code: 'REVISAO' }, { status: 409 })
    const LABEL: Record<string, string> = { vehicle: 'carro', vehicleId: 'carro', vehicleValue: 'valor do veículo', downPayment: 'entrada', amountRequested: 'valor financiado', installments: 'prazo', coProponentId: 'co-comprador', notes: 'observações', sellerId: 'vendedor' }
    const what = [...new Set(Object.keys(data).map((k) => LABEL[k]).filter(Boolean))]
    const msg = `Operação alterada${what.length ? ` (${what.join(', ')})` : ''}.${touchesTerms && sent ? ' As análises já enviadas continuam com as condições antigas; dispare uma nova análise para usar as novas.' : ''}`
    await addTimeline(prisma, { tenantId: auth.tenantId, proposalId: id, type: 'NOTE', source: 'MANUAL', actorId: auth.user.id, message: msg })
    if (what.length) await reflectOnCrm(id, 'OPERACAO_ALTERADA', what.join(', '))
    await createSafeAuditLog({ userId: auth.user.id, tenantId: auth.tenantId, action: 'UPDATE', entity: 'FinanceProposal', entityId: id, userName: auth.user.name, userRole: auth.user.role, afterData: Object.keys(data) })
    return NextResponse.json({ success: true })
  } catch (err) { return fiErrorResponse(err) }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage', cap: 'cancelarProposta' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    const existing = await findScopedProposal(auth, id)
    if (!existing) return notFoundFicha()
    const sent = await prisma.financeProposalSubmission.count({ where: { proposalId: id } })
    if (sent || existing.status !== 'SIMULACAO' || existing.dealPaymentId) {
      return NextResponse.json({ success: false, error: 'Só rascunhos nunca enviados podem ser excluídos. Use "Cancelar ficha" — o histórico fica guardado.' }, { status: 409 })
    }
    await prisma.financeProposal.delete({ where: { id } })
    await createSafeAuditLog({ userId: auth.user.id, tenantId: auth.tenantId, action: 'DELETE', entity: 'FinanceProposal', entityId: id, userName: auth.user.name, userRole: auth.user.role })
    return NextResponse.json({ success: true })
  } catch (err) { return fiErrorResponse(err) }
}
