// =============================================================================
// Unidas Seminovos → estoque (lado do banco). Ver unidas-core.ts.
// Cron a cada 1 h (/api/internal/site/unidas-import/run) — confere o preço da
// Unidas e reajusta o do site (preço Unidas + acréscimo da faixa). Por execução:
//   1. lê a API da Unidas (estado configurado, 100 por página);
//   2. parceiro pausado (Site › Configurações) → tira todos do site e para;
//   3. cria / atualiza (só o que mudou) / tira do site o que saiu da Unidas.
// Grava em lote e respeita prazo: a primeira carga (~1.600 carros) pode levar
// mais de uma execução — o estado é salvo a cada lote e a próxima continua.
// =============================================================================

import { prisma } from '@/lib/prisma'
import { planFeedSync } from './feed-import-core'
import { SITE_VISIBLE_STOCK } from './listing-core'
import { isFeedPartnerBlocked } from './feed-import'
import {
  dedupeUnidas, onePerPlate, parseUnidasConfig, serializeUnidasConfig, UNIDAS_PARTNER_NAME, UNIDAS_REF, UNIDAS_STORE_PREFIX, unidasItem, unidasSearchUrl, unidasStateKey, unidasStoreName,
  type UnidasApiCar, type UnidasConfig, type UnidasItem, type UnidasMarkupTier, keepManualPrice, type UnidasStore,
} from './unidas-core'

// Status definidos no SaaS que a importação nunca mexe.
const KEEP_STOCK = ['VENDIDO', 'EM_NEGOCIACAO', 'RESERVADO']

interface UnidasState {
  config: UnidasConfig
  map: Record<string, string> // extId → vehicleId
  sig: Record<string, string> // extId → assinatura da última gravação
  last?: UnidasImportResult
}

export interface UnidasImportResult {
  tenantId: string; ok: boolean; feed: number; created: number; updated: number; removed: number
  pending: number; aborted: string | null; error?: string; at: string
}

async function loadState(tenantId: string): Promise<UnidasState | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: unidasStateKey(tenantId) }, select: { value: true } })
  if (!row) return null
  try {
    const s = JSON.parse(row.value)
    const config = parseUnidasConfig(s.config ?? s)
    return config ? { config, map: s.map ?? {}, sig: s.sig ?? {}, last: s.last } : null
  } catch { return null }
}

async function saveState(tenantId: string, s: UnidasState) {
  const key = unidasStateKey(tenantId)
  const value = JSON.stringify({ ...s, config: serializeUnidasConfig(s.config) })
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value, tenantId, group: 'site', description: 'Importação Unidas Seminovos' }, update: { value } })
}

/** Lojas com a importação da Unidas ligada. */
export async function unidasTenants(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ tenantId: string }[]>`
    SELECT "tenantId" FROM system_settings
    WHERE key LIKE 't:%:site:unidas:v1' AND "tenantId" IS NOT NULL
      AND COALESCE((value::jsonb #>> '{config,enabled}'), (value::jsonb ->> 'enabled')) = 'true'`
  return rows.map((r) => r.tenantId)
}

export async function unidasConfigFor(tenantId: string): Promise<UnidasConfig | null> {
  const rows = await prisma.$queryRaw<{ c: string | null }[]>`
    SELECT COALESCE(value::jsonb -> 'config', value::jsonb)::text AS c FROM system_settings WHERE key = ${unidasStateKey(tenantId)} LIMIT 1`
  try { return rows[0]?.c ? parseUnidasConfig(JSON.parse(rows[0].c)) : null } catch { return null }
}

const PER_PAGE = 100

/** Uma passada completa numa ordenação (pagina pelo Offset). */
async function fetchPass(estado: string, markup: UnidasMarkupTier[], deadline: number, order: string): Promise<{ items: UnidasItem[]; total: number }> {
  const out: UnidasItem[] = []
  let total = 0
  for (let offset = 0; offset < 20_000; offset += PER_PAGE) {
    if (Date.now() > deadline) throw new Error('Tempo esgotado lendo a Unidas.')
    const res = await fetch(unidasSearchUrl(estado, offset, PER_PAGE, order), {
      cache: 'no-store', signal: AbortSignal.timeout(30_000),
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (AutoDrive-Estoque)' },
    })
    if (!res.ok) throw new Error(`Unidas respondeu HTTP ${res.status}`)
    const j = await res.json() as { data?: { totalRegistros?: number; data?: UnidasApiCar[] } }
    total = Math.max(total, j.data?.totalRegistros ?? 0)
    const list = j.data?.data ?? []
    for (const c of list) { const it = unidasItem(c, markup); if (it) out.push(it) }
    if (list.length < PER_PAGE || offset + PER_PAGE >= total + PER_PAGE) break
  }
  return { items: dedupeUnidas(out), total }
}

/**
 * Lê o estoque do estado. A ordenação "Destaques" pode mudar entre páginas e
 * pular carros: se faltar mais de 1%, completa com uma segunda passada por preço.
 */
