// =============================================================================
// Fichas digitadas À MÃO no FANDI → AutoDrive.
//
// O robô lê o monitor do FANDI; toda ficha que lá existe e o AutoDrive não conhece
// (nenhuma análise ligada à operação) é aberta pelo robô (só leitura) e chega aqui
// com cliente, veículo, valores, vendedor e a situação nos bancos. Aqui:
//   1. o cliente (proponente) é achado pelo CPF/CNPJ ou criado — dados já existentes
//      nunca são sobrescritos, só os vazios são preenchidos;
//   2. se o cliente já tem uma ficha aberta no AutoDrive sem análise FANDI em
//      andamento, a operação entra nela (nova análise); senão nasce uma ficha nova
//      (origem FANDI), ligada ao cliente da loja, ao veículo do estoque (pela placa)
//      e ao vendedor (pelo nome no FANDI);
//   3. a análise FANDI é criada ligada à operação, e o acompanhamento normal aplica
//      status, proposta aprovada, coligadas, histórico e mensagens.
// Rascunho/cancelada no FANDI não vira ficha: fica numa lista de "ignoradas" (por
// assinatura — se a ficha andar no FANDI, o robô olha de novo). Sem migration.
// =============================================================================

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { addTimeline } from './events'
import { nextFiCode } from './orchestrator'
import { ATTEMPT_OPEN, deriveProposalStatus } from './status-core'
import { ensureFandiBank, FANDI_BANK_CODE } from './fandi-dispatch'
import { dataFandi, operacaoAnteriorAFicha, placaNorm, resumirFandi } from './fandi-monitor-core'
import type { FandiFicha } from './fandi-monitor'
import { autoStage } from './tracker-core'
import { docWhere, openProponent, sealProponent } from './pii'

export const NOVA_PREFIXO = 'nova:'
export const ORIGEM_FANDI = 'FANDI'
const IGNORADAS_MAX = 400

export interface FandiNova {
  operacaoId: number
  inclusao?: string | null
  pdv?: string | null
  vendedor?: string | null
  cliente: {
    tipo?: 'F' | 'J' | null
    nome?: string | null
    doc?: string | null
    nascimento?: string | null
    celular?: string | null
    email?: string | null
    cep?: string | null
    logradouro?: string | null
    numero?: string | null
    complemento?: string | null
    bairro?: string | null
  }
  veiculo?: {
    placa?: string | null
    chassi?: string | null
    marca?: string | null
    modelo?: string | null
    versao?: string | null
    anoFab?: number | null
    anoMod?: number | null
    cor?: string | null
    valor?: number | null
  } | null
  valores?: { entrada?: number | null; financiado?: number | null; prazo?: number | null; parcela?: number | null } | null
}

// ── Ignoradas (rascunho/cancelada no FANDI) ─────────────────────────────────
const chaveIgn = (tenantId: string) => `fandi:importar:ignoradas:${tenantId}`

