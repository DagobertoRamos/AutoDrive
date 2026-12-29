// =============================================================================
// background.js — abre a interface em uma aba no mesmo navegador do AutoConf.
// =============================================================================

// A gravação no Google Contatos mora aqui porque `chrome.identity` não existe
// em content script — o painel do WhatsApp Web precisa pedir por mensagem.
// Também precisamos de feirao-core para normalizar telefone e montar o nome.
try { importScripts('feirao-core.js', 'feirao-resgate.js', 'google-contatos.js') }
catch (e) { console.warn('[feirão] módulos do Google não carregaram:', e) }

// Checklist de entrega técnica (Jotform → aba Contratos do AutoConf).
try { importScripts('checklist-core.js', 'checklist-fluxo.js') }
catch (e) { console.warn('[checklist] módulos não carregaram:', e) }

// Tratamento das fotos dos veículos (site Autodrive → fundo de estúdio).
try { importScripts('fflate.js', 'fotos-core.js') }
catch (e) { console.warn('[fotos] módulo não carregou:', e) }

const PANEL_PATH = 'popup.html'
const TARGET_TAB_KEY = 'autoconfTargetTabId'
const TARGET_WINDOW_KEY = 'autoconfTargetWindowId'
const PANEL_TAB_KEY = 'autoconfPanelTabId'

let panelTabId = null

function isAutoconfUrl(url) {
  return /^https:\/\/app\.autoconf\.com\.br\//.test(url || '')
}

function isPanelUrl(url) {
  return url === chrome.runtime.getURL(PANEL_PATH)
}

async function rememberTargetTab(tab) {
  if (!tab?.id || !isAutoconfUrl(tab.url)) return
  await chrome.storage.local.set({
    [TARGET_TAB_KEY]: tab.id,
    [TARGET_WINDOW_KEY]: tab.windowId ?? null,
    autoconfTargetUpdatedAt: Date.now(),
  })
}

async function focusPanelTab(tabId) {
  if (!tabId) return false
  try {
    const tab = await chrome.tabs.get(tabId)
    if (!tab?.id || !isPanelUrl(tab.url)) return false
    await chrome.tabs.update(tab.id, { active: true })
    if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true })
    panelTabId = tab.id
    await chrome.storage.local.set({ [PANEL_TAB_KEY]: tab.id })
    return true
  } catch (e) {
    return false
  }
}

async function findOpenPanelTab() {
  const stored = await chrome.storage.local.get(PANEL_TAB_KEY)
  if (await focusPanelTab(stored[PANEL_TAB_KEY])) return true
  if (await focusPanelTab(panelTabId)) return true

  const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL(PANEL_PATH) })
  if (tabs[0]?.id) return focusPanelTab(tabs[0].id)
  return false
}

async function openPanel(tab) {
  await rememberTargetTab(tab)

  if (await findOpenPanelTab()) return

  const targetWindowId = tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT
  const targetIndex = typeof tab?.index === 'number' ? tab.index + 1 : undefined
  const created = await chrome.tabs.create({
    windowId: targetWindowId,
    index: targetIndex,
    url: chrome.runtime.getURL(PANEL_PATH),
    active: true,
  })
  panelTabId = created.id ?? null
  if (panelTabId) await chrome.storage.local.set({ [PANEL_TAB_KEY]: panelTabId })
}

chrome.action.onClicked.addListener((tab) => {
  openPanel(tab).catch(() => {})
})

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === panelTabId) {
    panelTabId = null
    chrome.storage.local.remove(PANEL_TAB_KEY)
  }
})

// =============================================================================
// ATUALIZAÇÃO AUTOMÁTICA (chrome.alarms) — roda mesmo com o popup fechado.
// A cada N minutos: acha/abre a aba do AutoConf → garante login (auto-login com
// as credenciais salvas) → busca as negociações do filtro → importa no AutoDrive.
// Liga/desliga vem do popup (AUTO_KEY.enabled). Status fica em LASTRUN_KEY.
// =============================================================================
const AUTO_KEY = 'autoconfAutoRefresh'
const FILTER_KEY = 'autoconfFilters'
const CREDS_KEY = 'autoconfCreds'
const TOKEN_KEY = 'autoconfToken'
const LASTRUN_KEY = 'autoconfLastRun'
const ALARM = 'autoconfAutoUpdate'
const AUTODRIVE = 'https://www.appautodrive.online'
const BATCH_SIZE = 5
const CHECKPOINT_KEY = 'autoconfSyncCheckpoint'
const BACKOFF_KEY = 'autoconfBackoff'

const getLocal = (keys) => new Promise((r) => chrome.storage.local.get(keys, r))
const setLocal = (obj) => new Promise((r) => chrome.storage.local.set(obj, r))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function parseAutoMinutes(v) { const n = Math.floor(Number(String(v || '').replace(',', '.'))); return Number.isFinite(n) && n >= 1 && n <= 1440 ? n : null }

async function setLastRun(ok, message) { await setLocal({ [LASTRUN_KEY]: { at: Date.now(), ok, message } }) }

async function setupAutoAlarm() {
  const st = await getLocal(AUTO_KEY)
  const cfg = st[AUTO_KEY] || {}
  const minutes = parseAutoMinutes(cfg.minutes) || 10
  await chrome.alarms.clear(ALARM)
  if (cfg.enabled === true) chrome.alarms.create(ALARM, { periodInMinutes: minutes, delayInMinutes: minutes })
}

async function findOrCreateAutoconfTab() {
  const tabs = await chrome.tabs.query({ url: 'https://app.autoconf.com.br/*' })
  if (tabs[0]?.id) return tabs[0]
  return await chrome.tabs.create({ url: 'https://app.autoconf.com.br/', active: false })
}

function sendToTab(tabId, msg) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, (resp) => {
      resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : (resp || { ok: false, error: 'sem resposta' }))
    })
  })
}

async function ensureContentScript(tabId) {
  const ping = await sendToTab(tabId, { action: 'loginStatus' })
  if (ping.ok) return true
  try { await chrome.scripting.executeScript({ target: { tabId }, files: ['snapshot.js', 'scanner.js'] }); await sleep(400); return true } catch (e) { return false }
}

// Enxuga o payload igual ao popup (mantém só o que a API lê).
function slimRowForApi(row) {
  const stripRaw = (list) => (list || []).map(({ raw, ...rest }) => rest)
  return {
    externalId: row.externalId, tipo: row.tipo, status: row.status, etapa: row.etapa,
    criadoEm: row.criadoEm, criadoEmIso: row.criadoEmIso, aprovadoEm: row.aprovadoEm, aprovadoEmIso: row.aprovadoEmIso,
    finalizadoEm: row.finalizadoEm, finalizadoEmIso: row.finalizadoEmIso, dataNegociacao: row.dataNegociacao, dataNegociacaoIso: row.dataNegociacaoIso,
    vendedor: row.vendedor, responsavelLista: row.responsavelLista, loja: row.loja,
    cliente: row.cliente, clienteEmail: row.clienteEmail, clienteContato: row.clienteContato, clienteDetalhes: row.clienteDetalhes,
    veiculosSaida: row.veiculosSaida, veiculosEntrada: row.veiculosEntrada, saleAmount: row.saleAmount, purchaseAmount: row.purchaseAmount,
    pagamentos: stripRaw(row.pagamentos), debitos: stripRaw(row.debitos), financeiro: row.financeiro,
    totalPagamentosDetalhe: row.totalPagamentosDetalhe, totalDebitosDetalhe: row.totalDebitosDetalhe, sourceUrl: row.sourceUrl,
    v2Snapshot: row.v2Snapshot || null,
  }
}
function chunkArray(arr, size) { const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out }

async function sendBatch(rows, token, filters, period, acc, tag) {
  try {
    const res = await fetch(`${AUTODRIVE}/api/integrations/autoconf/deals`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-autoconf-token': token },
      body: JSON.stringify({ rows, dryRun: false, filters, period }),
    })
    if (!res.ok) {
      if (res.status >= 500 && rows.length > 1) { const m = Math.ceil(rows.length / 2); await sendBatch(rows.slice(0, m), token, filters, period, acc, tag + 'a'); await sendBatch(rows.slice(m), token, filters, period, acc, tag + 'b'); return }
      acc.errors++; return
    }
    const j = await res.json().catch(() => ({}))
    acc.created += j.created ?? 0; acc.updated += j.updated ?? 0; acc.skipped += j.skipped ?? 0
    acc.unmatchedSeller += j.unmatchedSeller ?? 0; acc.commissionGenerated += j.commissionGenerated ?? 0
  } catch (e) {
    if (rows.length > 1) { const m = Math.ceil(rows.length / 2); await sendBatch(rows.slice(0, m), token, filters, period, acc, tag + 'a'); await sendBatch(rows.slice(m), token, filters, period, acc, tag + 'b'); return }
    acc.errors++
  }
}

async function importRows(rows, token, filters, period) {
  const acc = { created: 0, updated: 0, skipped: 0, unmatchedSeller: 0, commissionGenerated: 0, errors: 0 }
  const batches = chunkArray(rows.map(slimRowForApi), BATCH_SIZE)
  const st = await getLocal(CHECKPOINT_KEY)
  const checkpoint = st[CHECKPOINT_KEY] || null
  let startBatch = 0
  if (checkpoint && checkpoint.period === (period?.periodLabel || '') && checkpoint.totalRows === rows.length) {
    startBatch = checkpoint.nextBatch || 0
    acc.created = checkpoint.acc?.created || 0
    acc.updated = checkpoint.acc?.updated || 0
    acc.skipped = checkpoint.acc?.skipped || 0
    acc.errors = checkpoint.acc?.errors || 0
    acc.unmatchedSeller = checkpoint.acc?.unmatchedSeller || 0
    acc.commissionGenerated = checkpoint.acc?.commissionGenerated || 0
  }
  for (let i = startBatch; i < batches.length; i++) {
    await sendBatch(batches[i], token, filters, period, acc, String(i + 1))
    await setLocal({ [CHECKPOINT_KEY]: { period: period?.periodLabel || '', totalRows: rows.length, nextBatch: i + 1, acc: { ...acc }, at: Date.now() } })
  }
  await chrome.storage.local.remove(CHECKPOINT_KEY)
  return acc
}

