// Cockpit OLX — roda no service worker (importado pelo background.js).
//  • Sincroniza a conta da OLX: anúncios publicados, plano (cota e renovação),
//    visitas/leads por anúncio por DIA e a lista de leads.
//  • Rodízio de CEP — dois modos:
//    "publico" (padrão): segue o público pelo horário. De manhã e à noite a
//      frota fica em bairros residenciais, no horário comercial a maior parte
//      vai para polos de empresas e no fim da tarde para os corredores da
//      volta para casa (agenda e mix em OLX.AGENDA_PADRAO / olxRodizioCfg).
//      Com a leitura hora a hora das visitas o mix de cada faixa se ajusta
//      ao que de fato rende.
//    "48h": troca o CEP 48 h depois de publicado ou da última troca.
//    Nos dois: nunca repete um CEP no mesmo carro dentro do ciclo do plano.
// Fontes (mapeadas em 11/12/2026, sessão logada da OLX):
//  apigw.olx.com.br/mydata/v1/data?status=published  → anúncios + account_plan
//  zelador.olx.com.br/v2/performance/performance-by-ad-container → por anúncio/dia
//  zelador.olx.com.br/performance/leads                → leads (placa, origem, data)
//  busca-cep.olx.com.br/cep/<cep>                       → bairro/cidade
//  Edição: apigw…/mydata/v1/data/edit?listId=X → www2…/desapega (form único)
//          → adquirir…/destaques?action=edition → "Continuar sem destacar"
//          → "Finalizar edição".

const OLXK = { horas: 'olxHoras', horasUlt: 'olxHorasUlt', ads: 'olxAds', dia: 'olxDiaV2', leads: 'olxLeads', sync: 'olxSync', reg: 'olxRodizio', cfg: 'olxRodizioCfg', log: 'olxRodizioLog', nomes: 'olxCepNomes', carros: 'olxCarros' }
const OLX_ALARM = 'olxCockpit'
const OLX_CFG_PADRAO = { ativo: true, modo: 'publico', horas: 48, porRodada: 6, antecipaMin: 40, maxDia: 80, raio: 50, aprender: true, agenda: null }
const OLX_SYNC_MIN = 15 // minutos entre leituras completas da OLX
const olxSleep = (ms) => new Promise((r) => setTimeout(r, ms))
const olxGet = async (k, def) => (await chrome.storage.local.get(k))[k] ?? def
const olxSet = (k, v) => chrome.storage.local.set({ [k]: v })

async function olxLog(texto, tipo = 'info', extra = {}) {
  const log = await olxGet(OLXK.log, [])
  log.unshift({ em: Date.now(), tipo, texto, ...extra })
  await olxSet(OLXK.log, log.slice(0, 400))
}

// ---------- acesso à OLX ----------
// 1º tenta direto do service worker (cookies da sessão); se a OLX recusar,
// faz o mesmo fetch de dentro de uma aba da OLX (contexto da página).
let olxAbaApoio = null
async function olxAbaParaFetch() {
  if (olxAbaApoio) { const t = await chrome.tabs.get(olxAbaApoio).catch(() => null); if (t && /olx\.com\.br/.test(t.url || '')) return t.id }
  const t = await chrome.tabs.create({ url: 'https://conta.olx.com.br/anuncios/publicados', active: false })
  olxAbaApoio = t.id
  for (let i = 0; i < 40; i++) { const x = await chrome.tabs.get(t.id).catch(() => null); if (!x) break; if (x.status === 'complete') break; await olxSleep(500) }
  return t.id
}
async function olxFecharAbaApoio() { if (olxAbaApoio) { chrome.tabs.remove(olxAbaApoio).catch(() => {}); olxAbaApoio = null } }

async function olxJson(url, comSessao = true) {
  try {
    const r = await fetch(url, { credentials: comSessao ? 'include' : 'omit' })
    if (r.ok) { const t = await r.text(); try { return JSON.parse(t) } catch {} }
    else if (!comSessao) throw new Error(`HTTP ${r.status}`)
  } catch (e) { if (!comSessao) throw e }
  const tabId = await olxAbaParaFetch()
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN', args: [url],
    func: async (u) => { try { const r = await fetch(u, { credentials: 'include' }); return r.ok ? await r.json() : { __erro: r.status } } catch (e) { return { __erro: String(e) } } },
  })
  if (!result || result.__erro) throw new Error(`OLX respondeu ${result?.__erro || 'nada'} — confira se a conta está logada no Chrome`)
  return result
}

