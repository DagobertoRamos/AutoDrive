// =============================================================================
// test-abrir.js — abrir a conversa DENTRO da página, sem recarregar o
// WhatsApp Web. O ponto sensível não é a velocidade: é escrever a mensagem na
// conversa certa. Estes testes cobrem os dois lados.
// =============================================================================
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch (e) {
  console.log('⏭  jsdom não instalado — pulei. Rode: npm i jsdom'); process.exit(0)
}
const fs = require('fs')
const path = require('path')

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

// ---- recorta do content script só a parte de abertura ----------------------
const src = fs.readFileSync(path.join(__dirname, '..', 'feirao', 'wa-panel.js'), 'utf8')
const ini = src.indexOf('const SEL_PAINEL')
const fim = src.indexOf('/** Extrai {titulo, previa, naoLidas} de cada conversa visível. */')
const trecho = src.slice(ini, fim)

/**
 * DOM enxuto no formato do WhatsApp Web: lista lateral, cabeçalho da conversa
 * aberta e campo de mensagem no rodapé.
 */
function montar({ conversas = [], abertaTitulo = '', comBusca = true, comCompor = true } = {}) {
  const linhas = conversas.map((t) => `
    <div role="listitem"><div role="button"><span title="${t}" dir="auto">${t}</span></div></div>`).join('')
  const dom = new JSDOM(`<body>
    <div id="side">
      ${comBusca ? '<div contenteditable="true" data-tab="3" role="textbox"></div>' : ''}
      <div id="pane-side">${linhas}</div>
    </div>
    <div id="main">
      <header><span title="${abertaTitulo}">${abertaTitulo}</span></header>
      <footer>${comCompor ? '<div contenteditable="true" data-tab="10" role="textbox"></div>' : ''}</footer>
    </div>
  </body>`, { url: 'https://web.whatsapp.com/', runScripts: 'outside-only' })

  const w = dom.window
  // jsdom não implementa execCommand, isContentEditable nem foco em <div>.
  // O caminho de escrita real é exercitado pelo Chrome; aqui simulamos o efeito
  // guardando quem recebeu focus() por último.
  let focado = null
  w.HTMLElement.prototype.focus = function () { focado = this }
  w.HTMLElement.prototype.blur = function () { if (focado === this) focado = null }
  w.document.execCommand = function (cmd, ui, valor) {
    if (!focado || focado.getAttribute('contenteditable') !== 'true') return false
    if (cmd === 'insertText') {
      focado.textContent = valor
      focado.dispatchEvent(new w.Event('input', { bubbles: true }))
      return true
    }
    return false
  }
  if (!w.InputEvent) w.InputEvent = w.Event
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent
  if (!w.ClipboardEvent) w.ClipboardEvent = w.Event
  if (!w.DataTransfer) w.DataTransfer = function () { this.setData = () => {} }
  return dom
}

/** Carrega o trecho dentro da janela simulada e devolve as funções testáveis. */
function carregar(dom, extras = {}) {
  const w = dom.window
  Object.assign(w, extras)
  return w.eval(`(() => { ${trecho}
    return { abrirConversaNaPagina, mesmoContato, cabecalhoConfere, escreverEm, acharLinha }
  })()`)
}

// FEIRAO de mentira: só o que a abertura usa.
const FEIRAO_FAKE = {
  normalizarTelefone: (t) => {
    const d = String(t).replace(/\D+/g, '')
    return d.length >= 12 ? { ok: true, e164: d } : { ok: false }
  },
  nomeContato: (c) => c.__nomeSalvo || '',
  primeiroNome: (n) => String(n || '').trim().split(/\s+/)[0] || '',
  formatarTelefoneBR: (e164) => {
    const d = String(e164).replace(/\D+/g, '').slice(-11)
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  },
}

const CLIENTE = { id: '1', nome: 'PRISCILA SANTOS', telefone: '5511960650122',
  __nomeSalvo: 'Priscila Santos · Feirão 08/2026 · Uno' }

