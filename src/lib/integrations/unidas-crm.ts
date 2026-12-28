// =============================================================================
// Leads da Unidas Seminovos → AutoDrive — parte que fala com o banco.
//
// Identidade do lead: source = 'UNIDAS' + metadata.unidasLeadId (o código do
// CRM da Unidas). Não passa pela distribuição/Mesa SDR: o lead já tem dono na
// Unidas — é o vendedor que abriu a ficha.
//
// Autenticação: o mesmo token de integração por tenant que a extensão já usa
// (header x-autoconf-token → SystemSetting t:<tenantId>:autoconf_token).
// =============================================================================

import { leadUpdated } from '@/lib/crm/lead-touch'
import { CLOSED_LEAD_STATUSES } from '@/lib/crm/lead-follow-up-core'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { assignLeadNumber } from '@/lib/crm/lead-number'
import { notify } from '@/services/notification.service'
import {
  interacaoDoHistorico, lerInteresse, lerLinhaVeiculo, marcaDoModelo, separarHistorico,
} from '@/lib/integrations/unidas-ficha-core'
import {
  type ContactResult, type MessageTemplate, type NextStep, type UnidasLeadSnapshot,
  buildCrmRecord, mapUnidasStage, nextStep, renderTemplate, sanitizeTemplates, CONTACT_RESULTS, RESULTADOS_QUE_ENCERRAM, RESULTADOS_SEM_RESPOSTA, veiculoValido } from '@/lib/integrations/unidas-crm-core'
import {
  type MensagemEnviada, ehLigacao, ehRepetida, etapaAtual, inferirEnviadas, modeloEnviado, parseEnviadas, passoDepoisDaLigacao, passoDepoisDaMensagem, TOTAL_ETAPAS,
} from '@/lib/integrations/unidas-etapas-core'
import { resolverEmDia } from '@/lib/integrations/unidas-em-dia-core'
import { resumoFinalizacao, situacaoPorId } from '@/lib/integrations/unidas-finalizacao-core'

export const UNIDAS_SOURCE = 'UNIDAS'
export const UNIDAS_AUTHOR_ID = 'integration:unidas'
const TEMPLATES_KEY = (tenantId: string) => `t:${tenantId}:unidas_templates`
const SELLER_KEY = (tenantId: string) => `t:${tenantId}:unidas_seller_email`

export async function getTemplates(tenantId: string): Promise<MessageTemplate[]> {
  const row = await prisma.systemSetting.findFirst({ where: { key: TEMPLATES_KEY(tenantId) }, select: { value: true } }).catch(() => null)
  if (!row?.value) return sanitizeTemplates(null)
  try { return sanitizeTemplates(JSON.parse(row.value)) } catch { return sanitizeTemplates(null) }
}

/** Usuário do tenant dono dos leads da Unidas (e-mail configurado), se houver. */
async function resolveOwnerUserId(tenantId: string, sellerEmail?: string | null): Promise<{ id: string; name: string; unitId: string | null } | null> {
  let email = sellerEmail?.trim().toLowerCase() || null
  if (!email) {
    const row = await prisma.systemSetting.findFirst({ where: { key: SELLER_KEY(tenantId) }, select: { value: true } }).catch(() => null)
    email = row?.value?.trim().toLowerCase() || null
  }
  if (!email) return null
  return prisma.user.findFirst({ where: { tenantId, email: { equals: email, mode: 'insensitive' } }, select: { id: true, name: true, unitId: true } }).catch(() => null)
}

export async function findUnidasLead(tenantId: string, unidasId: string) {
  return prisma.marketingLead.findFirst({
    where: { tenantId, source: UNIDAS_SOURCE, deletedAt: null, metadata: { path: ['unidasLeadId'], equals: unidasId } as never },
    select: { id: true, leadNumber: true, status: true, metadata: true, assignedToUserId: true },
  })
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** O que a extensão lê da ficha aberta, além do retrato básico. */
export interface FichaCompleta {
  linhasVeiculo?: string[] // linhas entre "Veículos de Interesse" e "Valor Anunciado"
  historico?: string[] // linhas do "Histórico de interações com o cliente"
  financiamento?: Record<string, string> // pré-análise de crédito
}

function sanitizeFicha(raw: unknown): FichaCompleta | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => String(x ?? '').slice(0, 600)).slice(0, max) : undefined)
  const fin = r.financiamento && typeof r.financiamento === 'object'
    ? Object.fromEntries(Object.entries(r.financiamento as Record<string, unknown>).slice(0, 12).map(([k, v]) => [k.slice(0, 40), String(v ?? '').slice(0, 60)]))
    : undefined
  return { linhasVeiculo: arr(r.linhasVeiculo, 80), historico: arr(r.historico, 600), financiamento: fin }
}
export { sanitizeFicha }