// ---------- sincronização ----------
const olxDataIso = (t) => OLX.diaIso(new Date(t))
function olxLeadDia(s) { const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : '' }

async function olxSincronizar() {
  const agora = Date.now()
  // 1) anúncios publicados + plano
  const ads = {}; let plano = null
  for (let p = 1; p <= 10; p++) {
    const j = await olxJson(`https://apigw.olx.com.br/mydata/v1/data?status=published&page=${p}&page_size=50&hv=1`)
    if (!Array.isArray(j?.ads)) throw new Error('não consegui ler "Meus anúncios" da OLX (conta deslogada?)')
    if (!plano && j.account_plan) {
      const ap = j.account_plan, ouro = (j.products_balances?.balance_lines || []).find((b) => /OURO|GOLD/i.test(b.product_key + b.product_name))
      plano = { total: ap.total, disponivel: ap.available, ultimaRenovacao: ap.lastRenewDate, proximaRenovacao: ap.nextRenewDate, produto: ap.productKey, ouroTotal: ouro?.initial_balance ?? null, ouroResta: ouro?.current_balance ?? null, contadores: j.counters || null }
    }
    for (const a of j.ads) {
      ads[a.listId] = {
        listId: String(a.listId), adId: String(a.adId || a.legacyAdId || ''), placa: String(a.vehicleTag || a.vehicle_tag || '').toUpperCase(),
        titulo: a.subject || a.title || '', preco: Number(a.price) || 0, km: Number(a.mileage) || 0, zip: OLX.dig(a.zipcode),
        telOculto: a.phone_hidden === true, publicadoEm: a.list_time ? Date.parse(a.list_time) : null, criadoEm: a.orig_list_time ? Date.parse(a.orig_list_time) : null,
        editadoEm: a.status_modified_at ? Date.parse(String(a.status_modified_at).replace(' ', 'T')) : null, thumb: a.url || '', laudo: a.condition_report_status || '',
      }
    }
    if (j.ads.length < 50) break
  }

  // 2) visitas e leads por anúncio, dia a dia (refaz ontem e hoje; 1ª vez, 45 dias)
  const dia = await olxGet(OLXK.dia, {})
  const ultimo = Object.keys(dia).sort().pop()
  const ini = new Date(ultimo ? Date.parse(`${ultimo}T12:00:00`) - 86400e3 : agora - 45 * 86400e3)
  for (let d = new Date(ini); OLX.diaIso(d) <= OLX.diaIso(new Date(agora)); d.setDate(d.getDate() + 1)) {
    const iso = OLX.diaIso(d), porPlaca = {}
    for (let p = 1; p <= 10; p++) {
      const j = await olxJson(`https://zelador.olx.com.br/v2/performance/performance-by-ad-container?page=${p}&field=visits&sort=DESC&startDate=${iso}&endDate=${iso}`)
      const it = j?.leads?.items || []
      for (const x of it) {
        const k = String(x.listId)
        porPlaca[k] = { placa: String(x.vehicleTag || '').toUpperCase(), v: x.visits || 0, chat: x.chat || 0, tel: x.phone || 0, wa: x.whatsapp || 0, mail: x.email || 0, fin: (x.autosFinancing || 0) + (x.autosLeads || 0), topo: x.bump || 0, listId: String(x.listId), titulo: x.title, preco: x.price }
      }
      if (p >= (j?.leads?.totalPages || 1)) break
    }
    dia[iso] = porPlaca
  }
  for (const k of Object.keys(dia).sort().slice(0, -150)) delete dia[k]

  // 2b) leitura hora a hora: a OLX só dá o acumulado do dia, então a diferença
  //     entre duas leituras vai para a hora do meio desse intervalo. Intervalo
  //     maior que 2 h (PC desligado) é descartado para não atribuir errado.
  const horas = await olxGet(OLXK.horas, {}), ult = await olxGet(OLXK.horasUlt, null)
  const hojeIso = OLX.diaIso(new Date(agora)), hojeM = dia[hojeIso] || {}
  const cur = { dia: hojeIso, em: agora, v: {}, l: {} }
  for (const [k, m] of Object.entries(hojeM)) { cur.v[k] = m.v || 0; cur.l[k] = OLX.somaLeads(m) }
  const meiaNoite = Date.parse(`${hojeIso}T00:00:00`)
  const ant = ult && ult.dia === hojeIso ? ult : (agora - meiaNoite <= 2 * 3600e3 ? { dia: hojeIso, em: meiaNoite, v: {}, l: {} } : null)
  if (ant && agora - ant.em <= 2 * 3600e3 && agora > ant.em) {
    const meio = new Date((ant.em + agora) / 2)
    const hk = `${OLX.diaIso(meio)}T${String(meio.getHours()).padStart(2, '0')}`
    for (const k of Object.keys(cur.v)) {
      const dv = Math.max(0, cur.v[k] - (ant.v[k] || 0)), dl = Math.max(0, cur.l[k] - (ant.l[k] || 0))
      if (!dv && !dl) continue
      const b = ((horas[k] ||= {})[hk] ||= { v: 0, l: 0 }); b.v += dv; b.l += dl
    }
  }
  const lim30 = OLX.diaIso(new Date(agora - 30 * 86400e3))
  for (const k of Object.keys(horas)) { for (const hk of Object.keys(horas[k])) if (hk < lim30) delete horas[k][hk]; if (!Object.keys(horas[k]).length) delete horas[k] }

  // 3) leads (últimos 90 dias)
  const leads = await olxGet(OLXK.leads, {})
  const de90 = OLX.diaIso(new Date(agora - 89 * 86400e3)), hoje = OLX.diaIso(new Date(agora))
  for (let p = 1; p <= 10; p++) {
    const j = await olxJson(`https://zelador.olx.com.br/performance/leads?page=${p}&pageSize=100&startDate=${de90}&endDate=${hoje}&sortBy=NEW_HOT_LEADS`)
    for (const l of j?.leads || []) {
      leads[l.leadId] = { id: l.leadId, nome: l.buyerName || '', origem: l.leadsSource || '', dia: olxLeadDia(l.leadReceivedDate), placa: String(l.vehicleTag || '').toUpperCase(), modelo: [l.vehicleBrand, l.vehicleModel].filter(Boolean).join(' '), km: l.mileage, temp: l.leadTemperature || '', visto: !!l.visualized, primeiroVisto: leads[l.leadId]?.primeiroVisto || agora }
    }
    if (p >= (j?.totalPages || 1)) break
  }

  // 4) registro do rodízio (histórico de CEP por placa)
  const reg = await olxGet(OLXK.reg, {})
  const carros = await olxGet(OLXK.carros, {})
  const cepDaPlanilha = {}
  for (const [pasta, c] of Object.entries(carros)) if (c?.placa) cepDaPlanilha[String(c.placa).toUpperCase()] = { cep: OLX.dig(c.cep), pasta }
  const ativos = new Set()
  for (const a of Object.values(ads)) {
    const k = a.listId
    ativos.add(k)
    const pub = a.publicadoEm || agora
    if (!reg[k] && a.placa && reg[a.placa]?.listId === a.listId) { reg[k] = reg[a.placa]; delete reg[a.placa] } // versão 0.68.0 guardava por placa
    let r = reg[k]
    if (!r) {
      const pl = cepDaPlanilha[a.placa]
      const hist = pl?.cep && pl.cep !== a.zip
        ? [{ cep: pl.cep, de: pub, ate: a.editadoEm && a.editadoEm > pub ? a.editadoEm : agora }, { cep: a.zip, de: a.editadoEm && a.editadoEm > pub ? a.editadoEm : agora }]
        : [{ cep: a.zip, de: pub }]
      r = reg[k] = { placa: a.placa, hist, falhas: 0 }
    } else if (OLX.atual(r.hist)?.cep !== a.zip && a.zip) {
      // CEP mudou fora do robô (edição à mão): registra
      OLX.atual(r.hist).ate = agora
      r.hist.push({ cep: a.zip, de: agora, manual: true })
    }
    Object.assign(r, { listId: a.listId, adId: a.adId, titulo: a.titulo, pasta: cepDaPlanilha[a.placa]?.pasta || r.pasta || '', inativo: false })
  }
  for (const k of Object.keys(reg)) if (!/^\d+$/.test(k)) delete reg[k]
  for (const [k, r] of Object.entries(reg)) if (!ativos.has(k) && !r.inativo) { r.inativo = true; const at = OLX.atual(r.hist); if (at && !at.ate) at.ate = agora }

  // 5) nomes dos CEPs que não são da nossa lista
  const nomes = await olxGet(OLXK.nomes, {})
  const todos = new Set(Object.values(reg).flatMap((r) => r.hist.map((h) => OLX.dig(h.cep))))
  for (const c of todos) {
    if (c.length !== 8 || nomes[c] || OLX.cepInfo(c).nosso) continue
    try { const j = await olxJson(`https://busca-cep.olx.com.br/cep/${c}`, false); const x = j?.result || {}; nomes[c] = { bairro: String(x.bairro_distrito || '').replace(/[/.].*$/, '').trim(), cidade: x.localidade || '', rua: x.logradouro || '' } } catch {}
  }

  await chrome.storage.local.remove('olxDia').catch(() => {})
  await chrome.storage.local.set({ [OLXK.horas]: horas, [OLXK.horasUlt]: cur, [OLXK.ads]: ads, [OLXK.dia]: dia, [OLXK.leads]: leads, [OLXK.reg]: reg, [OLXK.nomes]: nomes, [OLXK.sync]: { em: agora, erro: null, plano } })
  return { ads: Object.keys(ads).length, plano }
}