async function fetchUnidas(estado: string, markup: UnidasMarkupTier[], deadline: number): Promise<{ items: UnidasItem[]; total: number }> {
  const a = await fetchPass(estado, markup, deadline, 'Destaques')
  if (a.items.length >= a.total * 0.99) return a
  const b = await fetchPass(estado, markup, deadline, 'MenorPreco')
  return { items: dedupeUnidas([...a.items, ...b.items]), total: Math.max(a.total, b.total) }
}

/** Loja Unidas → loja parceira (Cadastros › Lojas parceiras), com cidade e UF. */
async function ensureStores(tenantId: string, stores: UnidasStore[]): Promise<Map<string, string>> {
  const refs = stores.map((s) => `${UNIDAS_STORE_PREFIX}${s.code}`)
  const existing = await prisma.supplier.findMany({ where: { tenantId, sourceRef: { in: refs } }, select: { id: true, sourceRef: true } })
  const out = new Map(existing.map((e) => [e.sourceRef!.slice(UNIDAS_STORE_PREFIX.length), e.id]))
  for (const s of stores) {
    if (out.has(s.code)) continue
    const row = await prisma.supplier.create({
      data: {
        tenantId, kind: 'VEICULOS', name: unidasStoreName(s), sourceRef: `${UNIDAS_STORE_PREFIX}${s.code}`,
        city: s.city, state: s.uf, notes: `${UNIDAS_PARTNER_NAME} — loja ${s.code}. Criada pela importação automática.`,
      },
      select: { id: true },
    })
    out.set(s.code, row.id)
  }
  return out
}

function vehicleFields(it: UnidasItem, storeId: string | undefined) {
  return {
    brand: it.brand || null, model: it.model || null, version: it.version || null,
    year: it.year ?? it.modelYear, modelYear: it.modelYear, km: it.km,
    ...(it.plate ? { plate: it.plate } : {}),
    salePrice: it.price, promoPrice: null, isPromo: false,
    fuel: it.fuel, transmission: it.transmission, color: it.color, vehicleType: it.vehicleType,
    mainPhotoUrl: it.photos[0] ?? null,
    originType: 'PARTNER', partnerStoreId: storeId ?? null,
  }
}

/** Tira do site os carros da Unidas (pausa ou saída da fonte); preserva os em venda. */
async function deactivate(tenantId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0
  const r = await prisma.vehicle.updateMany({ where: { tenantId, id: { in: ids }, active: true, stockStatus: { notIn: KEEP_STOCK as never[] } }, data: { active: false, exitDate: new Date() } })
  return r.count
}