/**
 * Aplica a ficha completa: veículo de interesse (casado com o estoque pela
 * placa), pré-análise de crédito e histórico (sem duplicar, pela chave).
 */
async function aplicarFicha(tenantId: string, leadId: string, s: UnidasLeadSnapshot, f: FichaCompleta, ownerId: string | null) {
  const lead = await prisma.marketingLead.findUnique({ where: { id: leadId }, select: { vehicleId: true, metadata: true } })
  const meta = asObj(lead?.metadata)
  const agora = new Date()

  // 0) carro gravado errado antes (nome de ícone da página)
  await prisma.crmLeadVehicle.updateMany({
    where: { tenantId, leadId, removedAt: null, model: { contains: '_' }, NOT: { model: { contains: ' ' } } },
    data: { removedAt: agora },
  }).catch(() => {})

  // 1) veículo de interesse
  const interesse = lerInteresse(s.veiculo ? `${s.veiculo}` : null)
  const linha = lerLinhaVeiculo(f.linhasVeiculo ?? [])
  const modelo = interesse.modelo
  let vehicleId: string | null = null
  if (linha.placa) {
    const comHifen = `${linha.placa.slice(0, 3)}-${linha.placa.slice(3)}`
    const v = await prisma.vehicle.findFirst({
      where: { tenantId, OR: [{ plate: { equals: linha.placa, mode: 'insensitive' } }, { plate: { equals: comHifen, mode: 'insensitive' } }] },
      select: { id: true }, orderBy: { createdAt: 'desc' },
    }).catch(() => null)
    vehicleId = v?.id ?? null
  }
  if (modelo || linha.placa) {
    const existente = await prisma.crmLeadVehicle.findFirst({
      where: { tenantId, leadId, removedAt: null, OR: [...(vehicleId ? [{ vehicleId }] : []), ...(linha.placa ? [{ plate: linha.placa }] : []), ...(modelo ? [{ model: modelo, vehicleId: null }] : [])] },
      select: { id: true },
    })
    const temPrincipal = await prisma.crmLeadVehicle.count({ where: { tenantId, leadId, removedAt: null, isPrimary: true } })
    const dados = {
      vehicleId, brand: marcaDoModelo(modelo), model: modelo, year: linha.anoMod ?? interesse.anoMod ?? linha.anoFab ?? interesse.anoFab,
      plate: linha.placa, priceViewed: s.valorAnunciado ?? linha.valorTabela ?? null,
      notes: [`Interesse vindo da Ficha Única (Unidas ${s.unidasId}).`, linha.valorTabela ? `Tabela: R$ ${linha.valorTabela.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.` : '', s.veiculoVendido ? 'Unidade marcada como vendida na Unidas.' : '', vehicleId ? '' : 'Placa não encontrada no estoque do AutoDrive.'].filter(Boolean).join(' '),
    }
    if (existente) await prisma.crmLeadVehicle.update({ where: { id: existente.id }, data: dados })
    else await prisma.crmLeadVehicle.create({ data: { tenantId, leadId, ...dados, interest: 'PRIMARY', status: 'INTERESTED', role: 'COMPRA', isPrimary: temPrincipal === 0, addedByUserId: ownerId } })
    if (vehicleId && !lead?.vehicleId) await prisma.marketingLead.update({ where: { id: leadId }, data: { vehicleId } })
  }

  // 2) histórico (sem duplicar)
  const vistos = new Set(Array.isArray(meta.unidasHistKeys) ? (meta.unidasHistKeys as string[]) : [])
  const entradas = separarHistorico(f.historico ?? []).map((e) => interacaoDoHistorico(e, agora)).filter((i) => !vistos.has(i.chave))
  for (const i of entradas.reverse()) { // mais antigo primeiro
    await prisma.crmLeadInteraction.create({ data: {
      tenantId, leadId, type: i.type, channel: 'UNIDAS', result: i.result, summary: i.summary,
      discussedVehicle: modelo, authorId: UNIDAS_AUTHOR_ID, authorName: i.authorName ?? 'Ficha Única', occurredAt: i.occurredAt,
    } })
    vistos.add(i.chave)
  }

  // 3) metadados (pré-análise, carro, controle)
  await prisma.marketingLead.update({ where: { id: leadId }, data: { metadata: {
    ...meta,
    ...(f.financiamento && Object.keys(f.financiamento).length ? { financiamento: f.financiamento } : {}),
    ...(linha.placa ? { placa: linha.placa, valorTabela: linha.valorTabela, anoModelo: linha.anoMod } : {}),
    veiculoEstoqueId: vehicleId ?? meta.veiculoEstoqueId ?? null,
    unidasHistKeys: [...vistos].slice(-300),
    fichaLidaEm: agora.toISOString(),
    precisaFicha: false,
  } as unknown as Prisma.InputJsonValue } })
  return { veiculoCasado: !!vehicleId, historicoNovo: entradas.length }
}