export async function lerIgnoradas(tenantId: string): Promise<Record<string, string>> {
  const s = await prisma.systemSetting.findUnique({ where: { key: chaveIgn(tenantId) }, select: { value: true } })
  try { const v = JSON.parse(s?.value ?? '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
async function ignorar(tenantId: string, novas: Record<string, string>) {
  if (!Object.keys(novas).length) return
  const atual = { ...(await lerIgnoradas(tenantId)), ...novas }
  const value = JSON.stringify(Object.fromEntries(Object.entries(atual).slice(-IGNORADAS_MAX)))
  await prisma.systemSetting.upsert({
    where: { key: chaveIgn(tenantId) },
    create: { key: chaveIgn(tenantId), tenantId, value, group: 'fandi', description: 'Robô FANDI: fichas do monitor que não viram ficha (rascunho/cancelada)' },
    update: { value },
  })
}

/** Operações do FANDI que o AutoDrive já conhece (ligadas a alguma análise). */
export async function operacoesConhecidas(tenantId: string): Promise<number[]> {
  const bank = await prisma.financeBank.findFirst({ where: { tenantId, code: FANDI_BANK_CODE }, select: { id: true } })
  const rows = await prisma.financeProposalSubmission.findMany({
    where: { tenantId, externalId: { not: null }, OR: [{ requestPayload: { path: ['canal'], equals: 'FANDI' } }, ...(bank ? [{ bankId: bank.id }] : [])] },
    select: { externalId: true }, orderBy: { submittedAt: 'desc' }, take: 3000,
  })
  return [...new Set(rows.map((r) => Number(r.externalId)).filter((n) => Number.isFinite(n) && n > 0))]
}

// ── Utilidades ──────────────────────────────────────────────────────────────
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')
const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim()
const limpo = (s: unknown, max = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null }
const titulo = (s: string) => s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()).replace(/\s(D[aeo]s?|E)\s/g, (m) => m.toLowerCase())

function cpfOk(c: string) {
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false
  for (const n of [9, 10]) {
    let s = 0
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i)
    if (((s * 10) % 11) % 10 !== Number(c[n])) return false
  }
  return true
}
const cnpjOk = (c: string) => c.length === 14 && !/^(\d)\1+$/.test(c)
const emailOk = (e: string | null) => !!e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
const foneOk = (f: string) => f.length >= 10 && f.length <= 13

/** Vendedor da loja pelo nome que o FANDI mostra (nome completo; aceita nome do meio a mais/a menos). */
async function acharVendedor(tenantId: string, nomeFandi: string | null | undefined) {
  const alvo = norm(nomeFandi)
  if (!alvo) return null
  const sellers = await prisma.seller.findMany({ where: { active: true, user: { tenantId } }, select: { id: true, userId: true, fullName: true } })
  const tk = alvo.split(' ')
  const pontos = (nome: string) => {
    const n = norm(nome)
    if (!n) return 0
    if (n === alvo) return 3
    const t = n.split(' ')
    if (t.length >= 2 && t.every((x) => tk.includes(x))) return 2
    if (t.length >= 2 && t[0] === tk[0] && t[t.length - 1] === tk[tk.length - 1]) return 1
    return 0
  }
  const ranking = sellers.map((s) => ({ s, p: pontos(s.fullName) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p)
  if (!ranking.length || (ranking[1] && ranking[1].p === ranking[0].p)) return null // nenhum ou empate: não chuta
  return ranking[0].s
}

/** Cria a ficha (ou usa a ficha aberta do cliente) para uma operação digitada no FANDI. Devolve o id da análise criada. */
export async function importarFichaFandi(tenantId: string, nova: FandiNova, ficha: FandiFicha): Promise<{ submissionId: string | null; criouFicha: boolean; motivo?: string }> {
  const op = nova.operacaoId
  if (await prisma.financeProposalSubmission.findFirst({ where: { tenantId, externalId: String(op) }, select: { id: true } })) return { submissionId: null, criouFicha: false, motivo: 'já ligada' }

  const resumo = resumirFandi(ficha.lider, ficha.coligadas ?? [])
  if (!resumo.status) { await ignorar(tenantId, { [String(op)]: ficha.assinatura }); return { submissionId: null, criouFicha: false, motivo: resumo.rascunho ? 'rascunho' : 'sem situação útil' } }

  const c = nova.cliente
  const pj = c.tipo === 'J' || digits(c.doc).length === 14
  const doc = digits(c.doc)
  if (pj ? !cnpjOk(doc) : !cpfOk(doc)) { await ignorar(tenantId, { [String(op)]: ficha.assinatura }); return { submissionId: null, criouFicha: false, motivo: 'CPF/CNPJ inválido' } }
  const nome = limpo(c.nome)
  if (!nome) return { submissionId: null, criouFicha: false, motivo: 'sem nome' }

  const nascimento = dataFandi(c.nascimento)
  const celular = digits(c.celular)
  const email = limpo(c.email, 160)?.toLowerCase() ?? null
  const cep = digits(c.cep)
  const v = nova.veiculo ?? null
  const placa = placaNorm(v?.placa) || null
  const inclusao = dataFandi(nova.inclusao) ?? (ficha.historico?.length ? dataFandi(ficha.historico[0].em) : null)
  const vendedor = await acharVendedor(tenantId, nova.vendedor)
  const bank = await ensureFandiBank(tenantId)

  // Cliente da loja e veículo do estoque (só liga se achar; não cria).
  const docMask = pj ? doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  const customer = await prisma.customer.findFirst({ where: { tenantId, cpf: { in: [doc, docMask] } }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
  const veiculoEstoque = placa
    ? await prisma.vehicle.findFirst({ where: { tenantId, plate: { in: [placa, `${placa.slice(0, 3)}-${placa.slice(3)}`], mode: 'insensitive' } }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
    : null
  const anoTxt = v?.anoFab || v?.anoMod ? ` ${[v?.anoFab, v?.anoMod].filter(Boolean).join('/')}` : ''
  const veiculoTxt = limpo([v?.marca, v?.modelo, v?.versao].filter(Boolean).join(' ') + anoTxt + (placa ? ` — placa ${placa}` : ''), 200)

  return prisma.$transaction(async (tx) => {
    // ── Proponente: acha pelo documento; só preenche o que estiver vazio ──────
    // Documento cifrado em repouso (LGPD): acha pelo índice cego (+ legado com máscara ainda não migrado).
    const kind = pj ? 'cnpj' : 'cpf'
    const achado = await tx.financeProponent.findFirst({ where: { tenantId, OR: [docWhere(kind, doc), { [kind]: docMask }] }, orderBy: { updatedAt: 'desc' } })
    let pp = achado ? openProponent(achado) : null
    const fill: Prisma.FinanceProponentUpdateInput = {}
    const dados = {
      celular: foneOk(celular) ? celular : null, email: emailOk(email) ? email : null,
      cep: cep.length === 8 ? cep : null, logradouro: limpo(c.logradouro), numero: limpo(c.numero, 20), complemento: limpo(c.complemento, 80), bairro: limpo(c.bairro, 80),
    }
    if (pp) {
      for (const [k, val] of Object.entries(dados)) if (val && !(pp as Record<string, unknown>)[k]) (fill as Record<string, unknown>)[k] = val
      if (!pj && nascimento && !pp.dataNascimento) fill.dataNascimento = nascimento
      if (!pp.customerId && customer) fill.customerId = customer.id
      if (Object.keys(fill).length) pp = openProponent(await tx.financeProponent.update({ where: { id: pp.id }, data: sealProponent(fill) }))
    } else {
      pp = openProponent(await tx.financeProponent.create({
        data: sealProponent({
          tenantId, personType: pj ? 'PJ' : 'PF', nomeCompleto: titulo(nome), ...(pj ? { cnpj: doc, razaoSocial: titulo(nome) } : { cpf: doc, dataNascimento: nascimento }),
          ...dados, customerId: customer?.id ?? null, createdById: vendedor?.userId ?? null,
        }),
      }))
    }

    // ── Ficha aberta do cliente sem análise FANDI em andamento? Usa ela ───────
    const desde = new Date(Date.now() - 45 * 864e5)
    const candidatas = await tx.financeProposal.findMany({
      where: { tenantId, proponentId: pp.id, status: { notIn: ['CANCELADA', 'EXPIRADA'] }, selectedSubmissionId: null, createdAt: { gte: desde } },
      orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, status: true, code: true, createdAt: true },
    })
    let proposal: { id: string; status: string; code: string | null } | null = null
    for (const p of candidatas) {
      // Cada ficha tem a sua operação: a que entrou no FANDI antes da ficha existir não é dela.
      if (operacaoAnteriorAFicha(inclusao, p.createdAt)) continue
      const fandiAberta = await tx.financeProposalSubmission.findFirst({ where: { proposalId: p.id, bankId: bank.id, active: true, status: { in: ATTEMPT_OPEN } }, select: { id: true } })
      if (!fandiAberta) { proposal = p; break }
    }
    let criouFicha = false
    if (!proposal) {
      const meta = { label: 'Digitada no FANDI — importada pelo robô', operacaoId: op, pdv: limpo(nova.pdv, 120), vendedorFandi: limpo(nova.vendedor, 120), importadaEm: new Date().toISOString(),
        // Etapa que o cliente já está: a importação não manda e-mail de "aprovado" atrasado; só os avanços daqui pra frente.
        acompanhamento: { notified: autoStage({ status: resumo.status ?? 'ENVIADA', formalizationStatus: 'NAO_INICIADA', fundingStatus: 'NAO_ESPERADO' }), history: [] } }
      const created = await tx.financeProposal.create({
        data: {
          tenantId, code: await nextFiCode(tx, tenantId), proponentId: pp.id, customerId: customer?.id ?? null, vehicleId: veiculoEstoque?.id ?? null, vehicle: veiculoTxt,
          vehicleValue: v?.valor && v.valor > 0 ? v.valor : null, downPayment: nova.valores?.entrada ?? null, amountRequested: nova.valores?.financiado ?? null,
          installments: nova.valores?.prazo && nova.valores.prazo > 0 && nova.valores.prazo <= 120 ? nova.valores.prazo : null,
          sellerId: vendedor?.id ?? null, createdById: vendedor?.userId ?? null, status: 'SIMULACAO', origin: ORIGEM_FANDI, originMeta: meta as Prisma.InputJsonValue,
          ...(inclusao && inclusao.getTime() < Date.now() ? { createdAt: inclusao } : {}),
        },
        select: { id: true, status: true, code: true },
      })
      await addTimeline(tx, {
        tenantId, proposalId: created.id, type: 'SYSTEM', source: 'SISTEMA',
        message: `Ficha importada do FANDI: foi digitada direto no FANDI (operação ${op}${nova.vendedor ? `, vendedor ${titulo(nova.vendedor)}` : ''}${nova.pdv ? `, ${nova.pdv}` : ''}). O robô trouxe cliente, veículo, valores e a resposta dos bancos.${vendedor ? '' : ' Vendedor não identificado no AutoDrive — defina na ficha.'}`,
      })
      proposal = created
      criouFicha = true
    }

    // ── Análise FANDI ligada à operação ───────────────────────────────────────
    const last = await tx.financeProposalSubmission.findFirst({ where: { proposalId: proposal.id, bankId: bank.id }, orderBy: { attemptVersion: 'desc' }, select: { attemptVersion: true } })
    await tx.financeProposalSubmission.updateMany({ where: { proposalId: proposal.id, bankId: bank.id, active: true }, data: { active: false } })
    const s = await tx.financeProposalSubmission.create({
      data: {
        tenantId, proposalId: proposal.id, bankId: bank.id, status: 'ENVIADA', mode: 'MANUAL', attemptVersion: (last?.attemptVersion ?? 0) + 1, externalId: String(op),
        ...(inclusao ? { submittedAt: inclusao } : {}),
        requestPayload: { mode: 'MANUAL', canal: 'FANDI', origem: 'IMPORTADA_FANDI' } as Prisma.InputJsonValue,
        terms: { fandi: { enviado: true, origem: 'importada', em: new Date().toISOString() } } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    await addTimeline(tx, {
      tenantId, proposalId: proposal.id, submissionId: s.id, type: 'STATUS_CHANGE', status: 'ENVIADA', source: 'SISTEMA',
      message: criouFicha
        ? `Análise FANDI ligada à operação ${op}. Daqui em diante a resposta é atualizada sozinha.`
        : `Robô FANDI: achei uma ficha deste cliente digitada direto no FANDI (operação ${op}) e liguei a esta ficha. A resposta é atualizada sozinha.`,
    })
    const all = await tx.financeProposalSubmission.findMany({ where: { proposalId: proposal.id }, select: { status: true, active: true } })
    await tx.financeProposal.update({ where: { id: proposal.id }, data: { status: deriveProposalStatus(proposal.status, all), revision: { increment: 1 } } })
    return { submissionId: s.id, criouFicha }
  }, { timeout: 20_000 })
}