// ---------- troca de CEP de um anúncio ----------
async function olxEsperarAba(tabId, cond, ms) {
  const fim = Date.now() + ms
  while (Date.now() < fim) {
    const t = await chrome.tabs.get(tabId).catch(() => null)
    if (!t) return null
    if (cond(t)) return t
    await olxSleep(1000)
  }
  return null
}

async function olxTrocarCep(r, cep) {
  const tab = await chrome.tabs.create({ url: `https://apigw.olx.com.br/mydata/v1/data/edit?listId=${r.listId}&o=myads-edit`, active: false })
  try {
    let chegou = null
    for (let tentativa = 1; tentativa <= 3 && !chegou; tentativa++) {
      if (tentativa > 1) { await chrome.tabs.reload(tab.id).catch(() => {}); await olxSleep(3000) }
      const form = await olxEsperarAba(tab.id, (t) => /www2\.olx\.com\.br\/desapega/.test(t.url || '') && t.status === 'complete', 60000)
      if (!form) throw new Error('a tela de edição da OLX não abriu')
      await olxSleep(2500)
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['olx-robo.js'] })
      const resp = await chrome.tabs.sendMessage(tab.id, { type: 'olxTrocarCep', cep })
      if (!resp?.ok) throw new Error(resp?.erro || 'o formulário de edição não respondeu')
      r.cepAntesForm = resp.antes || ''
      // "Editando seu anúncio…" às vezes trava: espera 75 s e, se não sair, recarrega e refaz
      chegou = await olxEsperarAba(tab.id, (t) => /adquirir\.olx\.com\.br\/destaques/.test(t.url || ''), 75000)
    }
    if (!chegou) throw new Error('a OLX não concluiu a edição (ficou em "Editando seu anúncio")')
    await olxEsperarAba(tab.id, (t) => t.status === 'complete', 30000)
    await olxSleep(2000)
    const [{ result: fin } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: OLX.finalizarSemDestaque })
    if (!fin?.ok) throw new Error(fin?.erro || 'não finalizei a tela de destaques da edição')
  } finally {
    setTimeout(() => chrome.tabs.remove(tab.id).catch(() => {}), 1500)
  }
  // confere na própria OLX
  for (let i = 0; i < 8; i++) {
    await olxSleep(5000)
    const j = await olxJson('https://apigw.olx.com.br/mydata/v1/data?status=published&page=1&page_size=50&hv=1').catch(() => null)
    let a = j?.ads?.find((x) => String(x.listId) === String(r.listId))
    if (!a && j?.total > 50) { const j2 = await olxJson('https://apigw.olx.com.br/mydata/v1/data?status=published&page=2&page_size=50&hv=1').catch(() => null); a = j2?.ads?.find((x) => String(x.listId) === String(r.listId)) }
    if (a && OLX.dig(a.zipcode) === cep) return true
  }
  throw new Error('a OLX aceitou a edição mas o CEP novo ainda não aparece no anúncio — confiro na próxima rodada')
}