let autoRunning = false
async function runAutoUpdate(opts) {
  const force = opts && opts.force === true
  if (autoRunning) return
  autoRunning = true
  try {
    const st = await getLocal([AUTO_KEY, FILTER_KEY, CREDS_KEY, TOKEN_KEY, BACKOFF_KEY])
    const cfg = st[AUTO_KEY] || {}
    const backoff = st[BACKOFF_KEY] || { consecutiveFailures: 0, nextAllowedAt: 0 }
    if (!force && backoff.nextAllowedAt > Date.now()) return
    if (!force && cfg.enabled !== true) return
    const token = st[TOKEN_KEY]
    if (!token) { await setLastRun(false, 'Sem token do AutoDrive salvo.'); return }

    let filters = st[FILTER_KEY] || {}
    // "Mês atual" rola sozinho para o mês corrente a cada execução.
    if (filters.mode === 'current_month') { const d = new Date(); filters = { ...filters, month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` } }

    const tab = await findOrCreateAutoconfTab()
    await sleep(1800) // dá tempo se a aba acabou de abrir
    await ensureContentScript(tab.id)

    // Auto-login se estiver deslogado.
    const creds = st[CREDS_KEY] || {}
    const login = await sendToTab(tab.id, { action: 'ensureLogin', email: creds.email, password: creds.password })
    if (login && login.submitted) {
      await sleep(5000) // espera o POST /login redirecionar
      await ensureContentScript(tab.id)
    }
    // Confirma o estado de login (o content script é re-injetado após o redirect).
    const status = await sendToTab(tab.id, { action: 'loginStatus' })
    if (status && status.ok && status.loggedOut) {
      await setLastRun(false, creds.email ? 'Não logou — confira o login/senha do AutoConf (ou apareceu captcha).' : 'Deslogado e sem login/senha salvos na extensão. Salve as credenciais.')
      return
    }

    const scan = await sendToTab(tab.id, { action: 'scan', dryRun: true, filters })
    if (!scan.ok) { await setLastRun(false, 'Busca falhou: ' + (scan.error || 'verifique o login')); return }
    const rows = scan.res?.rows || []
    if (cfg.autoImport === false) { await setLastRun(true, `Buscou ${rows.length} negociação(ões) — sem importar (importação automática desligada).`); return }
    if (!rows.length) { await setLastRun(true, 'Nada novo para importar no período.'); return }

    const acc = await importRows(rows, token, scan.res.filters, scan.res.period)
    const ok = !acc.errors
    await setLastRun(ok, `Importado: +${acc.created} criadas, ${acc.updated} atualizadas, ${acc.skipped} puladas, ${acc.commissionGenerated} comissões${acc.errors ? `, ${acc.errors} erro(s)` : ''}.`)
    if (ok) await setLocal({ [BACKOFF_KEY]: { consecutiveFailures: 0, nextAllowedAt: 0 } })
    else {
      const failures = (backoff.consecutiveFailures || 0) + 1
      const delayMs = Math.min(failures * failures * 60000, 3600000)
      await setLocal({ [BACKOFF_KEY]: { consecutiveFailures: failures, nextAllowedAt: Date.now() + delayMs } })
    }
  } catch (e) {
    await setLastRun(false, 'Erro: ' + (e?.message || e))
    const st2 = await getLocal(BACKOFF_KEY)
    const b = st2[BACKOFF_KEY] || { consecutiveFailures: 0 }
    const failures = (b.consecutiveFailures || 0) + 1
    const delayMs = Math.min(failures * failures * 60000, 3600000)
    await setLocal({ [BACKOFF_KEY]: { consecutiveFailures: failures, nextAllowedAt: Date.now() + delayMs } })
  } finally {
    autoRunning = false
  }
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) runAutoUpdate()
  if (typeof CHECKLIST !== 'undefined' && a.name === CHECKLIST.ALARME) CHECKLIST.rodadaAutomatica().catch(() => {})
})
const prepararAlarmes = () => {
  setupAutoAlarm().catch(() => {})
  if (typeof CHECKLIST !== 'undefined') CHECKLIST.configurarAlarme().catch(() => {})
}
chrome.runtime.onStartup.addListener(prepararAlarmes)
chrome.runtime.onInstalled.addListener(prepararAlarmes)
prepararAlarmes()

chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
  // Pausa do robô (fandi.js) contada AQUI: com a janela do FANDI oculta (PC bloqueado,
  // janela coberta) o Chrome freia os timers da página — até 1 por minuto — e o
  // preenchimento "parava" no meio (ex.: depois do Sexo, digitando o Celular).
  if (req?.type === 'fandiDormir') {
    setTimeout(() => sendResponse(true), Math.max(0, Math.min(Number(req.ms) || 0, 30000)))
    return true
  }
  // fandi.js pede a janela do robô na frente (lista do cadastro não pegou): mesma cutucada do alarme, na hora.
  if (req?.type === 'fandiTrazerFrente') {
    getLocal(FANDI_ROBO_ATUAL).then((st) => fandiRoboAcordar(st[FANDI_ROBO_ATUAL])).catch(() => {}).finally(() => sendResponse(true))
    return true
  }
  // FANDI (fandi.js): fichas do AutoDrive para o preenchimento automático.
  if (req?.type === 'fandiApi') {
    (async () => {
      // Resultado da ficha (enviada ou não) leva o fim do registro do robô: dá para ver de longe o que houve.
      if (req.caminho === '/api/integrations/fandi/retorno' && req.corpo && !req.corpo.relatorio) {
        const relatorio = await fandiRelatorioRecente().catch(() => null)
        if (relatorio) req = { ...req, corpo: { ...req.corpo, relatorio } }
      }
      return fandiApi(req)
    })().then(async (resp) => {
      // Resultado da ficha que o robô deste PC está fazendo → libera o robô para a próxima.
      if (req.caminho === '/api/integrations/fandi/retorno') {
        // A ficha terminou (enviada ou não): o preenchimento automático acaba aqui.
        const at = (await getLocal('fandiAtivo')).fandiAtivo
        if (at && req.corpo && at.tentativa === req.corpo.tentativa) await setLocal({ fandiAtivo: null })
        const env = (await getLocal(FANDI_ENVIANDO))[FANDI_ENVIANDO]
        if (env && req.corpo && env.tentativa === req.corpo.tentativa) await setLocal({ [FANDI_ENVIANDO]: null })
        await fandiRoboViuRetorno(req.corpo, resp).catch(() => {})
      }
      sendResponse(resp)
    }).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  // Leads Unidas (unidas-crm.js): chamadas ao AutoDrive e abertura no WhatsApp.
  if (req?.type === 'unidasSync' || req?.type === 'unidasContato' || req?.type === 'unidasAgenda' || req?.type === 'unidasImportar') {
    unidasApi(req).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  // O fandi.js vai clicar em Enviar: se o quadro sumir depois (o FANDI troca de página), o background avisa o AutoDrive.
  if (req?.type === 'fandiEnviando') {
    setLocal({ [FANDI_ENVIANDO]: { tentativa: req.tentativa || null, parcelas: req.parcelas ?? null, valorParcela: req.valorParcela ?? null, valorTexto: req.valorTexto || null, operacaoId: req.operacaoId || null, em: Date.now() } })
      .then(() => { setTimeout(() => fandiEnviandoConcluir().catch(() => {}), FANDI_ENVIANDO_MS + 500); sendResponse({ ok: true }) })
    return true
  }
  if (req?.type === 'fandiEnviandoCancelar') {
    getLocal(FANDI_ENVIANDO).then(async (st) => {
      const env = st[FANDI_ENVIANDO]
      if (env && env.tentativa === (req.tentativa || null)) await setLocal({ [FANDI_ENVIANDO]: null })
      sendResponse({ ok: true })
    })
    return true
  }
  if (req?.type === 'fandiMinhaAba') {
    // acomp = esta é a aba do robô que lê o monitor (pode entrar sozinha no FANDI quando não há ficha em andamento).
    getLocal('fandiAcompAba').then((st) => sendResponse({ ok: true, tabId: _sender?.tab?.id ?? null, windowId: _sender?.tab?.windowId ?? null, acomp: !!(st.fandiAcompAba && st.fandiAcompAba.tabId === _sender?.tab?.id) }))
    return true
  }
  if (req?.type === 'fandiAcompAgora') { fandiAcompTick(true).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e) })); return true }
  if (req?.type === 'fandiLoginSalvar') {
    // Login do FANDI fica só neste PC (chrome.storage.local); nunca vai para o AutoDrive.
    const dados = { usuario: String(req.usuario || '').trim().slice(0, 120), senha: String(req.senha || ''), auto: req.auto !== false }
    getLocal('fandiLogin').then((st) => {
      const antes = st.fandiLogin || {}
      if (!req.senha && antes.senha) dados.senha = antes.senha // campo em branco = mantém a senha salva
      return setLocal({ fandiLogin: dados, fandiLoginErro: null, fandiLoginTent: [] })
    }).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e) }))
    return true
  }
  if (req?.type === 'fandiLoginEstado') {
    getLocal(['fandiLogin', 'fandiLoginErro']).then((st) => sendResponse({ ok: true, usuario: (st.fandiLogin || {}).usuario || '', temSenha: !!(st.fandiLogin || {}).senha, auto: (st.fandiLogin || {}).auto !== false, erro: st.fandiLoginErro || null }))
    return true
  }
  if (req?.type === 'fandiRoboEstado') {
    getLocal([FANDI_ROBO_CFG, FANDI_ROBO_ATUAL, FANDI_ROBO_LAST, 'fandiAcompUltima']).then((st) => sendResponse({ ok: true, cfg: st[FANDI_ROBO_CFG] || { ativo: false, maquina: '' }, atual: st[FANDI_ROBO_ATUAL] || null, ultima: st[FANDI_ROBO_LAST] || null, acomp: st.fandiAcompUltima || null }))
    return true
  }
  if (req?.type === 'fandiRoboSalvar') {
    getLocal(FANDI_ROBO_CFG).then((st) => setLocal({ [FANDI_ROBO_CFG]: { ...(st[FANDI_ROBO_CFG] || {}), ativo: !!req.ativo, maquina: String(req.maquina || '').slice(0, 60), ...(typeof req.acompanhar === 'boolean' ? { acompanhar: req.acompanhar } : {}) } }))
      .then(() => fandiRoboAlarme()).then(() => (req.ativo ? fandiRoboTick() : null)).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e) }))
    return true
  }
  if (req?.type === 'unidasDormir') {
    setTimeout(() => sendResponse({ ok: true }), Math.min(Math.max(Number(req.ms) || 0, 0), 5000))
    return true
  }
  if (req?.type === 'unidasRodarAgora') {
    unidasRodadaAuto(true).then(() => getLocal(UNIDAS_LAST_KEY)).then((st) => sendResponse({ ok: true, last: st[UNIDAS_LAST_KEY] || null })).catch((e) => sendResponse({ ok: false, error: String(e) }))
    return true
  }
  if (req?.type === 'unidasFichasVendaAgora') {
    // responde já; a rodada segue sozinha (popup pode fechar)
    unidasFichasVendaRodada(true).catch(() => {})
    sendResponse({ ok: true })
    return true
  }
  if (req?.type === 'unidasFichasVendaEstado') {
    getLocal(UNIDAS_FV_LAST).then((st) => sendResponse({ ok: true, last: st[UNIDAS_FV_LAST] || null, rodando: unidasFvRodando })).catch((e) => sendResponse({ ok: false, error: String(e) }))
    return true
  }
  if (req?.type === 'unidasEmDiaIniciar') {
    unidasEmDiaIniciar().then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'unidasEmDiaEstado') {
    unidasEmDiaEstado().then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'unidasEmDiaConcluir') {
    unidasEmDiaConcluir(req).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'autodriveAbrirWhatsapp') {
    autodriveAbrirWhatsapp(req).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'unidasAbrirWhatsapp') {
    unidasAbrirWhatsapp(req).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'autoConfigChanged') { setupAutoAlarm().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false })); return true }
  if (req?.type === 'runAutoNow') { runAutoUpdate({ force: true }).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false })); return true }
  // Campanha Feirão: o painel do WhatsApp Web pede a tela de campanha.
  if (req?.type === 'abrirCampanha') {
    abrirCampanha(req.hash).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }))
    return true
  }
  // Campanha Feirão: o painel do WhatsApp Web pede para baixar um .vcf.
  // O service worker do MV3 não tem DOM (logo, não tem URL.createObjectURL),
  // por isso o arquivo vai como data: URL — que a API de downloads aceita.
  if (req?.type === 'googleStatus') {
    GOOGLE_CONTATOS.status().then(sendResponse).catch((e) => sendResponse({ conectado: false, motivo: String(e) }))
    return true
  }
  if (req?.type === 'googleConectar') {
    (async () => {
      if (req.clientId) await GOOGLE_CONTATOS.saveCfg({ clientId: String(req.clientId).trim() })
      const a = await GOOGLE_CONTATOS.autorizar({ interativa: true })
      sendResponse(a.ok ? await GOOGLE_CONTATOS.status() : { conectado: false, motivo: a.motivo })
    })().catch((e) => sendResponse({ conectado: false, motivo: String(e) }))
    return true
  }
  if (req?.type === 'googleDesconectar') {
    GOOGLE_CONTATOS.desconectar().then(sendResponse).catch((e) => sendResponse({ ok: false, motivo: String(e) }))
    return true
  }
  if (req?.type === 'googleGravar') {
    gravarNoGoogle({ limite: req.limite || 0, todos: !!req.todos, ids: req.ids || null })
      .then(sendResponse).catch((e) => sendResponse({ ok: false, motivo: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'pedirAuditoria') {
    pedirAuditoria().then(sendResponse).catch((e) => sendResponse({ ok: false, motivo: String(e) }))
    return true
  }
  // --- Tratamento de fotos dos veículos ---------------------------------------
  if (req?.type && req.type.startsWith('foto')) {
    if (typeof FOTOS === 'undefined') { sendResponse({ ok: false, erro: 'módulo de fotos não carregou' }); return true }
    ;(async () => {
      switch (req.type) {
        case 'fotoConfig': return { ok: true, config: await FOTOS.lerCfg() }
        case 'fotoSalvarConfig': return { ok: true, config: await FOTOS.salvarCfg(req.config || {}) }
        case 'fotoEstado': return { ok: true, estado: await FOTOS.lerEstado() }
        case 'fotoFila': return { ok: true, fila: await FOTOS.lerFila(req.limite) }
        case 'fotoAbrirGrupo': return { ok: true, grupoId: await FOTOS.abrirGrupo() }
        case 'fotoPreparar': {
          // Baixar as fotos de vários veículos leva tempo; o painel acompanha
          // pelo estado em storage, igual ao checklist.
          FOTOS.prepararRodada({ limite: req.limite }).catch(() => {})
          return { ok: true, iniciado: true }
        }
        case 'fotoTratar': {
          // Rodada completa: baixar, tratar no chat e publicar. Pode levar
          // muitos minutos, então também responde na hora e reporta pelo log.
          // A recusa precisa chegar ao painel: antes ela voltava "iniciado" e
          // nada abria, sem aviso nenhum.
          const estado = await FOTOS.lerEstado()
          if (estado.rodando && !FOTOS.rodadaMorta(estado)) {
            return {
              ok: false,
              erro: estado.parar
                ? 'A rodada anterior ainda está parando. Aguarde 1 minuto ou clique em Reiniciar.'
                : 'Já existe uma rodada em andamento. Use Parar, ou Reiniciar se ela travou.',
            }
          }
          FOTOS.rodarTratamento({ limite: req.limite }).catch(() => {})
          return { ok: true, iniciado: true }
        }
        case 'fotoAuditar': {
          FOTOS.rodarAuditoria().catch(() => {})
          return { ok: true, iniciado: true }
        }
        case 'fotoParar': return { ok: true, parado: await FOTOS.pedirParada() }
        case 'fotoExemplo': return { ok: true, exemplo: await FOTOS.lerExemplo() }
        case 'fotoSalvarExemplo':
          return { ok: true, resultado: await FOTOS.salvarExemplo(req.dataUrl, req.nome) }
        // Destrava a extensão quando a rodada morreu com `rodando` gravado.
        // Por padrão preserva o progresso de cada carro, para retomar de onde
        // parou; só apaga se o operador pedir explicitamente.
        case 'fotoZerar': return { ok: true, resultado: await FOTOS.zerar(req.apagarProgresso === true) }
        case 'fotoEnviarTratadas':
          return { ok: true, resultado: await FOTOS.enviarTratadas(req.veiculoId, req.urls, { travar: req.travar }) }
        case 'fotoTravar': return { ok: true, resultado: await FOTOS.travar(req.veiculoId, req.travar !== false) }
        case 'fotoRestaurar': return { ok: true, resultado: await FOTOS.restaurar(req.veiculoId) }
        case 'fotoMapaPastas': return { ok: true, mapa: await FOTOS.mapaDePastas() }
        case 'fotoPublicarArquivos': return { ok: true, resultado: await FOTOS.publicarArquivos(req.veiculoId, req.arquivos) }
        default: return { ok: false, erro: `tipo desconhecido: ${req.type}` }
      }
    })()
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, erro: String((e && e.message) || e) }))
    return true
  }

  // --- Checklist de entrega técnica ------------------------------------------
  if (req?.type === 'abrirChecklist') { abrirChecklist().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false })); return true }
  if (req?.type && req.type.startsWith('chk')) {
    if (typeof CHECKLIST === 'undefined') { sendResponse({ ok: false, erro: 'módulo do checklist não carregou' }); return true }
    ;(async () => {
      switch (req.type) {
        case 'chkRodar': {
          // Não esperamos terminar: a rodada pode levar minutos e o painel
          // acompanha pelo estado gravado no storage.
          CHECKLIST.rodar({ form: req.form || 'entrega', dryRun: req.dryRun !== false, desde: req.desde || '', limite: req.limite || 0 }).catch(() => {})
          return { ok: true, iniciado: true }
        }
        case 'chkEstado': return { ok: true, estado: await CHECKLIST.lerEstado() }
        case 'chkRelatorio': return { ok: true, relatorio: await CHECKLIST.relatorio(req.form || 'entrega') }
        case 'chkParar': return await CHECKLIST.parar()
        case 'chkLimparHistorico': return await CHECKLIST.limparHistorico(req.form || null)
        case 'chkSalvarConfig': return await CHECKLIST.salvarConfig(req.config || {})
        case 'chkFormularios': return { ok: true, formularios: Object.values(CHK_CORE.FORMULARIOS).map((f) => ({ chave: f.chave, rotulo: f.rotulo })) }
        case 'chkConfig': {
          const st = await new Promise((r) => chrome.storage.local.get('checklistUltimaAuto', r))
          return { ok: true, config: await CHECKLIST.config(), ultimaAuto: st.checklistUltimaAuto || null }
        }
        default: return { ok: false, erro: 'ação desconhecida: ' + req.type }
      }
    })().then(sendResponse).catch((e) => sendResponse({ ok: false, erro: String(e && e.message || e) }))
    return true
  }
  if (req?.type === 'baixarVcf') {
    baixarTexto(req.conteudo, req.nome, 'text/vcard')
      .then((id) => sendResponse({ ok: true, id }))
      .catch((e) => sendResponse({ ok: false, erro: String(e && e.message || e) }))
    return true
  }
})

// A tela de campanha não enxerga o WhatsApp Web. O service worker faz a ponte:
// acha a aba, pede a varredura ao content script e devolve o resultado.
async function pedirAuditoria() {
  const abas = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
  if (!abas.length) return { ok: false, motivo: 'WhatsApp Web não está aberto' }
  try {
    return await chrome.tabs.sendMessage(abas[0].id, { type: 'auditarAgora' })
  } catch (e) {
    return { ok: false, motivo: 'a aba do WhatsApp Web precisa ser recarregada (F5)' }
  }
}

// =============================================================================
// GOOGLE CONTATOS — gravação de ponta a ponta
//
// Fluxo: pega quem já foi chamado e ainda não está na agenda → grava pela
// People API → guarda o resourceName em cada contato para nunca duplicar.
// O .vcf continua existindo como caminho alternativo; este é o automático.
// =============================================================================

async function gravarNoGoogle({ limite = 0, todos = false, ids = null } = {}) {
  if (typeof GOOGLE_CONTATOS === 'undefined' || typeof FEIRAO === 'undefined') {
    return { ok: false, motivo: 'módulos não carregados no service worker' }
  }
  const config = await FEIRAO.getConfig()
  // pendentesGoogle (e NÃO vcardPendentes): quem já baixou um .vcf tem
  // `contatoSalvo = true` sem estar na agenda, e ficava fora para sempre.
  let pendentes = await FEIRAO.pendentesGoogle({ todos })
  if (ids && ids.length) {
    const alvo = new Set(ids)
    pendentes = pendentes.filter((c) => alvo.has(c.id))
  }
  if (limite > 0) pendentes = pendentes.slice(0, limite)
  if (!pendentes.length) return { ok: true, criados: 0, erros: [], nada: true }

  const entradas = pendentes.map((c) => {
    const tel = FEIRAO.normalizarTelefone(c.telefone)
    return { id: c.id, e164: tel.e164, nome: FEIRAO.nomeContato(c, config), contato: c }
  }).filter((e) => e.e164 && e.nome)

  if (!entradas.length) return { ok: true, criados: 0, erros: [], nada: true }

  const r = await GOOGLE_CONTATOS.salvarContatos(entradas, config, (c) => FEIRAO.nomeContato(c, config))
  if (r.motivo === 'sem_client_id' || r.motivo) {
    if (!r.criados.length) return { ok: false, motivo: r.motivo, criados: 0, erros: r.erros || [] }
  }

  // marca no armazenamento o que realmente entrou no Google
  if (r.criados.length) {
    const q = await FEIRAO.getQueue()
    const porId = new Map(r.criados.map((x) => [x.id, x.resourceName]))
    q.forEach((c) => {
      if (porId.has(c.id)) {
        c.googleResourceName = porId.get(c.id)
        c.contatoSalvo = true
        c.vcardPendente = false
      }
    })
    await FEIRAO.saveQueue(q)
    await FEIRAO.registrarGravacaoAgenda([])   // só carimba a hora da última gravação
  }
  return { ok: !r.erros.length, criados: r.criados.length, erros: r.erros, restantes: pendentes.length - r.criados.length }
}

async function baixarTexto(conteudo, nome, mime) {
  const url = `data:${mime};charset=utf-8,` + encodeURIComponent(String(conteudo || ''))
  return chrome.downloads.download({ url, filename: nome, saveAs: false })
}

// =============================================================================
// CAMPANHA FEIRÃO — abertura da tela de campanha (reaproveita a aba se já existe)
// =============================================================================
const CAMPANHA_PATH = 'campanha.html'
const CHECKLIST_PATH = 'checklist.html'

// Painel do checklist de entrega: reaproveita a aba se já estiver aberta.
async function abrirChecklist() {
  const url = chrome.runtime.getURL(CHECKLIST_PATH)
  const abertas = await chrome.tabs.query({ url: url + '*' })
  if (abertas[0]?.id) {
    await chrome.tabs.update(abertas[0].id, { active: true })
    if (abertas[0].windowId) await chrome.windows.update(abertas[0].windowId, { focused: true })
    return
  }
  await chrome.tabs.create({ url, active: true })
}

async function abrirCampanha(hash) {
  const base = chrome.runtime.getURL(CAMPANHA_PATH)
  const url = hash ? `${base}#${hash}` : base
  // reaproveita a aba já aberta; com hash, navega para a visão pedida
  const abertas = await chrome.tabs.query({ url: base + '*' })
  if (abertas[0]?.id) {
    await chrome.tabs.update(abertas[0].id, { active: true, ...(hash ? { url } : {}) })
    if (abertas[0].windowId) await chrome.windows.update(abertas[0].windowId, { focused: true })
    return
  }
  await chrome.tabs.create({ url, active: true })
}


// =============================================================================
// Leads Unidas — ponte entre o painel no CRM da Unidas e o AutoDrive/WhatsApp.
// Token: o de "Leads Unidas" no popup; vazio = usa o token principal.
// =============================================================================
const UNIDAS_CFG_KEY = 'unidasConfig' // { token, sellerEmail, vendedor, loja }

async function unidasCfg() {
  const st = await getLocal([UNIDAS_CFG_KEY, TOKEN_KEY])
  const c = st[UNIDAS_CFG_KEY] || {}
  return { ...c, token: (c.token || st[TOKEN_KEY] || '').trim() }
}

async function unidasApi(req) {
  const cfg = await unidasCfg()
  if (!cfg.token) return { ok: false, error: 'Falta o token do AutoDrive. Abra o popup da extensão → Leads Unidas.' }
  const headers = { 'Content-Type': 'application/json', 'x-autoconf-token': cfg.token }
  let res
  try {
    if (req.type === 'unidasSync') {
      res = await fetch(`${AUTODRIVE}/api/integrations/unidas/lead`, { method: 'POST', headers, body: JSON.stringify({ lead: req.lead, ficha: req.ficha || null, sellerEmail: cfg.sellerEmail || null }) })
    } else if (req.type === 'unidasImportar') {
      res = await fetch(`${AUTODRIVE}/api/integrations/unidas/leads`, { method: 'POST', headers, body: JSON.stringify({ leads: req.leads || [], sellerEmail: cfg.sellerEmail || null }) })
    } else if (req.type === 'unidasContato') {
      res = await fetch(`${AUTODRIVE}/api/integrations/unidas/contact`, { method: 'POST', headers, body: JSON.stringify(req.payload || {}) })
    } else {
      res = await fetch(`${AUTODRIVE}/api/integrations/unidas/agenda`, { headers })
    }
  } catch (e) {
    return { ok: false, error: 'Sem conexão com o AutoDrive. Confira a internet.' }
  }
  const body = await res.json().catch(() => ({}))
  if (res.status === 401) return { ok: false, error: 'Token recusado pelo AutoDrive. Gere o token do tenant autodrive e salve em Leads Unidas.' }
  if (!res.ok || body.success === false) return { ok: false, error: body.error || `Erro do AutoDrive (HTTP ${res.status}).` }
  return { ok: true, ...body, config: { vendedor: cfg.vendedor || '', loja: cfg.loja || '' } }
}

// Telefone clicado no AutoDrive (lead, lista, respostas prontas): abre na aba do
// WhatsApp Web que já está aberta — uma aba nova derrubaria a sessão da outra.
// Sem WhatsApp Web aberto, segue o link original (como era antes da extensão).
async function autodriveAbrirWhatsapp(req) {
  const [tab] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
  if (!tab) {
    if (req.href) await chrome.tabs.create({ url: req.href, active: true })
    return { ok: true, abaNova: true }
  }
  return unidasAbrirWhatsapp(req)
}

async function unidasAbrirWhatsapp(req) {
  const tel = String(req.telefone || '').replace(/\D/g, '')
  if (tel.length < 10) return { ok: false, error: 'Celular inválido.' }
  let [tab] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })
  const nova = !tab
  if (!tab) tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com/', active: true })
  else await chrome.tabs.update(tab.id, { active: true })
  if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true })

  const msg = { type: 'abrirComTexto', contato: { telefone: req.telefone, nome: req.nome || '' }, texto: req.texto || '' }
  // O painel do WhatsApp Web demora a subir numa aba nova (login, sincronização).
  const limite = Date.now() + (nova ? 60_000 : 15_000)
  while (Date.now() < limite) {
    const r = await sendToTab(tab.id, msg)
    if (r && r.ok) return { ok: true }
    if (r && r.motivo && r.final) return { ok: false, error: r.motivo }
    // Só tenta de novo enquanto o painel ainda não existe. Se a mensagem chegou e
    // a página navegou (link oficial com o texto), não reenvia: duplicaria o texto.
    const aindaSubindo = (r && r.motivo === 'painel ainda carregando') || /Receiving end does not exist|Could not establish connection/i.test(String(r && r.error || ''))
    if (!aindaSubindo) return { ok: true, viaLink: true }
    await sleep(1500)
  }
  return { ok: false, error: 'O WhatsApp Web não respondeu. Confira se ele está conectado (QR code) e tente de novo.' }
}


