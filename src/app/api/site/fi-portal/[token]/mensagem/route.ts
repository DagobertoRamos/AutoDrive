// =============================================================================
// POST /api/site/fi-portal/[token]/mensagem — o cliente responde pelo site:
//   { tipo: 'PENDENCIA', itens: [{ label, valor }], texto? } → informações que faltam
//   { tipo: 'INDICACAO', nome, celular, parentesco? }       → outra pessoa para financiar
// Vai para a linha do tempo da ficha, para o lead (CRM) e avisa a equipe.
// A indicação também vira um lead novo no CRM.
// =============================================================================

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { findByPortalToken } from '@/lib/finance/fi/orchestrator'
import { addTimeline, notifyWatchers, reflectOnCrm } from '@/lib/finance/fi/events'
import { createInboundLead } from '@/lib/crm/inbound-lead'

export const dynamic = 'force-dynamic'

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const p = await findByPortalToken(token, { acompanhar: true })
  if (!p || !p.tenantId) return NextResponse.json({ success: false, error: 'O acesso venceu. Consulte de novo com o CPF e a data de nascimento.' }, { status: 404 })
  const recent = await prisma.financeProposalEvent.count({ where: { proposalId: p.id, source: 'PORTAL', createdAt: { gte: new Date(Date.now() - 3_600_000) } } })
  if (recent >= 20) return NextResponse.json({ success: false, error: 'Muitos envios em pouco tempo. Tente mais tarde.' }, { status: 429 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const tenantId = p.tenantId

  if (b.tipo === 'INDICACAO') {
    const nome = clean(b.nome, 120), celular = String(b.celular ?? '').replace(/\D/g, '').slice(0, 13), parentesco = clean(b.parentesco, 60)
    if (nome.split(' ').length < 2) return NextResponse.json({ success: false, error: 'Informe o nome completo da pessoa.' }, { status: 422 })
    if (celular.length < 10) return NextResponse.json({ success: false, error: 'Informe o celular com DDD.' }, { status: 422 })
    if (b.autorizado !== true) return NextResponse.json({ success: false, error: 'Confirme que a pessoa autorizou o contato.' }, { status: 422 })
    const msg = `Cliente indicou outra pessoa para financiar: ${nome}${parentesco ? ` (${parentesco})` : ''} — ${celular}.`
    await prisma.$transaction(async (tx) => { await addTimeline(tx, { tenantId, proposalId: p.id, type: 'PORTAL', source: 'PORTAL', message: msg }) })
    await reflectOnCrm(p.id, 'FI_ATUALIZACAO', msg)
    await createInboundLead({
      tenantId, source: 'SITE', name: nome, phone: celular, email: null,
      notes: `Indicado(a) para financiar no lugar do cliente da ficha ${p.code ?? ''}${parentesco ? ` (${parentesco})` : ''}. Ficha anterior não aprovada.`,
      vehicleId: p.vehicleId ?? null, vehicleTitle: p.vehicle ?? null,
      metadata: { origin: 'SITE', originLabel: 'SITE — INDICAÇÃO PARA FINANCIAR', siteKind: 'financing', intent: 'indicacao', details: { fichaOrigem: p.code, parentesco } },
      authorName: 'Site da loja', authorId: 'site', interactionChannel: 'SITE', repeatPrefix: 'Nova indicação para financiar:',
      notifyTitle: 'Indicação para financiar', notifyMessage: `${nome} foi indicado(a) para financiar (ficha ${p.code ?? ''} não aprovada).`,
    }).catch((e) => console.error('[fi/acompanhar] lead indicação', e instanceof Error ? e.message : e))
    await notifyWatchers(p.id, 'Cliente indicou outra pessoa para financiar', msg)
    return NextResponse.json({ success: true })
  }

  if (b.tipo === 'PENDENCIA') {
    const itens = (Array.isArray(b.itens) ? b.itens : []).slice(0, 20).map((x) => ({ label: clean((x as Record<string, unknown>)?.label, 120), valor: clean((x as Record<string, unknown>)?.valor, 400) })).filter((x) => x.label && x.valor)
    const texto = clean(b.texto, 800)
    if (!itens.length && !texto) return NextResponse.json({ success: false, error: 'Preencha o que falta antes de enviar.' }, { status: 422 })
    const msg = ['Cliente enviou pelo site o que faltava:', ...itens.map((x) => `${x.label}: ${x.valor}`), texto ? `Obs.: ${texto}` : ''].filter(Boolean).join(' · ')
    await prisma.$transaction(async (tx) => { await addTimeline(tx, { tenantId, proposalId: p.id, type: 'PORTAL', source: 'PORTAL', message: msg.slice(0, 500) }) })
    // No CRM vai só o aviso (os dados ficam na ficha).
    await reflectOnCrm(p.id, 'FI_ATUALIZACAO', `Cliente respondeu a pendência pelo site (${itens.map((x) => x.label).join(', ') || 'mensagem'})`)
    await notifyWatchers(p.id, 'Cliente respondeu a pendência', `${p.code ?? 'Ficha'}: ${itens.map((x) => x.label).join(', ') || 'mensagem'} — confira na ficha.`)
    return NextResponse.json({ success: true })
  }
  return NextResponse.json({ success: false, error: 'Pedido inválido.' }, { status: 400 })
}