// ---------- rodízio ----------
let olxRodizioRodando = false
const olxNomeCarro = (r, k) => `${r.placa || k}${r.titulo ? ` (${OLX.modeloDe(r.titulo)})` : ''}`

// Plano da faixa: para cada anúncio, o tipo de lugar em que ele deve estar.
async function olxPlanoAgora(cfg, reg, agora = Date.now()) {
  const agenda = cfg.agenda || OLX.AGENDA_PADRAO
  const alvo = OLX.faixaEm(agora + (Number(cfg.antecipaMin) || 0) * 60e3, agenda)
  const ap = OLX.aprender({ dia: await olxGet(OLXK.dia, {}), horas: await olxGet(OLXK.horas, {}), reg, agora })
  const ad = cfg.aprender ? OLX.mixAdaptado(alvo, ap) : { mix: alvo.mix, ajustado: false }
  const carros = Object.entries(reg).filter(([, r]) => !r.inativo && r.listId)
    .map(([k, r]) => ({ k, placa: r.placa, modelo: OLX.modeloDe(r.titulo), cat: OLX.cepInfo(OLX.atual(r.hist)?.cep).cat || null }))
  const dest = OLX.planejar(carros, ad.mix, ap.apt, `${OLX.diaIso(new Date(alvo.inicio))} ${alvo.de}`)
  return { alvo, mix: ad.mix, ajustado: ad.ajustado, dest, ap }
}