// =============================================================================
// Leads Unidas — IMPORTAÇÃO AUTOMÁTICA a cada 10 min, das 7h às 21h (este PC).
// Mantém uma aba fixada (pinned, em segundo plano) na tela Gerenciar Leads da
// Ficha Única; a cada rodada recarrega, clica em Filtrar, lê todas as páginas
// e importa no AutoDrive. Depois manda o sinal de vida (OK / DESLOGADO / ERRO)
// — o AutoDrive avisa o vendedor pelo sino/app/push quando a Ficha Única
// desloga, falha ou o PC para de mandar sinal.
// Liga/desliga: popup → Leads Unidas → "Importar automaticamente".
// =============================================================================
const UNIDAS_ALARM = 'unidasAutoImport'
const UNIDAS_TAB_KEY = 'unidasAutoTabId'
const UNIDAS_LAST_KEY = 'unidasAutoLastRun'
const UNIDAS_LISTA = 'https://vendaseminovos.unidas.com.br/crm/gerenciador-de-leads'
// Rodada automática: a cada 10 min, só no horário de trabalho (7h às 21h do PC).
const UNIDAS_INTERVALO_MIN = 10
const UNIDAS_HORA_INICIO = 7
const UNIDAS_HORA_FIM = 21
let unidasRodando = false

async function unidasConfigurarAlarme() {
  const cfg = await unidasCfg()
  await chrome.alarms.clear(UNIDAS_ALARM)
  if (cfg.auto !== false && cfg.token) chrome.alarms.create(UNIDAS_ALARM, { periodInMinutes: UNIDAS_INTERVALO_MIN, delayInMinutes: 1 })
}

function esperarCarregar(tabId, ms = 45_000) {
  return new Promise((resolve) => {
    let fim = null
    const ouvir = (id, info, tab) => {
      if (id !== tabId || info.status !== 'complete') return
      chrome.tabs.onUpdated.removeListener(ouvir); clearTimeout(fim); resolve(tab)
    }
    chrome.tabs.onUpdated.addListener(ouvir)
    fim = setTimeout(() => { chrome.tabs.onUpdated.removeListener(ouvir); chrome.tabs.get(tabId).then(resolve, () => resolve(null)) }, ms)
  })
}

async function unidasAbaAuto() {
  const st = await getLocal(UNIDAS_TAB_KEY)
  const id = st[UNIDAS_TAB_KEY]
  if (id) {
    try {
      const t = await chrome.tabs.get(id)
      if (t) { await chrome.tabs.update(id, { url: UNIDAS_LISTA }); return await esperarCarregar(id) }
    } catch (e) { /* aba fechada: cria outra */ }
  }
  const t = await chrome.tabs.create({ url: UNIDAS_LISTA, active: false, pinned: true })
  await setLocal({ [UNIDAS_TAB_KEY]: t.id })
  return await esperarCarregar(t.id)
}

const deslogadoUrl = (u) => /login\.microsoftonline\.com|login\.live\.com/.test(u || '') || /vendaseminovos\.unidas\.com\.br\/login/.test(u || '')

/** Aba fixa já logada: se caiu no login, entra sozinha e reabre a lista. Null = não entrou. */
async function unidasAbaLogada() {
  let tab = await unidasAbaAuto()
  if (tab && !deslogadoUrl(tab.url)) {
    // sem sessão a Ficha Única troca para /login logo depois de carregar
    await sleep(2500)
    tab = await chrome.tabs.get(tab.id).catch(() => null)
  }
  if (!tab || !deslogadoUrl(tab.url)) return tab
  if (!(await unidasEntrarSozinho(tab.id))) return null
  tab = await unidasAbaAuto()
  return tab && !deslogadoUrl(tab.url) ? tab : null
}