/** Só as chaves com valor: uma leitura parcial (lista) não apaga o que a ficha completa trouxe. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>
}

type Owner = Awaited<ReturnType<typeof resolveOwnerUserId>>

/**
 * Cria ou atualiza o lead a partir do retrato da ficha (ou de uma linha da
 * lista "Gerenciar Leads"). `partial` = leitura da lista: não mexe em
 * "veiculoVendido" e não apaga campos que a lista não mostra.
 */
export async function upsertUnidasLead(tenantId: string, s: UnidasLeadSnapshot, sellerEmail?: string | null, opts: { partial?: boolean; owner?: Owner; ficha?: FichaCompleta | null } = {}) {
  const owner = opts.owner !== undefined ? opts.owner : await resolveOwnerUserId(tenantId, sellerEmail)
  const existing = await findUnidasLead(tenantId, s.unidasId)
  const status = s.etapa ? mapUnidasStage(s.etapa) : undefined
  const unidas = compact({
    unidasLeadId: s.unidasId,
    externalLeadId: s.unidasId,
    origin: 'UNIDAS_CRM',
    url: s.url,
    etapa: s.etapa,
    midia: s.midia,
    veiculo: s.veiculo,
    valorAnunciado: s.valorAnunciado,
    veiculoVendido: opts.partial ? null : s.veiculoVendido,
    responsavel: s.responsavel,
    loja: s.loja,
    financiar: s.financiar,
    troca: s.troca,
    syncedAt: new Date().toISOString(),
  })
  const base = compact({
    name: s.nome,
    phone: s.telefone,
    email: s.email,
    status,
    assignedToUserId: owner?.id,
    unitId: owner?.unitId,
  })

  let leadId: string
  let created = false
  if (existing) {
    const meta = asObj(existing.metadata)
    // encerrado no AutoDrive (perdido/ganho): a leitura da Ficha Única não reabre
    // enquanto a Unidas ainda mostra uma etapa em andamento
    // carro lido errado antes (nome de ícone): some do metadata
    if (!unidas.veiculo && typeof meta.veiculo === 'string' && !veiculoValido(meta.veiculo)) delete meta.veiculo
    const ENCERRADOS = ['LOST', 'DISCARDED', 'RECYCLED', 'CONVERTED']
    if (base.status && ENCERRADOS.includes(existing.status) && !ENCERRADOS.includes(base.status)) delete base.status
    // a lista mostrou mudança de etapa: relê a ficha (histórico novo)
    const mudouEtapa = !!(opts.partial && s.etapa && meta.etapa && s.etapa !== meta.etapa)
    await prisma.marketingLead.update({
      where: { id: existing.id },
      data: { ...base, metadata: { ...meta, ...unidas, tentativasSemResposta: meta.tentativasSemResposta ?? 0, ...(mudouEtapa || !meta.fichaLidaEm ? { precisaFicha: true } : {}) } as Prisma.InputJsonValue },
    })
    leadId = existing.id
  } else {
    const lead = await prisma.marketingLead.create({
      data: {
        tenantId,
        source: UNIDAS_SOURCE,
        name: s.nome,
        ...base,
        status: status ?? 'ASSIGNED',
        createdById: owner?.id ?? null,
        notes: `Lead do CRM da Unidas Seminovos nº ${s.unidasId}${s.midia ? ` (mídia: ${s.midia})` : ''}.`,
        metadata: { ...unidas, tentativasSemResposta: 0, precisaFicha: true } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    leadId = lead.id
    created = true
  }
  const leadNumber = await assignLeadNumber(leadId, tenantId)
  let fichaAplicada: { veiculoCasado: boolean; historicoNovo: number } | null = null
  if (opts.ficha) fichaAplicada = await aplicarFicha(tenantId, leadId, s, opts.ficha, owner?.id ?? null).catch((e) => { console.error('[unidas] ficha', e); return null })
  if (created && !opts.partial) await avisarLeadsNovos(tenantId, owner?.id ?? null, [{ leadId, nome: s.nome, midia: s.midia, veiculo: s.veiculo }])
  return { leadId, leadNumber, created, assigned: !!owner, ficha: fichaAplicada }
}

/** Push/sino/app para o vendedor quando entram leads novos da Unidas. */
async function avisarLeadsNovos(tenantId: string, userId: string | null, novos: { leadId: string; nome: string; midia: string | null; veiculo: string | null }[]) {
  if (!userId || !novos.length) return
  const canais = ['APP_WEB', 'APP_MOBILE', 'PUSH'] as const
  const envio = (title: string, message: string, actionUrl: string) => notify({ userId, tenantId, type: 'INFO', title, message, actionUrl, metadata: { origem: 'unidas_lead_novo' }, channels: [...canais] }).catch((e) => console.error('[unidas] push lead novo', e))
  if (novos.length <= 3) {
    for (const n of novos) await envio('Chegou novo lead: atenda agora', [n.nome, n.veiculo, n.midia ? `via ${n.midia}` : ''].filter(Boolean).join(' · ') + '. Atenda agora para não atrasar.', `/crm/leads/${n.leadId}`)
  } else {
    await envio(`Chegaram ${novos.length} novos leads: atenda agora`, novos.slice(0, 5).map((n) => n.nome).join(', ') + (novos.length > 5 ? ` e mais ${novos.length - 5}` : '') + '. Atenda agora para não atrasar.', '/crm/leads?source=UNIDAS')
  }
}

/** Importação em lote (lista "Gerenciar Leads"). Um erro numa linha não para as outras. */
export async function upsertUnidasLeadsBulk(tenantId: string, leads: UnidasLeadSnapshot[], sellerEmail?: string | null) {
  const owner = await resolveOwnerUserId(tenantId, sellerEmail)
  let created = 0, updated = 0
  const failed: string[] = []
  const novos: { leadId: string; nome: string; midia: string | null; veiculo: string | null }[] = []
  for (const l of leads) {
    try {
      const r = await upsertUnidasLead(tenantId, l, sellerEmail, { partial: true, owner })
      if (r.created) { created++; novos.push({ leadId: r.leadId, nome: l.nome, midia: l.midia, veiculo: l.veiculo }) }
      else updated++
    } catch (e) {
      console.error('[unidas/bulk]', l.unidasId, e)
      failed.push(l.unidasId)
    }
  }
  await avisarLeadsNovos(tenantId, owner?.id ?? null, novos)
  // fichas a ler na próxima passada da extensão (novos, mudaram de etapa ou nunca lidos)
  const pend = await prisma.marketingLead.findMany({
    where: { tenantId, source: UNIDAS_SOURCE, deletedAt: null, metadata: { path: ['precisaFicha'], equals: true } as never },
    select: { metadata: true }, orderBy: { updatedAt: 'desc' }, take: 50,
  })
  const precisamFicha = pend.map((p) => String(asObj(p.metadata).unidasLeadId ?? '')).filter(Boolean)
  return { created, updated, failed, assignedTo: owner?.name ?? null, precisamFicha }
}

/**
 * Mensagens da sequência já enviadas, por lead. Lead atendido antes deste
 * controle (sem metadata.whatsappEnviadas): descobre pelo histórico.
 */
export async function mensagensEnviadas(tenantId: string, leads: { id: string; metadata: unknown }[]): Promise<Map<string, MensagemEnviada[]>> {
  const out = new Map<string, MensagemEnviada[]>()
  const semControle: string[] = []
  for (const l of leads) {
    const e = parseEnviadas(asObj(l.metadata).whatsappEnviadas)
    if (e) out.set(l.id, e)
    else semControle.push(l.id)
  }
  if (semControle.length) {
    const hist = await prisma.crmLeadInteraction.findMany({
      where: { tenantId, leadId: { in: semControle }, OR: [{ result: 'WHATSAPP_ENVIADO' }, { summary: { contains: 'Mandei mensagem no WhatsApp' } }] },
      select: { leadId: true, result: true, summary: true, occurredAt: true },
    })
    for (const id of semControle) out.set(id, inferirEnviadas(hist.filter((h) => h.leadId === id)))
  }
  return out
}

/** Etapa atual do lead (próxima mensagem) a partir do que já foi enviado. */
export function etapaDoLead(metadata: unknown, enviadas: MensagemEnviada[]) {
  const meta = asObj(metadata)
  return etapaAtual({ enviadas, vendido: meta.veiculoVendido === true, ultimoResultado: typeof meta.ultimoResultado === 'string' ? meta.ultimoResultado : null })
}

export async function leadState(tenantId: string, leadId: string) {
  const [lead, tasks, interactions] = await Promise.all([
    prisma.marketingLead.findUnique({ where: { id: leadId }, select: { id: true, leadNumber: true, status: true, lastContactAt: true, metadata: true } }),
    prisma.marketingLeadTask.findMany({ where: { tenantId, leadId, status: 'PENDING' }, orderBy: { dueAt: 'asc' }, take: 5, select: { id: true, title: true, type: true, dueAt: true, notes: true } }),
    prisma.crmLeadInteraction.findMany({ where: { tenantId, leadId }, orderBy: { occurredAt: 'desc' }, take: 5, select: { type: true, result: true, summary: true, occurredAt: true } }),
  ])
  const meta = asObj(lead?.metadata)
  const enviadas = lead ? (await mensagensEnviadas(tenantId, [lead])).get(lead.id) ?? [] : []
  return {
    etapa: etapaDoLead(meta, enviadas),
    leadId,
    leadNumber: lead?.leadNumber ?? null,
    status: lead?.status ?? null,
    lastContactAt: lead?.lastContactAt ?? null,
    tentativasSemResposta: Number(meta.tentativasSemResposta ?? 0) || 0,
    tasks,
    interactions,
  }
}

export interface ContactInput {
  unidasId: string
  result: ContactResult
  templateId?: string | null
  message?: string | null
  observacao?: string | null
  visitaEm?: Date | null
  vendedor?: string | null
  /** Nº da tentativa que o vendedor marcou (1 a 7); sem isso, conta pelo histórico. */
  tentativa?: number | null
  /** Ao encerrar: situação escolhida (unidas-finalizacao-core), vira o motivo e o resumo. */
  situacao?: string | null
}

/**
 * Registra um contato: interação no histórico, fecha tarefas pendentes do lead,
 * cria a próxima tarefa da cadência e devolve o texto para o CRM da Unidas.
 */
export async function recordUnidasContact(tenantId: string, i: ContactInput, now = new Date()) {
  const lead = await findUnidasLead(tenantId, i.unidasId)
  if (!lead) return null
  const meta = asObj(lead.metadata)
  const semResposta = RESULTADOS_SEM_RESPOSTA.includes(i.result)
  const marcada = i.tentativa && i.tentativa >= 1 && i.tentativa <= TOTAL_ETAPAS ? Math.round(i.tentativa) : null
  const tentativas = Number(meta.tentativasSemResposta ?? 0) || 0 // contatos sem retorno (mensagens + ligações)
  // Etapa: só mensagem enviada avança. Ligação e "colocar em dia" não mudam a mensagem da vez.
  const vendido = meta.veiculoVendido === true
  const antes = (await mensagensEnviadas(tenantId, [lead])).get(lead.id) ?? []
  const mensagem = i.result === 'WHATSAPP_ENVIADO'
  const modelo = mensagem ? modeloEnviado(i.templateId, marcada) : null
  if (modelo && ehRepetida(antes, modelo, now)) {
    // clicou de novo na mesma mensagem: não duplica o registro nem pula etapa
    const t = await prisma.marketingLeadTask.findFirst({ where: { tenantId, leadId: lead.id, status: 'PENDING' }, orderBy: { dueAt: 'asc' }, select: { title: true, dueAt: true } })
    return { repetida: true, record: '', next: t?.dueAt ? { title: t.title, dueAt: t.dueAt } : null, resultLabel: CONTACT_RESULTS[i.result], etapa: etapaDoLead(meta, antes) }
  }
  const enviadas = modelo ? [...antes, { templateId: modelo, em: now.toISOString() }] : antes
  let next: NextStep | null
  if (mensagem || ehLigacao(i.result)) {
    const pend = await prisma.marketingLeadTask.findFirst({ where: { tenantId, leadId: lead.id, status: 'PENDING', dueAt: { gt: now } }, orderBy: { dueAt: 'asc' }, select: { dueAt: true } })
    next = mensagem ? passoDepoisDaMensagem(enviadas, vendido, now, pend?.dueAt ?? null) : passoDepoisDaLigacao(etapaDoLead(meta, antes), pend?.dueAt ?? null, now)
  } else next = nextStep(i.result, 0, now, i.visitaEm ?? null)
  const metaDepois = { ...meta, whatsappEnviadas: enviadas.slice(-30), ultimoResultado: ehLigacao(i.result) && typeof meta.ultimoResultado === 'string' ? meta.ultimoResultado : i.result }
  const etapa = etapaDoLead(metaDepois, enviadas)
  // nº da mensagem que acabou de sair (só as da sequência têm número)
  const numeroMensagem = mensagem ? (modelo && /^(primeiro-contato|tentativa-\d|ultima-tentativa)$/.test(modelo) ? (marcada ?? etapa.enviadas) : null) : null
  const templates = await getTemplates(tenantId)
  const tplId = modelo ?? i.templateId
  const tpl = tplId ? templates.find((t) => t.id === tplId) ?? null : null
  const snapshot = {
    veiculo: typeof meta.veiculo === 'string' ? meta.veiculo : null,
    valorAnunciado: typeof meta.valorAnunciado === 'number' ? meta.valorAnunciado : null,
    veiculoVendido: meta.veiculoVendido === true,
  }
  const encerra = RESULTADOS_QUE_ENCERRAM.includes(i.result)
  const sit = encerra ? situacaoPorId(i.situacao) : null
  const abertura = sit ? resumoFinalizacao(sit, { veiculo: snapshot.veiculo, tentativas: Number(meta.tentativasSemResposta ?? 0) || 0 }) : null
  const record = buildCrmRecord({ now, result: i.result, templateTitle: tpl?.title ?? null, snapshot, observacao: i.observacao, next, tentativa: numeroMensagem, abertura })

  const status = i.result === 'TELEFONE_ERRADO' ? 'DISCARDED'
    : encerra ? 'LOST'
    : !next && semResposta ? 'RECYCLED'
    : i.result === 'VISITA_AGENDADA' || i.result === 'PROPOSTA_ENVIADA' ? 'QUALIFIED'
    : undefined

  const ligacaoSemContato = i.result === 'LIGACAO_SEM_RESPOSTA' || i.result === 'LIGACAO_MAL_SUCEDIDA' || i.result === 'TELEFONE_ERRADO'
  await prisma.$transaction(async (tx) => {
    await tx.crmLeadInteraction.create({ data: {
      tenantId, leadId: lead.id,
      type: ligacaoSemContato ? 'NO_CONTACT' : i.result === 'VISITA_AGENDADA' ? 'VISIT' : i.result === 'PROPOSTA_ENVIADA' ? 'PROPOSAL' : 'WHATSAPP',
      channel: ligacaoSemContato ? 'CALL' : 'WHATSAPP',
      result: i.result,
      summary: [record, i.message ? `Mensagem enviada:\n${i.message.slice(0, 2000)}` : null].filter(Boolean).join('\n\n'),
      nextAction: next?.title ?? null,
      nextActionAt: next?.dueAt ?? null,
      nextActionUserId: lead.assignedToUserId,
      discussedVehicle: snapshot.veiculo,
      authorId: lead.assignedToUserId ?? UNIDAS_AUTHOR_ID,
      authorName: i.vendedor?.slice(0, 120) || 'Extensão Unidas',
      occurredAt: now,
    } })
    await tx.marketingLeadTask.updateMany({
      where: { tenantId, leadId: lead.id, status: 'PENDING' },
      data: { status: 'DONE', completedAt: now },
    })
    if (next) {
      await tx.marketingLeadTask.create({ data: {
        tenantId, leadId: lead.id, assignedToUserId: lead.assignedToUserId,
        type: next.type, title: next.title, dueAt: next.dueAt,
        notes: next.templateId ? `Modelo sugerido: ${next.templateId}` : null,
        createdById: lead.assignedToUserId,
      } })
    }
    await tx.marketingLead.update({
      where: { id: lead.id },
      data: {
        lastContactAt: now,
        ...(status ? { status } : {}),
        ...(encerra ? { lostReason: `${sit?.label ?? CONTACT_RESULTS[i.result]} (CRM Unidas)` } : {}),
        metadata: {
          ...metaDepois,
          tentativasSemResposta: semResposta ? tentativas + 1 : 0,
          // falou/mandou mensagem: sai da lista "Acompanhar" (tirados do atraso pelo sistema)
          ...(ehLigacao(i.result) ? {} : { unidasEmDia: resolverEmDia(meta.unidasEmDia, i.vendedor ?? null, null, now) ?? meta.unidasEmDia }),
        } as unknown as Prisma.InputJsonValue,
      },
    })
  })
  await leadUpdated({ tenantId, leadId: lead.id, userId: lead.assignedToUserId, now })

  return { repetida: false, record, next, resultLabel: CONTACT_RESULTS[i.result], etapa }
}

/** Agenda do vendedor: tarefas pendentes dos leads da Unidas, atrasadas primeiro. */
export async function unidasAgenda(tenantId: string, now = new Date()) {
  const tasks = await prisma.marketingLeadTask.findMany({
    where: { tenantId, status: 'PENDING', lead: { source: UNIDAS_SOURCE, deletedAt: null, status: { notIn: [...CLOSED_LEAD_STATUSES] } } },
    orderBy: { dueAt: 'asc' },
    take: 100,
    select: { id: true, title: true, type: true, dueAt: true, lead: { select: { name: true, leadNumber: true, metadata: true } } },
  })
  const fimDoDia = new Date(now.getTime() + 24 * 3600_000)
  return tasks.map((t) => {
    const meta = asObj(t.lead?.metadata)
    const due = t.dueAt ?? now
    return {
      id: t.id,
      title: t.title,
      type: t.type,
      dueAt: due,
      atrasado: due.getTime() < now.getTime(),
      hoje: due.getTime() <= fimDoDia.getTime(),
      cliente: t.lead?.name ?? '',
      unidasId: typeof meta.unidasLeadId === 'string' ? meta.unidasLeadId : null,
      url: typeof meta.url === 'string' ? meta.url : null,
      veiculo: typeof meta.veiculo === 'string' ? meta.veiculo : null,
    }
  })
}

export function renderForLead(tpl: MessageTemplate, s: Pick<UnidasLeadSnapshot, 'nome' | 'veiculo' | 'valorAnunciado'>, extra: { vendedor?: string | null; loja?: string | null; visita?: string | null }, now = new Date()) {
  return renderTemplate(tpl.body, { nome: s.nome, veiculo: s.veiculo, valor: s.valorAnunciado, now, ...extra })
}
