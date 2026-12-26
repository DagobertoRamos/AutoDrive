// =============================================================================
// unidas-crm.js — painel do AutoDrive dentro do CRM da Unidas Seminovos
// (vendaseminovos.unidas.com.br).
//
// Na ficha do lead (/crm/lead/<código>):
//   1. lê a ficha (cliente, celular, veículo, valor, etapa, "Vendido") e
//      sincroniza com o AutoDrive (lead source UNIDAS no tenant do token);
//   2. sugere o modelo de mensagem certo e deixa o texto editável;
//   3. "Enviar Nª mensagem no WhatsApp" abre a conversa no WhatsApp Web com o
//      texto já no campo (quem aperta Enter é você) e REGISTRA a mensagem: só
//      esse registro passa o lead para a próxima etapa (1ª … 7ª → encerrar);
//   4. "Registrar contato" grava no AutoDrive, agenda o próximo passo da
//      cadência e devolve o resumo, que o botão "Colar no CRM" põe na caixa
//      de observação aberta;
//   5. "WhatsApp enviado", "Liguei, não atendeu" e "Sem interesse" (com a
//      opção "Lançar na Unidas" marcada) também lançam na Ficha Única: 👎 "ok"
//      no agendamento pendente e nova Ligação agendada — ou, sem interesse /
//      cadência esgotada, finaliza (Motivos → fila de Resgate, com o resumo).
// Nas outras telas do CRM: mostra a agenda (atrasados e de hoje).
// =============================================================================
(() => {
  'use strict'
  if (window.__adUnidasLoaded) return
  window.__adUnidasLoaded = true

  const BASE = 'https://vendaseminovos.unidas.com.br'
  // Resultado do contato, em grupos e com a fala de quem atende.
  // "TENT:n" = mandei a n-ésima tentativa pelo WhatsApp (resultado WHATSAPP_ENVIADO + tentativa n).
  const GRUPOS_RESULTADO = [
    ['Mandei mensagem (follow-up)', [
      ['TENT:1', 'Mandei a 1ª mensagem (primeiro contato)'], ['TENT:2', 'Mandei a 2ª tentativa'], ['TENT:3', 'Mandei a 3ª tentativa'],
      ['TENT:4', 'Mandei a 4ª tentativa'], ['TENT:5', 'Mandei a 5ª tentativa'], ['TENT:6', 'Mandei a 6ª tentativa'],
      ['TENT:7', 'Mandei a última tentativa (7ª)'],
    ]],
    ['Liguei', [
      ['LIGACAO_SEM_RESPOSTA', 'Liguei e não atendeu'],
      ['LIGACAO_MAL_SUCEDIDA', 'Ligação não completou (caixa postal, ocupado, caiu)'],
    ]],
    ['Falei com o cliente', [
      ['CONVERSOU', 'Conversei com o cliente'],
      ['PEDIU_DEPOIS', 'Pediu para eu chamar outro dia'],
      ['VISITA_AGENDADA', 'Marcamos visita'],
      ['PROPOSTA_ENVIADA', 'Mandei a proposta'],
    ]],
  ]
  // "Encerrar o atendimento" vem das situações de finalização (AutoDrive), em
  // grupos: crédito, preço e troca, já comprou, o carro, não é a hora, contato…
  // "FIM:<situação>" → resultado específico quando existe, senão SEM_INTERESSE.
  const RESULTADO_DA_SITUACAO = { 'pediu-parar': 'PEDIU_PARAR', 'comprou-unidas': 'COMPROU_UNIDAS', 'comprou-outro': 'COMPROU_CONCORRENTE', 'telefone-errado': 'TELEFONE_ERRADO' }
  function gruposEncerrar(situacoes) {
    const grupos = []
    for (const x of situacoes) {
      const g = 'Encerrar · ' + (x.grupo || 'Outros')
      let item = grupos.find((y) => y[0] === g)
      if (!item) grupos.push(item = [g, []])
      item[1].push(['FIM:' + x.id, x.label])
    }
    return grupos
  }
  /** Valor do select → { result, tentativa } que vai para o AutoDrive. */
  const lerResultado = (v) => {
    if (/^TENT:\d$/.test(v)) return { result: 'WHATSAPP_ENVIADO', tentativa: Number(v.slice(5)), situacao: null }
    if (/^FIM:/.test(v)) { const id = v.slice(4); return { result: RESULTADO_DA_SITUACAO[id] || 'SEM_INTERESSE', tentativa: null, situacao: id } }
    return { result: v, tentativa: null, situacao: null }
  }
  /** Modelo da cadência → tentativa correspondente (1 a 7), ou null. */
  const tentativaDoModelo = (id) => (id === 'primeiro-contato' ? 1 : id === 'ultima-tentativa' ? 7 : (/^tentativa-(\d)$/.exec(id || '') || [])[1] ? Number(/^tentativa-(\d)$/.exec(id)[1]) : null)
  const ENCERRA = ['SEM_INTERESSE', 'PEDIU_PARAR', 'COMPROU_UNIDAS', 'COMPROU_CONCORRENTE', 'TELEFONE_ERRADO']
  const SITUACAO_DO_RESULTADO = { PEDIU_PARAR: 'pediu-parar', COMPROU_UNIDAS: 'comprou-unidas', COMPROU_CONCORRENTE: 'comprou-outro', TELEFONE_ERRADO: 'telefone-errado', SEM_INTERESSE: 'comprar-depois' }
  // sem mensagem enviada nestes: não grava o texto do modelo como "mensagem enviada"
  const SEM_MENSAGEM = ['LIGACAO_SEM_RESPOSTA', 'LIGACAO_MAL_SUCEDIDA', 'PEDIU_DEPOIS', 'PEDIU_PARAR', 'COMPROU_UNIDAS', 'COMPROU_CONCORRENTE', 'TELEFONE_ERRADO', 'SEM_INTERESSE']

  // ---------------------------------------------------------------------------
  // Comunicação com o background (as chamadas ao AutoDrive saem de lá).
  // ---------------------------------------------------------------------------
  const viva = () => { try { return !!(chrome && chrome.runtime && chrome.runtime.id) } catch (e) { return false } }
  function bg(msg) {
    return new Promise((resolve) => {
      if (!viva()) return resolve({ ok: false, error: 'A extensão foi atualizada. Recarregue a página (F5).' })
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          const err = chrome.runtime.lastError
          resolve(err ? { ok: false, error: err.message } : (r || { ok: false, error: 'sem resposta' }))
        })
      } catch (e) { resolve({ ok: false, error: String(e && e.message || e) }) }
    })
  }

  // ---------------------------------------------------------------------------
  // Leitura da ficha (pelo texto visível, rótulo → valor da linha seguinte).
  // ---------------------------------------------------------------------------
  const ROTULOS = ['Data de Nascimento:', 'Código:', 'Email:', 'Celular', 'Telefone', 'Mídia', 'Local', 'Deseja financiar?',
    'Aceita veículo na troca?', 'Aceita receber emails', 'Aceita receber ofertas por whatsapp', 'Lead Anterior', 'Próximo Lead',
    'Veículos de Interesse', 'Valor Anunciado', 'Responsável', 'Loja', 'Cidade / Estado', 'content_copy']

  function linhas() {
    return (document.body.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean)
  }
  function depois(ls, rotulo, de = 0) {
    const i = ls.indexOf(rotulo, de)
    if (i < 0) return null
    for (let j = i + 1; j < Math.min(ls.length, i + 4); j++) {
      const v = ls[j]
      if (v === 'content_copy') continue
      if (ROTULOS.includes(v)) return null
      return v === '-' || v === '- -' ? null : v
    }
    return null
  }

  function veiculoOk(v) {
    const t = String(v || '').replace(/\s+/g, ' ').trim()
    if (t.length < 3 || /^[a-z0-9]+(_[a-z0-9]+)+$/.test(t) || /^(carro|indefinido|vendido|-+)$/i.test(t)) return null
    return t
  }

  function lerFicha() {
    const m = location.pathname.match(/\/crm\/lead\/(\d+)/)
    if (!m) return null
    const ls = linhas()
    const cab = ls.find((l) => /^Lead nº\s*\d+/.test(l)) || ''
    const etapa = (cab.match(/^Lead nº\s*\d+\s*-\s*(.+)$/) || [])[1] || null
    const iNasc = ls.findIndex((l) => l.startsWith('Data de Nascimento'))
    const nome = iNasc > 0 ? ls[iNasc - 1] : null
    const iVeic = ls.indexOf('Veículos de Interesse')
    const iValor = ls.indexOf('Valor Anunciado')
    // carro de interesse: a linha "Modelo - Ano: 2424"; senão a linha antes da
    // placa ("SYU-8H74 24/24 R$ ..."). Nunca os ícones do carrossel
    // ("keyboard_arrow_left"), que aparecem quando a ficha ainda carrega.
    let veiculo = null
    if (iVeic >= 0) {
      const bv = ls.slice(iVeic + 1, iValor > iVeic ? iValor : iVeic + 40)
      veiculo = bv.find((l) => /\s-\s*Ano:/i.test(l)) || null
      if (!veiculo) { const k = bv.findIndex((l) => /^[A-Z]{3}-?\d[A-Z0-9]\d{2}/.test(l)); if (k > 0) veiculo = bv[k - 1] }
      veiculo = veiculoOk(veiculo ? veiculo.replace(/\s*-\s*Ano:.*$/i, '').trim() : null)
    }
    // O selo "Vendido" aparece no bloco do veículo, entre o interesse e o valor.
    const bloco = iVeic >= 0 && iValor > iVeic ? ls.slice(iVeic, iValor) : []
    const usuario = (ls.find((l) => /\|\s*VENDEDOR/i.test(l)) || '').replace(/\|.*$/, '').trim()
    return {
      unidasId: m[1],
      nome,
      telefone: depois(ls, 'Celular') || depois(ls, 'Telefone'),
      email: depois(ls, 'Email:'),
      midia: depois(ls, 'Mídia'),
      veiculo,
      valorAnunciado: depois(ls, 'Valor Anunciado'),
      veiculoVendido: bloco.includes('Vendido'),
      etapa,
      responsavel: depois(ls, 'Responsável', iValor > 0 ? iValor : 0),
      loja: depois(ls, 'Loja', iValor > 0 ? iValor : 0),
      financiar: depois(ls, 'Deseja financiar?'),
      troca: depois(ls, 'Aceita veículo na troca?'),
      url: BASE + '/crm/lead/' + m[1],
      _usuario: usuario,
    }
  }

  /** Além do retrato básico: bloco do carro, pré-análise de crédito e histórico. */
  function lerFichaCompleta() {
    const ls = linhas()
    const v = ls.indexOf('Veículos de Interesse')
    const va = ls.indexOf('Valor Anunciado')
    const h = ls.findIndex((l) => /^Histórico de interações/i.test(l))
    const fim = ls.findIndex((l, i) => i > h && /^Realizar Agendamento$/i.test(l))
    const fin = {}
    if (ls.includes('Pré-Análise de Crédito')) {
      for (const r of ['Simulou Financimento no Site?', 'Valor Veículo Simulado', 'Entrada', 'Quantidade Parcelas', 'Valor Parcela', 'Financeira', 'Taxa']) {
        const i = ls.indexOf(r)
        if (i >= 0 && ls[i + 1] && !/^(Valor|Entrada|Quantidade|Financeira|Taxa|keyboard_)/.test(ls[i + 1])) fin[r.replace('?', '')] = ls[i + 1]
      }
    }
    return {
      linhasVeiculo: v >= 0 && va > v ? ls.slice(v, va + 2) : [],
      historico: h >= 0 ? ls.slice(h + 1, fim > h ? fim : h + 400) : [],
      financiamento: fin,
    }
  }

  // ---------------------------------------------------------------------------
  // Modelos (mesma regra do AutoDrive: src/lib/integrations/unidas-crm-core.ts)
  // ---------------------------------------------------------------------------
  const primeiroNome = (n) => { const p = String(n || '').trim().split(/\s+/)[0] || ''; return p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : '' }
  const brl = (v) => { const s = String(v || '').replace(/[^\d,]/g, ''); return s ? s : '' }
  const FRASE_SEM_VEICULO = 'Vi que você tem interesse em um seminovo da Unidas. Que tipo de carro você procura: hatch, sedã, SUV ou utilitário?'
  function render(body, f, extra) {
    const h = new Date().getHours()
    const valor = brl(f.valorAnunciado)
    const veic = veiculoOk(f.veiculo)
    // sem carro: no 1º contato pergunta o tipo; nos demais fala só "carro" e sem preço
    if (!veic) body = body.replace(/Vi seu interesse n[oa] \{veiculo\}\{preco\}\.(\s*Ele está disponível para você conhecer\.)?/g, FRASE_SEM_VEICULO)
    const map = {
      nome: primeiroNome(f.nome) || 'tudo bem',
      veiculo: veic || 'carro que você procurou',
      preco: veic && valor ? `, anunciado por R$ ${f.valorAnunciado.replace(/^R\$\s*/, '')}` : '',
      vendedor: primeiroNome(extra.vendedor) || 'seu consultor',
      loja: extra.loja || 'nossa loja',
      visita: extra.visita || 'no horário combinado',
      saudacao: h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite',
    }
    return body.replace(/\{(\w+)\}/g, (mm, k) => (k in map ? map[k] : mm))
  }
  function sugerirModelo(f, estado) {
    const ids = (estado.templates || []).map((t) => t.id)
    const pref = (id) => (ids.includes(id) ? id : ids[0])
    // etapa calculada pelo AutoDrive: só muda quando uma mensagem é registrada
    if (estado.etapa) return pref(estado.etapa.templateId || 'ultima-tentativa')
    if (f.veiculoVendido) return pref('carro-vendido')
    const t = (estado.tasks || [])[0]
    const sug = t && /Modelo sugerido: ([\w-]+)/.exec(t.notes || '')
    // modelos antigos de tarefas já criadas → modelo atual
    const ALIAS = { 'sem-resposta-2h': 'tentativa-2', 'sem-resposta-d1': 'tentativa-3' }
    if (sug) return pref(ALIAS[sug[1]] || sug[1])
    if (!estado.interactions || !estado.interactions.length) return pref('primeiro-contato')
    if (/negocia/i.test(f.etapa || '')) return pref('negociacao')
    // sem retorno: próxima tentativa da cadência (1ª … 6ª, depois a última)
    const n = estado.tentativasSemResposta || 0
    if (n > 0) return pref(n >= 6 ? 'ultima-tentativa' : 'tentativa-' + (n + 1))
    return pref('qualificacao')
  }

  // ---------------------------------------------------------------------------
  // Painel (Shadow DOM: o CSS do Angular da Unidas não vaza para cá).
  // ---------------------------------------------------------------------------
  let host, root, estado = null, ficha = null, ultimaUrl = ''
  const CSS = `
  :host{all:initial}
  .bola{position:fixed;z-index:2147483001;touch-action:none;width:44px;height:44px;border-radius:50%;
    background:#0b1f4b;color:#fff;border:2px solid #fff;box-shadow:0 4px 16px #0005;cursor:grab;display:flex;align-items:center;justify-content:center;
    font:700 13px/1 system-ui,Segoe UI,sans-serif;user-select:none;opacity:.85;transition:opacity .15s,transform .15s}
  .bola.arrastando{cursor:grabbing;opacity:1;transition:none}
  .bola:hover{opacity:1;transform:scale(1.08)}
  .bola .badge{position:absolute;top:-6px;left:-8px;min-width:8px;text-align:center;font-size:10px;padding:1px 5px;border-radius:99px;background:#5a6683;color:#fff;font-weight:700;max-width:70px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .bola .badge.late{background:#e0115f;color:#fff}.bola .badge.ok{background:#0e9f6e}
  .bola .badge:empty{display:none}
  .box{position:fixed;z-index:2147483000;width:380px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;
    background:#0b1f4b;color:#fff;border-radius:14px;box-shadow:0 12px 40px #0006;font:14px/1.45 system-ui,Segoe UI,sans-serif;overflow:hidden}
  .box.min{display:none}
  .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;user-select:none}
  .hd b{font-size:14px}.hd .sp{flex:1}
  .pill{font-size:12px;padding:2px 8px;border-radius:99px;background:#ffffff22}
  .pill.late{background:#e0115f}.pill.ok{background:#0e9f6e}
  .bd{background:#fff;color:#0b1f4b;padding:12px;overflow:auto;display:flex;flex-direction:column;gap:8px}
  .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .mut{color:#5a6683;font-size:12px}
  .warn{background:#fff4e5;color:#8a4b00;border-radius:8px;padding:6px 8px;font-size:13px}
  .late{color:#b0003a;font-weight:600}
  label{font-size:12px;color:#5a6683;font-weight:600}
  select,textarea,input{width:100%;box-sizing:border-box;font:inherit;font-size:14px;border:1px solid #d9deea;border-radius:8px;padding:7px 9px;color:#0b1f4b;background:#fff}
  textarea{min-height:130px;resize:vertical}
  button{font:inherit;font-weight:600;font-size:13px;border-radius:8px;padding:8px 12px;cursor:pointer;border:1px solid #d9deea;background:#fff;color:#0b1f4b}
  button.pri{background:#e0115f;border-color:#e0115f;color:#fff}
  button.ok{background:#0e9f6e;border-color:#0e9f6e;color:#fff}
  button:disabled{opacity:.5;cursor:default}
  .msg{font-size:12px;min-height:16px}
  .rec{background:#eef1f7;border-radius:8px;padding:8px;font-size:13px;white-space:pre-wrap}
  ul{margin:0;padding:0;list-style:none}li{padding:6px 0;border-bottom:1px solid #eef1f7}
  a{color:#0b1f4b;font-weight:600}
  hr{border:0;border-top:1px solid #eef1f7;margin:4px 0}`

  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
      else if (k === 'class') n.className = v
      else if (v !== false && v !== null && v !== undefined) n.setAttribute(k, v === true ? '' : v)
    }
    kids.flat().forEach((c) => c != null && n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c))
    return n
  }

  function montar() {
    if (host) return
    host = h('div', { id: 'autodrive-unidas' })
    root = host.attachShadow({ mode: 'open' })
    document.documentElement.appendChild(host)
  }

  // Fica só uma bolinha na lateral direita; clicar mostra/oculta o painel.
  // Começa oculto e lembra a escolha entre as páginas.
  let minimizado = true
  try { minimizado = localStorage.getItem('adUnidasAberto') !== '1' } catch (e) { /* ok */ }
  let olhaPill = null

  // Posição da bolinha (canto superior esquerdo, px), guardada entre páginas.
  // Sem posição salva: meio da lateral direita.
  const BOLA = 44
  function lerPos() {
    try { const p = JSON.parse(localStorage.getItem('adUnidasBola') || 'null'); if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return p } catch (e) { /* ok */ }
    return { x: window.innerWidth - BOLA - 10, y: Math.round(window.innerHeight / 2 - BOLA / 2) }
  }
  const limitar = (p) => ({
    x: Math.min(Math.max(4, p.x), window.innerWidth - BOLA - 4),
    y: Math.min(Math.max(4, p.y), window.innerHeight - BOLA - 4),
  })
  /** Põe a bolinha no lugar e o painel ao lado dela (do lado com mais espaço). */
  function posicionar(bola, box, pos) {
    const p = limitar(pos || lerPos())
    bola.style.left = p.x + 'px'; bola.style.top = p.y + 'px'
    const largura = Math.min(380, window.innerWidth - BOLA - 32)
    box.style.width = largura + 'px'
    const aDireita = p.x + BOLA / 2 < window.innerWidth / 2
    box.style.left = (aDireita ? p.x + BOLA + 10 : Math.max(8, p.x - largura - 10)) + 'px'
    // painel centrado na altura da bolinha, sem sair da tela
    const alt = box.offsetHeight || 300
    box.style.top = Math.min(Math.max(8, p.y + BOLA / 2 - alt / 2), Math.max(8, window.innerHeight - alt - 8)) + 'px'
    return p
  }
  /** Arrastar move a bolinha (e o painel junto); um clique sem arrastar mostra/oculta. */
  function arrastavel(bola, box, alternar) {
    let ini = null, moveu = false
    bola.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return
      const r = bola.getBoundingClientRect()
      ini = { px: ev.clientX, py: ev.clientY, x: r.left, y: r.top }
      moveu = false
      bola.setPointerCapture(ev.pointerId)
    })
    bola.addEventListener('pointermove', (ev) => {
      if (!ini) return
      const dx = ev.clientX - ini.px, dy = ev.clientY - ini.py
      if (!moveu && Math.hypot(dx, dy) < 5) return
      moveu = true
      bola.classList.add('arrastando')
      posicionar(bola, box, { x: ini.x + dx, y: ini.y + dy })
    })
    const soltar = (ev) => {
      if (!ini) return
      bola.classList.remove('arrastando')
      if (moveu) {
        const r = bola.getBoundingClientRect()
        try { localStorage.setItem('adUnidasBola', JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })) } catch (e) { /* ok */ }
      } else if (ev.type === 'pointerup') {
        alternar()
        posicionar(bola, box)
      }
      ini = null
    }
    bola.addEventListener('pointerup', soltar)
    bola.addEventListener('pointercancel', soltar)
  }
  // janela mudou de tamanho: traz a bolinha de volta para dentro da tela
  window.addEventListener('resize', () => {
    const r = root && root.querySelector('.bola'), b = root && root.querySelector('.box')
    if (r && b) posicionar(r, b)
  })

  function moldura(titulo, pill, corpo) {
    const badge = h('span', { class: 'badge' })
    const copiarPill = () => { badge.className = 'badge' + (/(^|\s)late(\s|$)/.test(pill.className) ? ' late' : /(^|\s)ok(\s|$)/.test(pill.className) ? ' ok' : ''); const t = pill.textContent.trim(); badge.textContent = t === '...' ? '' : t.length <= 4 ? t : '•'; badge.title = t }
    copiarPill()
    if (olhaPill) olhaPill.disconnect()
    olhaPill = new MutationObserver(copiarPill)
    olhaPill.observe(pill, { attributes: true, childList: true, characterData: true, subtree: true })
    const alternar = () => {
      minimizado = !minimizado
      try { localStorage.setItem('adUnidasAberto', minimizado ? '0' : '1') } catch (e) { /* ok */ }
      box.classList.toggle('min', minimizado)
      bola.title = (minimizado ? 'Mostrar ' : 'Ocultar ') + titulo
    }
    const box = h('div', { class: 'box' + (minimizado ? ' min' : '') },
      h('div', { class: 'hd', onclick: alternar, title: 'Ocultar' },
        h('b', {}, titulo), pill, h('span', { class: 'sp' }), h('span', { class: 'mut', style: 'color:#c7d0ea;font-size:16px' }, '×')),
      h('div', { class: 'bd' }, corpo))
    const bola = h('div', { class: 'bola', title: (minimizado ? 'Mostrar ' : 'Ocultar ') + titulo + ' (arraste para mudar de lugar)' }, 'AD', badge)
    arrastavel(bola, box, alternar)
    root.replaceChildren(h('style', {}, CSS), box, bola)
    posicionar(bola, box)
  }

  const fmt = (iso) => { const d = new Date(iso); return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) }
  const atrasada = (iso) => new Date(iso).getTime() < Date.now()

  // ---- Ficha do lead --------------------------------------------------------
  function telaLead() {
    const f = ficha, e = estado
    if (!f || !e) return
    const tpls = e.templates || []
    let modeloId = sugerirModelo(f, e)
    const cfg = e.config || {}
    const task = (e.tasks || [])[0]
    const pill = task
      ? h('span', { class: 'pill ' + (atrasada(task.dueAt) ? 'late' : 'ok') }, (atrasada(task.dueAt) ? 'Atrasado ' : 'Próx. ') + fmt(task.dueAt))
      : h('span', { class: 'pill' }, e.leadNumber ? '#' + e.leadNumber : 'novo')

    const sel = h('select', { onchange: () => { modeloId = sel.value; atualizarTexto(); casarResultadoComModelo(); mostrarEtapa() } },
      tpls.map((t) => h('option', { value: t.id, selected: t.id === modeloId }, t.title)))
    const quando = h('div', { class: 'mut' })
    const visita = h('input', { placeholder: 'ex.: amanhã, 26/11, às 15h', oninput: () => atualizarTexto() })
    const visitaBox = h('div', {}, h('label', {}, 'Visita (para o texto)'), visita)
    const texto = h('textarea', { spellcheck: 'true' })
    const aviso = h('div', { class: 'msg' })
    const dizer = (m, cor) => { aviso.textContent = m; aviso.style.color = cor || '#5a6683' }

    function atualizarTexto() {
      const t = tpls.find((x) => x.id === modeloId) || tpls[0]
      if (!t) return
      quando.textContent = t.when ? 'Quando usar: ' + t.when : ''
      visitaBox.style.display = /visita/.test(t.id) ? '' : 'none'
      texto.value = render(t.body, f, { vendedor: cfg.vendedor || f._usuario, loja: cfg.loja, visita: visita.value.trim() })
    }

    // Etapa da sequência: 1ª mensagem → … → 7ª → encerrar.
    const etapaBox = h('div', { class: 'rec' })
    const proximaEm = () => { const t = (e.tasks || [])[0]; return t && t.dueAt && new Date(t.dueAt).getTime() > Date.now() ? t.dueAt : null }
    let confirmouAntes = false
    function mostrarEtapa() {
      const et = e.etapa
      const n = tentativaDoModelo(modeloId)
      btnWa.textContent = n ? `Enviar ${n >= 7 ? 'última' : n + 'ª'} mensagem no WhatsApp` : 'Enviar no WhatsApp'
      etapaBox.style.display = et ? '' : 'none'
      if (!et) return
      const quandoTxt = proximaEm() ? ` · marcada para ${fmt(proximaEm())}` : ''
      etapaBox.textContent = et.encerrar
        ? `Etapa: encerrar. As ${et.total} mensagens foram enviadas sem retorno. Se o cliente não respondeu, registre o encerramento abaixo${quandoTxt}.`
        : `Etapa: ${et.titulo}${et.numero ? ` · ${et.enviadas} enviada${et.enviadas === 1 ? '' : 's'}` : ''}${quandoTxt}`
    }
    const btnWa = h('button', { class: 'pri', onclick: async () => {
      if (!f.telefone) return dizer('Esta ficha não tem celular.', '#b0003a')
      // a próxima mensagem ainda não venceu: evita mandar a 2ª logo depois da 1ª por engano
      if (proximaEm() && !confirmouAntes) {
        confirmouAntes = true
        return dizer(`A próxima mensagem está marcada para ${fmt(proximaEm())}. Clique de novo se quiser enviar agora.`, '#8a4b00')
      }
      confirmouAntes = false
      btnWa.disabled = true; dizer('Abrindo o WhatsApp Web...')
      const r = await bg({ type: 'unidasAbrirWhatsapp', telefone: f.telefone, nome: f.nome, texto: texto.value })
      btnWa.disabled = false
      if (!r.ok) return dizer(r.error || 'Não consegui abrir o WhatsApp Web.', '#b0003a')
      // o clique vale como mensagem enviada: registra e passa para a próxima etapa
      casarResultadoComModelo(true)
      await registrar({ result: 'WHATSAPP_ENVIADO', tentativa: tentativaDoModelo(modeloId), situacao: null })
    } }, 'Enviar no WhatsApp')
    const btnCopiar = h('button', { onclick: () => copiar(texto.value, dizer, 'Mensagem copiada.') }, 'Copiar')

    // registro do contato
    const situacoes = situacoesFinalizacao(e)
    const resultado = h('select', {}, [...GRUPOS_RESULTADO, ...gruposEncerrar(situacoes)].map(([g, ops]) => h('optgroup', { label: g }, ops.map(([v, l]) => h('option', { value: v }, l)))))
    // o resultado acompanha o modelo escolhido: modelo da 3ª tentativa → "Mandei a 3ª tentativa"
    function casarResultadoComModelo(forcar) {
      const n = tentativaDoModelo(modeloId)
      const atual = resultado.value
      if (n) resultado.value = 'TENT:' + n
      else if (forcar && !/^TENT:/.test(atual)) resultado.value = 'TENT:' + Math.min(7, (e.tentativasSemResposta || 0) + 1)
      resultado.dispatchEvent(new Event('change'))
    }
    { const n = tentativaDoModelo(modeloId); resultado.value = n ? 'TENT:' + n : (e.interactions && e.interactions.length ? 'CONVERSOU' : 'TENT:1') }
    const visitaEm = h('input', { type: 'datetime-local' })
    const visitaEmBox = h('div', { style: 'display:none' }, h('label', {}, 'Data e hora da visita'), visitaEm)
    resultado.addEventListener('change', () => { visitaEmBox.style.display = resultado.value === 'VISITA_AGENDADA' ? '' : 'none' })
    const obs = h('input', { placeholder: 'Observação (opcional): o que o cliente disse' })
    // Finalizar: o vendedor escolhe o que aconteceu; isso escolhe o motivo da
    // Ficha Única (Resultado da Negociação → Motivos) e escreve o resumo, que
    // dá para ajustar antes de lançar.
    const situacao = h('select', {}, situacoes.map((x) => h('option', { value: x.id, selected: x.id === 'comprar-depois' }, x.label)))
    const motivoFim = h('select', {}, MOTIVOS_UNIDAS.map((m) => h('option', { value: m }, m)))
    const resumoFim = h('textarea', { spellcheck: 'true', style: 'min-height:90px' })
    const preencherFim = () => {
      const sit = situacoes.find((x) => x.id === situacao.value) || situacoes[0]
      motivoFim.value = sit.motivo
      resumoFim.value = resumoFinalizacao(sit, { veiculo: veiculoOk(f.veiculo), tentativas: e.tentativasSemResposta || 0, obs: obs.value })
    }
    situacao.addEventListener('change', () => { resumoEditado = false; preencherFim() })
    // a observação entra no resumo enquanto o vendedor não editar o resumo à mão
    let resumoEditado = false
    resumoFim.addEventListener('input', () => { resumoEditado = true })
    obs.addEventListener('input', () => { if (!resumoEditado && ENCERRA.includes(resultado.value)) preencherFim() })
    // a situação vem do próprio "Resultado do contato" (Encerrar · …)
    const motivoFimBox = h('div', { style: 'display:none' },
      h('label', {}, 'Motivo na Ficha Única (pode trocar)'), motivoFim,
      h('label', {}, 'Resumo para a Ficha Única (pode editar)'), resumoFim)
    const lancar = h('input', { type: 'checkbox', checked: true })
    const lancarBox = h('label', { class: 'mut', style: 'display:flex;gap:6px;align-items:center;font-weight:normal' }, lancar, 'Lançar na Unidas (👎 "ok" no agendamento pendente + agendar ou finalizar)')
    const ajustarUnidas = () => {
      const { result, situacao: sitId } = lerResultado(resultado.value)
      const encerra = ENCERRA.includes(result)
      motivoFimBox.style.display = encerra && lancar.checked ? '' : 'none'
      // cada desfecho escolhe a situação (motivo + resumo); troca o resumo ao trocar de desfecho
      const alvo = sitId || SITUACAO_DO_RESULTADO[result]
      if (encerra && alvo && situacoes.some((x) => x.id === alvo) && situacao.dataset.de !== alvo) {
        situacao.value = alvo; situacao.dataset.de = alvo; resumoEditado = false; preencherFim()
      } else if (encerra && !resumoFim.value) preencherFim()
      lancarBox.style.display = LANCA_NA_UNIDAS.includes(result) ? 'flex' : 'none'
      btnReg.textContent = LANCA_NA_UNIDAS.includes(result) && lancar.checked ? (encerra ? 'Registrar e finalizar na Unidas' : 'Registrar e lançar na Unidas') : 'Registrar contato'
    }
    resultado.addEventListener('change', ajustarUnidas)
    lancar.addEventListener('change', ajustarUnidas)
    const rec = h('div', { class: 'rec', style: 'display:none' })
    const btnColar = h('button', { class: 'ok', style: 'display:none', title: 'Preenche o agendamento da Unidas: Ligação, amanhã, 23:00 e o resumo. Não salva.', onclick: () => colarNoCrm(rec.textContent, dizer) }, 'Colar no CRM')
    const btnCopRec = h('button', { style: 'display:none', onclick: () => copiar(rec.textContent, dizer, 'Registro copiado.') }, 'Copiar registro')
    async function registrar(doClique) {
      if (!doClique && resultado.value === 'VISITA_AGENDADA' && !visitaEm.value) return dizer('Informe a data e hora da visita.', '#b0003a')
      btnReg.disabled = true; btnWa.disabled = true; dizer('Registrando no AutoDrive...')
      const { result, tentativa, situacao: sitId } = doClique || lerResultado(resultado.value)
      const r = await bg({ type: 'unidasContato', payload: {
        unidasId: f.unidasId, result, tentativa, situacao: sitId, templateId: modeloId,
        message: SEM_MENSAGEM.includes(result) ? null : texto.value,
        observacao: obs.value, visitaEm: visitaEm.value ? new Date(visitaEm.value).toISOString() : null,
        vendedor: cfg.vendedor || f._usuario,
      } })
      btnReg.disabled = false; btnWa.disabled = false
      if (!r.ok) return dizer((doClique ? 'A conversa abriu, mas não registrei a mensagem (a etapa não avançou): ' : '') + (r.error || 'Falha ao registrar.') + (doClique ? ' Clique em "Registrar" abaixo.' : ''), '#b0003a')
      if (r.repetida) return dizer('Essa mensagem já estava registrada hoje. A etapa continua a mesma.', '#8a4b00')
      const enviada = r.etapa && result === 'WHATSAPP_ENVIADO' ? (tentativa || r.etapa.enviadas) : null
      rec.textContent = r.record
      ;[rec, btnColar, btnCopRec].forEach((n) => { n.style.display = '' })
      dizer(r.next ? `${doClique ? 'Conversa aberta: aperte Enter no WhatsApp. ' : ''}Registrado. Próximo contato: ${fmt(r.next.dueAt)} — marque o mesmo horário no agendamento da Unidas.` : 'Registrado. Cadência encerrada.', '#047857')
      // Atualiza o estado sem redesenhar: o resumo e o "Colar no CRM" ficam na tela.
      pill.className = 'pill ' + (r.next ? 'ok' : '')
      pill.textContent = r.next ? 'Próx. ' + fmt(r.next.dueAt) : 'encerrado'
      if (!r.next) { btnWa.disabled = true; etapaBox.textContent = 'Atendimento encerrado.' }
      else if (r.etapa) {
        // já deixa pronta a mensagem da próxima etapa
        e.etapa = r.etapa
        e.tasks = r.next ? [r.next] : []
        modeloId = sugerirModelo(f, e); sel.value = modeloId; confirmouAntes = false
        atualizarTexto(); mostrarEtapa()
      }
      if (LANCA_NA_UNIDAS.includes(result) && lancar.checked) {
        const acao = acaoDoResultado(result, r, { motivo: motivoFim.value, resumo: resumoFim.value.trim(), obs: obs.value.trim(), tentativas: enviada || (e.tentativasSemResposta || 0) + 1, veiculo: veiculoOk(f.veiculo), situacoes })
        btnReg.disabled = true; btnWa.disabled = true
        dizer(acao.finalizar ? `Registrado no AutoDrive. Finalizando na Unidas (${acao.finalizar.motivo})...` : 'Registrado no AutoDrive. Lançando na Unidas (👎 + agendamento)...')
        const u = await executarAcao(acao).catch((x) => ({ ok: false, erro: String((x && x.message) || x) }))
        btnReg.disabled = false; btnWa.disabled = !r.next
        if (u.deslogado) dizer('A Unidas pediu login. Entre de novo e clique em "Colar no CRM".', '#b0003a')
        else if (!u.ok) dizer(`Registrado no AutoDrive, mas na Unidas: ${u.erro || 'falhou'}. Faça esse passo à mão (ou use "Colar no CRM").`, '#b0003a')
        else dizer(acao.finalizar
          ? `Pronto: 👎 "ok" no agendamento pendente e lead finalizado na Unidas (${acao.finalizar.motivo}, enviado à fila de Resgate).`
          : `Pronto: 👎 "ok" no agendamento pendente e nova Ligação agendada na Unidas para ${fmt(acao.agendar.quando)}.`, '#047857')
      }
      if (r.etapa && r.next) resultadoPadrao()
    }
    const btnReg = h('button', { onclick: () => registrar() }, 'Registrar contato')
    // depois de registrar (ou ao abrir), o resultado acompanha a etapa
    function resultadoPadrao() {
      const n = tentativaDoModelo(modeloId)
      if (e.etapa && e.etapa.encerrar && situacoes.some((x) => x.id === 'nunca-respondeu')) resultado.value = 'FIM:nunca-respondeu'
      else if (n) resultado.value = 'TENT:' + n
      else return
      resultado.dispatchEvent(new Event('change'))
    }

    const corpo = [
      h('div', {}, h('b', {}, f.nome || 'Cliente'), ' ', h('span', { class: 'mut' }, `Unidas ${f.unidasId}${e.leadNumber ? ' · AutoDrive #' + e.leadNumber : ''}`)),
      h('div', { class: 'mut' }, [f.telefone, veiculoOk(f.veiculo), f.valorAnunciado].filter(Boolean).join(' · ') || 'Sem dados de contato'),
      f.veiculoVendido ? h('div', { class: 'warn' }, 'O carro de interesse já está VENDIDO. Ofereça similares.') : null,
      task ? h('div', { class: atrasada(task.dueAt) ? 'late' : 'mut' }, `${atrasada(task.dueAt) ? 'Atrasado' : 'Próximo'}: ${task.title} — ${fmt(task.dueAt)}`) : null,
      e.tentativasSemResposta ? h('div', { class: 'mut' }, `Contatos sem resposta (mensagens e ligações): ${e.tentativasSemResposta}`) : null,
      etapaBox,
      h('hr'),
      h('label', {}, 'Modelo'), sel, quando, visitaBox, texto,
      h('div', { class: 'row' }, btnWa, btnCopiar),
      h('hr'),
      h('label', {}, 'Resultado do contato'), resultado, visitaEmBox, motivoFimBox, obs, lancarBox,
      h('div', { class: 'row' }, btnReg, btnColar, btnCopRec), rec, aviso,
    ]
    moldura('AutoDrive', pill, corpo)
    atualizarTexto()
    mostrarEtapa()
    if (e.etapa && e.etapa.encerrar) resultadoPadrao()
    ajustarUnidas()
  }

  // ---- Resultado do contato → ação na Ficha Única ---------------------------
  // Motivos do "Resultado da Negociação" da Unidas (mapeados em 06/12/2026 e
  // conferidos no código da Ficha Única em 08/12/2026: os 8 de Resgate + RAC/FLEET).
  const MOTIVOS_UNIDAS = ['Vou fazer contato futuro', 'Cliente parou de responder', 'Sem sucesso no contato após 3 dias', 'Estoque não atende',
    'Condição de pagamento não atende', 'Telefone não existe', 'Anúncio Falso', 'Inatividade do vendedor',
    'Insucesso RAC - Venda FLEET', 'Insucesso FLEET - Venda RAC']
  const LANCA_NA_UNIDAS = ['WHATSAPP_ENVIADO', 'LIGACAO_SEM_RESPOSTA', 'LIGACAO_MAL_SUCEDIDA', 'PEDIU_DEPOIS',
    'SEM_INTERESSE', 'PEDIU_PARAR', 'COMPROU_UNIDAS', 'COMPROU_CONCORRENTE', 'TELEFONE_ERRADO']

  // Situações de finalização: vêm do AutoDrive (src/lib/integrations/unidas-finalizacao-core.ts);
  // esta é a reserva para servidor antigo.
  const SITUACOES_RESERVA = [
    { id: 'comprar-depois', label: 'Vai comprar mais para frente', motivo: 'Vou fazer contato futuro', texto: 'Conversei com o cliente sobre {veiculo} e ele contou que pretende comprar mais para frente, ainda não é o momento. Combinamos que eu retomo o contato no futuro.' },
    { id: 'parou-de-responder', label: 'Conversou e parou de responder', motivo: 'Cliente parou de responder', texto: 'Cheguei a conversar com o cliente sobre {veiculo}, mas ele parou de responder. Fiz {tentativas} por ligação e WhatsApp depois disso, sem retorno.' },
    { id: 'nunca-respondeu', label: 'Nunca respondeu (cadência completa)', motivo: 'Sem sucesso no contato após 3 dias', texto: 'Tentei falar com o cliente sobre {veiculo} por vários dias, com {tentativas} entre ligação e WhatsApp, e não tive nenhum retorno.' },
    { id: 'outro-modelo', label: 'Quer outro modelo, ano ou km que não temos', motivo: 'Estoque não atende', texto: 'O cliente procura um carro diferente do que temos hoje (modelo, ano ou quilometragem). Ofereci opções parecidas com {veiculo}, mas nenhuma atendeu o que ele quer.' },
    { id: 'entrada-parcela', label: 'Entrada ou parcela não couberam', motivo: 'Condição de pagamento não atende', texto: 'Fiz a simulação {doVeiculo} com o cliente, mas a entrada e a parcela não couberam no orçamento dele neste momento.' },
    { id: 'telefone-errado', label: 'Telefone não existe ou é de outra pessoa', motivo: 'Telefone não existe', texto: 'O telefone do cadastro não existe ou é de outra pessoa. Não consegui falar com o cliente nem por ligação nem por WhatsApp.' },
    { id: 'lead-falso', label: 'Não fez cadastro / lead falso ou teste', motivo: 'Anúncio Falso', texto: 'A pessoa que atendeu disse que não fez cadastro nem procurou carro na Unidas. Lead sem interesse real de compra.' },
  ]
  function situacoesFinalizacao(e) {
    const l = (e && Array.isArray(e.finalizacoes) ? e.finalizacoes : []).filter((x) => x && x.id && x.label && x.motivo && x.texto)
    return l.length ? l : SITUACOES_RESERVA
  }
  /** Mesmo texto de resumoFinalizacao() do AutoDrive. */
  function resumoFinalizacao(sit, { veiculo, tentativas, obs }) {
    const carro = String(veiculo || '').replace(/\s+/g, ' ').trim()
    const n = Math.max(1, Math.round(Number(tentativas) || 0))
    let t = sit.texto
      .replace(/\{veiculo\}/g, carro ? `o ${carro}` : 'o carro que ele procurou')
      .replace(/\{doVeiculo\}/g, carro ? `do ${carro}` : 'do carro')
      .replace(/\{tentativas\}/g, n === 1 ? '1 tentativa' : `${n} tentativas`)
    const o = String(obs || '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')
    if (o) t += ` ${o.charAt(0).toUpperCase()}${o.slice(1)}.`
    return t.slice(0, 480)
  }
  const ordinal = (n) => (n >= 7 ? 'última tentativa' : `${Math.max(1, n)}ª tentativa`)

  /**
   * WhatsApp enviado / liguei e não atendeu: 👎 "ok" no agendamento pendente e
   * nova Ligação no dia do próximo contato da cadência, às 23:00 (regra do Beto).
   * Cadência esgotada (7 tentativas sem retorno): finaliza com "Sem sucesso no contato após 3 dias".
   * Finalizar: 👎 "ok" e finaliza com o motivo escolhido + resumo (editável no painel).
   */
  function acaoDoResultado(res, r, { motivo, resumo, obs, tentativas, veiculo, situacoes }) {
    const base = { id: 'painel-' + Date.now(), manual: true, contato: 'NAO', textoThumb: 'ok' }
    const lista = situacoes || SITUACOES_RESERVA
    if (ENCERRA.includes(res)) {
      const sit = lista.find((x) => x.motivo === motivo) || lista[0]
      return { ...base, finalizar: { motivo, texto: resumo || resumoFinalizacao(sit, { veiculo, tentativas, obs }) } }
    }
    if (!r.next) {
      const sit = lista.find((x) => x.id === 'nunca-respondeu') || SITUACOES_RESERVA[2]
      return { ...base, finalizar: { motivo: sit.motivo, texto: resumoFinalizacao(sit, { veiculo, tentativas, obs }) } }
    }
    const quando = new Date(r.next.dueAt); quando.setHours(23, 0, 0, 0)
    const sobre = veiculo ? ` sobre o ${veiculo}` : ''
    const fim = obs ? ` ${obs.charAt(0).toUpperCase()}${obs.slice(1).replace(/[.\s]+$/, '')}.` : ''
    const descricao = {
      WHATSAPP_ENVIADO: `Mandei mensagem no WhatsApp${sobre} (${ordinal(tentativas)}) e aguardo o retorno. Vou ligar de novo.${fim}`,
      LIGACAO_SEM_RESPOSTA: `Liguei para o cliente${sobre} (${ordinal(tentativas)}), mas ele não atendeu. Vou tentar de novo.${fim}`,
      LIGACAO_MAL_SUCEDIDA: `Tentei ligar${sobre} (${ordinal(tentativas)}), mas a ligação não completou. Vou tentar de novo.${fim}`,
      PEDIU_DEPOIS: `Falei com o cliente${sobre} e ele pediu para eu chamar outro dia. Retomo no dia combinado.${fim}`,
    }[res] || `Nova tentativa de contato${sobre}.${fim}`
    return { ...base, agendar: { forma: 'LIGACAO', quando: quando.toISOString(), descricao } }
  }

  // ---- Agenda (board e demais telas) ---------------------------------------
  async function telaAgenda() {
    moldura('AutoDrive · Agenda', h('span', { class: 'pill' }, '...'), [h('div', { class: 'mut' }, 'Carregando...')])
    const r = await bg({ type: 'unidasAgenda' })
    if (!r.ok) return moldura('AutoDrive · Agenda', h('span', { class: 'pill late' }, '!'), [h('div', { class: 'warn' }, r.error || 'Sem conexão com o AutoDrive.')])
    const itens = (r.data || []).filter((t) => t.hoje)
    const late = itens.filter((t) => t.atrasado).length
    const pill = h('span', { class: 'pill ' + (late ? 'late' : 'ok') }, late ? `${late} atrasado${late > 1 ? 's' : ''}` : 'em dia')
    const lista = itens.length
      ? h('ul', {}, itens.map((t) => h('li', {},
          h('a', { href: t.url || (BASE + '/crm/lead/' + t.unidasId) }, t.cliente || ('Lead ' + t.unidasId)),
          h('div', { class: t.atrasado ? 'late' : 'mut' }, `${fmt(t.dueAt)} · ${t.title}`),
          t.veiculo ? h('div', { class: 'mut' }, t.veiculo) : null)))
      : h('div', { class: 'mut' }, 'Nenhum contato pendente para as próximas 24 horas. Abra uma ficha para sincronizar leads novos.')
    moldura('AutoDrive · Agenda', pill, [lista, blocoEmDia()])
  }


  // ---- Colocar leads em dia + acompanhamento --------------------------------
  // Botão: o background filtra "Atrasados" na aba fixa e agenda Ligação para
  // amanhã 20:00 em cada um. A lista abaixo são os leads que o sistema tirou
  // do atraso e ainda esperam o seu contato; "Feito" tira da lista aqui e no
  // AutoDrive (não mexe na Ficha Única).
  let emDiaTimer = null
  function blocoEmDia() {
    const caixa = h('div', {})
    const msg = h('div', { class: 'msg' })
    const dizer = (m, cor) => { msg.textContent = m; msg.style.color = cor || '#5a6683' }
    const btn = h('button', { class: 'pri', onclick: async () => {
      btn.disabled = true
      dizer('Iniciando...')
      const r = await bg({ type: 'unidasEmDiaIniciar' })
      if (!r.ok) { btn.disabled = false; return dizer(r.error || 'Não consegui iniciar.', '#b0003a') }
      atualizar()
    } }, 'Colocar leads atrasados em dia')
    const prog = h('div', {})
    const lista = h('div', {})
    async function atualizar() {
      clearTimeout(emDiaTimer)
      if (!caixa.isConnected && emDiaTimer) return
      const r = await bg({ type: 'unidasEmDiaEstado' })
      if (!r.ok) return dizer(r.error || 'Sem conexão.', '#b0003a')
      const p = r.progresso
      const rodando = !!(p && p.rodando && Date.now() - (p.at || 0) < 10 * 60_000)
      btn.disabled = rodando
      btn.textContent = rodando ? 'Colocando em dia...' : 'Colocar leads atrasados em dia'
      prog.replaceChildren(...(p && p.fase ? [
        h('div', { class: rodando ? 'mut' : (p.falhas ? 'warn' : 'mut') }, (rodando && p.total ? `[${(p.feitos || 0) + (p.falhas || 0)}/${p.total}] ` : '') + p.fase),
        ...(!rodando && p.erros && p.erros.length ? [h('ul', {}, p.erros.slice(-8).map((e) => h('li', { class: 'mut' }, e)))] : []),
      ] : []))
      const itens = r.lista || []
      lista.replaceChildren(...[
        h('label', {}, `Acompanhar: tirados do atraso pelo sistema (${r.lista ? itens.length : '?'})`),
        r.erroLista ? h('div', { class: 'warn' }, r.erroLista) : null,
        itens.length ? h('ul', {}, itens.map((it) => {
          const bFeito = h('button', { class: 'ok', onclick: async () => {
            bFeito.disabled = true
            const rr = await bg({ type: 'unidasEmDiaConcluir', unidasId: it.unidasId, leadId: it.leadId })
            if (!rr.ok) { bFeito.disabled = false; return dizer(rr.error || 'Falha ao marcar como feito.', '#b0003a') }
            dizer(`${it.cliente}: feito, saiu do acompanhamento.`, '#047857')
            atualizar()
          } }, 'Feito')
          // mensagem da etapa em que o lead está; o clique registra e só então a etapa avança
          const et = it.mensagem || null
          const vendedor = (r.config && r.config.vendedor) || fvUsuario() || ''
          const texto = et && et.corpo ? render(et.corpo, { nome: it.cliente, veiculo: it.veiculo, valorAnunciado: it.valorAnunciado }, { vendedor, loja: r.config && r.config.loja }) : ''
          const nMsg = et ? tentativaDoModelo(et.templateId) : null
          const bWa = it.telefone && !(et && et.encerrar) ? h('button', { class: 'pri', title: texto, onclick: async () => {
            bWa.disabled = true
            const rr = await bg({ type: 'unidasAbrirWhatsapp', telefone: it.telefone, nome: it.cliente, texto })
            if (!rr.ok) { bWa.disabled = false; return dizer(rr.error || 'Não consegui abrir o WhatsApp.', '#b0003a') }
            if (!texto || !it.unidasId) { bWa.disabled = false; return }
            const reg = await bg({ type: 'unidasContato', payload: { unidasId: it.unidasId, result: 'WHATSAPP_ENVIADO', tentativa: nMsg, templateId: et.templateId, message: texto, vendedor } })
            if (!reg.ok) { bWa.disabled = false; return dizer(`${it.cliente}: a conversa abriu, mas não registrei a mensagem (${reg.error || 'falha'}). A etapa não avançou.`, '#b0003a') }
            dizer(`${it.cliente}: aperte Enter no WhatsApp. Mensagem registrada` + (reg.next ? `; próxima em ${fmt(reg.next.dueAt)}.` : '.'), '#047857')
            atualizar()
          } }, nMsg ? `Enviar ${nMsg >= 7 ? 'última' : nMsg + 'ª'} mensagem` : 'WhatsApp') : null
          const bFim = et && et.encerrar ? h('button', { onclick: () => { location.href = it.url || (BASE + '/crm/lead/' + it.unidasId) } }, 'Abrir para encerrar') : null
          return h('li', {},
            h('div', {}, h('a', { href: it.url || (BASE + '/crm/lead/' + it.unidasId) }, it.cliente || ('Lead ' + it.unidasId)), ' ', h('span', { class: 'mut' }, [it.telefone, it.vezes > 1 ? `${it.vezes}ª vez` : null].filter(Boolean).join(' · '))),
            h('div', { class: 'mut' }, `Ligação na Ficha Única: ${it.agendadoPara ? fmt(it.agendadoPara) : '—'} · tirado do atraso em ${fmt(it.desde)}`),
            et ? h('div', { class: et.encerrar ? 'late' : 'mut' }, `Etapa: ${et.titulo}`) : null,
            h('div', { class: 'row', style: 'margin-top:4px' }, bWa, bFim, bFeito))
        })) : (r.lista ? h('div', { class: 'mut' }, 'Nenhum lead para acompanhar.') : null)].filter(Boolean))
      if (rodando && caixa.isConnected) emDiaTimer = setTimeout(atualizar, 3000)
    }
    caixa.append(h('hr'), h('label', {}, 'Leads atrasados na Ficha Única'),
      h('div', { class: 'mut' }, 'Agenda Ligação para amanhã às 20:00 em todos os atrasados (👎 Insucesso na ação pendente, "Lead em tratamento, nova tentativa realizada"). Eles ficam na lista abaixo até você falar com o cliente.'),
      h('div', { class: 'row' }, btn), prog, msg, lista)
    setTimeout(atualizar, 0)
    return caixa
  }

  // ---- Gerenciar Leads: importação em lote da tabela ------------------------
  // Aba em segundo plano: o Chrome segura os cronômetros da página (até 1 por
  // minuto). Nesse caso a espera é feita pelo background da extensão, que não
  // sofre esse limite.
  const espera = (ms) => (document.hidden && viva()
    ? bg({ type: 'unidasDormir', ms }).then(() => {})
    : new Promise((r) => setTimeout(r, ms)))
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

  /** Lê as linhas visíveis da tabela (cabeçalho → coluna). */
  function lerTabela() {
    const t = document.querySelector('table')
    if (!t) return []
    const ths = [...t.querySelectorAll('thead th')].map((e) => semAcento(e.innerText))
    const col = (nome) => ths.findIndex((h) => h === semAcento(nome))
    const iCod = col('Código'), iSit = col('Situação'), iCli = col('Cliente'), iCel = col('Celular'),
      iMid = col('Mídia'), iResp = col('Responsável do Lead'), iLoja = col('Loja Atual')
    if (iCod < 0 || iCli < 0) return []
    const val = (cells, i) => {
      if (i < 0 || !cells[i]) return null
      const v = cells[i].innerText.replace(/\s+/g, ' ').trim()
      return v && v !== '-' ? v : null
    }
    const out = []
    for (const tr of t.querySelectorAll('tr')) {
      if (tr.parentElement && tr.parentElement.tagName === 'THEAD') continue
      const cells = [...tr.children]
      const cod = (val(cells, iCod) || '').replace(/\D/g, '')
      const nome = val(cells, iCli)
      if (!cod || !nome) continue
      out.push({
        unidasId: cod, nome, telefone: val(cells, iCel), midia: val(cells, iMid), etapa: val(cells, iSit),
        responsavel: val(cells, iResp), loja: val(cells, iLoja), url: BASE + '/crm/lead/' + cod,
      })
    }
    return out
  }

  function totalDaLista() {
    const p = document.querySelector('mat-paginator, .mat-mdc-paginator')
    const m = p && /de\s+(\d+)/.exec(p.innerText)
    return m ? Number(m[1]) : null
  }

  function botaoProxima() {
    const b = document.querySelector('.mat-mdc-paginator-navigation-next, .mat-paginator-navigation-next, button[aria-label*="Próxima" i], button[aria-label*="Next" i]')
    return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null
  }

  /** Percorre as páginas da tabela (só troca de página; não altera nada). */
  async function coletarTodas(progresso) {
    const todos = new Map()
    for (let pag = 1; pag <= 40; pag++) {
      const linhas = lerTabela()
      linhas.forEach((l) => todos.set(l.unidasId, l))
      progresso(todos.size)
      const prox = botaoProxima()
      if (!prox) break
      const primeiro = linhas[0] && linhas[0].unidasId
      prox.click()
      // espera a página trocar (primeira linha muda)
      for (let i = 0; i < 40; i++) {
        await espera(250)
        const agora = lerTabela()
        if (agora.length && agora[0].unidasId !== primeiro) break
      }
    }
    return [...todos.values()]
  }

  let ultimoTotal = -1
  let importando = false
  function telaGerenciar() {
    const total = totalDaLista()
    const visiveis = lerTabela().length
    ultimoTotal = total ?? visiveis
    const aviso = h('div', { class: 'msg' })
    const dizer = (m, cor) => { aviso.textContent = m; aviso.style.color = cor || '#5a6683' }
    const btn = h('button', { class: 'pri', onclick: async () => {
      if (!lerTabela().length) return dizer('A lista está vazia. Clique em "Filtrar" na Unidas primeiro.', '#b0003a')
      btn.disabled = true
      importando = true
      dizer('Lendo a lista...')
      const leads = await coletarTodas((n) => dizer(`Lendo a lista... ${n} lead${n === 1 ? '' : 's'}`))
      if (!leads.length) { btn.disabled = false; importando = false; return dizer('Nenhum lead encontrado na tabela.', '#b0003a') }
      dizer(`Enviando ${leads.length} leads para o AutoDrive...`)
      const r = await bg({ type: 'unidasImportar', leads })
      btn.disabled = false
      importando = false
      if (!r.ok) return dizer(r.error || 'Falha ao importar.', '#b0003a')
      const partes = [`${r.created} novo${r.created === 1 ? '' : 's'}`, `${r.updated} atualizado${r.updated === 1 ? '' : 's'}`]
      if (r.failed && r.failed.length) partes.push(`${r.failed.length} com erro`)
      dizer(`Pronto: ${partes.join(', ')}.` + (r.assignedTo ? ` Responsável no AutoDrive: ${r.assignedTo}.` : ' Atenção: sem responsável. Confira o e-mail em Leads Unidas, no popup da extensão.'), r.assignedTo ? '#047857' : '#8a4b00')
    } }, total ? `Importar os ${total} leads da lista` : 'Importar leads da lista')
    moldura('AutoDrive · Importar', h('span', { class: 'pill' }, visiveis ? String(total ?? visiveis) : '0'), [
      visiveis
        ? h('div', { class: 'mut' }, 'Envia para o AutoDrive todos os leads desta lista, página por página: código, cliente, celular, mídia e situação. Veículo e valor entram quando você abrir a ficha.')
        : h('div', { class: 'mut' }, 'Escolha o período (ex.: 30 dias) e clique em "Filtrar" na Unidas. Depois volte aqui para importar.'),
      h('div', { class: 'row' }, btn), aviso, blocoEmDia(),
    ])
  }

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------
  async function copiar(t, dizer, ok) {
    try { await navigator.clipboard.writeText(t); dizer(ok, '#047857') } catch (e) { dizer('O navegador não deixou copiar. Selecione e use Ctrl+C.', '#b0003a') }
  }

  // ---- Preenchimento do agendamento da Unidas (sem salvar) ------------------
  // Formulário "app-registro-contato": Tipo de contato (mat-select
  // formControlName=formaContato), data (matDatepicker, readonly), hora
  // (input type=time) e observação (textarea). Regra pedida pelo Beto:
  // sempre Ligação, no dia seguinte, às 23:00. Nunca clica em Salvar/Agendar.
  const visivel = (el) => !!el && el.offsetParent !== null && !host.contains(el)
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

  function setValor(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
  }

  async function esperarEl(fn, ms = 8000) {
    const fim = Date.now() + ms
    while (Date.now() < fim) { const el = fn(); if (el) return el; await espera(100) }
    return null
  }

  async function escolherForma(form, re) {
    const sel = form.querySelector('mat-select[formcontrolname="formaContato"]')
    if (!sel) return false
    if (re.test(sel.innerText)) return true
    ;(sel.querySelector('.mat-mdc-select-trigger, .mat-select-trigger') || sel).click()
    const opc = await esperarEl(() => [...document.querySelectorAll('mat-option, .mat-mdc-option')].find((o) => visivel(o) && re.test(o.innerText)))
    if (!opc) { document.querySelector('.cdk-overlay-backdrop')?.click(); return false }
    opc.click()
    await espera(200)
    return re.test(sel.innerText)
  }
  const escolherLigacao = (form) => escolherForma(form, /liga/i)

  async function escolherData(form, alvo) {
    const input = form.querySelector('input[matdatepicker], input[ng-reflect-mat-datepicker], input[formcontrolname="dataLiberacao"]') ||
      [...form.querySelectorAll('input')].find((i) => i.getAttribute('aria-haspopup') === 'dialog')
    const toggle = form.querySelector('mat-datepicker-toggle button') || (input && input.closest('mat-form-field')?.querySelector('button'))
    if (!toggle && !input) return false
    ;(toggle || input).click()
    // O rótulo acessível do dia depende do idioma do calendário (pt ou en).
    const rotulos = [
      `${alvo.getDate()} de ${MESES[alvo.getMonth()]} de ${alvo.getFullYear()}`,
      alvo.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }),
      alvo.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }),
    ].map((r) => r.toLowerCase())
    const nomesMes = [MESES[alvo.getMonth()], String(alvo.getMonth() + 1).padStart(2, '0') + '/', alvo.toLocaleDateString('en-US', { month: 'long' }).toLowerCase(), alvo.toLocaleDateString('en-US', { month: 'short' }).toLowerCase()]
    const achar = () => {
      const cells = [...document.querySelectorAll('.mat-calendar-body-cell')].filter(visivel)
      const porRotulo = cells.find((c) => rotulos.includes((c.getAttribute('aria-label') || '').toLowerCase()))
      if (porRotulo) return porRotulo
      // reserva: o mês exibido é o do alvo → procura o dia pelo número
      const periodo = (document.querySelector('.mat-calendar-period-button')?.innerText || '').toLowerCase()
      if (!nomesMes.some((m) => periodo.includes(m)) || !periodo.includes(String(alvo.getFullYear()))) return null
      return cells.find((c) => (c.querySelector('.mat-calendar-body-cell-content')?.innerText || '').trim() === String(alvo.getDate())) || null
    }
    let cell = await esperarEl(achar, 8000)
    // avança mês a mês (até 12) até achar o dia
    for (let i = 0; !cell && i < 12; i++) {
      const prox = document.querySelector('.mat-calendar-next-button')
      if (!prox || prox.disabled) break
      prox.click()
      cell = await esperarEl(achar, 4000)
    }
    if (!cell || cell.getAttribute('aria-disabled') === 'true') {
      document.querySelector('.cdk-overlay-backdrop')?.click()
      return false
    }
    cell.click()
    await espera(250)
    // fecha o calendário se ele continuar aberto
    if (document.querySelector('.mat-calendar')) { document.querySelector('.cdk-overlay-backdrop')?.click(); await espera(250) }
    const z = (n) => String(n).padStart(2, '0')
    return !input || input.value.includes(`${z(alvo.getDate())}/${z(alvo.getMonth() + 1)}`)
  }

  async function escolherAmanha(form) {
    const amanha = new Date(); amanha.setDate(amanha.getDate() + 1)
    return escolherData(form, amanha)
  }

  /**
   * Preenche o agendamento aberto na Unidas: Ligação, amanhã, 23:00 e o
   * resumo na observação. Sem formulário de agendamento aberto, cai na
   * caixa de comentário. Não salva nada.
   */
  async function colarNoCrm(t, dizer) {
    const form = [...document.querySelectorAll('app-registro-contato')].find(visivel) ||
      (document.querySelector('mat-select[formcontrolname="formaContato"]') || {}).closest?.('form')
    if (form && visivel(form)) {
      dizer('Preenchendo o agendamento...')
      const ok = []
      const falhou = []
      ;(await escolherLigacao(form)) ? ok.push('Ligação') : falhou.push('tipo de contato')
      ;(await escolherAmanha(form)) ? ok.push('amanhã') : falhou.push('data')
      // "Eu sou o responsável": liga a chave (dispensa Tipo de Responsável/Responsável)
      const chave = [...form.querySelectorAll('mat-slide-toggle [role="switch"], mat-slide-toggle input[type="checkbox"]')]
        .find((b) => /eu sou o respons/i.test(b.closest('mat-slide-toggle')?.parentElement?.innerText || ''))
      if (chave) {
        if ((chave.getAttribute('aria-checked') ?? String(chave.checked)) !== 'true') { chave.click(); await espera(400) }
        ;(chave.getAttribute('aria-checked') ?? String(chave.checked)) === 'true' ? ok.push('eu sou o responsável') : falhou.push('responsável')
      }
      const hora = [...form.querySelectorAll('input[type="time"]')].find(visivel)
      if (hora) { setValor(hora, '23:00'); ok.push('23:00') } else falhou.push('hora')
      const obs = form.querySelector('textarea[formcontrolname="observacao"]') || [...form.querySelectorAll('textarea')].find(visivel)
      if (obs) { setValor(obs, t); ok.push('observação') } else falhou.push('observação')
      dizer(falhou.length
        ? `Preenchi: ${ok.join(', ') || 'nada'}. Confira manualmente: ${falhou.join(', ')}. Depois salve na Unidas.`
        : `Agendamento preenchido: ${ok.join(', ')}. Confira e salve na Unidas.`, falhou.length ? '#8a4b00' : '#047857')
      return
    }
    const caixas = [...document.querySelectorAll('textarea')].filter(visivel)
    const alvo = caixas[caixas.length - 1]
    if (!alvo) {
      copiar(t, dizer, 'Copiado. Na Unidas, marque 👍/👎 no agendamento pendente ou clique em "Realizar Agendamento" e depois em Colar no CRM de novo.')
      return
    }
    setValor(alvo, t)
    alvo.focus()
    dizer('Resumo colocado no comentário. Para agendar (Ligação, amanhã 23:00), abra o agendamento na Unidas e clique em Colar no CRM de novo.', '#047857')
  }

  // ---------------------------------------------------------------------------
  // Ciclo: o CRM é SPA (Angular). Acompanha a URL e espera a ficha montar.
  // ---------------------------------------------------------------------------
  async function sincronizar(silencioso, esperarCarro) {
    const f = lerFicha()
    if (!f || !f.nome) return false
    // o bloco "Veículos de Interesse" monta depois do nome: espera o carro
    // aparecer (até ~6 s) para o texto já sair com o carro que o cliente procura
    if (esperarCarro && !f.veiculo) return false
    const url = location.href
    ficha = f
    const r = await bg({ type: 'unidasSync', lead: f, ficha: lerFichaCompleta() })
    // a página mudou (outro lead, login) enquanto o AutoDrive respondia: não desenha
    if (location.href !== url) return true
    ficha = f
    if (!r.ok) {
      if (!silencioso || !estado) moldura('AutoDrive', h('span', { class: 'pill late' }, '!'), [h('div', { class: 'warn' }, r.error || 'Sem conexão com o AutoDrive.'),
        h('div', { class: 'mut' }, 'Confira o token em Leads Unidas, no popup da extensão.')])
      return true
    }
    estado = r
    telaLead()
    return true
  }

  async function aoMudarDeTela() {
    const url = location.href
    if (url === ultimaUrl) return
    ultimaUrl = url
    estado = null; ficha = null
    if (/\/login/.test(location.pathname)) { if (host) root.replaceChildren(); return }
    montar()
    if (/\/crm\/lead\/\d+/.test(location.pathname)) {
      moldura('AutoDrive', h('span', { class: 'pill' }, '...'), [h('div', { class: 'mut' }, 'Lendo a ficha...')])
      // a ficha carrega depois da rota; tenta por até ~15 s
      for (let i = 0; i < 30 && url === location.href; i++) {
        if (await sincronizar(false, i < 12)) return
        await new Promise((r) => setTimeout(r, 500))
      }
      if (url === location.href) moldura('AutoDrive', h('span', { class: 'pill late' }, '!'), [h('div', { class: 'warn' }, 'Não consegui ler a ficha deste lead (nome não encontrado).')])
    } else if (/\/crm\/gerenciador-de-leads/.test(location.pathname)) {
      telaGerenciar()
    } else if (/\/crm\//.test(location.pathname)) {
      telaAgenda()
    } else if (host) root.replaceChildren()
  }

  // ---- Executor: ação feita no AutoDrive → salva na Ficha Única -------------
  const botaoPorTexto = (re, raiz = document) => [...raiz.querySelectorAll('button')].find((b) => visivel(b) && re.test(b.innerText.trim()))
  const thumbs = () => {
    const up = [...document.querySelectorAll('button')].filter((b) => visivel(b) && b.innerText.trim() === 'thumb_up')
    const down = [...document.querySelectorAll('button')].filter((b) => visivel(b) && b.innerText.trim() === 'thumb_down')
    return { up: up[0] || null, down: down[0] || null }
  }
  const avisoSucesso = () => [...document.querySelectorAll('mat-snack-bar-container, .mat-mdc-snack-bar-container, simple-snack-bar, .toast, .swal2-popup')]
    .map((e) => e.innerText || '').find((t) => /sucesso|registrad/i.test(t)) || null

  /** Confirmação "Atenção – Deseja inserir uma ação? SIM / NÃO" que a Unidas abre ao salvar. */
  async function confirmarSim(ms = 10_000) {
    const sim = await esperarEl(() => [...document.querySelectorAll('.cdk-overlay-pane.mat-mdc-dialog-panel, mat-dialog-container')].filter(visivel)
      .map((d) => [...d.querySelectorAll('button')].find((b) => /^(SIM|Confirmar|OK)$/i.test(b.innerText.trim()) && !b.disabled)).find(Boolean) || null, ms)
    if (sim) { sim.click(); await espera(800); return true }
    return false
  }

  async function agendarUmaVez(acao, quando) {
    const realizar = () => botaoPorTexto(/^Realizar Agendamento$/i)
    const btn = await esperarEl(() => (realizar() && !realizar().disabled ? realizar() : null), 15_000)
    if (!btn) return { erro: '"Realizar Agendamento" continua bloqueado' }
    const formOk = (f) => visivel(f) && f.querySelector('mat-select[formcontrolname="formaContato"]')
    let form = [...document.querySelectorAll('app-registro-contato')].find(formOk)
    if (!form) { btn.click(); form = await esperarEl(() => [...document.querySelectorAll('app-registro-contato')].find(formOk), 10_000) }
    if (!form) return { erro: 'o formulário de agendamento não abriu' }
    const re = acao.agendar.forma === 'VISITA' ? /visita/i : /liga/i
    if (!(await escolherForma(form, re))) return { erro: `opção "${acao.agendar.forma === 'VISITA' ? 'Visita' : 'Ligação'}" não encontrada em Tipo de contato` }
    if (!(await escolherData(form, quando))) return { erro: 'não consegui escolher a data no calendário' }
    const hora = [...form.querySelectorAll('input[type="time"]')].find(visivel)
    if (!hora) return { erro: 'campo de hora não encontrado' }
    setValor(hora, `${String(quando.getHours()).padStart(2, '0')}:${String(quando.getMinutes()).padStart(2, '0')}`)
    const chave = [...form.querySelectorAll('mat-slide-toggle [role="switch"], mat-slide-toggle input[type="checkbox"]')]
      .find((b) => /eu sou o respons/i.test(b.closest('mat-slide-toggle')?.parentElement?.innerText || ''))
    if (chave && (chave.getAttribute('aria-checked') ?? String(chave.checked)) !== 'true') { chave.click(); await espera(500) }
    const obs = form.querySelector('textarea[formcontrolname="observacao"]') || [...form.querySelectorAll('textarea')].find(visivel)
    if (!obs) return { erro: 'campo de descrição não encontrado' }
    setValor(obs, acao.agendar.descricao)
    await espera(400)
    if (!form.isConnected) return { erro: 'a ficha recarregou durante o preenchimento' }
    const salvar = [...form.querySelectorAll('button.btn-salvar, button.agendar')].find(visivel) || botaoPorTexto(/^(Agendar|Salvar)$/i, form)
    if (!salvar) return { erro: 'botão de salvar não encontrado' }
    if (salvar.disabled) return { erro: 'a Unidas não liberou o salvar (campo obrigatório vazio)' }
    salvar.click()
    await confirmarSim()
    return {}
  }

  // Data do agendamento pendente (o cartão do histórico onde estão os 👍/👎).
  function dataDoPendente(botao) {
    let el = botao
    for (let i = 0; el && i < 10; i++, el = el.parentElement) {
      const m = /Data escolhida para agendamento:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/.exec(el.innerText || '')
      if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5])
    }
    return null
  }

  async function executarAcao(acao) {
    if (/\/login/.test(location.pathname)) return { deslogado: true }
    const m = location.pathname.match(/\/crm\/lead\/(\d+)/)
    if (!m) return { ok: false, erro: 'fora da ficha do lead' }
    // espera a ficha montar (botões de interação)
    const realizar = () => botaoPorTexto(/^Realizar Agendamento$/i)
    if (!(await esperarEl(() => realizar() || botaoPorTexto(/^Adicionar Coment/i), 20_000))) return { ok: false, erro: 'a ficha do lead não carregou' }
    await espera(3000) // histórico e 👍/👎 terminam de carregar depois dos botões

    // 1) 👍/👎 no agendamento pendente
    let { up, down } = thumbs()
    // Regra do Beto: agendamento com data FUTURA fica em aberto, nunca leva
    // 👍/👎 automático (só o encerramento do lead fecha tudo).
    const quandoPend = dataDoPendente(up || down)
    const futuro = !!(quandoPend && quandoPend.getTime() > Date.now())
    if (futuro && !acao.finalizar && !acao.manual) {
      if (String(acao.id || '').startsWith('emdia-')) return { ok: true } // já está em dia
      if (acao.agendar) {
        const alvo = new Date(acao.agendar.quando)
        if (Math.abs(alvo.getTime() - quandoPend.getTime()) < 60_000) return { ok: true } // já agendado nessa data/hora
        if (realizar()?.disabled) {
          // não dá para abrir outro agendamento: registra como comentário
          const z = (n) => String(n).padStart(2, '0')
          const forma = acao.agendar.forma === 'VISITA' ? 'Visita' : 'Ligação'
          acao = { ...acao, agendar: null, contato: null, comentario: `${acao.agendar.descricao} Próximo contato: ${forma} em ${z(alvo.getDate())}/${z(alvo.getMonth() + 1)}/${alvo.getFullYear()} ${z(alvo.getHours())}:${z(alvo.getMinutes())}.` }
        }
      }
      if (!acao.agendar && !acao.comentario) return { ok: true }
    }
    const precisaResolver = !(futuro && !acao.finalizar && !acao.manual) && (up || down) && (acao.contato || (acao.agendar && realizar()?.disabled))
    if (precisaResolver) {
      const alvo = (acao.contato || 'NAO') === 'SIM' ? up : down
      if (!alvo) return { ok: false, erro: 'botão 👍/👎 não encontrado' }
      alvo.click()
      // a Unidas abre uma janela ("Insucesso do Contato" / confirmação) pedindo observação
      // Em aba de fundo a Unidas desenha o conteúdo da janela com atraso: espera o
      // painel E os controles dentro dele (campo/botão) existirem.
      const painel = () => [...document.querySelectorAll('.cdk-overlay-pane.mat-mdc-dialog-panel, mat-dialog-container, .mat-mdc-dialog-container')].find(visivel)
      const botaoJanela = (j) => [...j.querySelectorAll('button')].find((b) => /^(Salvar|Confirmar|Sim|OK)$/i.test(b.innerText.trim()))
      const janela = await esperarEl(() => { const j = painel(); return j && botaoJanela(j) ? j : null }, 15_000)
      if (janela) {
        // Regra da Unidas (Beto): o texto é só "Sucesso" (👍) ou "Insucesso" (👎).
        // Data e horário do contato já vêm preenchidos — não mexe neles.
        const motivo = acao.textoThumb || ((acao.contato || 'NAO') === 'SIM' ? 'Sucesso' : 'Insucesso')
        const campoTexto = () => janela.querySelector('textarea') ||
          [...janela.querySelectorAll('input')].find((i) => !['hidden', 'date', 'time', 'datetime-local'].includes(i.type) &&
            !i.hasAttribute('matdatepicker') && !i.getAttribute('aria-haspopup') && !/data|hor[aá]rio/i.test(i.closest('mat-form-field')?.innerText || ''))
        let salvarJanela = null
        for (let i = 0; i < 4 && !salvarJanela; i++) {
          const campo = campoTexto()
          if (campo && campo.value !== motivo) setValor(campo, motivo)
          salvarJanela = await esperarEl(() => { const b = botaoJanela(janela); return b && !b.disabled ? b : null }, 5000)
        }
        if (!salvarJanela) {
          janela.querySelector('button.close')?.click() // não deixa a janela aberta
          return { ok: false, erro: 'a janela do 👍/👎 não liberou o Salvar' }
        }
        salvarJanela.click()
        await esperarEl(() => (!painel() ? true : null), 15_000)
      }
      const resolvido = await esperarEl(() => !/Pendente Resposta/i.test(document.body.innerText) || avisoSucesso() || (realizar() && !realizar().disabled) ? true : null, 15_000)
      if (!resolvido) return { ok: false, erro: 'a Unidas não confirmou o 👍/👎' }
      await espera(1200)
    }

    // 2) lead encerrado no AutoDrive: finaliza na Ficha Única (Resultado da
    //    Negociação → Motivo → "Enviar para fila de Resgate" → texto → CONFIRMAR)
    if (acao.finalizar) {
      const cabecalho = () => (document.body.innerText.match(/Lead nº\s*\d+\s*-\s*[^\n]+/) || [''])[0]
      if (/resgate|insucesso/i.test(cabecalho())) return { ok: true }
      if (precisaResolver) {
        await esperarEl(() => (avisoSucesso() ? null : true), 10_000)
        await espera(2500)
      }
      const realizar = () => botaoPorTexto(/^Realizar Agendamento$/i)
      const temMotivo = (f) => visivel(f) && f.querySelector('mat-select[formcontrolname="motivo"]')
      let form = [...document.querySelectorAll('app-registro-contato')].find(temMotivo)
      if (!form) {
        const btn = await esperarEl(() => (realizar() && !realizar().disabled ? realizar() : null), 15_000)
        if (!btn) return { ok: false, erro: '"Realizar Agendamento" continua bloqueado (ação pendente sem 👍/👎?)' }
        btn.click()
        form = await esperarEl(() => [...document.querySelectorAll('app-registro-contato')].find(temMotivo), 10_000)
      }
      if (!form) return { ok: false, erro: 'o campo "Motivos" (Resultado da Negociação) não apareceu' }
      const sel = form.querySelector('mat-select[formcontrolname="motivo"]')
      const alvo = semAcento(acao.finalizar.motivo)
      if (semAcento(sel.innerText) !== alvo) {
        ;(sel.querySelector('.mat-mdc-select-trigger, .mat-select-trigger') || sel).click()
        const opc = await esperarEl(() => [...document.querySelectorAll('mat-option, .mat-mdc-option')].find((o) => visivel(o) && semAcento(o.innerText) === alvo))
        if (!opc) { document.querySelector('.cdk-overlay-backdrop')?.click(); return { ok: false, erro: `motivo "${acao.finalizar.motivo}" não existe na Ficha Única` } }
        opc.click()
        await espera(600)
      }
      const enviar = await esperarEl(() => { const b = [...form.querySelectorAll('button')].find((x) => visivel(x) && /Enviar para fila de (Resgate|Insucesso)/i.test(x.innerText)); return b && !b.disabled ? b : null }, 8000)
      if (!enviar) return { ok: false, erro: '"Enviar para fila de Resgate" não liberou' }
      enviar.click()
      const janela = await esperarEl(() => [...document.querySelectorAll('mat-dialog-container, .mat-mdc-dialog-container')].find((d) => visivel(d) && /fila de (resgate|insucesso)/i.test(d.innerText) && d.querySelector('textarea, input[type="text"]')), 10_000)
      if (!janela) return { ok: false, erro: 'a janela do motivo do Resgate não abriu' }
      setValor(janela.querySelector('textarea') || janela.querySelector('input[type="text"]'), acao.finalizar.texto)
      await espera(600)
      const confirmar = await esperarEl(() => { const b = [...janela.querySelectorAll('button')].find((x) => /^confirmar$/i.test(x.innerText.trim())); return b && !b.disabled ? b : null }, 5000)
      if (!confirmar) { [...janela.querySelectorAll('button')].find((x) => /^cancelar$/i.test(x.innerText.trim()))?.click(); return { ok: false, erro: 'a Unidas não liberou o CONFIRMAR do Resgate' } }
      confirmar.click()
      const foi = await esperarEl(() => (/resgate|insucesso/i.test(cabecalho()) ? true : null), 20_000)
      return foi ? { ok: true } : { ok: false, erro: 'a Unidas não mostrou o lead em Resgate depois de confirmar' }
    }

    // 2) novo agendamento
    if (acao.agendar) {
      const quando = new Date(acao.agendar.quando)
      const z = (n) => String(n).padStart(2, '0')
      const alvoTxt = `${z(quando.getDate())}/${z(quando.getMonth() + 1)}/${quando.getFullYear()} ${z(quando.getHours())}:${z(quando.getMinutes())}`
      const noHistorico = () => document.body.innerText.includes(`agendamento: ${alvoTxt}`)
      const toastAgendou = () => [...document.querySelectorAll('mat-snack-bar-container, .mat-mdc-snack-bar-container, simple-snack-bar, .toast, .swal2-popup')]
        .some((e) => /agendamento realizado/i.test(e.innerText || ''))
      if (noHistorico()) return { ok: true }
      if (precisaResolver) {
        // depois do 👍/👎 a Unidas recarrega a ficha (e o formulário): espera o
        // aviso sumir e a tela assentar, senão o preenchimento se perde
        await esperarEl(() => (avisoSucesso() ? null : true), 10_000)
        await espera(2500)
      }
      let ultimoErro = 'não consegui agendar'
      for (let tentativa = 1; tentativa <= 2; tentativa++) {
        if (noHistorico()) return { ok: true } // a 1ª tentativa salvou e só demorou a aparecer
        const r = await agendarUmaVez(acao, quando)
        if (r.erro) { ultimoErro = r.erro; await espera(2500); continue }
        const salvo = await esperarEl(() => (noHistorico() || toastAgendou() ? true : null), 20_000)
        if (salvo) return { ok: true }
        ultimoErro = `a Unidas não mostrou o agendamento de ${alvoTxt} no histórico`
        await espera(2500)
      }
      return { ok: false, erro: ultimoErro }
    }

    // 3) só comentário
    if (acao.comentario) {
      let caixa = [...document.querySelectorAll('textarea')].find((t) => visivel(t) && /coment/i.test(t.placeholder || ''))
      if (!caixa) { botaoPorTexto(/^Adicionar Coment/i)?.click(); caixa = await esperarEl(() => [...document.querySelectorAll('textarea')].find((t) => visivel(t) && /coment/i.test(t.placeholder || '')), 8000) }
      if (!caixa) return { ok: false, erro: 'caixa de comentário não abriu' }
      setValor(caixa, acao.comentario)
      await espera(400)
      const comentar = botaoPorTexto(/^Comentar$/i)
      if (!comentar || comentar.disabled) return { ok: false, erro: 'botão "Comentar" indisponível' }
      comentar.click()
      await confirmarSim(6000)
      const salvo = await esperarEl(() => avisoSucesso() || (caixa.value === '' || document.body.innerText.includes(acao.comentario.slice(0, 40)) ? true : null), 15_000)
      return salvo ? { ok: true } : { ok: false, erro: 'a Unidas não confirmou o comentário' }
    }
    return { ok: true }
  }

  // ── Lead criado no AutoDrive → Ficha Única (Adicionar Leads → Cadastrar Lead) ──
  // Digita o celular: se a Unidas avisar "Já existe um lead com esse celular",
  // clica SIM e devolve o código do lead que já existe (o AutoDrive acrescenta as
  // informações como comentário). Senão preenche o formulário e salva.
  const codigoNaUrl = () => (location.pathname.match(/\/crm\/(?:editar-lead|lead)\/(\d+)/) || [])[1] || null
  const painelCadastro = () => [...document.querySelectorAll('.cdk-overlay-pane')].find((p) => p.querySelector('input[formcontrolname="celular"]')) || null
  const dialogoJaExiste = () => [...document.querySelectorAll('.cdk-overlay-pane')].find((p) => visivel(p) && /J[aá] existe um lead/i.test(p.innerText || '')) || null

  async function abrirCadastro() {
    if (painelCadastro()) return painelCadastro()
    const btn = await esperarEl(() => botaoPorTexto(/^Cadastrar Lead$/i), 20_000)
    if (!btn) return null
    btn.click()
    return esperarEl(() => painelCadastro(), 10_000)
  }

  /** Digita no campo e sai dele (a Unidas procura o lead ao sair do celular/CPF/e-mail). */
  async function digitarCampo(el, v) {
    el.focus()
    setValor(el, v)
    await espera(300)
    el.blur()
  }

  /** Se a Unidas disser que o lead já existe: SIM e devolve o código (pela URL). */
  async function seJaExiste(ms) {
    const dlg = await esperarEl(() => dialogoJaExiste(), ms)
    if (!dlg) return null
    const sim = [...dlg.querySelectorAll('button')].find((b) => /^SIM$/i.test(b.innerText.trim()))
    if (!sim) return { erro: 'a Unidas avisou que o lead já existe, mas não achei o botão SIM' }
    sim.click()
    const codigo = await esperarEl(() => codigoNaUrl(), 20_000)
    return codigo ? { codigo } : { erro: 'cliquei SIM no lead que já existe, mas a ficha não abriu' }
  }

  async function escolherNoCadastro(painel, fc, alvo) {
    const sel = painel.querySelector(`mat-select[formcontrolname="${fc}"]`)
    if (!sel) return false
    const quer = semAcento(alvo)
    ;(sel.querySelector('.mat-mdc-select-trigger') || sel).click()
    const op = await esperarEl(() => {
      const ops = [...document.querySelectorAll('mat-option')].filter((o) => o.innerText.trim())
      return ops.find((o) => semAcento(o.innerText) === quer) || ops.find((o) => semAcento(o.innerText).startsWith(quer)) || null
    }, 6000)
    if (!op) { document.querySelectorAll('.cdk-overlay-transparent-backdrop').forEach((b) => b.click()); await espera(400); return false }
    op.click()
    await espera(600)
    return true
  }

  async function marcarCaixa(painel, fc, marcar) {
    if (!marcar) return
    const cb = painel.querySelector(`mat-checkbox[formcontrolname="${fc}"] input[type="checkbox"]`)
    if (cb && !cb.checked) { cb.click(); await espera(200) }
  }

  /** Procura o lead pelo celular (sem criar): devolve o código se a Unidas disser que já existe. */
  async function codigoPeloCelular(celular) {
    const painel = await abrirCadastro()
    if (!painel) return null
    const cel = painel.querySelector('input[formcontrolname="celular"]')
    await digitarCampo(cel, celular)
    const r = await seJaExiste(10_000)
    return r && r.codigo ? r.codigo : null
  }

  async function criarLeadNaFicha(d) {
    if (/\/login/.test(location.pathname)) return { deslogado: true }
    if (!/\/crm\/editar-lead\/?$/.test(location.pathname)) return { ok: false, erro: 'fora da tela Adicionar Leads' }
    if (!d || !d.celular) return { ok: false, erro: 'lead sem celular' }
    const painel = await abrirCadastro()
    if (!painel) return { ok: false, erro: 'o formulário "Cadastrar Lead" não abriu' }
    const campo = (fc) => painel.querySelector(`[formcontrolname="${fc}"]`)

    // 1) celular → a Unidas procura o lead
    await digitarCampo(campo('celular'), d.celular)
    let ja = await seJaExiste(7000)
    if (ja) return ja.codigo ? { ok: true, unidasId: ja.codigo, existia: true } : { ok: false, erro: ja.erro }

    // 2) não existe: preenche
    if (d.email && campo('email')) {
      await digitarCampo(campo('email'), d.email)
      ja = await seJaExiste(3000)
      if (ja) return ja.codigo ? { ok: true, unidasId: ja.codigo, existia: true } : { ok: false, erro: ja.erro }
    }
    if (d.cpf && campo('cpfCnpj')) {
      await digitarCampo(campo('cpfCnpj'), d.cpf)
      ja = await seJaExiste(3000)
      if (ja) return ja.codigo ? { ok: true, unidasId: ja.codigo, existia: true } : { ok: false, erro: ja.erro }
    }
    await digitarCampo(campo('nome'), d.nome)
    if (!(await escolherNoCadastro(painel, 'midia', d.midia)) && !(await escolherNoCadastro(painel, 'midia', 'Loja Vendedor'))) return { ok: false, erro: `não achei a mídia "${d.midia}"` }
    if (!(await escolherNoCadastro(painel, 'uf', d.uf || 'SP'))) return { ok: false, erro: `não consegui escolher o estado ${d.uf}` }
    const mun = await esperarEl(() => { const m = painel.querySelector('#municipio'); return m && !m.disabled ? m : null }, 6000)
    if (!mun) return { ok: false, erro: 'o campo Município não liberou' }
    mun.focus()
    setValor(mun, d.municipio || 'Osasco')
    const opMun = await esperarEl(() => [...document.querySelectorAll('mat-option')].find((o) => semAcento(o.innerText) === semAcento(d.municipio || 'Osasco')) || null, 6000)
    if (!opMun) return { ok: false, erro: `não achei o município "${d.municipio}"` }
    opMun.click()
    await espera(500)
    if (!(await escolherNoCadastro(painel, 'tipoLeadId', d.tipoLead || 'Telefone'))) return { ok: false, erro: `não consegui escolher o tipo de lead "${d.tipoLead}"` }
    if (d.formaPagamento) await escolherNoCadastro(painel, 'formaPagamento', d.formaPagamento)
    if (d.observacao && campo('observacao')) setValor(campo('observacao'), d.observacao)
    await marcarCaixa(painel, 'isFinanciamento', d.financiar)
    await marcarCaixa(painel, 'isUsaVeiculoTroca', d.troca)
    await espera(500)

    // 3) salva
    const salvar = botaoPorTexto(/^Salvar$/i, painel)
    if (!salvar || salvar.disabled) {
      const faltando = [...painel.querySelectorAll('.ng-invalid[formcontrolname], #municipio.ng-invalid')].map((e) => (e.closest('mat-form-field')?.querySelector('mat-label,label')?.innerText || e.getAttribute('formcontrolname') || '').replace('*', '').trim()).filter(Boolean)
      return { ok: false, erro: `o botão Salvar não liberou${faltando.length ? ` (falta: ${[...new Set(faltando)].join(', ')})` : ''}` }
    }
    if (d.simular) return { ok: true, simulado: true, salvarLiberado: true } // teste: para antes de salvar
    salvar.click()
    await confirmarSim(4000)
    const codigo = await esperarEl(() => codigoNaUrl(), 25_000)
    if (codigo) return { ok: true, unidasId: codigo, existia: false }
    // não mudou de tela: confere pelo celular se o lead foi criado
    const erroTela = [...document.querySelectorAll('mat-error, mat-snack-bar-container, .mat-mdc-snack-bar-container')].filter(visivel).map((e) => e.innerText.trim()).filter(Boolean).join(' · ')
    document.querySelectorAll('.cdk-overlay-pane button').forEach((b) => { if (b.innerText.trim() === 'clear' && visivel(b)) b.click() })
    await espera(1500)
    const conferido = await codigoPeloCelular(d.celular)
    if (conferido) return { ok: true, unidasId: conferido, existia: false }
    return { ok: false, erro: `cliquei em Salvar, mas o lead não apareceu na Ficha Única${erroTela ? ` (${erroTela.slice(0, 150)})` : ''}` }
  }

  // Rodada automática (background → esta aba): filtra, lê todas as páginas e devolve os leads.
  async function rodadaAutomatica(atrasados = false) {
    if (/\/login/.test(location.pathname)) return { deslogado: true }
    if (!/\/crm\/gerenciador-de-leads/.test(location.pathname)) return { ok: false, motivo: 'fora da lista' }
    const filtrar = await esperarEl(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Filtrar' && !b.disabled), 20_000)
    if (!filtrar) return /\/login/.test(location.pathname) ? { deslogado: true } : { ok: false, motivo: 'botão Filtrar não apareceu' }
    // os filtros (loja, vendedor, período) carregam depois do botão: espera
    // o vendedor aparecer preenchido e mais um respiro antes de clicar
    // os filtros carregam depois do botão: espera a loja e o nome do vendedor
    // logado (canto superior) aparecerem preenchidos nos campos
    const usuario = ((document.body.innerText.match(/^(.+?)\s*\|\s*VENDEDOR/m) || [])[1] || '').trim().split(/\s+/)[0]
    await esperarEl(() => {
      const txt = [...document.querySelectorAll('mat-select')].map((m) => m.innerText).join(' | ')
      const lojaOk = [...document.querySelectorAll('mat-select')].some((m) => /loja/i.test(m.closest('mat-form-field')?.innerText || '') && /\S{3,}/.test(m.innerText.replace(/loja atual/i, '')))
      return (!usuario || txt.toLowerCase().includes(usuario.toLowerCase())) && lojaOk ? true : null
    }, 20_000)
    await espera(3000)
    if (atrasados) {
      // liga "Atrasados" (só filtro de pesquisa, não altera nada)
      const sw = await esperarEl(() => document.querySelector('mat-slide-toggle[formcontrolname="atrasados"] button[role="switch"], mat-slide-toggle[formcontrolname="atrasados"] input[type="checkbox"]'), 10_000)
      if (!sw) return { ok: false, final: true, motivo: 'o filtro "Atrasados" não apareceu na lista' }
      if ((sw.getAttribute('aria-checked') ?? String(sw.checked)) !== 'true') { sw.click(); await espera(600) }
      if ((sw.getAttribute('aria-checked') ?? String(sw.checked)) !== 'true') return { ok: false, final: true, motivo: 'não consegui ligar o filtro "Atrasados"' }
    }
    const total = () => { const m = /total de resultados:\s*(\d+)/i.exec(document.body.innerText); if (m) return Number(m[1]); if (lerTabela().length) return lerTabela().length; return /nenhum registro encontrado/i.test(document.body.innerText) ? 0 : null } // lista vazia (0 atrasados) também conta como carregada
    let n = null
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Filtrar' && !x.disabled) || filtrar
      const antes = atrasados ? `${(document.body.innerText.match(/total de resultados:\s*\d+/i) || [''])[0]}|${lerTabela().map((l) => l.unidasId).join(',')}` : null
      b.click()
      if (atrasados) {
        // a lista padrão (últimos dias) já pode estar na tela: espera a tabela
        // trocar pelo resultado dos atrasados antes de ler
        await espera(2500)
        await esperarEl(() => (`${(document.body.innerText.match(/total de resultados:\s*\d+/i) || [''])[0]}|${lerTabela().map((l) => l.unidasId).join(',')}` !== antes ? true : null), 10_000)
        await espera(1500)
      }
      n = await esperarEl(() => (total() !== null ? total() + 1 : null), 15_000) // +1 para o 0 contar como "carregou"
      if (n && (n - 1 > 0 || atrasados)) break
      await espera(5000) // 0 resultados logo de cara costuma ser filtro ainda incompleto: tenta de novo
    }
    if (!n) return { ok: false, final: true, motivo: 'a lista não carregou depois de clicar em Filtrar (3 tentativas)' }
    if (n - 1 === 0) return { ok: true, leads: [] }
    const leads = await coletarTodas(() => {})
    return { ok: true, leads }
  }
  // ── Fichas de Venda (/ficha/...) — lidas pela tela, sem token ──────────────
  const FV_CARD = 'app-minha-ficha-card-item'
  const fvMascara = (t) => String(t || '').replace(/\b\d{4,6}[*•xX]{4,8}\d{4}\b/g, '<cartao>').replace(/\b\d{13,19}\b/g, '<cartao>')
  async function fvEscolher(fc, re) {
    const sel = document.querySelector(`mat-select[formcontrolname="${fc}"]`)
    if (!sel) return null
    const painel = sel.closest('mat-expansion-panel')
    if (painel && !painel.classList.contains('mat-expanded')) { painel.querySelector('mat-expansion-panel-header')?.click(); await espera(800) }
    ;(sel.querySelector('.mat-mdc-select-trigger') || sel).click()
    const op = await esperarEl(() => [...document.querySelectorAll('mat-option')].find((o) => re.test(o.innerText.trim())) || null, 5000)
    if (!op) { document.querySelectorAll('.cdk-overlay-backdrop').forEach((b) => b.click()); return null }
    op.click()
    await espera(700)
    return sel.innerText.trim()
  }
  function fvCartoes() {
    return [...document.querySelectorAll(FV_CARD)].map((c) => {
      const t = c.innerText
      const m = t.match(/CÓDIGO\s*\n\s*(\d+)\s*\n\s*SITUAÇÃO\s*\n\s*([^\n]+)/i)
      return m ? { codigo: m[1], situacao: m[2].trim(), placa: (t.match(/\b[A-Z]{3}\d[A-Z0-9]\d{2}\b/) || [null])[0], unidade: /VAUF/i.test(t) ? 'VAUF' : /VAUT/i.test(t) ? 'VAUT' : null, vendedor: ((t.match(/VENDEDOR\s*\n\s*([^\n]+)/i) || [])[1] || '').trim() || null } : null
    }).filter(Boolean)
  }
  const fvNome = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  const fvMesmoNome = (a, b) => !!fvNome(a) && fvNome(a) === fvNome(b)
  // cabeçalho da Ficha Única: "Dagoberto Ramos De Francisco | VENDEDOR"
  const fvUsuario = () => ((document.body.innerText.match(/(?:^|\n)\s*([^\n|]{5,80}?)\s*\|\s*(?:VENDEDOR|GERENTE|COORDENADOR|SUPERVISOR)\b/i) || [])[1] || '').trim() || null
  const fvTotal = () => { const m = document.body.innerText.match(/(\d+)\s*[-–]\s*(\d+)\s+de\s+(\d+)/); return m ? { ate: Number(m[2]), total: Number(m[3]) } : null }
  async function fvListar(unidade) {
    if (/\/login/.test(location.pathname)) return { deslogado: true, final: true }
    if (!/\/ficha\/minhas-fichas-de-venda/.test(location.pathname)) return { ok: false, final: false, motivo: 'fora da lista de fichas' }
    const sel = await esperarEl(() => document.querySelector('mat-select[formcontrolname="unidadeId"]'), 30_000)
    if (!sel) return { ok: false, final: true, motivo: 'o filtro da lista de fichas não carregou' }
    await espera(1500)
    const u = await fvEscolher('unidadeId', unidade === 'VAUF' ? /^VAUF/i : /^VAUT/i)
    if (!u) return { ok: false, final: true, motivo: `a unidade ${unidade} não aparece no filtro` }
    // só as fichas do usuário logado: o filtro Vendedor tem de estar com o nome dele
    // (filtrar antes de ele carregar traz a unidade inteira — centenas de fichas)
    const eu = fvUsuario()
    if (!eu) return { ok: false, final: true, motivo: 'não achei o nome do usuário logado na Ficha Única' }
    // (se mesmo assim vier a unidade toda, os cartões de outros vendedores são descartados abaixo)
    await esperarEl(() => { const v = document.querySelector('mat-select[formcontrolname="vendedorId"]'); return v && fvMesmoNome(v.textContent, eu) ? true : null }, 20_000)
    const btn = [...document.querySelectorAll('button')].find((b) => /^\s*Filtrar\s*$/i.test(b.innerText))
    if (!btn) return { ok: false, final: true, motivo: 'botão Filtrar não encontrado' }
    btn.click()
    // espera os cartões serem todos da unidade pedida (ou a lista vazia)
    await espera(2500)
    const ok = await esperarEl(() => { const cs = fvCartoes(); const t = fvTotal(); if (t && t.total === 0) return true; return cs.length && cs.every((c) => c.unidade === unidade) ? true : null }, 25_000)
    if (!ok) return { ok: true, final: true, fichas: [] } // nada desta unidade
    // 100 por página
    const pag = document.querySelector('mat-paginator mat-select, .mat-mdc-paginator mat-select')
    if (pag && pag.innerText.trim() !== '100') {
      ;(pag.querySelector('.mat-mdc-select-trigger') || pag).click()
      const op = await esperarEl(() => [...document.querySelectorAll('mat-option')].find((o) => o.innerText.trim() === '100') || null, 4000)
      if (op) { op.click(); await espera(3000) } else document.querySelectorAll('.cdk-overlay-backdrop').forEach((b) => b.click())
    }
    const vistos = new Map()
    for (let pagina = 0; pagina < 30; pagina++) {
      for (const c of fvCartoes()) if (c.unidade === unidade && fvMesmoNome(c.vendedor, eu)) vistos.set(c.codigo, c)
      const t = fvTotal()
      if (!t || t.ate >= t.total) break
      const prox = document.querySelector('.mat-mdc-paginator-navigation-next, button[aria-label*="Next" i], button[aria-label*="Próxima" i]')
      if (!prox || prox.disabled) break
      const antes = t.ate
      prox.click()
      await esperarEl(() => ((fvTotal() || {}).ate !== antes ? true : null), 15_000)
      await espera(1500)
    }
    return { ok: true, final: true, fichas: [...vistos.values()] }
  }
  async function fvLerFicha() {
    if (/\/login/.test(location.pathname)) return { deslogado: true, final: true }
    const m = location.pathname.match(/minha-ficha-detalhamento\/(\d+)/)
    if (!m) return { ok: false, final: false, motivo: 'fora da ficha de venda' }
    const codigo = m[1]
    const pronto = await esperarEl(() => {
      const t = document.body.innerText
      // o quadro do veículo (placa e VALOR) carrega à parte: logo depois de uma
      // edição na Ficha Única ele demora e a leitura saía sem placa e sem valor
      const veiculo = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/m.test(t) || /VALOR\s*\n\s*R\$\s*[\d.]+,\d{2}/.test(t)
      return new RegExp(`Código da Ficha\\s*${codigo}\\b`).test(t) && veiculo && /Produtos Agregados/.test(t) && /Nota Fiscal/.test(t) && document.querySelectorAll('mat-slide-toggle').length ? true : null
    }, 45_000)
    if (!pronto) return { ok: false, final: true, motivo: `a ficha ${codigo} não carregou (sem placa/valor ou sem produtos)` }
    await espera(2000) // pagamentos e notas terminam de carregar depois do cabeçalho
    const toggles = [...document.querySelectorAll('mat-slide-toggle')].map((s) => ({
      label: (s.closest('div')?.previousElementSibling?.innerText || s.innerText || '').trim().slice(0, 100),
      checked: (s.querySelector('button[role="switch"], button')?.getAttribute('aria-checked') || '') === 'true' || s.classList.contains('mat-checked') || s.classList.contains('mat-mdc-slide-toggle-checked'),
    })).filter((x) => x.label)
    return { ok: true, final: true, ficha: { codigo, texto: fvMascara(document.body.innerText).slice(0, 60_000), toggles, url: location.href.split('?')[0] } }
  }

  try {
    chrome.runtime.onMessage.addListener((req, _s, responder) => {
      if (!req) return
      if (req.type === 'unidasAutoImportar') {
        rodadaAutomatica().then(responder).catch((e) => responder({ ok: false, final: true, motivo: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasListarAtrasados') {
        rodadaAutomatica(true).then((r) => responder({ ...r, final: true })).catch((e) => responder({ ok: false, final: true, motivo: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasLerFicha') {
        ;(async () => {
          if (/\/login/.test(location.pathname)) return { deslogado: true, final: true }
          const pronto = await esperarEl(() => (lerFicha()?.nome && /Histórico de interações|Realizar Agendamento/i.test(document.body.innerText) ? true : null), 20_000)
          if (!pronto) return { ok: false, final: true, motivo: 'a ficha não carregou' }
          await espera(2500) // histórico termina de carregar depois do cabeçalho
          return { ok: true, final: true, lead: lerFicha(), ficha: lerFichaCompleta() }
        })().then(responder).catch((e) => responder({ ok: false, final: true, motivo: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasFvListar') {
        fvListar(req.unidade === 'VAUF' ? 'VAUF' : 'VAUT').then(responder).catch((e) => responder({ ok: false, final: true, motivo: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasFvLerFicha') {
        fvLerFicha().then(responder).catch((e) => responder({ ok: false, final: true, motivo: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasCriarLead') {
        criarLeadNaFicha(req.dados || {}).then((r) => responder({ ...r, final: true })).catch((e) => responder({ ok: false, final: true, erro: String(e && e.message || e) }))
        return true
      }
      if (req.type === 'unidasExecutarAcao') {
        executarAcao(req.acao || {}).then((r) => responder({ ...r, final: true })).catch((e) => responder({ ok: false, final: true, erro: String(e && e.message || e) }))
        return true
      }
    })
  } catch (e) { /* extensão recarregada */ }

  setInterval(() => { if (viva()) aoMudarDeTela() }, 800)
  setInterval(() => {
    if (!viva() || !host || !/\/crm\/gerenciador-de-leads/.test(location.pathname)) return
    const t = totalDaLista() ?? lerTabela().length
    if (t !== ultimoTotal && !importando) telaGerenciar()
  }, 1500)
  // A agenda do board se atualiza sozinha a cada 5 minutos.
  setInterval(() => { if (viva() && host && !/\/crm\/(lead\/|gerenciador-de-leads)/.test(location.pathname) && /\/crm\//.test(location.pathname) && !document.hidden) telaAgenda() }, 5 * 60_000)
  aoMudarDeTela()
})()