async function unidasPostar(caminho, corpo, cfg) {
  const res = await fetch(`${AUTODRIVE}${caminho}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-autoconf-token': cfg.token }, body: JSON.stringify(corpo),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) throw new Error(body.error || `HTTP ${res.status}`)
  return body
}

async function unidasRodadaAuto(manual = false) {
  if (unidasRodando) return
  const cfg = await unidasCfg()
  if (!cfg.token || (!manual && cfg.auto === false)) return
  const h = new Date().getHours()
  if (!manual && (h < UNIDAS_HORA_INICIO || h >= UNIDAS_HORA_FIM)) return // fora do horário de trabalho: não mexe na Ficha Única
  unidasRodando = true
  const sinal = async (estado, extra = {}) => {
    await setLocal({ [UNIDAS_LAST_KEY]: { at: Date.now(), estado, ...extra } })
    try { await unidasPostar('/api/integrations/unidas/status', { estado, sellerEmail: cfg.sellerEmail || null, ...extra }, cfg) } catch (e) { /* sem internet: o watchdog do AutoDrive percebe */ }
  }
  try {
    let tab = await unidasAbaAuto()
    if (!tab) return await sinal('ERRO', { mensagem: 'A aba da Ficha Única não abriu.' })
    if (deslogadoUrl(tab.url)) {
      // entra sozinha com o login salvo (duas etapas: o código vai para o AutoDrive)
      if (!(await unidasEntrarSozinho(tab.id))) return await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' })
      tab = await unidasAbaAuto()
      if (!tab || deslogadoUrl(tab.url)) return await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' })
    }
    // o script da página demora a subir; tenta por até ~40 s
    let r = null
    for (let i = 0; i < 20; i++) {
      r = await sendToTab(tab.id, { type: 'unidasAutoImportar' })
      if (r && (r.ok || r.deslogado || r.final)) break
      await sleep(2000)
    }
    const atual = await chrome.tabs.get(tab.id).catch(() => null)
    if ((r && r.deslogado) || deslogadoUrl(atual && atual.url)) {
      // a página caiu no login depois de abrir: entra sozinha; a importação fica para a próxima rodada
      if (await unidasEntrarSozinho(tab.id)) return await sinal('OK', { mensagem: 'Entrou de novo sozinha na Ficha Única.' })
      return await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' })
    }
    // falha na lista não impede de salvar na Ficha Única o que veio do AutoDrive
    const erroLista = (!r || !r.ok) ? ((r && (r.motivo || r.error)) || 'Não consegui ler a lista de leads.') : null
    if (erroLista) r = { ok: false, leads: [] }
    let created = 0, updated = 0, precisamFicha = []
    if (r.leads.length) {
      const imp = await unidasPostar('/api/integrations/unidas/leads', { leads: r.leads, sellerEmail: cfg.sellerEmail || null }, cfg)
      created = imp.created || 0; updated = imp.updated || 0
      precisamFicha = Array.isArray(imp.precisamFicha) ? imp.precisamFicha : []
    }
    // Ficha completa (carro, pré-análise, histórico) dos leads novos/alterados: até 6 por rodada
    let fichas = 0
    for (const unidasId of precisamFicha.slice(0, manual ? 25 : 6)) { // "Importar agora" lê mais de uma vez
      try {
        await chrome.tabs.update(tab.id, { url: `https://vendaseminovos.unidas.com.br/crm/lead/${unidasId}` })
        const t3 = await esperarCarregar(tab.id)
        if (deslogadoUrl(t3 && t3.url)) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        let rf = null
        for (let i = 0; i < 15; i++) {
          rf = await sendToTab(tab.id, { type: 'unidasLerFicha' })
          if (rf && rf.final) break
          await sleep(2000)
        }
        if (rf && rf.deslogado) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        if (rf && rf.ok && rf.lead && rf.lead.nome) {
          await unidasPostar('/api/integrations/unidas/lead', { lead: rf.lead, ficha: rf.ficha, sellerEmail: cfg.sellerEmail || null }, cfg)
          fichas++
        }
      } catch (e) { /* tenta de novo na próxima rodada */ }
    }
    // Lead criado no AutoDrive → Ficha Única: acha pelo celular ou cadastra (até 5 por rodada)
    let criados = 0, vinculados = 0, falhasCriar = 0, erroCriar = ''
    try {
      const cr = await fetch(`${AUTODRIVE}/api/integrations/unidas/criar`, { headers: { 'x-autoconf-token': cfg.token } })
      const pedidos = ((await cr.json().catch(() => ({}))).data || []).slice(0, 5)
      for (const p of pedidos) {
        await chrome.tabs.update(tab.id, { url: 'https://vendaseminovos.unidas.com.br/crm/editar-lead' })
        const t5 = await esperarCarregar(tab.id)
        if (deslogadoUrl(t5 && t5.url)) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        let rc = null
        for (let i = 0; i < 15; i++) {
          rc = await sendToTab(tab.id, { type: 'unidasCriarLead', dados: p.dados })
          if (rc && (rc.final || rc.deslogado)) break
          await sleep(2000)
        }
        if (rc && rc.deslogado) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        // a página pode ter recarregado no meio: o código do lead fica na URL
        if (!rc || !rc.final) {
          const tt = await chrome.tabs.get(tab.id).catch(() => null)
          const m = ((tt && tt.url) || '').match(/\/crm\/(?:editar-lead|lead)\/(\d+)/)
          if (m) rc = { ok: true, unidasId: m[1], existia: false }
        }
        const ok = !!(rc && rc.ok && rc.unidasId)
        if (ok) { if (rc.existia) vinculados++; else criados++ }
        else { falhasCriar++; erroCriar = `${p.cliente || 'lead'}: ${(rc && (rc.erro || rc.motivo)) || 'sem resposta da página'}` }
        await unidasPostar('/api/integrations/unidas/criar', { leadId: p.leadId, ok, unidasId: ok ? rc.unidasId : null, existia: !!(rc && rc.existia), erro: ok ? null : erroCriar }, cfg).catch(() => {})
      }
    } catch (e) { falhasCriar++; erroCriar = String(e && e.message || e) }
    const criarTxt = (criados ? ` · ${criados} lead${criados === 1 ? '' : 's'} do AutoDrive cadastrado${criados === 1 ? '' : 's'} na Ficha Única` : '')
      + (vinculados ? ` · ${vinculados} já existia${vinculados === 1 ? '' : 'm'} na Ficha Única (vinculado${vinculados === 1 ? '' : 's'})` : '')
      + (falhasCriar ? ` · ${falhasCriar} lead${falhasCriar === 1 ? '' : 's'} não entr${falhasCriar === 1 ? 'ou' : 'aram'} na Ficha Única (${erroCriar})` : '')
    // AutoDrive → Ficha Única: executa o que foi feito no AutoDrive (até 10 por rodada)
    let feitas = 0, falhas = 0, ultimoErro = ''
    try {
      const fr = await fetch(`${AUTODRIVE}/api/integrations/unidas/fila`, { headers: { 'x-autoconf-token': cfg.token } })
      const fila = ((await fr.json().catch(() => ({}))).data || []).slice(0, 10)
      for (const item of fila) {
        await chrome.tabs.update(tab.id, { url: `https://vendaseminovos.unidas.com.br/crm/lead/${item.unidasId}` })
        const t2 = await esperarCarregar(tab.id)
        if (deslogadoUrl(t2 && t2.url)) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        let rr = null
        for (let i = 0; i < 15; i++) {
          rr = await sendToTab(tab.id, { type: 'unidasExecutarAcao', acao: item.acao })
          if (rr && (rr.final || rr.deslogado)) break
          await sleep(2000)
        }
        if (rr && rr.deslogado) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
        const ok = !!(rr && rr.ok)
        const erroTxt = ok ? null : ((rr && (rr.erro || rr.motivo || rr.error)) || 'sem resposta da página')
        if (ok) feitas++
        else { falhas++; ultimoErro = `${item.cliente || 'lead ' + item.unidasId}: ${erroTxt}` }
        await unidasPostar('/api/integrations/unidas/fila', { leadId: item.leadId, acaoId: item.acao.id, ok, erro: erroTxt }, cfg).catch(() => {})
      }
    } catch (e) { falhas++ }
    // Leads atrasados: lê a lista com o filtro "Atrasados" e manda ao AutoDrive,
    // que avisa o vendedor de cada lead que ficou atrasado desde a última rodada.
    let atrasadosTxt = ''
    try {
      await chrome.tabs.update(tab.id, { url: UNIDAS_LISTA })
      const t4 = await esperarCarregar(tab.id)
      if (deslogadoUrl(t4 && t4.url)) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
      let ra = null
      for (let i = 0; i < 20; i++) {
        ra = await sendToTab(tab.id, { type: 'unidasListarAtrasados' })
        if (ra && (ra.ok || ra.deslogado || ra.final)) break
        await sleep(2000)
      }
      if (ra && ra.deslogado) { await sinal('DESLOGADO', { mensagem: 'A Ficha Única pediu login.' }); return }
      if (ra && ra.ok) {
        const lista = (ra.leads || []).map((l) => ({ unidasId: l.unidasId, nome: l.nome, telefone: l.telefone, midia: l.midia, etapa: l.etapa }))
        const resp = await unidasPostar('/api/integrations/unidas/atrasados', { leads: lista, sellerEmail: cfg.sellerEmail || null }, cfg)
        await setLocal({ unidasAtrasadosUltima: { at: Date.now(), total: lista.length, novos: resp.novos || 0 } })
        atrasadosTxt = ` · ${lista.length} atrasado${lista.length === 1 ? '' : 's'}` + (resp.novos ? ` (${resp.novos} novo${resp.novos === 1 ? '' : 's'}, avisado no AutoDrive)` : '')
      } else atrasadosTxt = ' · não li os atrasados: ' + ((ra && (ra.motivo || ra.error)) || 'sem resposta da página')
    } catch (e) { atrasadosTxt = ' · atrasados: ' + String(e && e.message || e).slice(0, 80) }
    // devolve a aba fixa para a lista padrão (sem o filtro "Atrasados")
    chrome.tabs.update(tab.id, { url: UNIDAS_LISTA }).catch(() => {})
    await sinal(erroLista ? 'ERRO' : 'OK', { created, updated, mensagem: (erroLista ? `Lista: ${erroLista}` : `${r.leads.length} leads lidos`) + (fichas ? ` · ${fichas} fichas completas` : '') + ((precisamFicha.length - fichas) > 0 ? ` (faltam ${precisamFicha.length - fichas})` : '') + (feitas || falhas ? ` · ${feitas} atualizações salvas na Ficha Única${falhas ? `, ${falhas} com erro (${ultimoErro})` : ''}` : '') + criarTxt + atrasadosTxt })
  } catch (e) {
    await sinal('ERRO', { mensagem: String(e && e.message || e).slice(0, 200) })
  } finally {
    unidasRodando = false
  }
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === UNIDAS_ALARM) unidasRodadaAuto().finally(() => unidasEmDiaAutoTalvez().catch(() => {})) })
chrome.runtime.onStartup.addListener(() => unidasConfigurarAlarme().catch(() => {}))
chrome.runtime.onInstalled.addListener(() => unidasConfigurarAlarme().catch(() => {}))
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[UNIDAS_CFG_KEY]) unidasConfigurarAlarme().catch(() => {}) })
unidasConfigurarAlarme().catch(() => {})


// =============================================================================
// Fichas de Venda (Ficha Única) → negociações UNIDAS no AutoDrive.
// 1x ao dia (depois das 8h, até 21h; alarme confere de hora em hora) e no botão
// "Importar fichas de venda agora" do popup. Lê a lista de VAUT e de VAUF, abre
// as fichas novas, as que mudaram de situação e as que ainda não terminaram
// (CRV entregue / cancelada / reprovada não são relidas), e manda o texto da
// tela ao AutoDrive (/api/integrations/unidas/fichas-venda), que grava a
// negociação com todos os serviços e pagamentos e liga ao lead.
// Usa a mesma aba fixa dos leads e espera a rodada dos leads terminar.
// =============================================================================
const UNIDAS_FV_ALARM = 'unidasFichasVenda'
const UNIDAS_FV_LAST = 'unidasFichasVendaUltima' // { at, dia, estado, mensagem, ... }
const UNIDAS_FV_LISTA = 'https://vendaseminovos.unidas.com.br/ficha/minhas-fichas-de-venda'
const UNIDAS_FV_HORA = 8
let unidasFvRodando = false
const diaLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

async function unidasFvAlarme() {
  const cfg = await unidasCfg()
  await chrome.alarms.clear(UNIDAS_FV_ALARM)
  if (cfg.token && cfg.fichasVenda !== false) chrome.alarms.create(UNIDAS_FV_ALARM, { periodInMinutes: 60, delayInMinutes: 2 })
}

async function unidasFvIr(tabId, url) {
  await chrome.tabs.update(tabId, { url })
  const t = await esperarCarregar(tabId)
  return t
}

async function unidasFvPedir(tabId, msg, tentativas = 20) {
  let r = null
  for (let i = 0; i < tentativas; i++) {
    r = await sendToTab(tabId, msg)
    if (r && (r.final || r.deslogado)) break
    await sleep(2000)
  }
  return r
}

// DANFE: roda NO MUNDO DA PÁGINA (a própria página chama a API com a sessão dela;
// a extensão não lê token nenhum). Clica em cada "Download DANFE" das notas que
// faltam, pega da resposta o link assinado do PDF e BLOQUEIA o download/aba
// durante a captura (nada é salvo no PC). O AutoDrive baixa o PDF pelo link.
function fvDanfesNaPagina(jaTem) {
  const norm = (s) => String(s || '').trim().replace(/^0+(?=\d)/, '')
  const tem = new Set((jaTem || []).map(norm))
  const botoes = [...document.querySelectorAll('button')].filter((b) => /Download DANFE/i.test(b.textContent || ''))
  const oSend = XMLHttpRequest.prototype.send, oClick = HTMLAnchorElement.prototype.click, oOpen = window.open, oFetch = window.fetch
  let esperando = null
  const entregar = (txt) => { if (esperando) { const f = esperando; esperando = null; f(txt) } }
  XMLHttpRequest.prototype.send = function (...a) {
    this.addEventListener('load', () => { try { if (/notas-fiscais\/danfe/i.test(this.responseURL)) entregar(typeof this.response === 'string' ? this.response : JSON.stringify(this.response)) } catch (e) {} })
    return oSend.apply(this, a)
  }
  window.fetch = function (...a) {
    const p = oFetch.apply(this, a)
    try { const u = String(a[0] && a[0].url || a[0]); if (/notas-fiscais\/danfe/i.test(u)) p.then((r) => r.clone().text()).then(entregar).catch(() => {}) } catch (e) {}
    return p
  }
  HTMLAnchorElement.prototype.click = function () { /* captura: não baixa */ }
  window.open = function () { return null }
  const restaurar = () => { XMLHttpRequest.prototype.send = oSend; HTMLAnchorElement.prototype.click = oClick; window.open = oOpen; window.fetch = oFetch }
  return (async () => {
    const danfes = [], erros = []
    try {
      for (const b of botoes) {
        const cab = b.closest('[class*="nota-fiscal__header"]') || b.parentElement
        const txt = (cab && cab.innerText) || ''
        const m = txt.match(/NF\s+([0-9A-Za-z-]+)/)
        if (!m || m[1] === '-') continue
        const numero = m[1]
        if (tem.has(norm(numero))) continue
        const ref = /Placa:/i.test(txt) ? 'VEICULO' : /despachante/i.test(txt) ? 'DESPACHANTE' : ((txt.split(/\n/).map((x) => x.trim()).filter((x) => x && !/^(description|arrow_downward|Download DANFE)$/i.test(x) && !/^NF\s/.test(x))[0]) || 'OUTRA')
        const resp = new Promise((res) => { const meu = (t) => res(t); esperando = meu; setTimeout(() => { if (esperando === meu) entregar(null) }, 15000) })
        b.click()
        const corpo = await resp
        if (!corpo) { erros.push(`NF ${numero}: a Unidas não respondeu`); continue }
        let j = null
        try { j = JSON.parse(corpo) } catch (e) {}
        const item = j && Array.isArray(j.data) ? j.data[0] : null
        const url = item && typeof item.urlFile === 'string' ? item.urlFile : null
        const b64 = item && typeof item.NfDanfe === 'string' && item.NfDanfe.length < 2800000 ? item.NfDanfe : null
        if (!url && !b64) { erros.push(`NF ${numero}: sem PDF na resposta`); continue }
        danfes.push({ numero, referencia: ref.slice(0, 60), ...(url ? { url } : { base64: b64 }) })
        tem.add(norm(numero))
        await new Promise((r) => setTimeout(r, 400))
      }
    } finally { restaurar() }
    return { danfes, erro: erros.join('; ') || null }
  })()
}

async function unidasFvCapturarDanfes(tabId, jaTem) {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: fvDanfesNaPagina, args: [jaTem || []] })
    return (r && r.result) || { danfes: [] }
  } catch (e) { return { danfes: [], erro: String(e && e.message || e).slice(0, 120) } }
}

