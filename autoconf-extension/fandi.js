// =============================================================================
// fandi.js — preenchimento automático da ficha no FANDI (grupounidas.fandi.com.br)
// a partir da ficha do AutoDrive. Roda em TODOS os frames do FANDI: a tela de
// cadastro fica num iframe (fimanager-grupounidas.fandi.com.br).
//
// Painel (só no frame de cima): escolhe a ficha do AutoDrive (ou cola os dados
// "campo: valor"), "Preencher no FANDI", "Parar" e "Mapear campos".
//
// Passos, cada frame reconhece a tela pelo texto visível e age uma vez:
//   1. Local da venda → Departamento SEMINOVOS → Próxima
//   2. Dados do cliente → CPF → Próxima → nome, nascimento, sexo, celular →
//      "Completar cadastro"
//   3. Cadastro do Cliente (1 Cliente) → dados pessoais, endereço (complemento
//      sempre; "CS" sem complemento), residência PRÓPRIA, 700.000,00 (só com PRÓPRIA), tipo CASA, desde
//      01/01/2010, Cadastro Positivo e aceite da consulta (opção do painel) →
//      Próximo
//   4. Renda e Referências → renda, ocupação, empresa, referências.
// Modo "teste" (painel, Colar dados): para antes de Finalizar — você confere.
// Modo "análise" (botão "Disparar análise no FANDI" na ficha do AutoDrive,
// #autodrive=<id>): ao fim clica em Finalizar e segue o envio para análise.
// Só preenche campo vazio (não apaga o que o FANDI já trouxe do cadastro) —
// exceto os DADOS FIXOS (FIXOS abaixo), que são sempre lançados/corrigidos.
// =============================================================================
(() => {
  'use strict'
  if (window.__adFandiLoaded) return
  window.__adFandiLoaded = true

  const TOP = window === window.top
  // Fala com o background (API do AutoDrive). Definido aqui no topo: os iframes do FANDI também usam.
  const bg = (msg) => new Promise((r) => chrome.runtime.sendMessage(msg, (resp) => r(resp || { ok: false, error: chrome.runtime.lastError?.message })))
  const K_ATIVO = 'fandiAtivo'       // { ficha, inicio }
  const K_REL = 'fandiRelatorio'     // [{ t, frame, msg, ok }]
  const K_MAPA = 'fandiMapa'         // { [frame]: { em, campos, botoes, textos } }
  const K_CFG = 'fandiConfig'        // { marcarAceites }
  const K_LOGIN = 'fandiLogin'       // { usuario, senha, auto } — só neste PC (popup → Robô FANDI)
  const K_LOGIN_ERRO = 'fandiLoginErro'   // { t, msg } — senha recusada: não tenta de novo até salvar outra no popup
  const K_LOGIN_TENT = 'fandiLoginTent'   // [timestamps] — no máx. 3 tentativas a cada 10 min
  const K_RELOGIN = 'fandiReloginEm'      // hora do último login automático (para retomar a ficha)
  const VALIDADE_MS = 20 * 60 * 1000
  // Regra do Beto (05/12/2026): dados que os bancos não usam mais saíram do formulário
  // do site e vão SEMPRE assim no FANDI — mesmo que a ficha ou o FANDI tragam outro valor.
  const FIXOS = {
    nacionalidade: 'Brasil', naturalidade: 'SÃO PAULO', naturalidadeUf: 'SP',
    tipoResidencia: 'PRÓPRIA', tipoImovel: 'CASA', residenteDesde: '01/01/2010',
    pep: 'NAO', possuiCnh: 'SIM',
    referencias: [{ nome: 'ALAIDE SOUZA', telefone: '(11) 97022-5689', relacao: 'AMIGO' }],
    bancos: [{ banco: 'C6', tipoConta: 'Corrente', agencia: '1111', agenciaDigito: '0', conta: '111111', contaDigito: '1', desde: '01/01/2020' }],
  }
  const FANDI_URL = 'https://grupounidas.fandi.com.br/operacao/cadastrar/financiada?Cna_Codigo=5&embed=fandi-one'
  const FRAME = location.host.split('.')[0] + location.pathname.replace(/\.aspx$/i, '').slice(-40)

  // ---------------------------------------------------------------------------
  // Utilidades de DOM
  // ---------------------------------------------------------------------------
  // Pausa: com a página oculta (PC bloqueado / janela coberta) o Chrome freia os timers
  // da página e o robô "parava" no meio da ficha. Nesse caso quem conta o tempo é o
  // background da extensão (não é freado). Se a extensão foi recarregada, volta ao timer.
  const sleep = (ms) => new Promise((r) => {
    let feito = false
    const fim = () => { if (!feito) { feito = true; r() } }
    if (!document.hidden) { setTimeout(fim, ms); return }
    try { chrome.runtime.sendMessage({ type: 'fandiDormir', ms }, () => { void chrome.runtime.lastError; fim() }) } catch (e) { setTimeout(fim, ms); return }
    setTimeout(fim, ms + 15000) // reserva: se o background não responder
  })
  const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[*:]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
  const visivel = (el) => {
    if (!el || !el.isConnected) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return false
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'
  }
  const CAMPOS = 'input:not([type=hidden]):not([type=button]):not([type=submit]), select, textarea, [role=combobox]'
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ')
  const textoTela = () => norm(document.body ? document.body.innerText : '')

  /** Texto do rótulo de um campo (para o mapa e para casar). */
  function rotuloDe(el) {
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText }
    const lab = el.closest('label'); if (lab && norm(lab.innerText)) return lab.innerText
    const aria = el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.innerText)
    if (aria) return aria
    // Sobe até achar um container com texto antes do campo.
    let n = el
    for (let i = 0; i < 4 && n; i++) {
      n = n.parentElement
      if (!n) break
      const t = [...n.querySelectorAll('label, span, div, p, legend, strong, b, td, th')]
        .filter((x) => x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && !x.contains(el) && norm(ownText(x)))
        .map((x) => ownText(x))
      if (t.length) return t[t.length - 1]
    }
    return el.getAttribute('placeholder') || el.name || el.id || ''
  }

  /** Acha o campo pelo rótulo (lista de sinônimos). */
  function campo(rotulos, { tipo } = {}) {
    const alvos = rotulos.map(norm)
    const bate = (t) => { const n = norm(t); return n && alvos.some((a) => n === a || n.startsWith(a + ' ') || n === a + '?') }
    const els = [...document.querySelectorAll(CAMPOS)].filter((e) => visivel(e) || (e.tagName === 'SELECT' && visivel(e.parentElement)))
      .filter((e) => !tipo || (e.type || '').toLowerCase() === tipo)
    // 1) rótulo do próprio campo
    let achado = els.find((e) => bate(rotuloDe(e)))
    if (achado) return achado
    // 2) placeholder / name / aria
    achado = els.find((e) => bate(e.getAttribute('placeholder')) || bate(e.name) || bate(e.getAttribute('aria-label')))
    if (achado) return achado
    // 3) texto solto que bate → primeiro campo depois dele no mesmo bloco
    const textos = [...document.querySelectorAll('label, span, div, p, td, th, strong, legend')].filter((x) => visivel(x) && bate(ownText(x) || (x.children.length === 0 ? x.innerText : '')))
    for (const t of textos) {
      let box = t
      for (let i = 0; i < 4 && box; i++) {
        box = box.parentElement
        const c = box && [...box.querySelectorAll(CAMPOS)].find((e) => els.includes(e) && (t.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING))
        if (c) return c
      }
    }
    return null
  }

  /** Container da seção cujo título é `titulo` (ex.: "Endereço"). */
  function secao(titulo) {
    const t = norm(titulo)
    const tit = [...document.querySelectorAll('h1, h2, h3, h4, h5, .v-card-title, .v-expansion-panel-title, div, span')]
      .find((x) => visivel(x) && x.children.length <= 2 && norm(x.innerText) === t)
    let box = tit
    for (let i = 0; i < 6 && box; i++) { box = box.parentElement; if (box && box.querySelectorAll(CAMPOS).length) return box }
    return null
  }
  /** Igual a campo(), mas só dentro da seção. */
  function campoEm(titulo, rotulos) {
    const box = secao(titulo)
    if (!box) return null
    const alvos = rotulos.map(norm)
    const rot = (e) => { const vi = e.closest('.v-input'); let n = vi || e; for (let i = 0; i < 4 && n; i++) { const p = n.previousElementSibling; if (p && norm(p.innerText) && p.innerText.length < 80) return p.innerText; n = n.parentElement } return rotuloDe(e) }
    return [...box.querySelectorAll(CAMPOS)].filter((e) => visivel(e) || visivel(e.closest('.v-input') || e))
      .find((e) => { const n = norm(rot(e)); return alvos.some((a) => n === a || n.startsWith(a)) }) || null
  }

  const vazio = (el) => {
    if (!el) return false
    const vs = el.closest && el.closest('.v-select, .v-autocomplete')
    if (vs) { const t = vs.querySelector('.v-select__selection-text, .v-autocomplete__selection-text, .v-chip'); return !t || !norm(t.innerText) }
    if (el.tagName === 'SELECT') { const o = el.options[el.selectedIndex]; return !o || !o.value || /selecione/i.test(o.text) }
    if (el.getAttribute('role') === 'combobox' && el.tagName !== 'INPUT') return /selecione|^$/i.test(norm(el.innerText))
    const val = String(el.value || '').trim()
    return !val || /^(r\$\s*)?0+([.,]0+)?%?$/i.test(val) // "0,00" / "R$ 0,00" que o FANDI já mostra
  }

  function setNativo(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
  }

  /** Digita como gente (máscaras de CPF, data, telefone, CEP, valor). */
  async function digitar(el, v) {
    el.focus()
    el.dispatchEvent(new Event('focus', { bubbles: true }))
    setNativo(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    for (const ch of String(v)) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }))
      setNativo(el, el.value + ch)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }))
      el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }))
      await sleep(12)
    }
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
    el.blur()
    // Máscara que não aceitou digitação: grava direto.
    if (norm(el.value).replace(/\D/g, '') !== norm(v).replace(/\D/g, '') && /\d/.test(v)) {
      setNativo(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  /** Valor que o campo mostra hoje (texto da opção escolhida nas listas). */
  const valorAtual = (el) => {
    const vs = el.closest && el.closest('.v-select, .v-autocomplete')
    if (vs) { const t = vs.querySelector('.v-select__selection-text, .v-autocomplete__selection-text, .v-chip'); return t ? t.innerText : '' }
    if (el.tagName === 'SELECT') { const o = el.options[el.selectedIndex]; return o ? o.text : '' }
    if (el.getAttribute('role') === 'combobox' && el.tagName !== 'INPUT') return el.innerText
    return el.value || ''
  }
  /** O campo já tem esse valor? (dado fixo: só reescreve quando é diferente). */
  const confere = (el, ...valores) => {
    const a = norm(valorAtual(el)); if (!a) return false
    return valores.filter(Boolean).some((v) => { const b = norm(v); const da = a.replace(/\D/g, ''), db = b.replace(/\D/g, ''); return a === b || a.includes(b) || (!/[a-z]/.test(b) && db.length > 0 && da === db) })
  }

  const opcoesVisiveis = () => [...document.querySelectorAll('[role=option], .v-list-item, .select2-results__option, .dropdown-item, .mat-option, .mat-mdc-option, li, .ng-option, .vs__dropdown-option, .multiselect__option')]
    .filter((o) => visivel(o) && norm(o.innerText))

  function escolherOpcao(lista, valor) {
    const v = norm(valor)
    return lista.find((o) => norm(o.innerText) === v) || lista.find((o) => norm(o.innerText).startsWith(v)) || lista.find((o) => norm(o.innerText).includes(v))
  }

  async function selecionar(el, valor) {
    if (el.tagName === 'SELECT') {
      const o = escolherOpcao([...el.options].map((op) => Object.assign(op, { innerText: op.text })), valor)
      if (!o) return false
      el.value = o.value
      el.dispatchEvent(new Event('change', { bubbles: true }))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      // select2 / chosen por cima do select nativo
      if (window.jQuery) try { window.jQuery(el).val(o.value).trigger('change') } catch (e) {}
      return true
    }
    const vs = el.closest('.v-select, .v-autocomplete')
    if (vs) {
      // O aviso "O FANDI já está aberto em outra janela" rouba o foco e a lista fecha na hora (10/12: todas as
      // listas da Renda e Referências davam "nenhuma opção"). Tira o aviso antes de abrir.
      await liberarSessao()
      const fld = vs.querySelector('.v-field') || vs
      const inp = vs.querySelector('input:not([type=hidden])')
      const itens = () => [...document.querySelectorAll('.v-overlay--active .v-list-item')].filter(visivel).filter((x) => !/nenhum dado dispon/i.test(x.innerText))
      // Lista simples (v-select): escolhe pelo teclado, como numa <select> — o Vuetify do FANDI acha a opção
      // pelo começo do texto SEM precisar abrir a lista (funciona com a janela coberta/oculta e com aviso na tela).
      if (!vs.classList.contains('v-autocomplete') && inp && await escolherPorTeclado(vs, inp, valor)) return true
      fld.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); fld.click()
      await sleep(500)
      // A lista pode demorar a desenhar: espera até ~3 s antes de desistir.
      if (!vs.classList.contains('v-autocomplete')) for (let w = 0; w < 10 && !itens().length; w++) await sleep(250)
      let o = null
      if (vs.classList.contains('v-autocomplete') && inp) {
        // Lista virtual (ex.: 645 cidades de SP): só filtrando a opção aparece. O texto vai INTEIRO de uma vez —
        // letra por letra o Vue perde caracteres e a lista fica "Nenhum dado disponível" (06/12: Cidade de nascimento).
        // O filtro do FANDI diferencia acento: tenta o valor exato, a palavra mais longa e sem acento.
        const v = String(valor)
        const semAc = v.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        const longa = v.split(/\s+/).sort((a, b) => b.length - a.length)[0] || v
        inp.focus()
        for (const termo of [...new Set([v, longa, semAc])]) {
          setNativo(inp, termo)
          inp.dispatchEvent(new InputEvent('input', { bubbles: true, data: termo.slice(-1), inputType: 'insertText' }))
          for (let w = 0; w < 8 && !o; w++) { await sleep(250); o = escolherOpcao(itens(), valor) }
          if (o) break
        }
      } else o = escolherOpcao(itens(), valor)
      if (!o) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return false }
      o.click()
      await sleep(350)
      return true
    }
    const alvo = el.closest('.v-input, .v-select, .v-field, .select2, .select2-container, .mat-mdc-select, .ng-select, .dropdown, .form-group, .custom-select') || el
    alvo.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    alvo.click()
    await sleep(450)
    // Caixa de busca que abriu com a lista
    const busca = [...document.querySelectorAll('input[type=search], input.select2-search__field, .v-overlay input, .dropdown-menu input')].find(visivel)
    if (busca) { await digitar(busca, valor); await sleep(400) }
    const o = escolherOpcao(opcoesVisiveis(), valor)
    if (!o) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return false }
    o.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    o.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    o.click()
    await sleep(250)
    return true
  }

  /** Texto escolhido hoje numa lista do Vuetify. */
  const escolhidoEm = (vs) => { const t = vs.querySelector('.v-select__selection-text, .v-autocomplete__selection-text, .v-chip'); return t ? t.innerText : '' }
  // Outros nomes com que a opção aparece no FANDI (a escolha por teclado casa pelo COMEÇO do texto).
  const APELIDOS = { c6: ['C6 BANK', 'BANCO C6', '336', 'C6 S.A', 'C6 S/A'], corrente: ['CONTA CORRENTE', 'CC'], amigo: ['AMIGO(A)', 'AMIGA'] }
  /**
   * Escolhe a opção de um v-select digitando o começo do texto no campo (o "pula para a letra" do Vuetify:
   * ele grava a opção cujo título começa com o que foi digitado em menos de 1 s). Não depende da lista abrir.
   */
  async function escolherPorTeclado(vs, inp, valor) {
    const alvo = norm(valor)
    const casa = () => { const a = norm(escolhidoEm(vs)); return !!a && (a === alvo || a.startsWith(alvo) || a.includes(alvo) || [...(APELIDOS[alvo] || [])].some((x) => a.includes(norm(x)))) }
    if (casa()) return true
    const original = escolhidoEm(vs)
    const tecla = (ch) => inp.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }))
    // O Vue redesenha em microtarefa: uma volta de MessageChannel (não é freada com a janela oculta, ao contrário do setTimeout) basta.
    const microtarefas = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r() }; c.port2.postMessage(0) })
    for (const termo of [String(valor), ...(APELIDOS[alvo] || [])]) {
      inp.focus()
      // Letra por letra SEM pausas de relógio (passou de 1 s o Vuetify recomeça a busca). Depois de cada letra
      // confere: a opção escolhida tem que começar com o que já foi digitado. Se não começa, essa opção não
      // existe e o Vuetify pulou para outra qualquer pela última letra — para e desfaz.
      let digitado = '', errou = false
      for (const ch of termo.toLowerCase()) {
        tecla(ch); digitado += ch
        await microtarefas()
        const agora = String(escolhidoEm(vs)).toLowerCase()
        if (!agora.startsWith(digitado)) { errou = true; break }
      }
      inp.blur() // fecha a lista se o espaço a abriu (Escape poderia fechar a janela do cadastro inteira)
      await sleep(300)
      if (!errou && casa()) { vs.__adErrado = false; await sleep(200); return true }
      if (norm(escolhidoEm(vs)) !== norm(original)) {
        // Desfaz o engano: volta à opção de antes (digitando-a) ou marca para avisar se não der.
        await sleep(1100)
        if (original) { inp.focus(); for (const ch of original.toLowerCase()) tecla(ch); await microtarefas(); inp.blur(); await sleep(300) }
        vs.__adErrado = norm(escolhidoEm(vs)) !== norm(original)
      }
      await sleep(1100) // zera a busca do Vuetify antes do próximo termo
    }
    return false
  }

  /**
   * Aviso "O FANDI já está aberto em outra janela. Deseja continuar usando por aqui?" — aparece nesta aba
   * quando outra aba do FANDI (a do monitor, ou uma aberta à mão) carrega. Enquanto está na tela, o foco
   * fica preso nele e as listas não abrem. Com ficha em andamento nesta aba: clica em "Usar aqui".
   */
  async function liberarSessao() {
    if (!TOP) return false
    const re = /ja esta aberto em outra janela|outra janela|simultane|outra aba|outro dispositivo|outro navegador|outra sessao/
    const dlg = [...document.querySelectorAll('[role=dialog], .v-dialog, .v-overlay__content, .modal')].filter(visivel).find((d) => re.test(norm(d.innerText)) && !d.querySelector('input[type=password]'))
    if (!dlg) return false
    const b = [...dlg.querySelectorAll('button, a, [role=button]')].filter(visivel)
      .find((x) => /usar aqui|continuar|acessar aqui|manter|^sim|^ok/.test(norm(x.innerText)) && !/sair|cancelar|^nao|fechar|voltar/.test(norm(x.innerText)))
    if (!b) return false
    await rel('Aviso "FANDI aberto em outra janela": o robô ficou com a sessão (Usar aqui).')
    await clicarReal(b)
    await sleep(1500)
    return true
  }

  /** Opção de rádio/checkbox pelo texto ao lado (ex.: "Masculino"). */
  /**
   * Texto da PRÓPRIA opção (rádio/caixa). Não usa rotuloDe(): ele pega o texto que vem ANTES
   * do input — para o "Não" isso é o "Sim" da opção anterior (era o bug do "sem CNH").
   */
  function textoDaOpcao(r) {
    if (r.tagName !== 'INPUT' && norm(r.innerText)) return r.innerText
    if (r.id) { const l = document.querySelector(`label[for="${CSS.escape(r.id)}"]`); if (l && norm(l.innerText)) return l.innerText }
    const lab = r.closest('label'); if (lab && norm(lab.innerText)) return lab.innerText
    const aria = r.getAttribute('aria-label'); if (aria) return aria
    // Sobe enquanto o container tiver só esta opção (ex.: .v-radio, .form-check).
    let a = r
    for (let i = 0; i < 4 && a; i++) {
      a = a.parentElement
      if (!a || a.querySelectorAll('input[type=radio], input[type=checkbox]').length > 1) break
      if (norm(a.innerText)) return a.innerText
    }
    // Texto logo depois do input (irmão), sem outra opção dentro.
    const prox = r.nextElementSibling || r.parentElement?.nextElementSibling
    if (prox && norm(prox.innerText) && !prox.querySelector('input[type=radio], input[type=checkbox]')) return prox.innerText
    return ''
  }
  function opcaoPorTexto(texto, tipo, perto) {
    const t = norm(texto)
    // Com pergunta (perto) e sem achá-la, NÃO procura na página toda: o 1º "Não" da página é o da
    // "Possui CNH" — era assim que o "Parente politicamente exposto: Não" virava CNH = Não (06/12).
    const base = perto ? campoGrupo(perto) : document
    if (!base) return null
    const inputs = [...base.querySelectorAll(`input[type=${tipo}], [role=${tipo}]`)]
    return inputs.find((i) => norm(textoDaOpcao(i)) === t || norm(i.value) === t)
      || inputs.find((i) => norm(textoDaOpcao(i)).includes(t))
  }
  function campoGrupo(rotulo) {
    const r = norm(rotulo)
    const t = [...document.querySelectorAll('label, span, div, p, legend, strong')].find((x) => visivel(x) && norm(ownText(x)) === r)
    let box = t
    for (let i = 0; i < 4 && box; i++) { box = box.parentElement; if (box && box.querySelector('input[type=radio], [role=radio]')) return box }
    return null
  }
  const marcado = (i) => i.checked === true || i.getAttribute('aria-checked') === 'true'
  async function marcar(i) {
    if (!i || marcado(i)) return !!i
    const alvo = i.offsetParent ? i : (i.closest('label') || i.parentElement)
    alvo.click()
    await sleep(150)
    if (!marcado(i)) { i.click(); await sleep(150) }
    return marcado(i)
  }

  function botao(textos) {
    const alvos = textos.map(norm)
    return [...document.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit], span.btn, div.btn')]
      .filter(visivel).find((b) => alvos.includes(norm(b.innerText || b.value)))
      || [...document.querySelectorAll('button, a, [role=button], span, div')].filter((b) => visivel(b) && b.children.length <= 3 && norm(b.innerText).length < 40)
        .find((b) => alvos.some((a) => a.length > 6 && norm(b.innerText).includes(a)))
  }

  // ---------------------------------------------------------------------------
  // Relatório e mapa (chrome.storage)
  // ---------------------------------------------------------------------------
  const get = (k) => new Promise((r) => chrome.storage.local.get(k, (st) => r(st[k])))
  const set = (o) => new Promise((r) => chrome.storage.local.set(o, r))
  let filaRel = Promise.resolve()
  function rel(msg, ok = true) {
    filaRel = filaRel.then(async () => {
      const l = (await get(K_REL)) || []
      l.push({ t: Date.now(), frame: FRAME, msg, ok })
      await set({ [K_REL]: l.slice(-80) })
    })
    return filaRel
  }

  /** Avisa o AutoDrive do resultado do disparo (fica na ficha: tabela de bancos, histórico e Visão geral). */
  async function retorno(ativo, dados) {
    if (!ativo || !ativo.tentativa) return
    const r = await bg({ type: 'fandiApi', metodo: 'POST', caminho: '/api/integrations/fandi/retorno', corpo: { tentativa: ativo.tentativa, ...dados } })
    if (!r || !r.ok) await rel(`Não consegui avisar o AutoDrive do resultado: ${(r && r.error) || 'sem resposta'}`, false)
  }

  /** Falhas desta ficha (todas as telas/frames) que impedem o envio automático. */
  async function falhasCriticas(ativo) {
    // Só o que de fato impede o envio. Campo "não encontrado" no cadastro não conta:
    // quem valida é o próprio FANDI no Finalizar (se ele recusar, aparece "não aceitou").
    const desde = (ativo && ativo.inicio) || 0
    const CRITICA = /não aceitou|não avançou|falta escolher|campo\(s\) obrigatório|aviso\(s\) na tela|ficha não tem o carro|Versão: nenhuma|estoque/i
    // Quem chama já está na ÚLTIMA tela (condições): um "não avançou" de tela anterior foi superado.
    const SUPERADO = /não avançou|não consegui avançar/i
    const l = ((await get(K_REL)) || []).filter((x) => !x.ok && x.t >= desde && CRITICA.test(String(x.msg)) && !SUPERADO.test(String(x.msg)) && !/^NÃO ENVIEI|^Entrada enquadrada|^Parcelas/.test(x.msg))
    return [...new Set(l.map((x) => String(x.msg).replace(/ — mapa:.*$/s, '').slice(0, 90)))].slice(0, 5)
  }

  /** Estrutura dos campos visíveis deste frame — sem os valores. */
  async function mapear() {
    const campos = [...document.querySelectorAll(CAMPOS)].filter((e) => visivel(e) || (e.tagName === 'SELECT' && visivel(e.parentElement))).slice(0, 150).map((e) => ({
      rotulo: norm(rotuloDe(e)).slice(0, 60), tag: e.tagName.toLowerCase(), tipo: e.type || e.getAttribute('role') || '', id: e.id || '', nome: e.name || '',
      ph: e.getAttribute('placeholder') || '', vazio: vazio(e),
      opcoes: e.tagName === 'SELECT' ? [...e.options].map((o) => o.text).slice(0, 300) : undefined,
      classe: String(e.className || '').slice(0, 60),
    }))
    const botoes = [...document.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit]')].filter(visivel).map((b) => norm(b.innerText || b.value)).filter(Boolean).slice(0, 60)
    const textos = [...document.querySelectorAll('h1, h2, h3, h4, legend, .title, .v-card-title')].filter(visivel).map((h) => norm(h.innerText).slice(0, 60)).slice(0, 30)
    const mapa = (await get(K_MAPA)) || {}
    mapa[FRAME] = { em: new Date().toLocaleTimeString('pt-BR'), campos, botoes, textos }
    await set({ [K_MAPA]: mapa })
  }

  // ---------------------------------------------------------------------------
  // Passos
  // ---------------------------------------------------------------------------
  const feitos = new Set()      // passos já executados neste frame
  let ocupado = false

  async function preencher(rotulos, valor, nome, { select = false, mascara = false, em = null, forcar = false } = {}) {
    if (!valor) { return }
    const el = em ? campoEm(em, rotulos) : campo(rotulos)
    if (!el) { await rel(`${nome}: campo não encontrado`, false); return }
    if (!vazio(el) && (!forcar || confere(el, valor))) return // já veio preenchido (dado fixo: só se já for o mesmo)
    const ehSelect = select || el.tagName === 'SELECT' || el.getAttribute('role') === 'combobox' || el.readOnly || !!el.closest('.v-select, .v-autocomplete')
    let ok = true
    if (ehSelect) ok = await selecionar(el, valor)
    else if ((el.type || '') === 'date') { const [d, m, a] = valor.split('/'); setNativo(el, `${a}-${m}-${d}`); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }
    else if (mascara) await digitar(el, valor)
    else { el.focus(); setNativo(el, valor); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur', { bubbles: true })) }
    const vsE = !ok && el.closest('.v-select, .v-autocomplete')
    if (vsE && vsE.__adErrado) await rel(`${nome}: falta escolher — ficou "${escolhidoEm(vsE)}" e não é "${valor}". Confira.`, false)
    else await rel(ok ? `${nome} ✓` : `${nome}: opção "${valor}" não encontrada${document.hidden ? ' — janela do FANDI oculta' : ''}`, ok)
    await sleep(120)
  }

  const UF_NOME = { AC: 'ACRE', AL: 'ALAGOAS', AP: 'AMAPÁ', AM: 'AMAZONAS', BA: 'BAHIA', CE: 'CEARÁ', DF: 'DISTRITO FEDERAL', ES: 'ESPÍRITO SANTO', GO: 'GOIÁS', MA: 'MARANHÃO', MT: 'MATO GROSSO', MS: 'MATO GROSSO DO SUL', MG: 'MINAS GERAIS', PA: 'PARÁ', PB: 'PARAÍBA', PR: 'PARANÁ', PE: 'PERNAMBUCO', PI: 'PIAUÍ', RJ: 'RIO DE JANEIRO', RN: 'RIO GRANDE DO NORTE', RS: 'RIO GRANDE DO SUL', RO: 'RONDÔNIA', RR: 'RORAIMA', SC: 'SANTA CATARINA', SP: 'SÃO PAULO', SE: 'SERGIPE', TO: 'TOCANTINS' }
  /** Lista de estado: tenta o nome por extenso e depois a sigla. */
  async function preencherUf(uf, em, nome, rotulos = ['Estado'], forcar = false) {
    if (!uf) return
    const el = campoEm(em, rotulos)
    if (!el) { await rel(`${nome}: campo não encontrado`, false); return }
    if (!vazio(el) && (!forcar || confere(el, UF_NOME[uf], uf))) return
    const ok = (UF_NOME[uf] && await selecionar(el, UF_NOME[uf])) || await selecionar(el, uf)
    await rel(ok ? `${nome} ✓` : `${nome}: "${uf}" não encontrado`, ok)
  }

  const tokens = (t) => norm(t).replace(/[^a-z0-9.]+/g, ' ').split(' ').filter((x) => x.length > 1)
  /** Opção mais parecida (tokens em comum); exige ao menos `min` tokens. */
  function melhorOpcao(opts, alvo, min = 1) {
    const at = new Set(tokens(alvo))
    let best = null, score = 0
    for (const o of opts) {
      if (!norm(o.text) || /selecione|^laga$/i.test(norm(o.text))) continue
      const ot = tokens(o.text)
      const extra = ot.filter((t) => /^(blindad|pcd|taxi|ambulanc|basico)/.test(t) && !at.has(t)).length
      const comuns = ot.filter((t) => at.has(t)).length
      if (comuns < min) continue
      const sc = comuns + (norm(o.text) === norm(alvo) ? 5 : 0) - ot.length * 0.01 - extra * 2
      if (best === null || sc > score) { score = sc; best = o }
    }
    return best
  }
  /** Espera um <select> ter opções (listas que carregam depois da anterior). */
  async function esperarOpcoes(sel, ms = 9000) {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) { if ([...sel.options].filter((o) => norm(o.text) && !/selecione/.test(norm(o.text))).length > 0) return true; await sleep(300) }
    return false
  }
  /** <select> nativo (com select2 por cima): escolhe pela opção mais parecida e avisa o FANDI. */
  async function escolherNativo(sel, alvo, nome, { min = 1, exata = false } = {}) {
    if (!sel) { await rel(`${nome}: campo não encontrado`, false); return false }
    await esperarOpcoes(sel)
    const opts = [...sel.options]
    const o = exata ? opts.find((x) => norm(x.text) === norm(alvo)) || opts.find((x) => norm(x.text).startsWith(norm(alvo) + ' ')) || opts.find((x) => norm(x.text).includes(norm(alvo))) : melhorOpcao(opts, alvo, min)
    if (!o) { await rel(`${nome}: "${alvo}" não encontrado (${opts.length} opções)`, false); return false }
    sel.selectedIndex = o.index
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    sel.dispatchEvent(new Event('input', { bubbles: true }))
    await rel(`${nome} ✓ (${o.text.trim()})`)
    await sleep(600)
    return true
  }

  /** Versão do FANDI: "1.0 12V 4P MAN. COMPLETO (2017/2022)". Filtra pela faixa de anos, prefere COMPLETO e as palavras da ficha. */
  async function escolherVersao(sel, v) {
    if (!sel) { await rel('Versão: campo não encontrado', false); return false }
    await esperarOpcoes(sel)
    const ano = Number(v.anoModelo || v.anoFabricacao) || 0
    const faixa = (t) => { const m = String(t).match(/\((\d{4})\s*\/\s*(\d{4})\)\s*$/); return m ? [Number(m[1]), Number(m[2])] : null }
    const opts = [...sel.options].filter((o) => norm(o.text) && !/selecione|^laga$/.test(norm(o.text)))
    const noAno = ano ? opts.filter((o) => { const f = faixa(o.text); return !f || (ano >= f[0] && ano <= f[1] + 1) }) : opts
    const base = noAno.length ? noAno : opts
    const ruim = /blindad|pcd|taxi|ambulanc|basico/
    const completas = base.filter((o) => /completo/.test(norm(o.text)) && !/blindad|pcd|taxi|ambulanc/.test(norm(o.text)))
    const lista = completas.length ? completas : base.filter((o) => !ruim.test(norm(o.text)))
    // Palavras da ficha que identificam a versão (tira marca/modelo/genéricas).
    const fora = new Set([...tokens(v.marca || ''), ...tokens(v.modelo || ''), 'volks', 'vw', 'completo', 'flex', 'manual', 'automatico'])
    const chave = [...new Set(tokens(`${v.versao || ''} ${v.titulo || ''}`).filter((t) => !fora.has(t)))]
    const nota = (o) => { const ot = new Set(tokens(o.text.replace(/\(\d{4}\/\d{4}\)/, ''))); return chave.filter((t) => ot.has(t)).length }
    const ordenadas = lista.map((o) => ({ o, n: nota(o) })).sort((a, b) => b.n - a.n || a.o.text.length - b.o.text.length)
    const pick = ordenadas[0]
    if (!pick) { await rel(`Versão: nenhuma opção para ${ano || 'o ano'} (${opts.length} no total) — mapa: ${opts.slice(0, 80).map((o) => o.text.trim()).join(' | ')}`, false); return false }
    sel.selectedIndex = pick.o.index
    sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true }))
    const seguro = pick.n > 0 || lista.length === 1
    await rel(`Versão ${seguro ? '✓' : '(confira)'} (${pick.o.text.trim()})${seguro ? '' : ` — nenhuma bate com "${chave.join(' ')}"; opções do ano: ${lista.map((o) => o.text.trim()).join(' | ')}`}`, seguro)
    await sleep(600)
    return true
  }

  /** Clique como o de uma pessoa (mousedown → mouseup → click): o FANDI recalcula no evento real. */
  async function clicarReal(el) {
    const r = el.getBoundingClientRect()
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 }
    el.dispatchEvent(new PointerEvent('pointerdown', o)); el.dispatchEvent(new MouseEvent('mousedown', o))
    el.dispatchEvent(new PointerEvent('pointerup', o)); el.dispatchEvent(new MouseEvent('mouseup', o))
    el.dispatchEvent(new MouseEvent('click', o))
  }

  /** HTML enxuto perto de um elemento (vai para o relatório quando algo não é achado: é o mapa da tela). */
  function htmlPerto(el, niveis = 3, max = 1400) {
    let n = el
    for (let i = 0; i < niveis && n.parentElement && n.parentElement !== document.body; i++) n = n.parentElement
    return n.outerHTML.replace(/\s(style|data-v-[\w-]*|aria-[\w-]+|tabindex)="[^"]*"/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').replace(/\s+/g, ' ').slice(0, max)
  }
  const textoProprio = (x) => norm(x.innerText || x.value || '')
  /** "48", "48x", "48 x", "48 vezes", "48 meses" valem como 48. */
  const ehNum = (t, alvo) => t === alvo || new RegExp(`^${alvo}\\s*(x|vezes|meses)$`).test(t)

  /**
   * Botão/opção numérica de um rótulo (anos, parcelas). Procura, em ordem:
   *  1. <select> logo depois do rótulo com essa opção;
   *  2. radio com esse value;
   *  3. elemento visível com o número, abaixo do rótulo e antes do próximo rótulo;
   *  4. abre a ▼ / "mais" e procura de novo em qualquer lugar da tela (as listas abrem flutuando).
   * Se não achar, grava no relatório o HTML da área (mapeamento).
   */
  async function escolherBotaoNum(rotulo, numero, nome, { soClique = false } = {}) {
    const alvo = String(numero)
    // Pode haver mais de um rótulo igual (ex.: "Parcelas" no quadro-resumo da direita): tenta cada um,
    // começando pelos que não são do resumo.
    const labs = [...document.querySelectorAll('label, span, div, p, strong, b, h1, h2, h3, h4, h5, h6, legend, .title')]
      .filter((x) => visivel(x) && x.children.length <= 2 && norm(x.innerText) === norm(rotulo))
      .sort((a, b) => (a.closest('.resumo-item, [class*=resumo]') ? 1 : 0) - (b.closest('.resumo-item, [class*=resumo]') ? 1 : 0))
    if (!labs.length) { await rel(`${nome}: rótulo não encontrado`, false); return false }
    for (const lab of labs) if (await escolherBotaoNumEm(lab, alvo, nome, soClique)) return true
    // Último recurso: o número dentro de um grupo de números (12 · 24 · 36 · 48 · 60…), em qualquer lugar da tela.
    const emGrupo = [...document.querySelectorAll('button, a, label, span, div, li, td')]
      .filter((x) => visivel(x) && ehNum(textoProprio(x), alvo) && [...x.children].every((c) => !ehNum(textoProprio(c), alvo)) && !x.closest('.resumo-item, [class*=resumo]'))
      .find((x) => { const irmaos = [...(x.parentElement?.parentElement || x.parentElement).querySelectorAll('*')].filter((y) => /^\d{1,3}\s*(x|vezes|meses)?$/.test(textoProprio(y)) && !y.children.length); return new Set(irmaos.map(textoProprio)).size >= 3 })
    if (emGrupo) { await clicarReal(emGrupo.closest('button, a, label, li, [role=button], [role=option]') || emGrupo); await sleep(900); await rel(`${nome} ✓ (${alvo}, grupo)`); return true }
    const grupoHtml = [...document.querySelectorAll('*')].find((x) => visivel(x) && x.children.length >= 3 && [...x.children].filter((c) => /^\d{1,3}\s*(x|vezes|meses)?$/.test(textoProprio(c))).length >= 3)
    await rel(`${nome}: mapa dos números: ${grupoHtml ? htmlPerto(grupoHtml, 2, 1200) : '(nenhum grupo de números na tela)'}`, false)
    await rel(`${nome}: ${alvo} não encontrado — mapa: ${htmlPerto(labs[0])}`, false)
    return false
  }

  async function escolherBotaoNumEm(lab, alvo, nome, soClique = false) {
    const L = lab.getBoundingClientRect()
    // Próximo rótulo abaixo (limita a área deste campo).
    const proxTop = [...document.querySelectorAll('label, strong, h5, h6, legend')]
      .filter((x) => visivel(x) && x !== lab && !/^\d+$/.test(textoProprio(x)) && textoProprio(x).length > 2 && x.getBoundingClientRect().top > L.bottom + 8)
      .map((x) => x.getBoundingClientRect().top).sort((a, b) => a - b)[0] || L.bottom + 260
    // 1. select
    const cont = lab.closest('.form-group, .row, .col, [class*=col-], fieldset') || lab.parentElement
    // Só lista que aparece na tela (ou com select2 visível ao lado) — nunca um <select> escondido qualquer.
    const selVisivel = (x) => visivel(x) || (x.nextElementSibling && x.nextElementSibling.classList && x.nextElementSibling.classList.contains('select2') && visivel(x.nextElementSibling))
    const sel = soClique ? null : [...(cont ? cont.querySelectorAll('select') : [])].find((x) => selVisivel(x) && [...x.options].some((o) => norm(o.text) === alvo || o.value === alvo))
    if (sel) {
      const o = [...sel.options].find((o) => norm(o.text) === alvo || o.value === alvo)
      sel.selectedIndex = o.index; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(900); await rel(`${nome} ✓ (${alvo}, lista)`); return true
    }
    // 2. radio
    const rad = soClique ? null : [...(cont ? cont.querySelectorAll('input[type=radio]') : [])].find((x) => x.value === alvo)
    if (rad) {
      const alvoClique = (rad.id && document.querySelector(`label[for="${CSS.escape(rad.id)}"]`)) || rad.closest('label') || rad
      await clicarReal(alvoClique); rad.checked = true; rad.dispatchEvent(new Event('change', { bubbles: true }))
      await sleep(900); await rel(`${nome} ✓ (${alvo}, opção)`); return true
    }
    const candidatos = (todaTela) => [...document.querySelectorAll('button, a, label, span, div, li, td, option')]
      .filter((x) => visivel(x) && ehNum(textoProprio(x), alvo) && [...x.children].every((c) => !ehNum(textoProprio(c), alvo)))
      .filter((x) => { const r = x.getBoundingClientRect(); return todaTela || (r.top >= L.top + 4 && r.top < proxTop && Math.abs(r.left - L.left) < 700) })
      .sort((x, y) => { const a = x.getBoundingClientRect(), b = y.getBoundingClientRect(); return (Math.abs(a.top - L.bottom) + Math.abs(a.left - L.left) * 0.3) - (Math.abs(b.top - L.bottom) + Math.abs(b.left - L.left) * 0.3) })
    let b = candidatos(false)[0]
    if (!b) {
      // 4. ▼ / "mais": elementos clicáveis sem número na área do campo; tenta um por um.
      const antes = new Set(candidatos(true))
      const setas = [...document.querySelectorAll('button, a, span, i, div, [role=button]')]
        .filter((x) => { if (!visivel(x)) return false; const r = x.getBoundingClientRect(); const t = textoProprio(x); return r.top >= L.top - 4 && r.top < proxTop && r.width < 90 && r.width > 8 && r.height < 70 && (!t || /^(mais|outros|\+|▼|›|>|\.\.\.)$/.test(t) || /caret|arrow|chevron|dropdown|toggle|expand|more/i.test(String(x.className))) })
        .sort((x, y) => x.getBoundingClientRect().left - y.getBoundingClientRect().left)
      for (const seta of setas.slice(0, 6)) {
        await clicarReal(seta.closest('button, a, [role=button]') || seta); await sleep(700)
        b = candidatos(false)[0] || candidatos(true).find((x) => !antes.has(x))
        if (b) break
      }
    }
    if (b) {
      if (b.tagName === 'OPTION') { const s2 = b.closest('select'); s2.selectedIndex = b.index; s2.dispatchEvent(new Event('change', { bubbles: true })) }
      else await clicarReal(b.closest('button, a, label, li, [role=button], [role=option]') || b)
      await sleep(900); await rel(`${nome} ✓ (${alvo})`); return true
    }
    return false
  }
  const escolherAno = (rotulo, ano) => ano ? escolherBotaoNum(rotulo, ano, rotulo) : rel(`${rotulo}: a ficha não tem`, false)

  /** Lista: tenta cada candidato até um existir. */
  async function preencherOpcoes(rotulos, candidatos, nome, em, forcar = false) {
    const el = campoEm(em, rotulos)
    if (!el) { await rel(`${nome}: campo não encontrado`, false); return }
    if (!vazio(el) && (!forcar || confere(el, ...candidatos))) return
    for (const c of candidatos.filter(Boolean)) if (await selecionar(el, c)) { await rel(`${nome} ✓ (${c})`); return }
    const vs = el.closest('.v-select, .v-autocomplete')
    if (vs && vs.__adErrado) { await rel(`${nome}: falta escolher — ficou "${escolhidoEm(vs)}" e não é o da ficha (${candidatos.filter(Boolean).join(' / ')}). Confira.`, false); return }
    await rel(`${nome}: nenhuma opção (${candidatos.filter(Boolean).join(' / ')})${document.hidden ? ' — janela do FANDI oculta' : ''}`, false)
  }
  /** N-ésimo campo com o mesmo rótulo na seção (ex.: os dois "Dígito"). */
  async function preencherNth(em, rotulos, n, valor, nome, forcar = false) {
    const box = secao(em)
    const alvos = rotulos.map(norm)
    const els = box ? [...box.querySelectorAll(CAMPOS)].filter((e) => { const vi = e.closest('.v-input'); let x = vi || e, t = ''; for (let i = 0; i < 4 && x && !t; i++) { const p = x.previousElementSibling; if (p && norm(p.innerText) && p.innerText.length < 80) t = p.innerText; x = x.parentElement } return alvos.includes(norm(t)) }) : []
    const el = els[n]
    if (!el) { await rel(`${nome}: campo não encontrado`, false); return }
    if (!vazio(el) && (!forcar || norm(el.value) === norm(valor))) return
    await digitar(el, valor)
    await rel(`${nome} ✓`)
  }

  async function radio(grupo, valor, nome) {
    if (!valor) return
    // Só opções da PRÓPRIA pergunta (nunca o "Sim/Não" de outra, ex.: Possui CNH).
    const r = opcaoDoGrupo(grupo, valor)
    if (!r) { await rel(`${nome}: opção "${valor}" não encontrada`, false); return }
    const ok = await marcar(r)
    await rel(ok ? `${nome} ✓` : `${nome}: não marcou`, ok)
  }

  /** Rótulos visíveis que abrem a pergunta (ex.: "Possui CNH?"). */
  function rotulosDoGrupo(grupo) {
    const g = norm(grupo)
    return [...document.querySelectorAll('label, span, div, p, legend, strong, h4, h5, h6')]
      .filter((x) => visivel(x) && x.children.length <= 2)
      .filter((x) => { const t = norm(ownText(x) || x.innerText); return t === g || (t.startsWith(g) && t.length <= g.length + 3) })
  }
  /** Todas as opções de rádio da pergunta, por 3 caminhos (grupo, ancestrais, proximidade na tela). */
  function radiosDoGrupo(grupo) {
    const out = new Set()
    const box = campoGrupo(grupo)
    if (box) box.querySelectorAll('input[type=radio], [role=radio]').forEach((r) => out.add(r))
    for (const l of rotulosDoGrupo(grupo)) {
      let a = l
      for (let i = 0; i < 6 && a; i++) {
        a = a.parentElement
        if (!a) break
        const rs = a.querySelectorAll('input[type=radio], [role=radio]')
        if (rs.length >= 2 && rs.length <= 4) { rs.forEach((r) => out.add(r)); break }
      }
    }
    return [...out]
  }
  const textoOpcao = (r) => norm(textoDaOpcao(r) || r.value)
  function opcaoDoGrupo(grupo, valor) {
    const v = norm(valor)
    const rs = radiosDoGrupo(grupo)
    return rs.find((r) => textoOpcao(r) === v) || rs.find((r) => norm(r.value) === v || norm(r.value) === (v === 'sim' ? 'true' : v === 'nao' ? 'false' : v) || norm(r.value) === (v === 'sim' ? 's' : v === 'nao' ? 'n' : v))
      || opcaoPorTexto(valor, 'radio', grupo)
  }
  /** O resumo lateral do FANDI mostra "Possui CNH: Sim" — confere por ele também. */
  function resumoDiz(grupo, valor) {
    const g = norm(grupo).replace(/\?/g, ''), v = norm(valor)
    return [...document.querySelectorAll('div, span, p, li')].some((x) => x.children.length <= 2 && norm(x.innerText) === `${g} ${v}`)
  }
  /** A opção do grupo está marcada? */
  function radioMarcado(grupo, valor) {
    const r = opcaoDoGrupo(grupo, valor)
    if (!r || !marcado(r)) return false
    // Nunca dá como certo se a opção contrária (ex.: "Não" na CNH) é a que está marcada.
    const v = norm(valor), oposto = v === 'sim' ? 'nao' : v === 'nao' ? 'sim' : null
    return !(oposto && radiosDoGrupo(grupo).some((o) => o !== r && marcado(o) && textoOpcao(o) === oposto))
  }
  /** Clica no texto "Sim"/"Não" visível mais perto da pergunta (último recurso). */
  async function clicarTextoPerto(grupo, valor) {
    const l = rotulosDoGrupo(grupo)[0]
    if (!l) return false
    const lb = l.getBoundingClientRect(), v = norm(valor)
    const alvos = [...document.querySelectorAll('label, span, div')].filter((x) => visivel(x) && x.children.length === 0 && norm(x.innerText) === v)
      .map((x) => { const b = x.getBoundingClientRect(); return { x, d: Math.hypot(b.left - lb.left, b.top - lb.bottom), abaixo: b.top >= lb.top - 4 } })
      .filter((o) => o.abaixo && o.d < 260).sort((a, b) => a.d - b.d)
    if (!alvos.length) return false
    const el = alvos[0].x
    const r = el.closest('label, .v-radio, .v-selection-control, .radio, div')?.querySelector('input[type=radio], [role=radio]')
    ;(r && !r.offsetParent ? el : (r || el)).click()
    await sleep(400)
    return true
  }
  /** Marca e confere (até 4 vezes, com espera): o FANDI às vezes redesenha e desmarca. */
  async function garantirRadio(grupo, valor, nome) {
    if (!valor) return false
    for (let i = 0; i < 5; i++) {
      const r = opcaoDoGrupo(grupo, valor)
      if (r) {
        await marcar(r)
        if (!marcado(r)) { r.dispatchEvent(new MouseEvent('click', { bubbles: true })); r.checked = true; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })) }
      } else await clicarTextoPerto(grupo, valor)
      await sleep(500)
      if (radioMarcado(grupo, valor) || resumoDiz(grupo, valor)) { await rel(`${nome}: ${valor} ✓`); return true }
      await sleep(600)
    }
    const achados = radiosDoGrupo(grupo).map((r) => `${textoOpcao(r) || '?'}${marcado(r) ? '*' : ''}`).join(', ')
    await rel(`${nome}: não consegui marcar "${valor}" (opções vistas: ${achados || 'nenhuma'})`, false)
    return false
  }
  /** Espera a tela parar de mudar (busca do CPF no FANDI). */
  async function esperarAssentar(maxMs) {
    const ini = Date.now(); let antes = textoTela(); let estavel = 0
    await sleep(1200)
    while (Date.now() - ini < maxMs) {
      await sleep(500)
      const agora = textoTela()
      if (agora === antes) { if (++estavel >= 3) return } else { estavel = 0; antes = agora }
    }
  }

  /** Marca a caixa cujo PRÓPRIO rótulo contém a frase (não a primeira caixa do bloco). */
  async function aceite(frases, nome) {
    const alvos = frases.map(norm)
    const caixas = [...document.querySelectorAll('input[type=checkbox], [role=checkbox]')].map((c) => ({ c, box: c.closest('.v-checkbox, .v-selection-control, .v-input, label') || c.parentElement }))
      .filter(({ box }) => box && visivel(box) && box.querySelectorAll('input[type=checkbox], [role=checkbox]').length === 1)
    const achada = caixas.find(({ box }) => { const t = norm(box.innerText || box.parentElement?.innerText); return alvos.some((a) => t.includes(a)) })
      // Rótulo fora do .v-checkbox: texto do irmão seguinte.
      || caixas.find(({ box }) => { const t = norm(box.nextElementSibling?.innerText || box.parentElement?.innerText); return alvos.some((a) => t.includes(a)) && box.parentElement.querySelectorAll('input[type=checkbox]').length === 1 })
    if (!achada) { await rel(`${nome}: caixa não encontrada`, false); return }
    const ok = await marcar(achada.c)
    await rel(ok ? `${nome} ✓` : `${nome}: não marcou`, ok)
  }

  async function clicar(textos, nome) {
    const b = botao(textos)
    if (!b) { await rel(`${nome}: botão não encontrado`, false); return false }
    b.click()
    await rel(`${nome} ▶`)
    return true
  }

  async function passo(id, fn) {
    if (feitos.has(id)) return
    feitos.add(id)
    try { await fn() } catch (e) { await rel(`${id}: erro ${e && e.message || e}`, false) }
    await mapear().catch(() => {})
  }

  // ---------------------------------------------------------------------------
  // Sessão do FANDI: login automático e prioridade da aba que está fazendo a ficha.
  //  - Tela /login ou pop-up "Entre na sua conta" (sessão expirada / login simultâneo
  //    detectado) → digita o login e a senha salvos no popup e entra.
  //  - Com ficha em andamento, SÓ a aba dona da ficha reloga e aceita "continuar aqui"
  //    (prioridade do robô); as outras abas não disputam a sessão.
  //  - Sem ficha, reloga só na aba que você está olhando (não briga em aba de fundo).
  //  - Senha recusada → para de tentar (não bloqueia a conta) e avisa.
  //  - MFA / duplo login (contra-senha) não dá para automatizar → avisa.
  // ---------------------------------------------------------------------------
  let minhaAbaId = null
  /** Código da operação no FANDI ("Cód. 4590281" no cabeçalho, ou Opo_Operacao_Id na URL do iframe). */
  const codigoOperacao = () => {
    const m = String(document.body ? document.body.innerText : '').match(/C[óo]d(?:igo)?\.?\s*:?\s*(\d{6,9})\b/i)
    if (m) return Number(m[1])
    try {
      const v = new URLSearchParams(location.search).get('Opo_Operacao_Id')
      if (v) { const n = Number(/^\d+$/.test(v) ? v : atob(v)); if (n > 0) return n }
    } catch (e) { /* sem código */ }
    return null
  }
  const minhaAba = async () => {
    if (minhaAbaId == null) { const r = await bg({ type: 'fandiMinhaAba' }); minhaAbaId = r && r.ok ? r.tabId : -1 }
    return minhaAbaId
  }
  let logando = false, avisouBloqueio = 0

  async function fichaDaSessao() {
    const ativo = await get(K_ATIVO)
    const tem = !!(ativo && ativo.ficha && Date.now() - ativo.inicio < VALIDADE_MS)
    const dona = tem && (!ativo.abaId || ativo.abaId === (await minhaAba()))
    return { ativo: tem ? ativo : null, dona }
  }

  /** A ficha não pode seguir por causa do login: avisa o AutoDrive (uma vez) e encerra. */
  async function loginImpede(ativo, motivo) {
    await rel(`Login no FANDI: ${motivo}`, false)
    if (ativo && ativo.tentativa && !ativo.loginAvisado) {
      await set({ [K_ATIVO]: { ...ativo, loginAvisado: true } })
      await retorno(ativo, { enviado: false, motivo: `login no FANDI — ${motivo}` })
    }
  }

  async function cuidarSessao() {
    if (logando) return true
    const tela = textoTela()
    const { ativo, dona } = await fichaDaSessao()
    let minhaVez = ativo ? dona : (document.visibilityState === 'visible' && document.hasFocus())

    // MFA / duplo login: não dá para fazer sozinho.
    if (TOP && (/\/mfa\b|configurar-mfa/.test(location.pathname) || /\/duplo-login/.test(location.pathname))) {
      if (ativo && dona && Date.now() - avisouBloqueio > 60000) {
        avisouBloqueio = Date.now()
        await loginImpede(ativo, /duplo-login/.test(location.pathname) ? 'o FANDI pediu duplo login (contra-senha de outro usuário) — entre manualmente no PC do robô.' : 'o FANDI pediu o código de verificação (MFA) — entre manualmente no PC do robô.')
      }
      return true
    }

    // Aviso de acesso simultâneo com botão para continuar aqui: só a aba dona da ficha aceita.
    // (Inclui "O FANDI já está aberto em outra janela" — antes não era reconhecido e travava a ficha.)
    if (ativo && dona && /outra janela|simultane|outra aba|outro dispositivo|outro navegador|outra sessao/.test(tela)) {
      if (await liberarSessao()) return true
    }

    const senhaEl = [...document.querySelectorAll('input[type=password]')].find(visivel)
    if (!senhaEl) return false
    // Aba do robô que lê o monitor: sem ficha em andamento, pode entrar sozinha.
    if (!minhaVez && !ativo && TOP) { const r = await bg({ type: 'fandiMinhaAba' }); minhaVez = !!(r && r.acomp) }
    if (!minhaVez) return true // outra aba está com a ficha: não disputa a sessão
    const cred = await get(K_LOGIN)
    if (!cred || !cred.usuario || !cred.senha || cred.auto === false) {
      if (ativo && dona && Date.now() - avisouBloqueio > 60000) { avisouBloqueio = Date.now(); await loginImpede(ativo, 'o FANDI pediu login e não há login/senha salvos na extensão (popup → Robô FANDI).') }
      return true
    }
    if (await get(K_LOGIN_ERRO)) {
      if (ativo && dona && Date.now() - avisouBloqueio > 60000) { avisouBloqueio = Date.now(); await loginImpede(ativo, 'a senha salva foi recusada pelo FANDI. Salve a senha certa no popup da extensão.') }
      return true
    }
    const tent = ((await get(K_LOGIN_TENT)) || []).filter((t) => Date.now() - t < 10 * 60 * 1000)
    // Senha recusada na tentativa anterior? Só vale se foi a extensão que tentou: senha digitada
    // errada por uma pessoa não pode condenar a senha salva (e parar o robô).
    if (tent.length && /(usuario|login|senha).{0,40}(invalid|incorret|nao confere|errad)|credenciais invalidas|usuario bloqueado|conta bloqueada|acesso bloqueado/.test(tela)) {
      await set({ [K_LOGIN_ERRO]: { t: Date.now(), msg: 'Senha recusada pelo FANDI' } })
      await loginImpede(ativo, 'o FANDI recusou o login/senha salvos. Parei de tentar para não bloquear a conta — salve a senha certa no popup.')
      return true
    }
    if (tent.length >= 3) {
      if (ativo && dona && Date.now() - avisouBloqueio > 60000) { avisouBloqueio = Date.now(); await loginImpede(ativo, '3 logins seguidos em 10 min sem conseguir entrar — confira o FANDI no PC do robô.') }
      return true
    }

    logando = true
    try {
      await set({ [K_LOGIN_TENT]: [...tent, Date.now()] })
      const escopo = senhaEl.closest('form, [role=dialog], .v-dialog, .v-overlay__content, .v-card') || document
      const textos = [...escopo.querySelectorAll('input:not([type=password]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])')].filter(visivel)
      const userEl = textos.find((i) => /login|usuario|e-?mail/.test(norm(`${rotuloDe(i)} ${i.placeholder || ''} ${i.name || ''} ${i.autocomplete || ''}`)))
        || textos.filter((i) => i.compareDocumentPosition(senhaEl) & Node.DOCUMENT_POSITION_FOLLOWING).pop()
      if (userEl && norm(userEl.value) !== norm(cred.usuario)) await digitar(userEl, cred.usuario)
      await digitar(senhaEl, cred.senha)
      await sleep(400)
      const btn = [...escopo.querySelectorAll('button, [role=button], input[type=submit]')].filter(visivel)
        .find((b) => /^(entrar|acessar|login|logar|fazer login|entrar no sistema)$/.test(norm(b.innerText || b.value)) || (b.type === 'submit' && !/esqueci|cancelar/.test(norm(b.innerText))))
      if (btn) await clicarReal(btn)
      else senhaEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }))
      await rel(`Login automático no FANDI (${cred.usuario})${ativo ? ' — a ficha continua em seguida' : ''}.`)
      await set({ [K_RELOGIN]: Date.now() })
      await sleep(5000)
    } finally { logando = false }
    return true
  }

  /** Depois de um login automático no meio da ficha: se o FANDI jogou para outra tela, recomeça do início. */
  async function retomarAposLogin() {
    if (!TOP) return
    const em = await get(K_RELOGIN)
    if (!em || Date.now() - em > 90 * 1000) return
    const { ativo, dona } = await fichaDaSessao()
    if (!ativo || !dona) return
    if (/\/login|\/mfa|\/duplo-login|\/SSOLogin/i.test(location.pathname)) return
    if (ativo.fase === 'buscar' || /\/operacao|\/cliente/.test(location.pathname)) { await set({ [K_RELOGIN]: null }); return }
    await set({ [K_RELOGIN]: null, [K_ATIVO]: { ...ativo, fase: 'buscar', inicio: Date.now() } })
    await rel('Depois do login o FANDI abriu outra tela — recomeçando a ficha do início.')
    location.href = '/cliente/list'
  }

  async function tick() {
    if (ocupado) return
    const ativo = await get(K_ATIVO)
    if (!ativo || !ativo.ficha || Date.now() - ativo.inicio > VALIDADE_MS) return
    // Só a aba dona da ficha preenche: outra aba do FANDI aberta fazia tudo em dobro (e podia enviar duas vezes).
    if (ativo.abaId) { const eu = await minhaAba(); if (eu > 0 && eu !== ativo.abaId) return }
    const f = { ...ativo.ficha, ...FIXOS } // dados fixos sempre por cima da ficha
    const cfg = (await get(K_CFG)) || { marcarAceites: true }
    const tela = textoTela()
    ocupado = true
    try {
      // 0. Antes da operação: o cliente já existe no FANDI? Se sim, completa o cadastro dele
      //    (a operação pula a ficha do cliente que já existe e a proposta fica em RASCUNHO).
      if (ativo.fase === 'buscar') {
        if (!TOP) return
        if (!/\/cliente\/list/.test(location.pathname)) { location.href = '/cliente/list'; return }
        await passo('buscar', async () => {
          await sleep(1500)
          const caixa = [...document.querySelectorAll('input')].find((i) => visivel(i) && /cpf ?\/ ?nome/i.test(i.getAttribute('placeholder') || rotuloDe(i)))
          if (!caixa || !f.cpf) { await set({ [K_ATIVO]: { ...ativo, fase: 'operacao' } }); location.href = FANDI_URL; return }
          await digitar(caixa, f.cpf.replace(/\D/g, ''))
          caixa.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
          let link = null
          for (let i = 0; i < 16 && !link; i++) {
            await sleep(500)
            const linha = [...document.querySelectorAll('tr')].find((tr) => visivel(tr) && tr.innerText.includes(f.cpf))
            link = linha && (linha.querySelector('a') || [...linha.querySelectorAll('td')][1])
          }
          if (link) {
            await set({ [K_ATIVO]: { ...ativo, fase: 'cadastro' } })
            await rel('Cliente já cadastrado no FANDI — completando o cadastro antes da operação.')
            await clicarReal(link)
          } else {
            await set({ [K_ATIVO]: { ...ativo, fase: 'operacao' } })
            await rel('Cliente novo no FANDI — o cadastro é feito dentro da operação.')
            location.href = FANDI_URL
          }
        })
        return
      }
      if (ativo.fase === 'cadastro' && !/\/cliente\/view/.test(location.pathname) && TOP && /\/cliente\/list/.test(location.pathname)) return
      // 1. Local da venda
      if (tela.includes('informe onde o veiculo esta sendo vendido')) {
        await passo('local', async () => {
          const dep = campo(['Departamento'])
          if (dep && vazio(dep)) await preencher(['Departamento'], 'SEMINOVOS', 'Departamento', { select: true })
          await sleep(400)
          await clicar(['Próxima', 'Proxima'], 'Próxima (local da venda)')
        })
        return
      }
      // 2. Dados do cliente (tela do CPF e, depois, dados básicos)
      if (tela.includes('informe os dados basicos do cliente')) {
        const nomeCampo = campo(['Nome Completo'])
        if (!nomeCampo) {
          await passo('cpf', async () => {
            await preencher(['CPF ou CNPJ', 'CPF'], f.cpf, 'CPF', { mascara: true })
            await sleep(500)
            await clicar(['Próxima', 'Proxima'], 'Próxima (CPF)')
          })
        } else {
          await passo('basicos', async () => {
            // O FANDI busca o CPF e redesenha a tela com os dados do cliente: espera assentar
            // (senão a marcação de Sexo/CNH é apagada pelo redesenho — causa do "travou sem CNH").
            await esperarAssentar(6000)
            // CNH: não mexe — o FANDI já vem com "Sim" marcado por padrão (evita mudança indesejada).
            for (let t = 1; t <= 3; t++) {
              await preencher(['Nome Completo'], f.nome, 'Nome')
              await preencher(['Data de Nascimento'], f.nascimento, 'Nascimento', { mascara: true })
              await garantirRadio('Sexo', f.sexo, 'Sexo')
              await preencher(['Celular'], f.celular, 'Celular', { mascara: true })
              await sleep(600)
              // Cliente que já existe: a tela mostra "Alterar cadastro" (o cadastro já foi completado na tela do cliente) → segue.
              const jaCadastrado = textoTela().includes('alterar cadastro') && !textoTela().includes('completar cadastro')
              if (jaCadastrado) await clicar(['Próxima', 'Proxima'], `Próxima (cliente já cadastrado)${t > 1 ? ` — tentativa ${t}` : ''}`)
              else await clicar(['Completar cadastro'], `Completar cadastro${t > 1 ? ` — tentativa ${t}` : ''}`)
              // "Completar cadastro" abre o cadastro do cliente no OUTRO quadro (renda, referências, banco…),
              // que leva 30–60 s. Antes esperava só 4,5 s, clicava de novo e registrava "não avançou" — e no
              // fim o Enviar era bloqueado por esse aviso falso. Agora espera enquanto o cadastro anda.
              const clicouEm = Date.now()
              const aindaAqui = () => textoTela().includes('informe os dados basicos do cliente') && campo(['Nome Completo'])
              for (let w = 0; w < 200 && aindaAqui(); w++) {
                await sleep(1500)
                const l = (await get(K_REL)) || []
                const cadastroAndando = l.some((x) => x.t >= clicouEm && x.frame !== FRAME && Date.now() - x.t < 12000)
                if (!cadastroAndando && Date.now() - clicouEm > 15000) break
              }
              if (!aindaAqui()) return
              const erros = [...document.querySelectorAll('.v-messages__message, .v-input--error .v-messages')].filter(visivel).map((e) => (e.innerText || '').trim()).filter(Boolean)
              await rel(`Dados do cliente: ainda na tela, tentando de novo (${t}/3)${erros.length ? ` — ${erros.slice(0, 3).join('; ')}` : ''}`)
              if (t < 3) await sleep(1500)
            }
            if (textoTela().includes('informe os dados basicos do cliente') && campo(['Nome Completo'])) await rel('Dados do cliente: não consegui avançar. Confira Sexo / Possui CNH / Celular e clique em Próxima — eu continuo das próximas telas.', false)
          })
        }
        return
      }
      // 4. Condições da venda: parcelas; no modo análise clica em Enviar.
      if (tela.includes('informe as condicoes da venda')) {
        await passo('condicoes', async () => {
          await sleep(2000)
          const pz = f.veiculo && f.veiculo.parcelas
          let prazoOk = !pz
          if (pz) {
            // Escolhe o prazo e confere no quadro da direita ("48 parcelas de R$ …"); tenta de novo se não recalculou.
            for (let t = 0; t < 3; t++) {
              // 1ª tentativa: qualquer jeito; depois, só clicando no número visível (lista/opção não recalculou).
              await escolherBotaoNum('Parcelas', pz, 'Parcelas', { soClique: t > 0 })
              await sleep(1500)
              const quadro = norm(document.body.innerText).match(/(\d+) parcelas de r\$ ?([\d.,]+)/)
              if (quadro && quadro[1] === String(pz)) { prazoOk = true; await rel(`Quadro recalculado: ${pz}x de R$ ${quadro[2]}`); break }
              if (t === 2) {
                const tit = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, .title, label, strong')].find((x) => visivel(x) && norm(x.innerText) === 'parcelas' && !x.closest('.resumo-item, [class*=resumo]'))
                await rel(`Parcelas: o quadro não mudou para ${pz}x — mapa: ${tit ? htmlPerto(tit, 3, 2500) : '(título Parcelas não achado)'}`, false)
              }
            }
          }
          else await rel('Parcelas: a ficha não tem o prazo — escolha no FANDI', false)
          await sleep(1500)
          if (ativo.modo === 'analise') {
            const q = norm(document.body.innerText).match(/(\d+) parcelas de r\$ ?([\d.,]+)/)
            const valorParcela = q ? Number(q[2].replace(/\./g, '').replace(',', '.')) || null : null
            const naoEnviei = async (motivo) => { await rel(`NÃO ENVIEI: ${motivo}`, false); await retorno(ativo, { enviado: false, motivo }) }
            // Nunca envia com prazo errado ou com algo que falhou antes nesta ficha.
            if (!prazoOk) return naoEnviei(`o prazo não ficou em ${pz}x. Escolha ${pz} parcelas, confira o quadro e clique em Enviar.`)
            const falhas = await falhasCriticas(ativo)
            if (falhas.length) return naoEnviei(`confira antes — ${falhas.join(' · ')}. Depois clique em Enviar.`)
            const erros = [...document.querySelectorAll('.field-validation-error, .text-danger, .error, .invalid-feedback')].filter((e) => visivel(e) && norm(e.innerText)).length
            if (erros) return naoEnviei(`${erros} aviso(s) na tela — confira e clique em Enviar.`)
            const opAntes = codigoOperacao()
            // O Enviar costuma trocar a página deste quadro na hora — o script morre antes de avisar o
            // AutoDrive (era o "parou na última etapa" com a ficha já no FANDI). Por isso o background
            // fica sabendo ANTES do clique e conclui sozinho se este quadro sumir.
            const resumoEnvio = { tentativa: ativo.tentativa, parcelas: pz ? Number(pz) : null, valorParcela, valorTexto: q ? q[2] : null, operacaoId: opAntes }
            await bg({ type: 'fandiEnviando', ...resumoEnvio })
            if (!(await clicar(['Enviar'], 'Enviar (análise)'))) { await bg({ type: 'fandiEnviandoCancelar', tentativa: ativo.tentativa }); return naoEnviei('o botão Enviar não apareceu — clique em Enviar no FANDI.') }
            // Janelinhas/balões do FANDI (ex.: "Usar aqui", confirmação, erro) não eram vistos
            // e o robô dava "enviada" sem a operação existir (FI-2026-000089, 06/12).
            const textoAviso = () => [...document.querySelectorAll('[role=dialog], [role=alertdialog], .v-dialog, .v-overlay--active .v-card, .swal2-popup, .modal.show, .v-snackbar__content, .Vue-Toastification__toast, .toast')]
              .filter(visivel).map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ').slice(0, 300)
            let ainda = false, aviso = ''
            for (let w = 0; w < 60 && !ainda; w++) { // até 15 s
              await sleep(250)
              aviso = textoAviso() || aviso
              ainda = textoTela().includes('informe as condicoes da venda') && [...document.querySelectorAll('.field-validation-error, .text-danger, .invalid-feedback, .v-messages__message')].some((e) => visivel(e) && norm(e.innerText))
              if (!textoTela().includes('informe as condicoes da venda')) break // saiu da tela: o FANDI aceitou
            }
            if (aviso) await rel(`Depois do Enviar o FANDI mostrou: ${aviso}`)
            if (ainda) { await bg({ type: 'fandiEnviandoCancelar', tentativa: ativo.tentativa }); return naoEnviei(`o FANDI mostrou avisos depois do Enviar${aviso ? `: ${aviso}` : ''} — confira a tela.`) }
            // 15 s depois ainda na tela de condições = não entrou (se tiver entrado, a leitura do monitor corrige para "enviada").
            if (textoTela().includes('informe as condicoes da venda') && botao(['Enviar'])) {
              await bg({ type: 'fandiEnviandoCancelar', tentativa: ativo.tentativa })
              return naoEnviei(`cliquei em Enviar mas o FANDI continuou na tela de condições${aviso ? ` (${aviso})` : ''} — confira e clique em Enviar.`)
            }
            const operacaoId = codigoOperacao() || opAntes
            await retorno(ativo, { enviado: true, parcelas: pz ? Number(pz) : null, valorParcela, operacaoId })
            await rel(`Enviada para análise no FANDI${pz ? ` — ${pz}x` : ''}${valorParcela ? ` de R$ ${q[2]}` : ''}. O AutoDrive foi avisado.`)
          } else await rel('Condições prontas. Modo teste: confira e clique em Enviar no FANDI.')
        })
        return
      }
      // 3. Dados do veículo (iframe da operação)
      if (tela.includes('informe os dados do veiculo')) {
        const v = f.veiculo
        if (!v) { await passo('veiculo-sem', async () => rel('Dados do veículo: a ficha não tem o carro — preencha e siga.', false)); return }
        await passo('veiculo', async () => {
          await sleep(1200)
          const usado = opcaoPorTexto(v.usado === false ? 'Novo' : 'Usado', 'radio')
          if (usado) await marcar(usado)
          let estoqueOk = false
          if (v.estoque) estoqueOk = await escolherNativo(campo(['Estoque/Faturamento', 'estoque/faturamento']), v.estoque, 'Estoque/Faturamento', { exata: true })
          else await rel('Estoque/Faturamento: escolha RAC (Unidas) ou FLEET (Ouro Verde)', false)
          // Ordem do FANDI: ano de fabricação → ano do modelo → marca → modelo → versão (escolher o ano limpa marca/modelo).
          let versaoOk = false
          const anoFabOk = await escolherAno('Ano de fabricação', v.anoFabricacao)
          await sleep(900)
          const anoModOk = await escolherAno('Ano do modelo', v.anoModelo)
          await sleep(1200)
          const MARCA = { VW: 'VOLKSWAGEN', VOLKS: 'VOLKSWAGEN', GM: 'CHEVROLET', CHEVY: 'CHEVROLET', MERCEDES: 'MERCEDES-BENZ', 'MERCEDES BENZ': 'MERCEDES-BENZ', CHERY: 'CAOA CHERY' }
          const marcaSel = document.getElementById('opo_slctMarca') || campo(['Marca'])
          if (await escolherNativo(marcaSel, MARCA[v.marca] || v.marca, 'Marca', { exata: true })) {
            await sleep(900)
            const modeloSel = document.getElementById('opo_slctModelo') || campo(['Modelo'])
            if (await escolherNativo(modeloSel, v.modelo, 'Modelo', { exata: true }) || await escolherNativo(modeloSel, `${v.modelo} ${v.versao}`, 'Modelo (parecido)')) {
              await sleep(900)
              const versaoSel = document.getElementById('opo_slctVersao') || campo(['Versão', 'Versao'])
              // Versão: dentro da faixa de anos "(2023/2025)", sempre COMPLETO (regra do Beto), a mais parecida.
              versaoOk = await escolherVersao(versaoSel, v)
            }
          }
          // Valor/entrada/km/placa/cor só aparecem depois da versão (às vezes 10 s): espera antes de preencher.
          for (let w = 0; w < 30 && !campo(['Valor do veículo', 'Valor do veiculo']); w++) await sleep(500)
          await preencher(['Valor do veículo', 'Valor do veiculo'], v.valor, 'Valor do veículo', { mascara: true })
          await preencher(['Valor da entrada (R$)', 'Valor da entrada'], v.entrada, 'Valor da entrada', { mascara: true })
          if (v.entradaEnquadrada) await rel(`Entrada enquadrada em 20%: R$ ${v.entrada} (cliente informou ${v.entradaReal ? 'R$ ' + v.entradaReal : 'nada'})`, false)
          else if (v.manterEntrada) await rel(`Entrada mantida abaixo de 20% (Manter valor de entrada): R$ ${v.entrada}`)
          await preencher(['Quilometragem'], v.km, 'Quilometragem (km)', { mascara: true })
          await preencher(['Placa'], v.placa, 'Placa')
          await preencher(['Cor'], v.cor, 'Cor')
          if (v.chassi) await preencher(['Chassi'], v.chassi, 'Chassi')
          if (v.renavam) await preencher(['Renavam'], v.renavam, 'Renavam')
          await sleep(500)
          const faltam = [!estoqueOk && 'estoque (RAC/FLEET)', !anoFabOk && 'ano de fabricação', !anoModOk && 'ano do modelo', !versaoOk && 'versão'].filter(Boolean)
          if (faltam.length) { await rel(`Falta escolher: ${faltam.join(', ')}. Escolha na tela e clique em Próxima — o resto segue sozinho.`, false); return }
          await rel('Dados do veículo preenchidos.')
          await clicar(['Próxima', 'Proxima'], 'Próxima (condições da venda)')
          await sleep(3500)
          if (textoTela().includes('informe os dados do veiculo')) {
            const avisos = [...document.querySelectorAll('.field-validation-error, .text-danger, .error, .invalid-feedback, .select2-selection--error, .has-error')].filter((e) => visivel(e) && norm(e.innerText)).map((e) => e.innerText.trim()).slice(0, 5)
            await rel(`O FANDI não avançou${avisos.length ? ': ' + avisos.join(' · ') : ''}. Confira os campos e clique em Próxima.`, false)
          }
        })
        return
      }
      // 3/4. Cadastro do Cliente (modal ou página própria)
      if (tela.includes('preencha os dados solicitados para cadastrar o cliente') || (tela.includes('cadastro do cliente') && tela.includes('renda e referencias'))) {
        const naRenda = !campo(['Nome da mãe', 'Nome da mae']) && !tela.includes('informacoes do imovel')
        if (!naRenda) {
          await passo('cliente', async () => {
            await sleep(1200)
            const P = 'Dados pessoais'
            await preencher(['Nome completo'], f.nome, 'Nome', { em: P })
            await radio('Sexo', f.sexo, 'Sexo')
            await preencher(['Data de nascimento'], f.nascimento, 'Nascimento', { mascara: true, em: P })
            await preencher(['Escolaridade'], f.escolaridade, 'Escolaridade', { select: true, em: P })
            await preencher(['Estado civil'], f.estadoCivil, 'Estado civil', { select: true, em: P })
            await preencher(['Nome da mãe', 'Nome da mae'], f.mae, 'Mãe', { em: P })
            await preencher(['Nome do pai'], f.pai || 'NÃO DECLARADO', 'Pai', { em: P })
            await preencher(['Nacionalidade'], FIXOS.nacionalidade, 'Nacionalidade', { select: true, em: 'Nacionalidade', forcar: true })
            await sleep(500)
            await preencherUf(FIXOS.naturalidadeUf, 'Nacionalidade', 'UF de nascimento', ['Estado'], true)
            await sleep(800)
            await preencher(['Cidade'], FIXOS.naturalidade, 'Cidade de nascimento', { select: true, em: 'Nacionalidade', forcar: true })
            await preencher(['Órgão emissor', 'Orgao emissor'], f.rgOrgao || 'SSP', 'Órgão emissor', { select: true, em: 'Documento' })
            await preencher(['N° do documento', 'Nº do documento', 'No do documento', 'Número do documento'], f.rg, 'RG', { em: 'Documento' })
            await preencherUf(f.rgUf || f.naturalidadeUf, 'Documento', 'UF do RG', ['Estado de emissão'])
            await preencher(['Data de emissão'], f.rgEmissao, 'Emissão do RG', { mascara: true, em: 'Documento' })
            await preencher(['E-mail', 'Email'], f.email, 'E-mail', { em: 'Contato' })
            await preencher(['Celular'], f.celular, 'Celular', { mascara: true, em: 'Contato' })
            await preencher(['CEP'], f.cep, 'CEP', { mascara: true, em: 'Endereço' })
            await sleep(2500) // CEP traz estado, cidade, bairro e logradouro
            await preencherUf(f.uf, 'Endereço', 'UF do endereço')
            await preencher(['Cidade'], f.cidade, 'Cidade', { select: true, em: 'Endereço' })
            await preencher(['Bairro'], f.bairro, 'Bairro', { em: 'Endereço' })
            await preencher(['Logradouro'], f.logradouro, 'Logradouro', { em: 'Endereço' })
            await preencher(['Número', 'Numero'], f.numero, 'Número', { em: 'Endereço' })
            await preencher(['Complemento'], f.complemento || 'CS', 'Complemento', { em: 'Endereço' })
            await preencher(['Tipo de residência'], FIXOS.tipoResidencia, 'Tipo de residência', { select: true, em: 'Informações do imóvel', forcar: true })
            await sleep(700) // "Valor do imóvel" só aparece com residência PRÓPRIA
            if (campoEm('Informações do imóvel', ['Valor do imóvel'])) await preencher(['Valor do imóvel'], f.valorImovel || '700.000,00', 'Valor do imóvel', { mascara: true, em: 'Informações do imóvel' })
            await preencher(['No imóvel desde'], FIXOS.residenteDesde, 'No imóvel desde', { mascara: true, em: 'Informações do imóvel', forcar: true })
            await preencher(['Tipo de imóvel'], FIXOS.tipoImovel, 'Tipo de imóvel', { select: true, em: 'Informações do imóvel', forcar: true })
            if (f.padroes && f.padroes.length) await rel(`Regra padrão usada (ficha sem o dado): ${f.padroes.join(', ')}`, false)
            if (cfg.marcarAceites !== false) {
              await aceite(['desejo aderir ao cadastro positivo'], 'Cadastro Positivo')
              await aceite(['sistema de informacoes de credito'], 'Autorização SCR')
            } else await rel('Aceites desligados no painel — marque após confirmar com o cliente', false)
            await sleep(400)
            const erros = [...document.querySelectorAll('.v-messages__message, .v-input--error .v-messages')].filter(visivel).length
            if (erros) { await rel(`${erros} campo(s) com erro na tela — confira antes de avançar`, false); return }
            await clicar(['Próximo', 'Proximo'], 'Próximo (Renda e Referências)')
            // O FANDI só valida no Próximo: se ficou na mesma tela, diz QUAIS campos (antes o robô ficava 4 min parado).
            await sleep(3500)
            if (campo(['Nome da mãe', 'Nome da mae']) && !textoTela().includes('vinculo empregaticio')) {
              const ruins = [...document.querySelectorAll('.v-input--error')].filter(visivel)
                .map((e) => norm((e.querySelector('label') || {}).innerText || rotuloDe(e.querySelector('input, select') || e))).filter(Boolean)
              await rel(`Cadastro do cliente: o FANDI não aceitou${ruins.length ? ` — ${[...new Set(ruins)].slice(0, 5).join(', ')}` : ''}. Confira e clique em Próximo.`, false)
            }
          })
        } else {
          await passo('renda', async () => {
            // Até 3 voltas: uma lista que não pegou (aviso na tela, janela coberta) ganha outra chance sozinha —
            // só preenche o que ainda está vazio. Antes parava na 1ª e pedia para completar à mão.
            for (let tent = 1; ; tent++) {
              await sleep(1200)
              // Profissão — vínculo primeiro: os demais campos aparecem conforme a escolha.
              const VINC = { ASSALARIADO: ['ASSALARIADO', 'CLT', 'EMPREGADO'], 'EMPRESÁRIO': ['EMPRESÁRIO', 'SÓCIO', 'PROPRIETÁRIO'], 'AUTÔNOMO': ['AUTÔNOMO', 'AUTONOMO'], APOSENTADO: ['APOSENTADO'], PENSIONISTA: ['PENSIONISTA'], 'FUNCIONÁRIO PÚBLICO': ['FUNCIONÁRIO PÚBLICO', 'SERVIDOR'], 'PROFISSIONAL LIBERAL': ['PROFISSIONAL LIBERAL', 'LIBERAL'] }
              await preencherOpcoes(['Vínculo empregatício', 'Vinculo empregaticio'], VINC[f.ocupacao] || [f.ocupacao], 'Vínculo empregatício', 'Profissão')
              await sleep(1200) // os campos abaixo aparecem conforme o vínculo
              const P = 'Profissão', E = 'Dados da empresa'
              if (campoEm(P, ['Cargo'])) await preencher(['Cargo'], f.profissao, 'Cargo', { select: true, em: P })
              await preencher(['Valor da renda', 'Renda'], f.renda, 'Valor da renda', { mascara: true, em: P })
              // Assalariado: "Data de início"; empresário: "Sócio desde" (sem data na ficha, o AutoDrive manda a abertura da empresa).
              if (campoEm(P, ['Sócio desde', 'Socio desde'])) await preencher(['Sócio desde', 'Socio desde'], f.admissao, 'Sócio desde', { mascara: true, em: P })
              else await preencher(['Data de início', 'Data de inicio', 'Data de admissão'], f.admissao, 'Data de início', { mascara: true, em: P })
              // Empresário: CNPJ da empresa (o nome/telefone/endereço vêm da Receita pelo AutoDrive quando faltam).
              if (campoEm(E, ['CNPJ'])) {
                if (f.empresaCnpj) { await preencher(['CNPJ'], f.empresaCnpj, 'CNPJ da empresa', { mascara: true, em: E }); await sleep(1500) }
                else await rel('CNPJ da empresa: a ficha não tem — informe no F&I (Cadastro › Empresa)', false)
              }
              await preencher(['Nome da empresa', 'Razão social', 'Razao social'], f.empresa, 'Nome da empresa', { em: E })
              if (campoEm(E, ['Fonte de renda'])) await preencherOpcoes(['Fonte de renda'], [f.fonteRenda || (f.ocupacao === 'FUNCIONÁRIO PÚBLICO' ? 'GOVERNO MUNICIPAL' : 'EMPRESA PRIVADA')], 'Fonte de renda', E)
              // "Ramo de atividade" no FANDI é o TIPO da empresa: ECONOMIA MISTA, EMPRESA PRIVADA, GOVERNO ESTADUAL /
              // FEDERAL / MUNICIPAL, PESSOA FÍSICA (não existe "PRESTAÇÃO DE SERVIÇOS" — era 1 campo vazio em toda ficha).
              if (campoEm(E, ['Ramo de atividade'])) {
                const emp = norm(f.empresa)
                const gov = /prefeitura|municip|camara municipal/.test(emp) ? 'GOVERNO MUNICIPAL' : /federal|inss|receita federal|uniao\b/.test(emp) ? 'GOVERNO FEDERAL' : /estad|governo do estado/.test(emp) ? 'GOVERNO ESTADUAL' : null
                const ramos = [f.ramo, (f.ocupacao === 'FUNCIONÁRIO PÚBLICO' && f.fonteRenda) || gov || (f.ocupacao === 'FUNCIONÁRIO PÚBLICO' ? 'GOVERNO MUNICIPAL' : null), 'EMPRESA PRIVADA']
                await preencherOpcoes(['Ramo de atividade'], [...new Set(ramos.filter(Boolean))], 'Ramo de atividade', E)
              }
              await preencher(['Telefone'], f.empresaTelefone, 'Telefone da empresa', { mascara: true, em: E })
              // Endereço profissional (aparece para assalariado/empresário): CEP preenche o resto.
              if (secao('Endereço profissional') && f.empresaCep) {
                const EP = 'Endereço profissional'
                await preencher(['CEP'], f.empresaCep, 'CEP da empresa', { mascara: true, em: EP })
                await sleep(2500)
                await preencher(['Número', 'Numero'], f.empresaNumero || 'SN', 'Número da empresa', { em: EP })
                if (f.empresaComplemento && campoEm(EP, ['Complemento'])) await preencher(['Complemento'], f.empresaComplemento, 'Complemento da empresa', { em: EP })
              } else if (secao('Endereço profissional')) await rel('Endereço profissional: a ficha não tem o CEP da empresa', false)
              // Dados fixos (regra do Beto, 05/12/2026): PEP sempre Não, referência pessoal e bancária sempre as mesmas.
              await radio('Parente politicamente exposto', 'Não', 'Parente politicamente exposto')
              // Referências pessoais
              const ref = FIXOS.referencias[0]
              await preencher(['Nome'], ref.nome, 'Referência — nome', { em: 'Referências pessoais', forcar: true })
              await preencherOpcoes(['Relação', 'Relacao', 'Grau de relacionamento'], [ref.relacao], 'Referência — relação', 'Referências pessoais', true)
              await preencher(['Telefone', 'Celular'], ref.telefone, 'Referência — telefone', { mascara: true, em: 'Referências pessoais', forcar: true })
              // Referências bancárias
              const bco = FIXOS.bancos[0]
              const B = 'Referências bancárias'
              await preencher(['Banco'], bco.banco, 'Banco', { select: true, em: B, forcar: true })
              await preencherOpcoes(['Tipo de conta'], [bco.tipoConta], 'Tipo de conta', B, true)
              await preencher(['Agência', 'Agencia'], bco.agencia, 'Agência', { em: B, forcar: true })
              await preencherNth(B, ['Dígito', 'Digito'], 0, bco.agenciaDigito, 'Dígito da agência', true)
              await preencher(['Conta'], bco.conta, 'Conta', { em: B, forcar: true })
              await preencherNth(B, ['Dígito', 'Digito'], 1, bco.contaDigito, 'Dígito da conta', true)
              await preencher(['Cliente desde'], bco.desde, 'Cliente desde', { mascara: true, em: B, forcar: true })
              await sleep(800)
              const erros = [...document.querySelectorAll('.v-messages__message, .v-input--error')].filter(visivel)
              if (!erros.length) break
              if (tent < 3) {
                await rel(`Renda e Referências: ${erros.length} campo(s) ainda vazio(s)${document.hidden ? ' (janela do FANDI oculta)' : ''} — tentando de novo (${tent + 1}/3)`)
                await liberarSessao()
                await bg({ type: 'fandiTrazerFrente' })
                await sleep(2500)
                continue
              }
              await rel(`${erros.length} campo(s) obrigatório(s) vazio(s) ou com erro — complete e clique em Finalizar`, false); erros[0].scrollIntoView({ block: 'center' }); return
            }
            await clicar(['Finalizar'], 'Finalizar cadastro do cliente')
            // Cliente que já existia no FANDI: cadastro atualizado na tela do cliente → agora a operação.
            if (ativo.fase === 'cadastro' && /\/cliente\/view/.test(location.pathname)) {
              await sleep(3500)
              const ainda = [...document.querySelectorAll('.v-messages__message, .v-input--error')].filter(visivel)
              if (ainda.length) { await rel('O FANDI não aceitou o cadastro — confira os campos em vermelho e clique em Finalizar.', false); return }
              await set({ [K_ATIVO]: { ...ativo, fase: 'operacao' } })
              await rel('Cadastro do cliente atualizado. Abrindo a operação…')
              location.href = FANDI_URL
            }
          })
        }
      }
    } finally { ocupado = false }
  }

  // Liga o ciclo em todo frame do FANDI.
  let espera = null
  const agendar = () => {
    clearTimeout(espera)
    espera = setTimeout(async () => {
      try {
        if (await cuidarSessao()) return // tela de login / aviso de sessão: resolve primeiro
        await retomarAposLogin()
        await tick()
      } catch (e) { /* segue no próximo ciclo */ }
    }, 500)
  }
  new MutationObserver(agendar).observe(document.documentElement, { childList: true, subtree: true })
  setInterval(agendar, 2000)
  // O background cutuca a cada 30 s: com a página oculta o setInterval acima fica freado.
  chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'fandiAcordar') agendar() })
  chrome.storage.onChanged.addListener((ch) => {
    if (ch[K_ATIVO]) { feitos.clear(); agendar() }
    if (ch.fandiPedirMapa) mapear().catch(() => {})
  })
  agendar()

  if (!TOP) return

  // ---------------------------------------------------------------------------
  // Painel (frame de cima)
  // ---------------------------------------------------------------------------
  // Recarregar a extensão sem recarregar a página deixa o painel antigo: remove.
  document.querySelectorAll('#ad-fandi-host').forEach((n) => n.remove())
  const host = document.createElement('div')
  host.id = 'ad-fandi-host'
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646'
  const sh = host.attachShadow({ mode: 'open' })
  sh.innerHTML = `<style>
    :host{all:initial} *{box-sizing:border-box;font-family:Inter,Segoe UI,Arial,sans-serif}
    .box{width:340px;max-height:78vh;overflow:auto;background:#0b1220;color:#e6edf7;border:1px solid #1f6f78;border-radius:14px;box-shadow:0 12px 40px #0008;padding:12px;font-size:12.5px}
    .hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.hd b{color:#2dd4bf;font-size:13.5px}
    button{background:#0d9488;color:#fff;border:0;border-radius:8px;padding:7px 10px;font-weight:600;cursor:pointer;font-size:12px}
    button.sec{background:#1e293b;color:#cbd5e1}button.red{background:#b91c1c}
    input,textarea{width:100%;background:#111a2e;color:#e6edf7;border:1px solid #23314f;border-radius:8px;padding:7px;font-size:12px}
    textarea{height:150px;font-family:Consolas,monospace}
    .row{display:flex;gap:6px;margin:6px 0;flex-wrap:wrap}.mut{color:#8aa0bf}.ok{color:#34d399}.no{color:#fbbf24}
    ul{list-style:none;padding:0;margin:6px 0;max-height:170px;overflow:auto}li{padding:6px;border-radius:8px;cursor:pointer;border:1px solid transparent}
    li:hover,li.sel{border-color:#2dd4bf;background:#0f1d33}.rel div{padding:2px 0;border-bottom:1px dashed #1e293b}
    .min{background:#0d9488;color:#fff;border-radius:999px;padding:9px 14px;font-weight:700;cursor:pointer;box-shadow:0 6px 20px #0007}
    pre{white-space:pre-wrap;font-size:10.5px;max-height:160px;overflow:auto;background:#0f172a;padding:6px;border-radius:8px}
  </style><div id="raiz"></div>`
  document.documentElement.appendChild(host)
  const raiz = sh.getElementById('raiz')
  const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v) } kids.flat().forEach((c) => c != null && e.append(c)); return e }

  const MODELO = 'cpf: \nnome: \nnasc: \nsexo: M\ntel: \nemail: \nmae: \npai: \nrg: \nestado civil: \nescolaridade: \ncep: \nnumero: \ncomplemento: \nrenda: \nocupacao: \nprofissao: \nempresa: \ntelefone empresa: \ncep empresa: \nnumero empresa: \ncnpj empresa: \nramo de atividade: \nadmissao: \nmarca: \nmodelo: \nversao: \nano: 2025/2025\nkm: \nplaca: \ncor: \nvalor do veiculo: \nentrada (vazio = 20%): \nparcelas: 48'
  let manterPainel = false // "Manter valor de entrada" (vale para o próximo preenchimento)
  let estoquePainel = 'RAC', aberto = true, fichas = [], escolhida = null, modo = 'lista', texto = MODELO, busca = '', msg = ''

  async function carregar() {
    const r = await bg({ type: 'fandiApi', metodo: 'GET', caminho: '/api/integrations/fandi/ficha' })
    if (r.ok) fichas = r.fichas || []
    else { msg = (r.error || 'Sem conexão com o AutoDrive.') + ' Use "Colar dados".'; modo = 'texto' }
    desenhar()
  }

  /** Conversão local (mesmas regras de fandi-core.ts) — para quando a rota ainda não está no ar. */
  function fichaLocal(txt) {
    const K = { cpf: 'cpf', nome: 'nome', nascimento: 'nasc', nasc: 'nasc', sexo: 'sexo', celular: 'tel', tel: 'tel', telefone: 'tel', email: 'email', 'e-mail': 'email', mae: 'mae', 'mãe': 'mae', pai: 'pai', rg: 'rg', 'estado civil': 'ec', escolaridade: 'esc', cep: 'cep', numero: 'num', 'número': 'num', complemento: 'comp', renda: 'renda', ocupacao: 'ocup', 'ocupação': 'ocup', profissao: 'prof', 'profissão': 'prof', empresa: 'emp', ramo: 'ramo', 'ramo de atividade': 'ramo', 'cep empresa': 'ecep', 'cep da empresa': 'ecep', 'numero empresa': 'enum', 'número empresa': 'enum', marca: 'vmarca', modelo: 'vmodelo', versao: 'vversao', 'versão': 'vversao', ano: 'vano', km: 'vkm', placa: 'vplaca', cor: 'vcor', 'valor do veiculo': 'vvalor', parcelas: 'vparc', prazo: 'vparc', 'valor do veículo': 'vvalor', entrada: 'ventrada', 'entrada (vazio = 20%)': 'ventrada', 'telefone empresa': 'etel', 'telefone da empresa': 'etel', 'referencia nome': 'rn', 'referência nome': 'rn', 'referencia telefone': 'rt', 'referência telefone': 'rt', 'referencia relacao': 'rr', 'referência relação': 'rr', banco: 'bco', 'tipo conta': 'btipo', agencia: 'bag', 'agência': 'bag', conta: 'bct', 'cliente desde': 'bdesde', admissao: 'adm', 'admissão': 'adm', 'socio desde': 'adm', 'sócio desde': 'adm', cnpj: 'ecnpj', 'cnpj empresa': 'ecnpj', 'cnpj da empresa': 'ecnpj' }
    const d = {}
    for (const l of txt.split(/\r?\n/)) { const m = /^\s*([^:=]+?)\s*[:=]\s*(.*)$/.exec(l); if (m && K[m[1].toLowerCase()] && m[2].trim()) d[K[m[1].toLowerCase()]] = m[2].trim() }
    const dig = (v) => String(v || '').replace(/\D/g, '')
    const up = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR')
    const cpf = dig(d.cpf), cep = dig(d.cep); let tel = dig(d.tel); if (tel.length > 11 && tel.startsWith('55')) tel = tel.slice(2)
    const sexo = { M: 'Masculino', MASCULINO: 'Masculino', F: 'Feminino', FEMININO: 'Feminino' }[up(d.sexo)] || ''
    const renda = Number(String(d.renda || '').replace(/\./g, '').replace(',', '.'))
    const f = {
      codigo: null, cpf: cpf.length === 11 ? `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}` : cpf, nome: up(d.nome), nascimento: (d.nasc || '').trim(), sexo,
      celular: tel.length === 11 ? `(${tel.slice(0, 2)}) ${tel.slice(2, 7)}-${tel.slice(7)}` : tel, email: String(d.email || '').trim().toLowerCase(), mae: up(d.mae), pai: up(d.pai), rg: dig(d.rg) || up(d.rg),
      rgOrgao: '', rgUf: '', rgEmissao: '', estadoCivil: up(d.ec), escolaridade: up(d.esc), nacionalidade: 'Brasil', naturalidade: '', naturalidadeUf: '',
      cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep, logradouro: '', numero: up(d.num) || 'SN', complemento: up(d.comp) || 'CS', bairro: '', cidade: '', uf: '',
      tipoResidencia: 'PRÓPRIA', tipoImovel: 'CASA', valorImovel: '700.000,00', residenteDesde: '01/01/2010', padroes: ['tipo de residência (PRÓPRIA)', 'no imóvel desde (01/01/2010)'], ocupacao: ({ CLT: 'ASSALARIADO', ASSALARIADO: 'ASSALARIADO', AUTONOMO: 'AUTÔNOMO', 'AUTÔNOMO': 'AUTÔNOMO', EMPRESARIO: 'EMPRESÁRIO', 'EMPRESÁRIO': 'EMPRESÁRIO', APOSENTADO: 'APOSENTADO' })[up(d.ocup)] || up(d.ocup), pep: 'NAO', ramo: (() => { const t = up(d.ramo).normalize('NFD').replace(/\p{M}/gu, ''); if (!t) return ''; if (/AGRO|RURAL/.test(t)) return 'AGROPECUÁRIA'; if (/INDUST|FABRIC/.test(t)) return 'INDÚSTRIA'; if (/COMERC|LOJA|VAREJ/.test(t)) return 'COMÉRCIO'; return 'PRESTAÇÃO DE SERVIÇOS' })(), profissao: up(d.prof), empresa: up(d.emp), empresaCep: (() => { const c = dig(d.ecep); return c.length === 8 ? `${c.slice(0, 5)}-${c.slice(5)}` : c })(), empresaNumero: up(d.enum), empresaComplemento: '', empresaCnpj: (() => { const c = dig(d.ecnpj); return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : '' })(), empresaTelefone: (() => { const t = dig(d.etel); return t.length === 11 ? `(${t.slice(0, 2)}) ${t.slice(2, 7)}-${t.slice(7)}` : t.length === 10 ? `(${t.slice(0, 2)}) ${t.slice(2, 6)}-${t.slice(6)}` : t })(), admissao: (d.adm || '').trim(),
      veiculo: (d.vmarca || d.vmodelo) ? {
        estoque: estoquePainel === 'FLEET' ? 'ESTOQUE OURO VERDE' : 'ESTOQUE UNIDAS', usado: true,
        anoFabricacao: Number(String(d.vano || '').split('/')[0]) || null, anoModelo: Number(String(d.vano || '').split('/')[1] || String(d.vano || '').split('/')[0]) || null,
        marca: up(d.vmarca), modelo: up(d.vmodelo), versao: up(d.vversao), titulo: up([d.vmarca, d.vmodelo, d.vversao].filter(Boolean).join(' ')),
        valor: (() => { const n = Number(String(d.vvalor || '').replace(/\./g, '').replace(',', '.')); return n > 0 ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '' })(),
        ...(() => {
          // Entrada: a real quando ≥ 20% do valor; menor ou vazia → 20% do valor (enquadramento).
          const br = (n) => n > 0 ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''
          const n = (x) => { const t = String(x || '').replace(/[^\d.,]/g, ''); return Number(t.replace(/\./g, '').replace(',', '.')) || 0 }
          const v = n(d.vvalor), e = n(d.ventrada), min = Math.ceil(v * 0.2 * 100) / 100, enq = v > 0 && e < min
          return { entrada: br(enq ? min : e), entradaReal: br(e), entradaEnquadrada: enq }
        })(),
        parcelas: Number(dig(d.vparc)) || null, km: dig(d.vkm), placa: up(d.vplaca).replace(/[^A-Z0-9]/g, ''), cor: up(d.vcor), chassi: '', renavam: '',
      } : null,
      renda: renda > 0 ? renda.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '',
      referencias: d.rn ? [{ nome: up(d.rn), telefone: (() => { const t = dig(d.rt); return t.length === 11 ? `(${t.slice(0, 2)}) ${t.slice(2, 7)}-${t.slice(7)}` : t })(), relacao: /(parent|m[aã]e|pai|irm|tio|tia|prim|filh|esposa|esposo|marido|c[oô]njuge|sogr|cunhad|sobrinh|neto|neta)/i.test(d.rr || '') ? 'PARENTE' : 'AMIGO' }] : [],
      bancos: d.bco ? [(() => { const sp = (v) => { const m = /^(\d+)[-.\/](\w)$/.exec(String(v || '').replace(/\s/g, '')); return m ? [m[1], m[2]] : [dig(v), ''] }; const [ag, agd] = sp(d.bag), [ct, ctd] = sp(d.bct); const ds = String(d.bdesde || '').trim(); return { banco: up(d.bco), tipoConta: ({ CORRENTE: 'Corrente', POUPANCA: 'Poupança', 'POUPANÇA': 'Poupança', SALARIO: 'Salário', 'SALÁRIO': 'Salário' })[up(d.btipo)] || 'Corrente', agencia: ag, agenciaDigito: agd, conta: ct, contaDigito: ctd, desde: /^\d{4}$/.test(ds) ? `01/01/${ds}` : /^\d{1,2}\/\d{4}$/.test(ds) ? `01/${ds.split('/')[0].padStart(2, '0')}/${ds.split('/')[1]}` : ds } })()] : [],
    }
    f.faltando = [['cpf', 'CPF'], ['nome', 'nome'], ['nascimento', 'nascimento'], ['sexo', 'sexo'], ['celular', 'celular'], ['email', 'e-mail'], ['mae', 'nome da mãe'], ['rg', 'RG'], ['estadoCivil', 'estado civil'], ['cep', 'CEP'], ['renda', 'renda'], ['ocupacao', 'ocupação']].filter(([k]) => !f[k]).map(([, n]) => n)
    return f
  }

  async function iniciar() {
    msg = ''
    let r
    if (modo === 'texto') {
      r = await bg({ type: 'fandiApi', metodo: 'POST', caminho: '/api/integrations/fandi/ficha', corpo: { texto } })
      if (!r.ok || !r.ficha) r = { ok: true, ficha: fichaLocal(texto) }
    }
    else if (escolhida) r = await bg({ type: 'fandiApi', metodo: 'GET', caminho: `/api/integrations/fandi/ficha?id=${encodeURIComponent(escolhida)}&estoque=${estoquePainel}` })
    else { msg = 'Escolha uma ficha ou cole os dados.'; return desenhar() }
    if (!r.ok || !r.ficha) { msg = r.error || 'Ficha não encontrada.'; return desenhar() }
    // Estoque escolhido no painel (vale para ficha da lista e para dados colados).
    if (r.ficha.veiculo) r.ficha.veiculo.estoque = estoquePainel === 'FLEET' ? 'ESTOQUE OURO VERDE' : 'ESTOQUE UNIDAS'
    // "Manter valor de entrada": vai a entrada do campo, mesmo abaixo de 20%.
    if (manterPainel && r.ficha.veiculo && r.ficha.veiculo.entradaReal) {
      const ve = r.ficha.veiculo
      if (ve.entradaEnquadrada) Object.assign(ve, { entrada: ve.entradaReal, entradaEnquadrada: false, manterEntrada: true })
    }
    manterPainel = false
    await set({ [K_REL]: [], [K_MAPA]: {} })
    await set({ [K_ATIVO]: { ficha: r.ficha, inicio: Date.now(), modo: 'teste', fase: 'buscar', abaId: await minhaAba() } })
    msg = r.ficha.faltando?.length ? `Faltam na ficha: ${r.ficha.faltando.join(', ')}.` : ''
    desenhar()
    // Primeiro procura o cliente no FANDI (Clientes); depois abre a operação financiada.
    if (!/\/cliente\/list/.test(location.pathname)) location.href = '/cliente/list'
  }

  let geracao = 0
  async function desenhar() {
    const minha = ++geracao
    if (!aberto) { raiz.textContent = ''; raiz.append(h('div', { class: 'min', onclick: () => { aberto = true; desenhar() } }, 'AutoDrive · FANDI')); return }
    const [ativo, relat, mapa, cfg] = await Promise.all([get(K_ATIVO), get(K_REL), get(K_MAPA), get(K_CFG)])
    if (minha !== geracao) return // outro desenho mais novo já está a caminho
    raiz.textContent = ''
    const ligado = !!(ativo && ativo.ficha && Date.now() - ativo.inicio < VALIDADE_MS)
    const marcar = (cfg || { marcarAceites: true }).marcarAceites !== false
    const q = norm(busca)
    const lista = fichas.filter((x) => !q || norm(`${x.nome} ${x.codigo} ${x.veiculo}`).includes(q))
    raiz.append(h('div', { class: 'box' },
      h('div', { class: 'hd' }, h('b', {}, 'AutoDrive · FANDI'), h('button', { class: 'sec', onclick: () => { aberto = false; desenhar() } }, '—')),
      ligado ? h('div', { class: 'ok' }, `${ativo.modo === 'analise' ? 'Disparo para análise' : 'Teste'} — preenchendo: ${ativo.ficha.nome || '(sem nome)'}${ativo.ficha.codigo ? ' · ' + ativo.ficha.codigo : ''}`) : null,
      h('div', { class: 'row' },
        h('button', { class: modo === 'lista' ? '' : 'sec', onclick: () => { modo = 'lista'; desenhar() } }, 'Fichas do AutoDrive'),
        h('button', { class: modo === 'texto' ? '' : 'sec', onclick: () => { modo = 'texto'; desenhar() } }, 'Colar dados')),
      modo === 'lista'
        ? [h('input', { placeholder: 'Buscar nome ou FI-…', value: busca, oninput: (e) => { busca = e.target.value; desenhar().then(() => { const i = sh.querySelector('input'); i.focus(); i.setSelectionRange(busca.length, busca.length) }) } }),
           h('ul', {}, lista.length ? lista.map((x) => h('li', { class: x.id === escolhida ? 'sel' : '', onclick: () => { escolhida = x.id; desenhar() } },
             h('div', {}, h('b', {}, x.nome || '—'), ' ', h('span', { class: 'mut' }, x.codigo || '')),
             h('div', { class: 'mut' }, [x.veiculo, new Date(x.criada).toLocaleDateString('pt-BR')].filter(Boolean).join(' · ')))) : h('li', { class: 'mut' }, 'Nenhuma ficha.'))]
        : h('textarea', { oninput: (e) => { texto = e.target.value } }, texto),
      h('div', { class: 'row' }, h('span', { class: 'mut' }, 'Estoque:'),
        h('button', { class: estoquePainel === 'RAC' ? '' : 'sec', onclick: () => { estoquePainel = 'RAC'; desenhar() } }, 'Unidas (RAC)'),
        h('button', { class: estoquePainel === 'FLEET' ? '' : 'sec', onclick: () => { estoquePainel = 'FLEET'; desenhar() } }, 'Ouro Verde (FLEET)')),
      h('label', { class: 'row mut' }, h('input', { type: 'checkbox', style: 'width:auto', ...(marcar ? { checked: '' } : {}), onchange: (e) => set({ [K_CFG]: { marcarAceites: e.target.checked } }) }), ' Marcar Cadastro Positivo e aceite da consulta (com autorização do cliente)'),
      h('label', { class: 'row mut' }, h('input', { type: 'checkbox', style: 'width:auto', ...(manterPainel ? { checked: '' } : {}), onchange: (e) => { manterPainel = e.target.checked } }), ' Manter valor de entrada (abaixo de 20%: envia a entrada do campo)'),
      h('div', { class: 'row' },
        h('button', { onclick: iniciar }, 'Preencher no FANDI'),
        ligado ? h('button', { class: 'red', onclick: async () => { await set({ [K_ATIVO]: null }); desenhar() } }, 'Parar') : null,
        h('button', { class: 'sec', onclick: async () => { await set({ fandiPedirMapa: Date.now() }); setTimeout(desenhar, 1200) } }, 'Mapear campos')),
      msg ? h('div', { class: 'no' }, msg) : null,
      relat?.length ? h('div', { class: 'rel' }, h('div', { class: 'mut' }, 'Relatório'), relat.slice(-25).map((r) => h('div', { class: r.ok ? 'ok' : 'no' }, r.msg))) : null,
      mapa && Object.keys(mapa).length ? [h('div', { class: 'mut' }, `Mapa (${Object.keys(mapa).length} frame)`), h('pre', { id: 'mapa' }, JSON.stringify(mapa))] : null,
    ))
  }

  chrome.storage.onChanged.addListener((ch) => { if (ch[K_ATIVO] || ch[K_REL] || ch[K_MAPA]) desenhar() })
  carregar()

  // Disparo pelo AutoDrive: .../financiada?...#autodrive=<id da ficha>
  const m = /[#&]autodrive=([^&]+)/.exec(location.hash)
  const mEst = /[#&]estoque=(RAC|FLEET)/.exec(location.hash)
  const mTent = /[#&]tentativa=([^&]+)/.exec(location.hash)
  if (m) {
    history.replaceState(null, '', location.pathname + location.search)
    ;(async () => {
      const r = await bg({ type: 'fandiApi', metodo: 'GET', caminho: `/api/integrations/fandi/ficha?id=${encodeURIComponent(decodeURIComponent(m[1]))}${mEst ? '&estoque=' + mEst[1] : ''}` })
      if (!r.ok || !r.ficha) { msg = `Não abri a ficha do AutoDrive: ${r.error || 'resposta vazia'}`; return desenhar() }
      await set({ [K_REL]: [], [K_MAPA]: {} })
      await set({ [K_ATIVO]: { ficha: r.ficha, inicio: Date.now(), modo: 'analise', fase: 'buscar', tentativa: mTent ? decodeURIComponent(mTent[1]) : null, abaId: await minhaAba() } })
      msg = r.ficha.faltando?.length ? `Faltam na ficha: ${r.ficha.faltando.join(', ')}.` : ''
      desenhar()
      location.href = '/cliente/list'
    })()
  }
})()
