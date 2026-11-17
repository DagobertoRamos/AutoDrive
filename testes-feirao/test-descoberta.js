// =============================================================================
// test-descoberta.js — achar a lista de conversas, a busca e o campo de
// mensagem MESMO quando o WhatsApp troca ids, aria-labels e data-testids.
//
// Foi exatamente isso que quebrou na prática: o painel passou a dizer "lista de
// conversas não encontrada" e "campo de busca não encontrado" porque os nomes
// mudaram. A defesa é não depender de nome nenhum: rótulo em qualquer idioma,
// estrutura e, por último, geometria.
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

const src = fs.readFileSync(path.join(__dirname, '..', 'feirao', 'wa-panel.js'), 'utf8')
const trecho = src.slice(src.indexOf('const SEL_PAINEL'),
  src.indexOf('/** Extrai {titulo, previa, naoLidas} de cada conversa visível. */'))

const LARG = 1280, ALT = 800

/**
 * Monta uma tela no formato do WhatsApp Web e posiciona os elementos à mão —
 * jsdom não faz layout, e a última camada de descoberta usa posição.
 */
function tela({ idPainel = '', rotuloPainel = '', papelLinha = 'listitem',
  rotuloBusca = '', tabBusca = false, buscaInput = false, rotuloCompor = '',
  conversas = [] } = {}) {
  const linhas = conversas.map((t) => `
    <div role="${papelLinha}" class="linha"><span title="${t}">${t}</span></div>`).join('')
  // A busca do WhatsApp virou um <input> de verdade; o formato antigo
  // (div contenteditable) ainda é testado para quem estiver numa versão anterior.
  const busca = buscaInput
    ? `<input class="busca" type="text" ${rotuloBusca ? `aria-label="${rotuloBusca}"` : ''} />`
    : `<div class="busca" contenteditable="true" ${tabBusca ? 'data-tab="3"' : ''}
        ${rotuloBusca ? `aria-label="${rotuloBusca}"` : ''}></div>`
  const dom = new JSDOM(`<body>
    <div class="coluna-esq">
      ${busca}
      <div class="lista" ${idPainel ? `id="${idPainel}"` : ''}
        ${rotuloPainel ? `aria-label="${rotuloPainel}"` : ''}>${linhas}</div>
    </div>
    <div class="coluna-dir">
      <header><span title="Grupo da Loja">Grupo da Loja</span></header>
      <footer><div class="compor" contenteditable="true"
        ${rotuloCompor ? `aria-label="${rotuloCompor}"` : ''}></div></footer>
    </div>
  </body>`, { url: 'https://web.whatsapp.com/', runScripts: 'outside-only' })

  const w = dom.window
  const caixa = (x, y, l, a) => () => ({ left: x, top: y, right: x + l, bottom: y + a, width: l, height: a, x, y })
  const p = (sel, r) => w.document.querySelectorAll(sel).forEach((n) => { n.getBoundingClientRect = r })
  w.innerWidth = LARG; w.innerHeight = ALT
  p('.busca', caixa(20, 60, 380, 34))          // esquerda, em cima
  p('.lista', caixa(0, 110, 420, 690))
  p('.coluna-esq', caixa(0, 0, 420, ALT))
  p('.coluna-dir', caixa(420, 0, 860, ALT))
  p('header span', caixa(460, 20, 300, 24))    // direita, em cima
  p('.compor', caixa(470, 720, 700, 40))       // direita, embaixo
  w.document.querySelectorAll('.linha').forEach((n, i) => { n.getBoundingClientRect = caixa(0, 120 + i * 72, 420, 70) })
  return dom
}

function api(dom) {
  return dom.window.eval(`(() => { ${trecho}
    return { acharPainelLista, linhasDoPainel, acharBusca, acharCompor, acharCabecalho,
             tituloDaLinha, diagnosticoDaTela, escreverEm, tituloDaConversaAberta }
  })()`)
}

const TRES = ['Priscila Santos · Feirão 08/2026 · Uno', 'Grupo da Loja', '+55 11 90000-0000']