async function unidasFichasVendaRodada(manual = false) {
  const cfg = await unidasCfg()
  if (!cfg.token) return { ok: false, error: 'Falta o token do AutoDrive (Leads Unidas).' }
  const st = await getLocal(UNIDAS_FV_LAST)
  const last = st[UNIDAS_FV_LAST] || {}
  const h = new Date().getHours()
  if (!manual) {
    if (cfg.fichasVenda === false) return { ok: false, pulou: true }
    if (h < UNIDAS_FV_HORA || h >= UNIDAS_HORA_FIM) return { ok: false, pulou: true }
    if (last.dia === diaLocal() && last.estado === 'OK') return { ok: false, pulou: true }
  }
  if (unidasFvRodando) return { ok: false, error: 'Já está importando as fichas de venda.' }
  unidasFvRodando = true
  // a rodada dos leads usa a mesma aba: espera ela terminar (até ~5 min)
  for (let i = 0; i < 60 && unidasRodando; i++) await sleep(5000)
  if (unidasRodando) { unidasFvRodando = false; return { ok: false, error: 'A importação dos leads ainda está rodando; tente de novo em alguns minutos.' } }
  unidasRodando = true
  const fim = async (estado, mensagem, extra = {}) => {
    const info = { at: Date.now(), dia: diaLocal(), estado, mensagem, manual, ...extra }
    await setLocal({ [UNIDAS_FV_LAST]: info })
    unidasPostar('/api/integrations/unidas/fichas-venda', { fichas: [], fim: info }, cfg).catch(() => {})
    return { ok: estado === 'OK', ...info }
  }
  try {
    const tab = await unidasAbaLogada()
    if (!tab) return await fim('DESLOGADO', 'A Ficha Única pediu login e não consegui entrar sozinha.')
    // 1) o que o AutoDrive já tem
    const kr = await fetch(`${AUTODRIVE}/api/integrations/unidas/fichas-venda`, { headers: { 'x-autoconf-token': cfg.token } })
    const kb = await kr.json().catch(() => ({}))
    if (!kr.ok || kb.success === false) return await fim('ERRO', kb.error || `AutoDrive respondeu HTTP ${kr.status}.`)
    const conhecidas = new Map((kb.data || []).map((x) => [x.codigo, x]))
    // 2) lista de VAUT e VAUF
    const lista = []
    for (const unidade of ['VAUT', 'VAUF']) {
      const t = await unidasFvIr(tab.id, UNIDAS_FV_LISTA)
      if (deslogadoUrl(t && t.url)) return await fim('DESLOGADO', 'A Ficha Única pediu login.')
      const r = await unidasFvPedir(tab.id, { type: 'unidasFvListar', unidade })
      if (r && r.deslogado) return await fim('DESLOGADO', 'A Ficha Única pediu login.')
      if (!r || !r.ok) return await fim('ERRO', `Lista ${unidade}: ${(r && (r.motivo || r.error)) || 'sem resposta da página'}`)
      lista.push(...(r.fichas || []))
    }
    // 3) quais abrir: novas, situação mudou, ou ainda em andamento
    const fechada = (s) => /cancel|reprov|crv entregue/i.test(s || '')
    const abrir = lista.filter((c) => {
      const k = conhecidas.get(c.codigo)
      if (!k) return true
      if ((k.situacao || '') !== (c.situacao || '')) return true
      if (k.ignorada) return false // ficha de outro vendedor, sem mudança
      if (k.faltaDanfe) return true // nota autorizada sem o PDF no AutoDrive
      return !fechada(c.situacao) || manual && !k.leadId
    })
    let criadas = 0, atualizadas = 0, iguais = 0, erros = 0, ligadas = 0, ignoradas = 0, notas = 0, falhasDanfe = [], apagadas = (kb.apagadas || []).length, recomeco = (kb.recomeco && kb.recomeco.negociacoes) || 0, falhas = []
    let lote = []
    const enviar = async () => {
      if (!lote.length) return
      const r = await unidasPostar('/api/integrations/unidas/fichas-venda', { fichas: lote, sellerEmail: cfg.sellerEmail || null }, cfg)
      criadas += r.criadas || 0; atualizadas += r.atualizadas || 0; iguais += r.iguais || 0; ignoradas += r.ignoradas || 0; apagadas += r.apagadas || 0; erros += r.erros || 0; ligadas += r.ligadasAoLead || 0; notas += r.danfes || 0; falhasDanfe.push(...(r.errosDanfe || []))
      for (const x of r.resultados || []) if (x.acao === 'erro') falhas.push(`${x.codigo}: ${x.erro}`)
      lote = []
    }
    for (const c of abrir.slice(0, 60)) {
      const t = await unidasFvIr(tab.id, `https://vendaseminovos.unidas.com.br/ficha/minha-ficha-detalhamento/${c.codigo}`)
      if (deslogadoUrl(t && t.url)) { await enviar(); return await fim('DESLOGADO', 'A Ficha Única pediu login.') }
      let r = await unidasFvPedir(tab.id, { type: 'unidasFvLerFicha' }, 15)
      if (r && !r.deslogado && (!r.ok || !r.ficha)) {
        // ficha recém-editada às vezes não termina de carregar: recarrega 1x
        await unidasFvIr(tab.id, `https://vendaseminovos.unidas.com.br/ficha/minha-ficha-detalhamento/${c.codigo}`)
        r = await unidasFvPedir(tab.id, { type: 'unidasFvLerFicha' }, 15)
      }
      if (r && r.deslogado) { await enviar(); return await fim('DESLOGADO', 'A Ficha Única pediu login.') }
      if (!r || !r.ok || !r.ficha) { falhas.push(`${c.codigo}: ${(r && (r.motivo || r.error)) || 'não li a ficha'}`); continue }
      // PDFs das notas autorizadas que o AutoDrive ainda não tem (botão "Download DANFE")
      let danfes = []
      if (/Download DANFE/i.test(r.ficha.texto || '')) {
        const cap = await unidasFvCapturarDanfes(tab.id, (conhecidas.get(c.codigo) || {}).danfes || [])
        danfes = cap.danfes || []
        if (cap.erro) falhasDanfe.push(`${c.codigo}: ${cap.erro}`)
      }
      lote.push({ ...r.ficha, unidade: c.unidade, ...(danfes.length ? { danfes } : {}) })
      if (lote.length >= (danfes.length ? 2 : 5)) await enviar()
    }
    await enviar()
    chrome.tabs.update(tab.id, { url: UNIDAS_LISTA }).catch(() => {})
    const msg = (recomeco ? `${recomeco} negociações antigas da Ficha Única apagadas do AutoDrive · ` : '') + `${lista.length} fichas na Ficha Única (VAUT+VAUF) · ${abrir.length} lidas · ${criadas} novas, ${atualizadas} atualizadas, ${iguais} sem mudança · ${ligadas} ligadas a lead` + (ignoradas ? ` · ${ignoradas} de outros vendedores ignoradas` : '') + (apagadas ? ` · ${apagadas} de outros vendedores apagadas do AutoDrive` : '') + (notas ? ` · ${notas} nota(s) fiscal(is) anexada(s)` : '') + (falhasDanfe.length ? ` · ${falhasDanfe.length} nota(s) sem PDF (${falhasDanfe.slice(0, 2).join('; ')})` : '') + (falhas.length ? ` · ${falhas.length} com erro (${falhas.slice(0, 3).join('; ')})` : '')
    return await fim(falhas.length && !criadas && !atualizadas && !iguais && !ignoradas ? 'ERRO' : 'OK', msg, { total: lista.length, lidas: abrir.length, criadas, atualizadas, iguais, ignoradas, apagadas, erros: falhas.length, ligadas, notas })
  } catch (e) {
    return await fim('ERRO', String(e && e.message || e).slice(0, 200))
  } finally {
    unidasRodando = false
    unidasFvRodando = false
  }
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === UNIDAS_FV_ALARM) unidasFichasVendaRodada().catch(() => {}) })
chrome.runtime.onStartup.addListener(() => unidasFvAlarme().catch(() => {}))
chrome.runtime.onInstalled.addListener(() => unidasFvAlarme().catch(() => {}))
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[UNIDAS_CFG_KEY]) unidasFvAlarme().catch(() => {}) })
unidasFvAlarme().catch(() => {})


// =============================================================================
// Leads Unidas — COLOCAR LEADS EM DIA (botão no painel da Ficha Única e no popup).
// Filtra "Atrasados" na Ficha Única e, lead por lead: resolve a ação pendente
// com 👎 (observação "Insucesso") e agenda Ligação para amanhã às 20:00, eu
// sou o responsável, descrição "Lead em tratamento, nova tentativa realizada".
// Cada lead resolvido vai para a lista de ACOMPANHAMENTO no AutoDrive
// (/api/integrations/unidas/em-dia), que aparece aqui na extensão e no
// AutoDrive até o vendedor fazer o contato e marcar "Feito".
// =============================================================================
const UNIDAS_EMDIA_KEY = 'unidasEmDiaProgresso'
const EMDIA_DESCRICAO = 'Lead em tratamento, nova tentativa realizada'

function amanhaAs20() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(20, 0, 0, 0)
  return d
}

async function emDiaProgresso(p) {
  const st = await getLocal(UNIDAS_EMDIA_KEY)
  const novo = { ...(st[UNIDAS_EMDIA_KEY] || {}), ...p, at: Date.now() }
  await setLocal({ [UNIDAS_EMDIA_KEY]: novo })
  return novo
}

async function unidasEmDiaIniciar() {
  const cfg = await unidasCfg()
  if (!cfg.token) return { ok: false, error: 'Falta o token do AutoDrive. Abra o popup da extensão → Leads Unidas.' }
  const st = await getLocal(UNIDAS_EMDIA_KEY)
  const p = st[UNIDAS_EMDIA_KEY]
  if (p && p.rodando && Date.now() - (p.at || 0) < 10 * 60_000) return { ok: false, error: 'Já estou colocando os leads em dia. Acompanhe o andamento aqui.' }
  await emDiaProgresso({ rodando: true, fase: 'Esperando a importação automática terminar...', total: 0, feitos: 0, falhas: 0, erros: [], inicio: Date.now(), fim: null })
  unidasEmDiaRodar(cfg).catch(async (e) => { await emDiaProgresso({ rodando: false, fase: 'Erro: ' + String(e && e.message || e).slice(0, 200), fim: Date.now() }) })
  return { ok: true }
}

async function unidasEmDiaRodar(cfg) {
  // não disputa a aba com a importação automática
  for (let i = 0; unidasRodando && i < 180; i++) await sleep(1000)
  if (unidasRodando) return emDiaProgresso({ rodando: false, fase: 'A importação automática não terminou. Tente de novo em alguns minutos.', fim: Date.now() })
  unidasRodando = true
  try {
    await emDiaProgresso({ fase: 'Procurando os leads atrasados na Ficha Única...' })
    const tab = await unidasAbaLogada()
    if (!tab) return emDiaProgresso({ rodando: false, fase: 'A Ficha Única pediu login. Entre de novo e clique outra vez.', fim: Date.now() })
    const listar = async () => {
      let r = null
      for (let i = 0; i < 20; i++) {
        r = await sendToTab(tab.id, { type: 'unidasListarAtrasados' })
        if (r && (r.ok || r.deslogado || r.final)) break
        await sleep(2000)
      }
      return r
    }
    const quando = amanhaAs20()
    const z = (n) => String(n).padStart(2, '0')
    const quandoTxt = `${z(quando.getDate())}/${z(quando.getMonth() + 1)} às 20:00`
    const tentados = new Set()
    let feitos = 0, falhas = 0, total = 0
    const erros = []
    // Várias passadas: depois de cada uma relê os atrasados (pega a 2ª página
    // e o que sobrou) e trata só quem ainda não foi tentado.
    for (let passada = 1; passada <= 4; passada++) {
      await emDiaProgresso({ fase: passada === 1 ? 'Procurando os leads atrasados na Ficha Única...' : 'Conferindo se ainda há atrasados...' })
      if (passada > 1) { await chrome.tabs.update(tab.id, { url: UNIDAS_LISTA }); await esperarCarregar(tab.id) }
      const r = await listar()
      if (r && r.deslogado) return emDiaProgresso({ rodando: false, feitos, falhas, erros, fase: 'A Ficha Única pediu login. Entre de novo e clique outra vez.', fim: Date.now() })
      if (!r || !r.ok) {
        if (passada === 1) return emDiaProgresso({ rodando: false, fase: 'Não consegui ler os atrasados: ' + ((r && (r.motivo || r.error)) || 'sem resposta da página'), fim: Date.now() })
        break
      }
      const leads = (r.leads || []).filter((l) => !tentados.has(l.unidasId))
      if (!leads.length) break
      total += leads.length
      await emDiaProgresso({ total, fase: `${total} atrasados. Agendando Ligação para ${quandoTxt}...` })
      for (const lead of leads) {
        tentados.add(lead.unidasId)
        await emDiaProgresso({ atual: lead.nome, fase: `Lead ${feitos + falhas + 1} de ${total}: ${lead.nome}` })
        const acao = { id: `emdia-${Date.now()}-${lead.unidasId}`, contato: 'NAO', agendar: { forma: 'LIGACAO', quando: quando.toISOString(), descricao: EMDIA_DESCRICAO } }
        let rr = null
        try {
          await chrome.tabs.update(tab.id, { url: `https://vendaseminovos.unidas.com.br/crm/lead/${lead.unidasId}` })
          const t2 = await esperarCarregar(tab.id)
          if (deslogadoUrl(t2 && t2.url)) {
            // caiu no meio: entra sozinha e este lead volta na próxima passada
            if (await unidasEntrarSozinho(tab.id)) { tentados.delete(lead.unidasId); total--; continue }
            await emDiaProgresso({ rodando: false, feitos, falhas, erros, fase: `A Ficha Única pediu login no meio do caminho (${feitos} feitos). Entre de novo e clique outra vez.`, fim: Date.now() }); return }
          for (let k = 0; k < 15; k++) {
            rr = await sendToTab(tab.id, { type: 'unidasExecutarAcao', acao })
            if (rr && (rr.final || rr.deslogado)) break
            await sleep(2000)
          }
        } catch (e) { rr = { ok: false, erro: String(e && e.message || e) } }
        if (rr && rr.ok) {
          feitos++
          await unidasPostar('/api/integrations/unidas/em-dia', { itens: [lead], agendadoPara: quando.toISOString(), sellerEmail: cfg.sellerEmail || null }, cfg)
            .catch((e) => erros.push(`${lead.nome}: agendado na Ficha Única, mas não entrou na lista do AutoDrive (${e.message})`))
        } else {
          falhas++
          erros.push(`${lead.nome} (${lead.unidasId}): ${(rr && (rr.erro || rr.motivo || rr.error)) || 'sem resposta da página'}`)
        }
        await emDiaProgresso({ feitos, falhas, erros: erros.slice(-20) })
      }
    }
    if (!total) return emDiaProgresso({ rodando: false, total: 0, fase: 'Nenhum lead atrasado na Ficha Única. Tudo em dia!', fim: Date.now() })
    await emDiaProgresso({ rodando: false, atual: null, fim: Date.now(),
      fase: `Pronto: ${feitos} de ${total} leads em dia (Ligação ${quandoTxt}).` + (falhas ? ` ${falhas} com erro: veja abaixo e faça à mão.` : '') })
  } finally {
    unidasRodando = false
    // devolve a aba fixa para a lista
    unidasAbaAuto().catch(() => {})
  }
}