export async function runUnidasImport(tenantId: string, opts: { deadlineMs?: number } = {}): Promise<UnidasImportResult> {
  const deadline = Date.now() + (opts.deadlineMs ?? 250_000)
  const base: UnidasImportResult = { tenantId, ok: false, feed: 0, created: 0, updated: 0, removed: 0, pending: 0, aborted: null, at: new Date().toISOString() }
  const state = await loadState(tenantId)
  if (!state?.config.enabled) return { ...base, aborted: 'Importação da Unidas desligada.' }
  let result = base
  try {
    // Pausado em Site › Configurações: some tudo do site e não importa.
    if (await isFeedPartnerBlocked(tenantId, UNIDAS_REF)) {
      const removed = await deactivate(tenantId, Object.values(state.map))
      result = { ...base, ok: true, removed, aborted: 'Parceiro pausado.' }
      return result
    }

    const fetched = await fetchUnidas(state.config.estado, state.config.markup, deadline)
    const items = fetched.items
    // Leitura incompleta (API instável): não tira carro do site por engano.
    if (fetched.total && items.length < fetched.total * 0.9) {
      result = { ...base, feed: items.length, aborted: `Leitura incompleta da Unidas (${items.length} de ${fetched.total}) — nada foi alterado.` }
      return result
    }
    // Mapa só com veículos que ainda existem.
    const known = Object.values(state.map)
    const alive = known.length ? await prisma.vehicle.findMany({ where: { tenantId, id: { in: known } }, select: { id: true, active: true, stockStatus: true, pricedAt: true, salePrice: true, promoPrice: true, isPromo: true } }) : []
    const byId = new Map(alive.map((v) => [v.id, v]))
    for (const [ext, id] of Object.entries(state.map)) if (!byId.has(id)) { delete state.map[ext]; delete state.sig[ext] }
    const activeIds = new Set(alive.filter((v) => v.active).map((v) => v.id))

    // Mesma placa em várias lojas da Unidas → um anúncio só (o mais barato).
    const one = onePerPlate(items, state.map, activeIds)
    state.map = one.map
    const plan = planFeedSync(one.items, state.map, activeIds)
    if (plan.aborted) { result = { ...base, feed: items.length, aborted: plan.aborted }; return result }
    const stores = await ensureStores(tenantId, [...new Map(one.items.map((i) => [i.store.code, i.store])).values()])
    const unit = await prisma.unit.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    let created = 0, updated = 0

    // Criação em lotes de 100 (veículo + fotos + anúncio do site).
    for (let i = 0; i < plan.create.length && Date.now() < deadline; i += 100) {
      const chunk = plan.create.slice(i, i + 100)
      const rows = await prisma.vehicle.createManyAndReturn({
        data: chunk.map((it) => ({
          tenantId, unitId: unit?.id ?? null, ...vehicleFields(it, stores.get(it.store.code)),
          conditionType: 'USADO', stockStatus: 'DISPONIVEL', active: true, isAvailableForSale: true, entryDate: new Date(),
          notes: `Importado da ${UNIDAS_PARTNER_NAME} (${it.extId}). Preço Unidas R$ ${it.unidasPrice.toLocaleString('pt-BR')}. Anúncio: ${it.sourceUrl}`,
        })) as never,
        select: { id: true },
      })
      const photos = rows.flatMap((r, k) => chunk[k].photos.map((url, o) => ({ vehicleId: r.id, url, order: o, isMain: o === 0 })))
      if (photos.length) await prisma.vehiclePhoto.createMany({ data: photos })
      await prisma.siteListing.createMany({
        data: rows.map((r, k) => ({ tenantId, vehicleId: r.id, title: chunk[k].title || null, publishedAt: chunk[k].photos.length ? new Date() : null })),
        skipDuplicates: true,
      })
      rows.forEach((r, k) => { state.map[chunk[k].extId] = r.id; state.sig[chunk[k].extId] = chunk[k].sig })
      created += rows.length
      await saveState(tenantId, state) // retomável
    }

    // Atualização: só o que mudou (ou voltou para a Unidas).
    for (const { vehicleId, item } of plan.update) {
      if (Date.now() > deadline) break
      const cur = byId.get(vehicleId)
      const revive = cur && !cur.active && !KEEP_STOCK.includes(String(cur.stockStatus ?? ''))
      if (state.sig[item.extId] === item.sig && !revive) continue
      const fields: Record<string, unknown> = vehicleFields(item, stores.get(item.store.code))
      // Preço/promoção definidos à mão no Estoque (pricedAt) valem sobre o da
      // Unidas — só voltam ao preço da importação se o manual ficar abaixo do
      // custo na Unidas (venderia no prejuízo).
      if (cur && keepManualPrice(cur, item.unidasPrice)) { delete fields.salePrice; delete fields.promoPrice; delete fields.isPromo }
      else if (cur?.pricedAt) fields.pricedAt = null
      await prisma.vehicle.update({
        where: { id: vehicleId },
        data: { ...fields, ...(revive ? { active: true, exitDate: null, stockStatus: 'DISPONIVEL' } : {}) } as never,
      })
      await prisma.$transaction([
        prisma.vehiclePhoto.deleteMany({ where: { vehicleId } }),
        prisma.vehiclePhoto.createMany({ data: item.photos.map((url, o) => ({ vehicleId, url, order: o, isMain: o === 0 })) }),
      ])
      state.sig[item.extId] = item.sig
      updated++
    }

    const removed = Date.now() < deadline ? await deactivate(tenantId, plan.remove) : 0
    const pending = Math.max(0, plan.create.length - created)
    result = { ...base, ok: true, feed: one.items.length, created, updated, removed, pending, aborted: pending ? 'Continua na próxima execução (prazo).' : null }
    return result
  } catch (e) {
    result = { ...base, error: e instanceof Error ? e.message : String(e) }
    return result
  } finally {
    state.last = result
    await saveState(tenantId, state).catch((e) => console.error('[unidas] estado não salvo', e))
    // O site (cache de 6 h) mostra o estoque novo na hora.
    await import('./vehicles').then((m) => m.refreshSiteVehicles(tenantId)).catch(() => undefined)
  }
}

/** Contagem para a tela de parceiros (Site › Configurações). */
export async function unidasPartnerCounts(tenantId: string): Promise<{ total: number; onSite: number }> {
  const where = { tenantId, partnerStore: { is: { sourceRef: { startsWith: UNIDAS_STORE_PREFIX } } } }
  const [total, onSite] = await Promise.all([
    prisma.vehicle.count({ where }),
    prisma.vehicle.count({ where: { ...where, active: true, stockStatus: { in: [...SITE_VISIBLE_STOCK] as never[] } } }),
  ])
  return { total, onSite }
}

/** Pausa: tira do site agora todos os carros da Unidas (menos os em venda). */
export async function pauseUnidasVehicles(tenantId: string): Promise<string[]> {
  const rows = await prisma.vehicle.findMany({
    where: { tenantId, active: true, stockStatus: { notIn: KEEP_STOCK as never[] }, partnerStore: { is: { sourceRef: { startsWith: UNIDAS_STORE_PREFIX } } } },
    select: { id: true },
  })
  const ids = rows.map((r) => r.id)
  await deactivate(tenantId, ids)
  return ids
}