;(async () => {
  // ---- 1. o jeito conhecido continua sendo o caminho rápido ----------------
  {
    const dom = tela({ idPainel: 'pane-side', tabBusca: true, conversas: TRES })
    const a = api(dom)
    eq(a.acharPainelLista().id, 'pane-side', 'acha pelo id conhecido')
    eq(a.linhasDoPainel(a.acharPainelLista()).length, 3, 'e lê as três conversas')
    eq(a.acharBusca().className, 'busca', 'acha a busca pelo data-tab conhecido')
  }

  // ---- 2. id sumiu, sobrou o rótulo (em qualquer idioma) -------------------
  for (const rotulo of ['Lista de conversas', 'Chat list', 'Lista de chats']) {
    const dom = tela({ rotuloPainel: rotulo, conversas: TRES })
    const a = api(dom)
    eq(!!a.acharPainelLista(), true, `acha pelo rótulo "${rotulo}"`)
    eq(a.linhasDoPainel(a.acharPainelLista()).length, 3, `e lê as conversas com "${rotulo}"`)
  }

  // ---- 3. sem id e sem rótulo: sobra a estrutura ---------------------------
  {
    const dom = tela({ conversas: TRES })
    const a = api(dom)
    const painel = a.acharPainelLista()
    eq(!!painel, true, 'acha pela estrutura quando não há id nem rótulo')
    eq(a.linhasDoPainel(painel).length, 3, 'e as linhas continuam legíveis')
    eq(a.tituloDaLinha(a.linhasDoPainel(painel)[0]), 'Priscila Santos · Feirão 08/2026 · Uno',
      'o título sai certo')
  }

  // ---- 4. até o papel de acessibilidade mudou ------------------------------
  {
    const dom = tela({ papelLinha: 'row', conversas: TRES })
    const a = api(dom)
    eq(a.linhasDoPainel(a.acharPainelLista()).length, 3, 'linhas com role="row" também valem')
  }

  // ---- 5. busca e campo de mensagem por rótulo e por posição ---------------
  {
    const dom = tela({ rotuloBusca: 'Caixa de texto de pesquisa', conversas: TRES })
    const a = api(dom)
    eq(a.acharBusca().className, 'busca', 'acha a busca pelo rótulo em português')
  }
  {
    const dom = tela({ rotuloBusca: 'Search input textbox', conversas: TRES })
    const a = api(dom)
    eq(a.acharBusca().className, 'busca', 'acha a busca pelo rótulo em inglês')
  }
  {
    // nada de nome: só sobra a posição — esquerda em cima é busca,
    // direita embaixo é o campo de mensagem
    const dom = tela({ conversas: TRES })
    const a = api(dom)
    eq(a.acharBusca().className, 'busca', 'acha a busca pela posição (esquerda, em cima)')
    eq(a.acharCompor().className, 'compor', 'acha o campo de mensagem pela posição (direita, embaixo)')
    eq(a.acharCabecalho().getAttribute('title'), 'Grupo da Loja', 'acha o cabeçalho da conversa aberta')
  }

  // ---- 5b. a busca virou <input>: achar E conseguir escrever ---------------
  {
    const dom = tela({ idPainel: 'pane-side', buscaInput: true,
      rotuloBusca: 'Pesquisar ou começar uma nova conversa', conversas: TRES })
    const a = api(dom)
    const busca = a.acharBusca()
    eq(busca && busca.tagName, 'INPUT', 'acha a busca mesmo sendo um <input>')

    // era aqui que quebrava: o caminho de contenteditable não escreve em input
    let disparou = 0
    busca.addEventListener('input', () => { disparou++ })
    eq(await a.escreverEm(busca, '5511960650122'), true, 'consegue escrever na busca')
    eq(busca.value, '5511960650122', 'o número entra no campo')
    eq(disparou > 0, true, 'e dispara o evento que faz o WhatsApp filtrar a lista')

    eq(await a.escreverEm(busca, ''), true, 'e consegue limpar depois')
    eq(busca.value, '', 'a busca fica vazia — a lista volta ao normal')
  }

  // ---- 5c. com quem é a conversa aberta ------------------------------------
  {
    // O rótulo do campo de mensagem traz o nome inteiro do contato — fonte bem
    // mais confiável que caçar o cabeçalho.
    const dom = tela({ idPainel: 'pane-side', conversas: TRES,
      rotuloCompor: 'Digite uma mensagem para Priscila Santos · Feirão 08/2026 · Uno' })
    const a = api(dom)
    eq(a.tituloDaConversaAberta(), 'Priscila Santos · Feirão 08/2026 · Uno',
      'tira o contato do rótulo do campo de mensagem')
  }
  {
    const dom = tela({ idPainel: 'pane-side', conversas: TRES,
      rotuloCompor: 'Digite uma mensagem para +55 11 96065-0122' })
    const a = api(dom)
    eq(a.tituloDaConversaAberta(), '+55 11 96065-0122',
      'funciona também com contato não salvo, que aparece como número')
  }
  {
    // sem rótulo no campo: cai no cabeçalho
    const dom = tela({ idPainel: 'pane-side', conversas: TRES })
    const a = api(dom)
    eq(a.tituloDaConversaAberta(), 'Grupo da Loja', 'sem rótulo, usa o cabeçalho')
  }

  // ---- 5d. o painel do Feirão não é parte do WhatsApp ----------------------
  {
    // O nosso painel fica na direita embaixo — o mesmo canto onde a descoberta
    // por posição procura o campo de mensagem. Se ele entrasse na conta, um dia
    // a extensão escreveria a mensagem dentro de si mesma.
    const dom = tela({ conversas: TRES })
    const w = dom.window
    const meu = w.document.createElement('div')
    meu.id = 'feirao-panel'
    meu.innerHTML = '<textarea id="feirao-texto"></textarea>'
    w.document.body.appendChild(meu)
    const caixa = (x, y, l, a) => () => ({ left: x, top: y, right: x + l, bottom: y + a, width: l, height: a, x, y })
    meu.getBoundingClientRect = caixa(1476, 456, 303, 300)
    w.document.getElementById('feirao-texto').getBoundingClientRect = caixa(1480, 470, 290, 130)

    const a = api(dom)
    const compor = a.acharCompor()
    eq(compor && compor.className, 'compor', 'acha o campo do WhatsApp, não a caixa do próprio painel')
    eq(compor && compor.id !== 'feirao-texto', true, 'a extensão nunca escreve em si mesma')
  }

  // ---- 6. tela vazia: não inventa ------------------------------------------
  {
    const dom = new JSDOM('<body><div>carregando…</div></body>',
      { url: 'https://web.whatsapp.com/', runScripts: 'outside-only' })
    dom.window.innerWidth = LARG; dom.window.innerHeight = ALT
    const a = api(dom)
    eq(a.acharPainelLista(), null, 'sem lista na tela, devolve nada — não inventa uma')
    eq(a.linhasDoPainel(null).length, 0, 'e nenhuma linha')
  }

  // ---- 7. o diagnóstico sai legível ----------------------------------------
  {
    const dom = tela({ conversas: TRES })
    const a = api(dom)
    const d = a.diagnosticoDaTela()
    eq(d.includes('DIAGNÓSTICO DA TELA'), true, 'o diagnóstico tem cabeçalho')
    eq(d.includes('linhas encontradas: 3'), true, 'e diz quantas conversas viu')
  }

  console.log(fail === 0
    ? '✅ descoberta da tela: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