// Em dia AUTOMÁTICO (0.71.0): uma vez por dia, a partir das 20:30 do PC, faz
// sozinho o mesmo que o botão "Colocar leads atrasados em dia". Durante o dia
// os atrasados continuam só sendo avisados (para você ligar); o que sobrar às
// 20:30 é colocado em dia. Se a Ficha Única estiver deslogada ou der erro,
// tenta de novo a cada 10 min até as 23h. Desliga no popup → Leads Unidas.
const UNIDAS_EMDIA_AUTO_KEY = 'unidasEmDiaAutoDia'
const UNIDAS_EMDIA_AUTO_INICIO = 20 * 60 + 30 // 20:30
const UNIDAS_EMDIA_AUTO_FIM = 23 * 60 // 23:00
async function unidasEmDiaAutoTalvez() {
  const cfg = await unidasCfg()
  if (!cfg.token || cfg.auto === false || cfg.emDiaAuto === false) return
  const agora = new Date()
  const min = agora.getHours() * 60 + agora.getMinutes()
  if (min < UNIDAS_EMDIA_AUTO_INICIO || min >= UNIDAS_EMDIA_AUTO_FIM) return
  const z = (n) => String(n).padStart(2, '0')
  const hoje = `${agora.getFullYear()}-${z(agora.getMonth() + 1)}-${z(agora.getDate())}`
  const st = await getLocal([UNIDAS_EMDIA_AUTO_KEY, UNIDAS_EMDIA_KEY])
  if (st[UNIDAS_EMDIA_AUTO_KEY] === hoje) return
  const p = st[UNIDAS_EMDIA_KEY]
  if (p && p.rodando && Date.now() - (p.at || 0) < 10 * 60_000) return
  await emDiaProgresso({ rodando: true, automatico: true, fase: 'Em dia automático das 20:30: esperando a importação terminar...', total: 0, feitos: 0, falhas: 0, erros: [], inicio: Date.now(), fim: null })
  await unidasEmDiaRodar(cfg).catch(async (e) => { await emDiaProgresso({ rodando: false, fase: 'Erro: ' + String(e && e.message || e).slice(0, 200), fim: Date.now() }) })
  const fim = (await getLocal(UNIDAS_EMDIA_KEY))[UNIDAS_EMDIA_KEY] || {}
  const travou = /login|Não consegui|não terminou|Erro:/i.test(fim.fase || '')
  if (!travou) await setLocal({ [UNIDAS_EMDIA_AUTO_KEY]: hoje })
  await emDiaProgresso({ fase: '[automático] ' + (fim.fase || '') + (travou ? ' Tento de novo em 10 min.' : '') })
}

async function unidasEmDiaEstado() {
  const cfg = await unidasCfg()
  const st = await getLocal(UNIDAS_EMDIA_KEY)
  let lista = null, erroLista = null
  if (cfg.token) {
    try {
      const res = await fetch(`${AUTODRIVE}/api/integrations/unidas/em-dia`, { headers: { 'x-autoconf-token': cfg.token } })
      const b = await res.json().catch(() => ({}))
      if (res.ok && b.success) lista = b.data || []
      else erroLista = b.error || `HTTP ${res.status}`
    } catch (e) { erroLista = 'Sem conexão com o AutoDrive.' }
  } else erroLista = 'Falta o token do AutoDrive.'
  return { ok: true, progresso: st[UNIDAS_EMDIA_KEY] || null, lista, erroLista, config: { vendedor: cfg.vendedor || '', loja: cfg.loja || '' } }
}

async function unidasEmDiaConcluir(req) {
  const cfg = await unidasCfg()
  if (!cfg.token) return { ok: false, error: 'Falta o token do AutoDrive.' }
  try {
    await unidasPostar('/api/integrations/unidas/em-dia', { concluir: { unidasId: req.unidasId || null, leadId: req.leadId || null }, observacao: req.observacao || null, vendedor: cfg.vendedor || null }, cfg)
    return { ok: true }
  } catch (e) { return { ok: false, error: String(e && e.message || e) } }
}


// =============================================================================
// FANDI — fichas do AutoDrive para o painel do fandi.js (mesmo token dos Leads Unidas).
// =============================================================================
async function fandiApi(req) {
  const cfg = await unidasCfg()
  if (!cfg.token) return { ok: false, error: 'Falta o token do AutoDrive. Abra o popup da extensão → Leads Unidas.' }
  const caminho = String(req.caminho || '')
  if (!caminho.startsWith('/api/integrations/fandi/')) return { ok: false, error: 'Caminho inválido.' }
  let res
  try {
    res = await fetch(`${AUTODRIVE}${caminho}`, {
      method: req.metodo === 'POST' ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'x-autoconf-token': cfg.token },
      body: req.metodo === 'POST' ? JSON.stringify(req.corpo || {}) : undefined,
    })
  } catch (e) { return { ok: false, error: 'Sem conexão com o AutoDrive. Confira a internet.' } }
  const body = await res.json().catch(() => ({}))
  if (res.status === 401) return { ok: false, error: 'Token recusado pelo AutoDrive.' }
  if (!res.ok || body.success !== true) return { ok: false, error: body.error || (res.ok ? 'O AutoDrive ainda não tem a rota do FANDI (falta o merge/deploy).' : `Erro do AutoDrive (HTTP ${res.status}).`) }
  return { ok: true, ...body }
}


// =============================================================================
// ROBÔ FANDI — este PC executa as fichas mandadas de qualquer lugar.
//
// Liga no popup (FANDI → "Robô FANDI neste PC"). A cada ~30 s consulta a fila do
// AutoDrive (/api/integrations/fandi/fila): avisa que está vivo e, se estiver
// livre, recebe a próxima ficha, abre o FANDI numa janela própria e o fandi.js
// faz o resto (#autodrive=… → preenche e envia). O resultado volta pelo /retorno
// (o mesmo do disparo manual) e o robô fica livre para a próxima.
//  - Uma ficha por vez. Sem progresso em 4 min (FANDI deslogado?) ou sem
//    resultado em 20 min → avisa "não enviada" e segue (nunca repete sozinho).
//  - A janela do robô fecha 1 min depois de um envio OK; numa falha fica aberta
//    para alguém conferir (fecha quando chegar a próxima ficha).
// =============================================================================
const FANDI_ROBO_CFG = 'fandiRoboCfg'      // { ativo, maquina }
const FANDI_ROBO_ATUAL = 'fandiRoboAtual'  // { tentativa, cliente, codigo, inicio, windowId }
const FANDI_ROBO_LAST = 'fandiRoboUltima'  // { at, ok, msg, naFila }
const FANDI_ROBO_FECHAR = 'fandiRoboFechar' // { windowId, em }
const FANDI_ROBO_ALARM = 'fandiRobo'
const FANDI_ROBO_SEM_PROGRESSO_MS = 4 * 60 * 1000
const FANDI_ROBO_MAX_MS = 20 * 60 * 1000
let fandiRoboRodando = false

async function fandiRoboCfg() { return (await getLocal(FANDI_ROBO_CFG))[FANDI_ROBO_CFG] || { ativo: false, maquina: '' } }

async function fandiRoboAlarme() {
  const cfg = await fandiRoboCfg()
  if (cfg.ativo) chrome.alarms.create(FANDI_ROBO_ALARM, { periodInMinutes: 0.5, delayInMinutes: 0.1 })
  else chrome.alarms.clear(FANDI_ROBO_ALARM)
  fandiRoboTelaAcesa(!!cfg.ativo)
}

// Robô ligado = monitor sempre aceso neste PC. Com o monitor apagado (energia do
// Windows, 10 min sem uso) o Chrome trata a janela do FANDI como oculta: as listas
// do cadastro (vínculo, ramo, banco, tipo de conta) não abrem e a ficha falha.
function fandiRoboTelaAcesa(ligar) {
  try { if (ligar) chrome.power.requestKeepAwake('display'); else chrome.power.releaseKeepAwake() } catch (e) { /* sem permissão power */ }
}

async function fandiRoboRetorno(tentativa, enviado, motivo, relatorio = null) {
  return fandiApi({ metodo: 'POST', caminho: '/api/integrations/fandi/retorno', corpo: { tentativa, enviado, motivo, ...(relatorio ? { relatorio } : {}) } })
}

/** Mantém a janela do robô viva e o script do FANDI andando mesmo com a janela oculta. */
/** Últimas 25 linhas do registro desta ficha (desde o início da ficha do robô, se houver). */
async function fandiRelatorioRecente() {
  const st = await getLocal(['fandiRelatorio', FANDI_ROBO_ATUAL, 'fandiAtivo'])
  const ini = (st[FANDI_ROBO_ATUAL] && st[FANDI_ROBO_ATUAL].inicio) || (st.fandiAtivo && st.fandiAtivo.inicio) || 0
  const rel = (st.fandiRelatorio || []).filter((x) => x.t >= ini).slice(-25)
  return rel.length ? rel.map((x) => ({ t: x.t, msg: String(x.msg || '').slice(0, 400), ok: x.ok !== false, frame: String(x.frame || '').slice(0, 40) })) : null
}

async function fandiRoboAcordar(atual) {
  if (!atual || !atual.windowId) return
  const win = await chrome.windows.get(atual.windowId).catch(() => null)
  if (!win) return
  // Janela coberta (ex.: outro programa maximizado por cima) conta como oculta para o Chrome:
  // as listas do cadastro não abrem. Durante a ficha, a janela do robô volta para a frente.
  await chrome.windows.update(atual.windowId, { ...(win.state === 'minimized' ? { state: 'normal' } : {}), focused: true }).catch(() => {})
  const tabs = await chrome.tabs.query({ windowId: atual.windowId }).catch(() => [])
  for (const tab of tabs) {
    if (tab.autoDiscardable !== false) chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {})
    chrome.tabs.sendMessage(tab.id, { type: 'fandiAcordar' }).catch(() => {})
  }
}

async function fandiRoboLiberar(atual, ok, msg) {
  await setLocal({ [FANDI_ROBO_ATUAL]: null, [FANDI_ROBO_LAST]: { at: Date.now(), ok, msg } })
  if (ok && atual && atual.windowId) await setLocal({ [FANDI_ROBO_FECHAR]: { windowId: atual.windowId, em: Date.now() + 60 * 1000 } })
  else if (atual && atual.windowId) await setLocal({ fandiRoboJanelaFalha: atual.windowId }) // fica aberta para conferir
}

/** Chamado pelo fandiApi quando o fandi.js avisa o resultado da ficha que o robô está fazendo. */
async function fandiRoboViuRetorno(corpo, resp) {
  const atual = (await getLocal(FANDI_ROBO_ATUAL))[FANDI_ROBO_ATUAL]
  if (!atual || !corpo || corpo.tentativa !== atual.tentativa) return
  const quem = [atual.codigo, atual.cliente].filter(Boolean).join(' · ')
  const msg = corpo.enviado ? `Enviada ao FANDI: ${quem}` : `NÃO enviada (${quem}): ${corpo.motivo || 'sem motivo'}`
  await fandiRoboLiberar(atual, !!corpo.enviado && resp && resp.ok, msg)
  setTimeout(() => fandiRoboTick().catch(() => {}), 3000) // já pega a próxima da fila
  // Ficha acabou de entrar no FANDI: lê o monitor logo (liga a operação e mostra "na fila/em análise").
  if (corpo.enviado) setTimeout(() => fandiAcompTick(true).catch(() => {}), 20000)
}

const FANDI_ENVIANDO = 'fandiEnviando'   // { tentativa, parcelas, valorParcela, valorTexto, operacaoId, em }
const FANDI_ENVIANDO_MS = 25 * 1000 // > os 15 s que o fandi.js espera a tela sair das condições

/**
 * O fandi.js clicou em Enviar e o quadro dele sumiu antes de avisar o AutoDrive (o FANDI troca de página
 * no envio). Sem aviso de erro em 12 s = a ficha entrou: avisa o AutoDrive e pede a leitura do monitor,
 * que liga a operação e confirma o status (se não entrou, o acompanhamento mostra).
 */
async function fandiEnviandoConcluir() {
  const env = (await getLocal(FANDI_ENVIANDO))[FANDI_ENVIANDO]
  if (!env || Date.now() - env.em < FANDI_ENVIANDO_MS) return
  await setLocal({ [FANDI_ENVIANDO]: null })
  if (!env.tentativa) return
  const relatorio = await fandiRelatorioRecente().catch(() => null)
  const corpo = { tentativa: env.tentativa, enviado: true, parcelas: env.parcelas, valorParcela: env.valorParcela, operacaoId: env.operacaoId || null, ...(relatorio ? { relatorio } : {}) }
  const resp = await fandiApi({ metodo: 'POST', caminho: '/api/integrations/fandi/retorno', corpo })
  const msg = resp && resp.ok
    ? `Enviada para análise no FANDI${env.parcelas ? ` — ${env.parcelas}x` : ''}${env.valorTexto ? ` de R$ ${env.valorTexto}` : ''}. O AutoDrive foi avisado.`
    : `Enviei ao FANDI, mas não consegui avisar o AutoDrive: ${(resp && resp.error) || 'sem resposta'}`
  const st = await getLocal(['fandiRelatorio', 'fandiAtivo'])
  await setLocal({ fandiRelatorio: [...(st.fandiRelatorio || []), { t: Date.now(), frame: 'background', msg, ok: !!(resp && resp.ok) }].slice(-80) })
  if (st.fandiAtivo && st.fandiAtivo.tentativa === env.tentativa) await setLocal({ fandiAtivo: null })
  await fandiRoboViuRetorno(corpo, resp).catch(() => {})
}

/**
 * O FANDI está logado (o monitor respondeu): a "senha recusada" ficou para trás e não pode segurar a fila.
 * Se a senha salva estiver mesmo errada, a próxima queda de sessão trava de novo depois de uma tentativa.
 */
async function fandiSoltarTravaLogin() {
  if (!(await getLocal('fandiLoginErro')).fandiLoginErro) return
  await setLocal({ fandiLoginErro: null, fandiLoginTent: [], [FANDI_ROBO_LAST]: { at: Date.now(), ok: true, msg: 'O FANDI está logado de novo: o robô voltou a pegar as fichas da fila.' } })
  setTimeout(() => fandiRoboTick().catch(() => {}), 1000)
}