async function olxRodizioTick({ forcar = false, soSincronizar = false, chave = null } = {}) {
  if (olxRodizioRodando) return { ok: false, erro: 'o rodízio já está rodando' }
  try { if (typeof olxFocoTab !== 'undefined' && olxFocoTab && !chave) return { ok: false, erro: 'fila de anúncios rodando — o rodízio espera' } } catch {}
  olxRodizioRodando = true
  try {
    const sync0 = await olxGet(OLXK.sync, {})
    if (forcar || soSincronizar || chave || !sync0.em || Date.now() - sync0.em >= OLX_SYNC_MIN * 60e3 - 30e3) {
      await olxSet('olxRodizioAgora', { em: Date.now(), placa: null })
      try { await olxSincronizar() } catch (e) {
        const s = await olxGet(OLXK.sync, {}); await olxSet(OLXK.sync, { ...s, erro: String(e?.message || e), erroEm: Date.now() })
        await olxLog(`Sincronização falhou: ${e?.message || e}`, 'erro')
        return { ok: false, erro: String(e?.message || e) }
      } finally { await olxFecharAbaApoio() }
    }
    if (soSincronizar) return { ok: true }
    const cfg = { ...OLX_CFG_PADRAO, ...(await olxGet(OLXK.cfg, {})) }
    if (!cfg.ativo && !forcar && !chave) return { ok: true, pulado: 'rodízio desligado' }
    const reg = await olxGet(OLXK.reg, {})
    const sync = await olxGet(OLXK.sync, {})
    const cic = OLX.ciclo(sync.plano)
    const agora = Date.now(), prazo = (Number(cfg.horas) || 48) * 3600e3
    const publico = cfg.modo !== '48h'
    const plano = publico ? await olxPlanoAgora(cfg, reg, agora) : null
    if (plano) await olxSet('olxPlano', { em: agora, faixa: { nome: plano.alvo.nome, de: plano.alvo.de, tipo: plano.alvo.tipo, inicio: plano.alvo.inicio }, mix: plano.mix, ajustado: plano.ajustado, dest: plano.dest })

    const catDe = (r) => OLX.cepInfo(OLX.atual(r.hist)?.cep).cat || null
    // troca por tempo (48 h no mesmo CEP) só das 6h às 22h: de madrugada ninguém vê
    const horaAgora = new Date(agora).getHours(), acordado = horaAgora >= 6 && horaAgora < 22
    const vencido = (r) => acordado && agora - (OLX.atual(r.hist)?.de || agora) >= prazo
    const precisa = (k, r) => (publico ? (plano.dest[k] && plano.dest[k] !== catDe(r)) || vencido(r) : vencido(r))
    const devidos = Object.entries(reg)
      .filter(([k, r]) => !r.inativo && r.listId && (chave ? k === String(chave) : precisa(k, r) && (!r.proximaTentativa || agora >= r.proximaTentativa)))
      // primeiro quem está no tipo de lugar errado para a faixa; depois os que venceram o prazo
      .sort((a, b) => (publico ? ((plano.dest[b[0]] !== catDe(b[1])) - (plano.dest[a[0]] !== catDe(a[1]))) : 0) || (OLX.atual(a[1].hist)?.de || 0) - (OLX.atual(b[1].hist)?.de || 0))

    // limite diário de edições (proteção da conta)
    const log0 = await olxGet(OLXK.log, [])
    const hoje0 = new Date(); hoje0.setHours(0, 0, 0, 0)
    let feitasHoje = log0.filter((l) => l.tipo === 'ok' && l.em >= hoje0.getTime()).length
    const lote = devidos.slice(0, chave ? 1 : Math.max(1, Number(cfg.porRodada) || 6))
    let feitos = 0
    for (const [k, r] of lote) {
      if (!chave && feitasHoje >= (Number(cfg.maxDia) || 80)) {
        if (!log0.some((l) => l.limite && l.em >= hoje0.getTime())) await olxLog(`Limite de ${cfg.maxDia} trocas por dia atingido — o rodízio volta amanhã (ajuste em Rodízio de CEP).`, 'aviso', { limite: true })
        break
      }
      const ocup = {}, modelosNaRegiao = {}, carrosNaRegiao = {}
      for (const [kx, x] of Object.entries(reg)) {
        if (x.inativo || kx === k) continue
        const c = OLX.dig(OLX.atual(x.hist)?.cep); if (!c) continue
        ocup[c] = (ocup[c] || 0) + 1
        const rg = OLX.regiaoDe(c)
        ;(modelosNaRegiao[rg] ||= new Set()).add(OLX.modeloDe(x.titulo))
        carrosNaRegiao[rg] = (carrosNaRegiao[rg] || 0) + 1
      }
      const nome = olxNomeCarro(r, k), catAntes = catDe(r)
      const cat = publico ? (plano.dest[k] || catAntes || 'RES') : null
      const opc = { cat, raio: Number(cfg.raio) || 50, perfRegiao: plano?.ap?.perfRegiao, modelo: OLX.modeloDe(r.titulo), modelosNaRegiao, carrosNaRegiao }
      const novo = OLX.escolherCep(r.placa || k, r.hist, cic.inicio, ocup, opc)
      if (!novo) { r.proximaTentativa = Math.min(cic.fim, agora + 6 * 3600e3); await olxLog(`${nome}: já usou todos os CEPs${cat ? ` do tipo ${OLX.CATS[cat].nome}` : ''} neste ciclo — tento de novo mais tarde.`, 'aviso', { chave: k }); reg[k] = r; await olxSet(OLXK.reg, reg); continue }
      const de = OLX.dig(OLX.atual(r.hist)?.cep)
      await olxSet('olxRodizioAgora', { em: Date.now(), placa: nome, de, para: novo, cat, faixa: plano?.alvo?.nome || null })
      try {
        await olxTrocarCep(r, novo)
        const t = Date.now(), at = OLX.atual(r.hist)
        if (at) at.ate = t
        r.hist.push({ cep: novo, de: t, cat: cat || OLX.cepInfo(novo).cat || null, faixa: plano?.alvo?.nome || null })
        r.falhas = 0; r.proximaTentativa = null; r.ultimoErro = null
        feitos++; feitasHoje++
        const motivo = publico ? (catAntes !== cat ? `${catAntes ? OLX.CATS[catAntes].nome : 'fora da lista'} → ${OLX.CATS[cat].nome} (${plano.alvo.nome})` : `${OLX.CATS[cat].nome}, ${cfg.horas} h no mesmo CEP`) : `${cfg.horas} h no mesmo CEP`
        await olxLog(`${nome}: CEP ${OLX.fmtCep(de)} → ${OLX.fmtCep(novo)} · ${motivo}`, 'ok', { chave: k, de, para: novo, cat })
      } catch (e) {
        r.falhas = (r.falhas || 0) + 1
        r.ultimoErro = String(e?.message || e)
        r.proximaTentativa = Date.now() + Math.min(6, r.falhas) * 30 * 60e3
        await olxLog(`${nome}: não troquei o CEP (${r.ultimoErro})`, 'erro', { chave: k })
      }
      reg[k] = r
      await olxSet(OLXK.reg, reg)
    }
    return { ok: true, feitos, devidos: devidos.length }
  } finally {
    olxRodizioRodando = false
    await olxSet('olxRodizioAgora', null)
  }
}

chrome.alarms.create(OLX_ALARM, { periodInMinutes: 5, delayInMinutes: 1 })
chrome.alarms.onAlarm.addListener((a) => { if (a.name === OLX_ALARM) olxRodizioTick().catch(() => {}) })
chrome.runtime.onMessage.addListener((req, _s, responder) => {
  if (req?.type === 'olxCockpitSync') { olxRodizioTick({ soSincronizar: true }).then(responder, (e) => responder({ ok: false, erro: String(e) })); return true }
  if (req?.type === 'olxRodizioAgora') { olxRodizioTick({ forcar: true, chave: req.chave || null }).then(responder, (e) => responder({ ok: false, erro: String(e) })); return true }
  if (req?.type === 'olxRodizioOcupado') { responder({ ocupado: olxRodizioRodando }); return }
})