;(async () => {
  // ---- 1. conversa já visível na lista: abre e escreve, sem navegar --------
  {
    const dom = montar({
      conversas: ['Priscila Santos · Feirão 08/2026 · Uno', 'Grupo da Loja'],
      abertaTitulo: 'Grupo da Loja',
    })
    const w = dom.window
    // ao clicar na linha, o WhatsApp trocaria o cabeçalho — simulamos isso
    w.document.querySelectorAll('[role="listitem"]').forEach((li) => {
      li.addEventListener('click', () => {
        const t = li.querySelector('span[title]').getAttribute('title')
        const h = w.document.querySelector('#main header span[title]')
        h.setAttribute('title', t); h.textContent = t
      })
    })
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila, tudo bem?', {})

    eq(r.ok, true, 'abre a conversa que já estava na lista')
    eq(w.document.querySelector('#main header span[title]').getAttribute('title'),
      'Priscila Santos · Feirão 08/2026 · Uno', 'a conversa aberta é a do cliente')
    eq(w.document.querySelector('footer div[contenteditable="true"]').textContent,
      'Oi Priscila, tudo bem?', 'o texto fica escrito no campo de mensagem')
    eq(w.location.href, 'https://web.whatsapp.com/', 'não navegou: a página continua a mesma')
  }

  // ---- 2. cabeçalho não confere: NÃO escreve --------------------------------
  {
    const dom = montar({
      conversas: ['Priscila Santos · Feirão 08/2026 · Uno'],
      abertaTitulo: 'Carlos Vizinho',
    })
    const w = dom.window
    // clique que "trava": a conversa aberta continua sendo a errada
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila!', {})

    eq(r.ok, false, 'desiste quando a conversa aberta não é a do cliente')
    eq(/não confere com o cliente/.test(r.motivo), true, 'e diz por quê')
    eq(/Carlos Vizinho/.test(r.motivo), true, 'dizendo qual conversa abriu no lugar')
    eq(w.document.querySelector('footer div[contenteditable="true"]').textContent, '',
      'nada é escrito na conversa errada — este é o teste que importa')
  }

  // ---- 3. não está na lista: pesquisa pelo número --------------------------
  {
    const dom = montar({ conversas: ['Grupo da Loja'], abertaTitulo: 'Grupo da Loja' })
    const w = dom.window
    const busca = w.document.querySelector('div[data-tab="3"]')
    const pane = w.document.querySelector('#pane-side')
    // a busca do WhatsApp filtra a lista; aqui ela "encontra" o número digitado
    const observar = () => {
      const termo = (busca.textContent || '').replace(/\D+/g, '')
      if (termo.length >= 8 && !pane.querySelector('[data-achado]')) {
        const li = w.document.createElement('div')
        li.setAttribute('role', 'listitem'); li.setAttribute('data-achado', '1')
        li.innerHTML = '<div role="button"><span title="+55 11 96065-0122">+55 11 96065-0122</span></div>'
        li.addEventListener('click', () => {
          const h = w.document.querySelector('#main header span[title]')
          h.setAttribute('title', '+55 11 96065-0122'); h.textContent = '+55 11 96065-0122'
        })
        pane.appendChild(li)
      }
    }
    busca.addEventListener('input', observar)

    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila!', {})

    eq(r.ok, true, 'acha pelo número quando a conversa não está na lista')
    eq(w.document.querySelector('footer div[contenteditable="true"]').textContent, 'Oi Priscila!',
      'e escreve o texto na conversa certa')
    eq((busca.textContent || '').trim(), '',
      'a busca é limpa depois — senão o leitor de respostas leria a lista filtrada')
  }

  // ---- 4. peças faltando: desiste em vez de improvisar ---------------------
  {
    const dom = montar({ conversas: [], abertaTitulo: '', comBusca: false })
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi!', {})
    eq(r.ok, false, 'sem campo de busca, desiste (e quem chamou usa o link oficial)')
  }
  {
    const dom = montar({ conversas: ['Priscila Santos · Feirão 08/2026 · Uno'],
      abertaTitulo: 'Priscila Santos · Feirão 08/2026 · Uno', comCompor: false })
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi!', {})
    eq(r.ok, false, 'sem campo de mensagem, desiste')
  }

  // ---- 5. regra de identidade ----------------------------------------------
  {
    const dom = montar({})
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const M = api.mesmoContato
    const dig = '5511960650122'
    eq(M('+55 11 96065-0122', dig, '', 'PRISCILA SANTOS'), true, 'número formatado bate')
    eq(M('11 96065-0122', dig, '', 'PRISCILA SANTOS'), true, 'número sem DDI bate')
    eq(M('Priscila Santos · Feirão 08/2026 · Uno', dig, 'Priscila Santos · Feirão 08/2026 · Uno', 'PRISCILA SANTOS'),
      true, 'nome gravado pela extensão bate')
    eq(M('Priscila Santos', dig, '', 'PRISCILA SANTOS'), true, 'primeiro + último nome batem')
    eq(M('Priscila Almeida', dig, '', 'PRISCILA SANTOS'), false,
      'só o primeiro nome NÃO basta — há muita Priscila na lista')
    eq(M('+55 11 96065-9999', dig, '', 'PRISCILA SANTOS'), false, 'número parecido não bate')
    eq(M('', dig, '', 'PRISCILA SANTOS'), false, 'título vazio não bate')
  }

  // ---- 5b. cliente que o WhatsApp não acha: diz a causa certa -------------
  {
    // Testado no navegador do Beto: para um número sem conversa e fora da
    // agenda, a busca do WhatsApp devolve "Nenhuma conversa, contato ou
    // mensagem encontrada". Não há caminho dentro da página — e a extensão
    // precisa dizer isso, não um "não achei" genérico.
    const dom = montar({ conversas: ['Grupo da Loja'], abertaTitulo: 'Grupo da Loja' })
    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila!', {})
    eq(r.ok, false, 'desiste quando o WhatsApp não acha o cliente')
    eq(r.semAgenda, true, 'marca que a causa foi ausência na agenda')
    eq(/agenda/.test(r.motivo), true, 'e o motivo aponta a agenda, não um erro vago')
  }

  // ---- 5e. o Escape NÃO pode ser mandado: ele fecha a conversa -------------
  {
    // Medido no navegador do Beto: conversa aberta + Escape na busca =
    // conversa fechada. Era eu que fechava a conversa que eu mesmo tinha
    // acabado de abrir, e aí a conferência dizia "nenhuma" e recarregava.
    const dom = montar({ conversas: ['Grupo da Loja'], abertaTitulo: 'Grupo da Loja' })
    const w = dom.window
    const busca = w.document.querySelector('div[data-tab="3"]')
    const pane = w.document.querySelector('#pane-side')
    const cabecalho = w.document.querySelector('#main header span[title]')
    const rodape = w.document.querySelector('footer')

    const fecharConversa = () => {
      cabecalho.setAttribute('title', ''); cabecalho.textContent = ''
      rodape.innerHTML = ''                      // o campo de mensagem some junto
    }
    // é isto que o WhatsApp faz de verdade com Escape
    busca.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fecharConversa() })

    busca.addEventListener('input', () => {
      const termo = (busca.textContent || '').replace(/\D+/g, '')
      if (termo.length >= 8 && !pane.querySelector('[data-achado]')) {
        const li = w.document.createElement('div')
        li.setAttribute('role', 'listitem'); li.setAttribute('data-achado', '1')
        li.innerHTML = '<div role="button"><span title="+55 11 96065-0122">+55 11 96065-0122</span></div>'
        li.addEventListener('click', () => {
          cabecalho.setAttribute('title', '+55 11 96065-0122'); cabecalho.textContent = '+55 11 96065-0122'
        })
        pane.appendChild(li)
      }
    })

    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila!', {})

    eq(r.ok, true, 'abre pela busca sem fechar a conversa que acabou de abrir')
    eq(w.document.querySelector('#main header span[title]').getAttribute('title'),
      '+55 11 96065-0122', 'a conversa continua aberta depois de limpar a busca')
    eq(w.document.querySelector('footer div[contenteditable="true"]').textContent, 'Oi Priscila!',
      'e a mensagem está escrita')
    eq((busca.textContent || '').trim(), '', 'a busca foi limpa mesmo assim')
  }

  // ---- 6. o editor do WhatsApp desenha DEPOIS (React/Lexical) --------------
  {
    // Este era o defeito que jogava tudo para a recarga: o texto era inserido,
    // mas o DOM só se atualizava no ciclo seguinte. Lendo na mesma linha, eu
    // concluía "não consegui escrever" — e recarregava a página com a mensagem
    // já escrita no campo.
    const dom = montar({
      conversas: ['Priscila Santos · Feirão 08/2026 · Uno'],
      abertaTitulo: 'Grupo da Loja',
    })
    const w = dom.window
    w.document.querySelectorAll('[role="listitem"]').forEach((li) => {
      li.addEventListener('click', () => {
        const t = li.querySelector('span[title]').getAttribute('title')
        const h = w.document.querySelector('#main header span[title]')
        h.setAttribute('title', t); h.textContent = t
      })
    })
    // editor preguiçoso: só escreve no DOM 250ms depois
    const original = w.document.execCommand
    w.document.execCommand = function (cmd, ui, valor) {
      const alvo = w.document.querySelector('footer div[contenteditable="true"]')
      if (cmd === 'insertText' && alvo) {
        setTimeout(() => { alvo.textContent = valor }, 250)
        return true
      }
      return original.call(this, cmd, ui, valor)
    }

    const api = carregar(dom, { FEIRAO: FEIRAO_FAKE })
    const r = await api.abrirConversaNaPagina(CLIENTE, 'Oi Priscila, tudo bem?', {})
    eq(r.ok, true, 'espera o editor terminar de desenhar em vez de desistir')
    eq(w.document.querySelector('footer div[contenteditable="true"]').textContent,
      'Oi Priscila, tudo bem?', 'e o texto está lá')
    eq(w.location.href, 'https://web.whatsapp.com/', 'nenhuma recarga desnecessária')
  }

  console.log(fail === 0
    ? '✅ abrir conversa sem recarregar: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