async function fandiRoboTick() {
  await fandiEnviandoConcluir().catch(() => {})
  if (fandiRoboRodando) return
  fandiRoboRodando = true
  try {
    const cfg = await fandiRoboCfg()
    if (!cfg.ativo) return
    const st = await getLocal([FANDI_ROBO_ATUAL, FANDI_ROBO_FECHAR, 'fandiAtivo', 'fandiRelatorio', 'fandiLoginErro'])

    // Janela de um envio OK: fecha depois de 1 min.
    const fechar = st[FANDI_ROBO_FECHAR]
    if (fechar && Date.now() >= fechar.em) {
      await setLocal({ [FANDI_ROBO_FECHAR]: null })
      chrome.windows.remove(fechar.windowId).catch(() => {})
    }

    // Ficha em andamento: confere progresso e prazo.
    let atual = st[FANDI_ROBO_ATUAL]
    if (atual) {
      const rel = (st.fandiRelatorio || []).filter((x) => x.t >= atual.inicio)
      const ultimo = rel.length ? Math.max(...rel.map((x) => x.t)) : atual.inicio
      const janelaViva = atual.windowId ? await chrome.windows.get(atual.windowId).then(() => true).catch(() => false) : false
      let motivo = null
      if (!janelaViva) motivo = 'a janela do FANDI do robô foi fechada antes de terminar.'
      else if (!rel.length && Date.now() - atual.inicio > FANDI_ROBO_SEM_PROGRESSO_MS) motivo = 'o FANDI não respondeu em 4 min — confira se o FANDI está logado no PC do robô.'
      else if (Date.now() - ultimo > FANDI_ROBO_SEM_PROGRESSO_MS) motivo = `parou em: "${String(rel[rel.length - 1].msg).slice(0, 120)}" — confira a tela do FANDI no PC do robô.`
      else if (Date.now() - atual.inicio > FANDI_ROBO_MAX_MS) motivo = 'não terminou em 20 min — confira a tela do FANDI no PC do robô.'
      if (motivo) {
        await setLocal({ fandiAtivo: null })
        const relatorio = rel.slice(-25).map((x) => ({ t: x.t, msg: String(x.msg || '').slice(0, 400), ok: x.ok !== false, frame: String(x.frame || '').slice(0, 40) }))
        await fandiRoboRetorno(atual.tentativa, false, `Robô: ${motivo}`, relatorio)
        await fandiRoboLiberar(atual, false, `NÃO enviada (${[atual.codigo, atual.cliente].filter(Boolean).join(' · ')}): ${motivo}`)
        atual = null
      } else await fandiRoboAcordar(atual).catch(() => {})
    }

    // Consulta a fila (e avisa que está vivo).
    const cfgT = await unidasCfg()
    if (!cfgT.token) { await setLocal({ [FANDI_ROBO_LAST]: { at: Date.now(), ok: false, msg: 'Falta o token do AutoDrive (Leads Unidas / token principal).' } }); return }
    // Ficha manual em andamento neste PC (painel do FANDI): conta como ocupado.
    const manual = st.fandiAtivo && st.fandiAtivo.ficha && Date.now() - st.fandiAtivo.inicio < FANDI_ROBO_MAX_MS
    // Senha do FANDI recusada: não pega ficha nova até salvarem a certa no popup (senão todas falhariam).
    const semLogin = !!st.fandiLoginErro
    const ocupado = !!atual || !!manual || semLogin
    let res, body
    try {
      res = await fetch(`${AUTODRIVE}/api/integrations/fandi/fila`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-autoconf-token': cfgT.token },
        body: JSON.stringify({ maquina: cfg.maquina || 'PC da loja', ocupado, motivo: atual ? null : semLogin ? 'LOGIN_RECUSADO' : manual ? 'FICHA_MANUAL' : null, tentativa: atual ? atual.tentativa : null, versao: chrome.runtime.getManifest().version }),
      })
      body = await res.json().catch(() => ({}))
    } catch (e) { await setLocal({ [FANDI_ROBO_LAST]: { at: Date.now(), ok: false, msg: 'Sem conexão com o AutoDrive.' } }); return }
    if (!res.ok || body.success !== true) {
      await setLocal({ [FANDI_ROBO_LAST]: { at: Date.now(), ok: false, msg: res.status === 401 ? 'Token recusado pelo AutoDrive.' : (body.error || `AutoDrive respondeu HTTP ${res.status} (a fila ainda não está no ar?)`) } })
      return
    }
    const t = body.tarefa
    // Travado pela senha e com o acompanhamento desligado: lê o monitor a cada 5 min só para saber se o FANDI já está logado.
    if (semLogin && !atual && cfg.acompanhar === false) {
      const ult = (await getLocal(FANDI_ACOMP_LAST))[FANDI_ACOMP_LAST]
      if (!ult || Date.now() - ult.at > 5 * 60 * 1000) setTimeout(() => fandiAcompTick(true).catch(() => {}), 500)
    }
    // Leitura forçada do monitor (envio falhou / "Conferir no FANDI agora"): o AutoDrive confere se a ficha entrou.
    if (!t && body.lerMonitor) setTimeout(() => fandiAcompTick(true).catch(() => {}), 500)
    if (!t) {
      if (semLogin && !atual) await setLocal({ [FANDI_ROBO_LAST]: { at: Date.now(), ok: false, msg: 'Parado: o FANDI recusou a senha salva. Salve a senha certa em Robô FANDI ou entre no FANDI neste PC.', consultaEm: Date.now(), naFila: body.naFila || 0 } })
      else if (!ocupado) {
        const last = (await getLocal(FANDI_ROBO_LAST))[FANDI_ROBO_LAST]
        // Mantém a última mensagem de envio; só marca a hora da consulta.
        await setLocal({ [FANDI_ROBO_LAST]: { ...(last || {}), consultaEm: Date.now(), consultaOk: true, naFila: body.naFila || 0 } })
      }
      return
    }

    // Nova ficha: fecha a janela anterior do robô e abre o FANDI numa janela própria, em primeiro plano
    // (aba escondida tem os timers freados pelo Chrome e o preenchimento ficaria lento demais).
    const anterior = (await getLocal(FANDI_ROBO_FECHAR))[FANDI_ROBO_FECHAR]
    if (anterior) { await setLocal({ [FANDI_ROBO_FECHAR]: null }); chrome.windows.remove(anterior.windowId).catch(() => {}) }
    const ultimaFalha = (await getLocal('fandiRoboJanelaFalha')).fandiRoboJanelaFalha
    if (ultimaFalha) { chrome.windows.remove(ultimaFalha).catch(() => {}); await setLocal({ fandiRoboJanelaFalha: null }) }
    fandiRoboTelaAcesa(true)
    const win = await chrome.windows.create({ url: t.url, focused: true, type: 'normal', state: 'normal', width: 1280, height: 900 })
    await setLocal({
      [FANDI_ROBO_ATUAL]: { tentativa: t.tentativa, cliente: t.cliente || null, codigo: t.codigo || null, inicio: Date.now(), windowId: win.id },
      [FANDI_ROBO_LAST]: { at: Date.now(), ok: true, msg: `Enviando: ${[t.codigo, t.cliente].filter(Boolean).join(' · ')}`, naFila: body.naFila || 0 },
    })
  } finally { fandiRoboRodando = false }
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === FANDI_ROBO_ALARM) fandiRoboTick().catch(() => {}) })
chrome.runtime.onStartup.addListener(() => fandiRoboAlarme().catch(() => {}))
chrome.runtime.onInstalled.addListener(() => fandiRoboAlarme().catch(() => {}))
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[FANDI_ROBO_CFG]) fandiRoboAlarme().catch(() => {}) })
fandiRoboAlarme().catch(() => {})


// =============================================================================
// ROBÔ FANDI — ACOMPANHAMENTO: a cada 1 min (o AutoDrive manda o intervalo) lê o Monitor de Operações do FANDI e
// atualiza o AutoDrive (status, coligadas, histórico, mensagens).
//  - O AutoDrive diz quais análises acompanhar (/api/integrations/fandi/acompanhar).
//  - Nada para acompanhar → não abre nada.
//  - A leitura roda numa aba do FANDI (fandi-monitor.js, só consultas "Obter…"):
//    uma aba do FANDI já aberta ou, sem nenhuma, uma janela minimizada do robô.
//  - Nunca durante o envio de uma ficha (espera o robô ficar livre).
//  - FANDI deslogado → recarrega a aba do robô; o fandi.js entra sozinho (login
//    salvo) e a leitura volta no ciclo seguinte.
// =============================================================================
const FANDI_ACOMP_ALARM = 'fandiAcomp'
const FANDI_ACOMP_LAST = 'fandiAcompUltima' // { at, ok, msg }
const FANDI_ACOMP_TAB = 'fandiAcompAba'     // { tabId, windowId } — janela própria do robô
const FANDI_ACOMP_INTERVALO = 'fandiAcompIntervalo' // minutos entre leituras (o AutoDrive manda; padrão 1)
const FANDI_MONITOR_URL = 'https://grupounidas.fandi.com.br/operacao/monitor'
let fandiAcompRodando = false

async function fandiAcompAlarme() {
  const cfg = await fandiRoboCfg()
  const min = Math.min(30, Math.max(0.5, Number((await getLocal(FANDI_ACOMP_INTERVALO))[FANDI_ACOMP_INTERVALO]) || 1))
  if (cfg.ativo && cfg.acompanhar !== false) {
    const atual = await chrome.alarms.get(FANDI_ACOMP_ALARM).catch(() => null)
    if (!atual || atual.periodInMinutes !== min) chrome.alarms.create(FANDI_ACOMP_ALARM, { periodInMinutes: min, delayInMinutes: Math.min(min, 1) })
  } else chrome.alarms.clear(FANDI_ACOMP_ALARM)
}

const fandiAcompMsg = (ok, msg, extra = {}) => setLocal({ [FANDI_ACOMP_LAST]: { at: Date.now(), ok, msg, ...extra } })
const fandiPing = (tabId) => new Promise((r) => {
  try { chrome.tabs.sendMessage(tabId, { type: 'fandiMonitorPing' }, { frameId: 0 }, (resp) => r(chrome.runtime.lastError ? null : resp)) } catch (e) { r(null) }
})
const fandiEsperar = (ms) => new Promise((r) => setTimeout(r, ms))

const ehLogin = (path) => /\/login|\/mfa|duplo-login|SSOLogin/i.test(path || '')

/** Espera a aba sair do login (o fandi.js entra sozinho com o login salvo) e estar no monitor. */
async function fandiIrAoMonitor(tabId, maxMs = 120000) {
  const fim = Date.now() + maxMs
  const inicio = Date.now()
  let mandou = false, recarregou = false
  while (Date.now() < fim) {
    const p = await fandiPing(tabId)
    // Aba sem o script da extensão (ex.: a extensão foi recarregada/atualizada): recarrega a aba uma vez.
    if (!p && !recarregou && Date.now() - inicio > 8000) {
      recarregou = true
      const tab = await chrome.tabs.get(tabId).catch(() => null)
      if (tab && tab.status === 'complete') await chrome.tabs.update(tabId, { url: FANDI_MONITOR_URL }).catch(() => {})
    }
    if (p && p.ok && !ehLogin(p.path) && !p.senha) {
      if (/\/operacao\/monitor/.test(p.path || '')) return { ok: true }
      if (!mandou) { mandou = true; await chrome.tabs.update(tabId, { url: FANDI_MONITOR_URL }).catch(() => {}) }
    }
    await fandiEsperar(2000)
  }
  const p = await fandiPing(tabId)
  return { ok: false, login: !!(p && (ehLogin(p.path) || p.senha)) }
}

/**
 * Aba do FANDI para a leitura: a janela própria do robô, outra aba do FANDI já aberta (fora
 * da janela de envio) ou, sem nenhuma, abre o FANDI numa janela nova em segundo plano —
 * entra sozinho se pedir login e vai para o monitor (/operacao/monitor).
 */
async function fandiAcompAba(janelaEnvio) {
  const propria = (await getLocal(FANDI_ACOMP_TAB))[FANDI_ACOMP_TAB]
  if (propria && propria.tabId) {
    const tab = await chrome.tabs.get(propria.tabId).catch(() => null)
    if (tab && /fandi\.com\.br/.test(tab.url || '')) {
      const ida = await fandiIrAoMonitor(tab.id, 90000)
      return { tabId: tab.id, propria: true, semResposta: !ida.ok, login: ida.login }
    }
    await setLocal({ [FANDI_ACOMP_TAB]: null })
  }
  const abertas = await chrome.tabs.query({ url: 'https://grupounidas.fandi.com.br/*' })
  for (const t of abertas) {
    if (janelaEnvio && t.windowId === janelaEnvio) continue
    if (ehLogin(t.url)) continue
    if ((await fandiPing(t.id))?.ok) return { tabId: t.id, propria: false }
  }
  // Janela normal sem foco (minimizada o Chrome freia a página e o login fica lento demais).
  const win = await chrome.windows.create({ url: FANDI_MONITOR_URL, focused: false, state: 'normal', type: 'normal', width: 1200, height: 850 })
  const tabId = win.tabs && win.tabs[0] ? win.tabs[0].id : null
  if (!tabId) return null
  await setLocal({ [FANDI_ACOMP_TAB]: { tabId, windowId: win.id } })
  const ida = await fandiIrAoMonitor(tabId, 120000)
  return { tabId, propria: true, semResposta: !ida.ok, login: ida.login }
}

const fandiLer = (tabId, pedido) => new Promise((r) => {
  const t = setTimeout(() => r({ ok: false, error: 'o FANDI demorou mais de 4 min para responder' }), 4 * 60 * 1000)
  chrome.tabs.sendMessage(tabId, { type: 'fandiLerMonitor', ...pedido }, { frameId: 0 }, (x) => { clearTimeout(t); r(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : (x || { ok: false, error: 'sem resposta da aba do FANDI' })) })
})

async function fandiAcompTick(forcar = false) {
  if (fandiAcompRodando) return
  fandiAcompRodando = true
  try {
    const cfg = await fandiRoboCfg()
    if (!forcar && (!cfg.ativo || cfg.acompanhar === false)) return
    const st = await getLocal([FANDI_ROBO_ATUAL, 'fandiAtivo', 'fandiLoginErro'])
    const atual = st[FANDI_ROBO_ATUAL]
    const manual = st.fandiAtivo && st.fandiAtivo.ficha && Date.now() - st.fandiAtivo.inicio < FANDI_ROBO_MAX_MS
    if (atual || manual) { await fandiAcompMsg(true, 'Aguardando o envio de uma ficha terminar para ler o monitor.'); return }

    const lista = await fandiApi({ metodo: 'GET', caminho: '/api/integrations/fandi/acompanhar' })
    if (!lista.ok) { await fandiAcompMsg(false, lista.error || 'AutoDrive não respondeu.'); return }
    const dl = lista.data || {}
    // O AutoDrive decide o intervalo das leituras (ex.: 1 min).
    const intervalo = Number(dl.intervaloMin)
    if (intervalo > 0) {
      const salvo = (await getLocal(FANDI_ACOMP_INTERVALO))[FANDI_ACOMP_INTERVALO]
      if (salvo !== intervalo) { await setLocal({ [FANDI_ACOMP_INTERVALO]: intervalo }); fandiAcompAlarme().catch(() => {}) }
    }
    const itens = dl.itens || []
    // importar: também traz as fichas digitadas à mão no FANDI que o AutoDrive ainda não tem.
    const pedido = { itens, importar: dl.importar === true, conhecidas: dl.conhecidas || [], ignoradas: dl.ignoradas || {} }
    if (!itens.length && !pedido.importar) { await fandiAcompMsg(true, 'Nenhuma ficha do FANDI em aberto para acompanhar.', { fichas: 0 }); return }

    const aba = await fandiAcompAba(atual && atual.windowId)
    if (!aba) { await fandiAcompMsg(false, 'Não consegui abrir o FANDI para ler o monitor.'); return }
    if (aba.semResposta) {
      const cred = (await getLocal('fandiLogin')).fandiLogin
      await fandiAcompMsg(false, st.fandiLoginErro ? 'O FANDI pediu login e a senha salva foi recusada — salve a certa em Robô FANDI.'
        : aba.login ? (cred && cred.usuario && cred.senha ? 'O FANDI pediu login e ainda não entrou (MFA/duplo login?). Confira a janela do FANDI.' : 'O FANDI pediu login: salve o login e a senha do FANDI em Robô FANDI.')
        : 'O FANDI não abriu o monitor a tempo. Tento de novo no próximo ciclo.')
      return
    }
    let resp = await fandiLer(aba.tabId, pedido)
    if (!resp.ok && resp.sessao) {
      // Sessão caiu: recarrega o monitor, o fandi.js entra sozinho e lê de novo neste mesmo ciclo.
      let tabId = aba.tabId
      if (aba.propria) await chrome.tabs.update(tabId, { url: FANDI_MONITOR_URL }).catch(() => {})
      else {
        const win = await chrome.windows.create({ url: FANDI_MONITOR_URL, focused: false, state: 'normal', type: 'normal', width: 1200, height: 850 })
        tabId = win.tabs[0].id
        await setLocal({ [FANDI_ACOMP_TAB]: { tabId, windowId: win.id } })
      }
      await fandiEsperar(3000)
      const ida = await fandiIrAoMonitor(tabId, 120000)
      resp = ida.ok ? await fandiLer(tabId, pedido) : { ok: false, sessao: true, login: ida.login }
    }
    if (!resp.ok) {
      if (resp.sessao) await fandiAcompMsg(false, st.fandiLoginErro ? 'FANDI deslogado e a senha salva foi recusada — salve a certa em Robô FANDI.' : 'O FANDI pediu login e não consegui entrar (login/senha salvos em Robô FANDI?). Tento de novo no próximo ciclo.')
      else await fandiAcompMsg(false, `Leitura do monitor falhou: ${resp.error}`)
      return
    }
    await fandiSoltarTravaLogin()
    const env = await fandiApi({ metodo: 'POST', caminho: '/api/integrations/fandi/acompanhar', corpo: { resultados: resp.resultados } })
    if (!env.ok) { await fandiAcompMsg(false, `AutoDrive recusou a atualização: ${env.error}`); return }
    const d = env.data || {}
    const novas = (d.importadas || 0) + (d.ligadas || 0)
    const partes = [`${itens.length} ficha(s) acompanhada(s)`, `${d.atualizadas || 0} status atualizado(s)`]
    if (d.importadas) partes.push(`${d.importadas} ficha(s) digitada(s) no FANDI importada(s)`)
    if (d.ligadas) partes.push(`${d.ligadas} ligada(s) a fichas que já existiam`)
    if (resp.novasPendentes) partes.push(`faltam ${resp.novasPendentes} para importar`)
    if (d.avisos) partes.push(`${d.avisos} precisa(m) de conferência`)
    await fandiAcompMsg(true, partes.join(' · ') + '.', { fichas: itens.length, atualizadas: d.atualizadas || 0, importadas: d.importadas || 0 })
    // Primeira carga grande: continua em partes enquanto houver progresso.
    if (resp.novasPendentes && novas > 0) setTimeout(() => fandiAcompTick(true).catch(() => {}), 20000)
  } catch (e) {
    await fandiAcompMsg(false, `Erro no acompanhamento: ${String((e && e.message) || e)}`)
  } finally { fandiAcompRodando = false }
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === FANDI_ACOMP_ALARM) fandiAcompTick().catch(() => {}) })
chrome.runtime.onStartup.addListener(() => fandiAcompAlarme().catch(() => {}))
chrome.runtime.onInstalled.addListener(() => fandiAcompAlarme().catch(() => {}))
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[FANDI_ROBO_CFG]) fandiAcompAlarme().catch(() => {}) })
fandiAcompAlarme().catch(() => {})
chrome.windows.onRemoved.addListener(async (wid) => {
  const p = (await getLocal(FANDI_ACOMP_TAB))[FANDI_ACOMP_TAB]
  if (p && p.windowId === wid) await setLocal({ [FANDI_ACOMP_TAB]: null })
})

// =============================================================================
// AUTO-ATUALIZAÇÃO: a extensão é carregada da pasta (sem a loja do Chrome). A cada
// minuto confere a versão do manifest.json NO DISCO; mudou e o robô está livre
// (sem ficha sendo enviada nem leitura do monitor) → recarrega sozinha. Assim uma
// correção publicada na pasta entra no PC do robô sem ninguém clicar em recarregar.
// =============================================================================
const AUTO_UPDATE_ALARM = 'autoUpdate'
async function autoAtualizar() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json') + `?t=${Date.now()}`, { cache: 'no-store' })
    const disco = (await r.json()).version
    const atual = chrome.runtime.getManifest().version
    if (!disco || disco === atual) return
    const st = await getLocal([FANDI_ROBO_ATUAL, 'fandiAtivo', 'olxFilaRodando'])
    const ocupado = !!st[FANDI_ROBO_ATUAL] || !!(st.fandiAtivo && st.fandiAtivo.ficha && Date.now() - st.fandiAtivo.inicio < FANDI_ROBO_MAX_MS) || fandiAcompRodando || fandiRoboRodando
      || (st.olxFilaRodando && Date.now() - st.olxFilaRodando < 20 * 60e3) // renovada a cada carro; 20 min sem renovar = fila parada
      || (typeof olxFocoTab !== 'undefined' && olxFocoTab) || (typeof olxRodizioRodando !== 'undefined' && olxRodizioRodando)
    if (ocupado) return
    await setLocal({ autoUpdateUltimo: { de: atual, para: disco, em: Date.now() } })
    chrome.runtime.reload()
  } catch (e) { /* arquivo no meio da gravação: tenta no próximo minuto */ }
}
chrome.alarms.create(AUTO_UPDATE_ALARM, { periodInMinutes: 1, delayInMinutes: 1 })
chrome.alarms.onAlarm.addListener((a) => { if (a.name === AUTO_UPDATE_ALARM) autoAtualizar() })

// ---- Robô OLX: mantém a aba do anúncio na frente enquanto ele trabalha ----
// Aba escondida/atrás de outra janela é freada pelo Chrome (timers 1×/min) e o
// robô fica lentíssimo. Enquanto houver anúncio rodando, a cada 8 s a aba volta
// a ficar ativa, a janela vem para frente e a tela não apaga.
let olxFocoTab = null, olxFocoTimer = null
async function olxFocar() {
  if (!olxFocoTab) return
  try {
    const t = await chrome.tabs.get(olxFocoTab)
    if (!t.active) await chrome.tabs.update(t.id, { active: true })
    const w = await chrome.windows.get(t.windowId)
    if (!w.focused || w.state === 'minimized') await chrome.windows.update(t.windowId, { focused: true, ...(w.state === 'minimized' ? { state: 'normal' } : {}) })
  } catch { olxPararFoco() }
}
function olxPararFoco() {
  olxFocoTab = null
  if (olxFocoTimer) clearInterval(olxFocoTimer)
  olxFocoTimer = null
  try { chrome.power.releaseKeepAwake() } catch {}
}
chrome.runtime.onMessage.addListener((req) => {
  if (req?.type !== 'olxFoco') return
  if (req.tabId) {
    olxFocoTab = req.tabId
    try { chrome.power.requestKeepAwake('display') } catch {}
    if (!olxFocoTimer) olxFocoTimer = setInterval(olxFocar, 8000)
    olxFocar()
  } else olxPararFoco()
})

// ---- Cockpit OLX: métricas da conta + rodízio de CEP a cada 48 h ----
try { importScripts('olx-ceps.js', 'olx-core.js', 'olx-rodizio.js') }
catch (e) { console.warn('[olx] cockpit não carregou:', e) }

// =============================================================================
// Login automático da Ficha Única (conta Microsoft) — unidas-login.js executa.
// Login/senha ficam só neste PC. Abas autorizadas: as do vendaseminovos e as da
// Microsoft que vieram dele (redirect_uri da Ficha Única), por 15 min.
// Duas etapas: o número que a Microsoft mostra vai para o AutoDrive, que avisa
// o vendedor (sino, app, push e WhatsApp): "confirme o login com o código XX".
// =============================================================================
const UNIDAS_LOGIN_KEY = 'unidasLogin'          // { email, senha, auto }
const UNIDAS_LOGIN_ERRO = 'unidasLoginErro'     // texto: senha recusada → para até salvar de novo
const UNIDAS_LOGIN_TENT = 'unidasLoginTent'     // timestamps dos cliques em "Login conta Microsoft"
const UNIDAS_LOGIN_ULTIMO = 'unidasLoginUltimo' // { at, evento, codigo?, mensagem? } para o popup
const UNIDAS_LOGIN_ABAS = 'unidasLoginAbas'     // (session) { [tabId]: ts }
const UNIDAS_LOGIN_MAX = 3, UNIDAS_LOGIN_JANELA = 20 * 60_000

const ehMicrosoftDaUnidas = (u) => /^https:\/\/login\.microsoftonline\.com\//.test(u || '') && /redirect_uri=https%3A%2F%2Fvendaseminovos\.unidas\.com\.br/i.test(u || '')
async function marcarAbaLogin(tabId) {
  const st = await chrome.storage.session.get(UNIDAS_LOGIN_ABAS)
  const abas = st[UNIDAS_LOGIN_ABAS] || {}
  abas[tabId] = Date.now()
  await chrome.storage.session.set({ [UNIDAS_LOGIN_ABAS]: abas })
}
async function abaDeLogin(tabId) {
  const st = await chrome.storage.session.get(UNIDAS_LOGIN_ABAS)
  const ts = (st[UNIDAS_LOGIN_ABAS] || {})[tabId]
  return !!ts && Date.now() - ts < 15 * 60_000
}
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const u = info.url || ''
  if (ehMicrosoftDaUnidas(u)) marcarAbaLogin(tabId).catch(() => {})
})

async function unidasLoginCred() {
  const st = await getLocal([UNIDAS_LOGIN_KEY, UNIDAS_LOGIN_ERRO])
  const c = st[UNIDAS_LOGIN_KEY] || {}
  const pronto = !!(c.email && c.senha && c.auto !== false && !st[UNIDAS_LOGIN_ERRO])
  return { ...c, pronto, erro: st[UNIDAS_LOGIN_ERRO] || null }
}

async function unidasLoginEvento(req) {
  const evento = String(req.evento || '')
  const codigo = String(req.codigo || '').replace(/\D/g, '').slice(0, 4)
  const mensagem = String(req.mensagem || '').slice(0, 200)
  await setLocal({ [UNIDAS_LOGIN_ULTIMO]: { at: Date.now(), evento, codigo, mensagem } })
  if (evento === 'RECUSADO') await setLocal({ [UNIDAS_LOGIN_ERRO]: mensagem || 'A Microsoft recusou o login salvo.' })
  const cfg = await unidasCfg()
  if (!cfg.token) return
  try { await unidasPostar('/api/integrations/unidas/status', { estado: 'LOGIN', evento, codigo, mensagem, sellerEmail: cfg.sellerEmail || null }, cfg) }
  catch (e) { /* sem internet: o aviso de DESLOGADO cobre */ }
}

/** Aba da rodada caiu no login: deixa o unidas-login.js entrar e espera até 4 min (tempo de aprovar no celular). */
async function unidasEntrarSozinho(tabId) {
  const cred = await unidasLoginCred()
  if (!cred.pronto) return false
  await marcarAbaLogin(tabId)
  const t0 = await chrome.tabs.get(tabId).catch(() => null)
  if (t0 && !deslogadoUrl(t0.url)) return true
  if (t0 && !/vendaseminovos\.unidas\.com\.br\/login/.test(t0.url || '') && !/login\.microsoftonline\.com/.test(t0.url || '')) {
    await chrome.tabs.update(tabId, { url: 'https://vendaseminovos.unidas.com.br/login' })
  }
  const fim = Date.now() + 4 * 60_000
  while (Date.now() < fim) {
    await sleep(3000)
    const t = await chrome.tabs.get(tabId).catch(() => null)
    if (!t) return false
    if (t.status === 'complete' && /^https:\/\/vendaseminovos\.unidas\.com\.br\//.test(t.url || '') && !deslogadoUrl(t.url)) {
      await setLocal({ [UNIDAS_LOGIN_ULTIMO]: { at: Date.now(), evento: 'OK' } })
      return true
    }
    if ((await getLocal(UNIDAS_LOGIN_ERRO))[UNIDAS_LOGIN_ERRO]) return false
  }
  return false
}

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req?.type === 'unidasLoginCtx') {
    (async () => {
      const cred = await unidasLoginCred()
      const tab = sender && sender.tab
      if (!cred.pronto || !tab) return sendResponse({ ok: false })
      const url = tab.url || sender.url || ''
      if (/^https:\/\/vendaseminovos\.unidas\.com\.br\//.test(url)) {
        if (!req.clicar) return sendResponse({ ok: true })
        const st = await getLocal(UNIDAS_LOGIN_TENT)
        const tent = (st[UNIDAS_LOGIN_TENT] || []).filter((t) => Date.now() - t < UNIDAS_LOGIN_JANELA)
        if (tent.length >= UNIDAS_LOGIN_MAX) return sendResponse({ ok: false, motivo: 'limite' })
        tent.push(Date.now())
        await setLocal({ [UNIDAS_LOGIN_TENT]: tent })
        await marcarAbaLogin(tab.id)
        return sendResponse({ ok: true })
      }
      if (/^https:\/\/login\.microsoftonline\.com\//.test(url) && (ehMicrosoftDaUnidas(url) || await abaDeLogin(tab.id))) {
        return sendResponse({ ok: true, email: cred.email, senha: cred.senha })
      }
      sendResponse({ ok: false })
    })().catch(() => sendResponse({ ok: false }))
    return true
  }
  if (req?.type === 'unidasLoginEvento') {
    unidasLoginEvento(req).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }))
    return true
  }
  if (req?.type === 'unidasLoginSalvar') {
    getLocal(UNIDAS_LOGIN_KEY).then((st) => {
      const antes = st[UNIDAS_LOGIN_KEY] || {}
      const dados = { email: String(req.email || '').trim().slice(0, 160), senha: String(req.senha || '') || antes.senha || '', auto: req.auto !== false }
      return setLocal({ [UNIDAS_LOGIN_KEY]: dados, [UNIDAS_LOGIN_ERRO]: null, [UNIDAS_LOGIN_TENT]: [] })
    }).then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e) }))
    return true
  }
  if (req?.type === 'unidasLoginEstado') {
    getLocal([UNIDAS_LOGIN_KEY, UNIDAS_LOGIN_ERRO, UNIDAS_LOGIN_ULTIMO]).then((st) => {
      const c = st[UNIDAS_LOGIN_KEY] || {}
      sendResponse({ ok: true, email: c.email || '', temSenha: !!c.senha, auto: c.auto !== false, erro: st[UNIDAS_LOGIN_ERRO] || null, ultimo: st[UNIDAS_LOGIN_ULTIMO] || null })
    })
    return true
  }
})
