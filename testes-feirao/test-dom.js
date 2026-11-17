// =============================================================================
// _test-dom.js — testa o leitor da lista de conversas contra um DOM simulado
// do WhatsApp Web, incluindo as variações de idioma e de marcação que o
// WhatsApp usa. Roda com: node _test-dom.js
// =============================================================================
// Precisa do jsdom só para simular a tela: `npm i jsdom` antes de rodar.
// Não é dependência da extensão — o Chrome já tem DOM de verdade.
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch (e) {
  console.log('⏭  jsdom não instalado — pulei os testes de DOM. Rode: npm i jsdom')
  process.exit(0)
}

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

/** Reproduz a estrutura do painel lateral do WhatsApp Web. */
function montarDom({ painelSel = 'id="pane-side"', linhaAttr = 'role="listitem"', conversas = [] }) {
  const linhas = conversas.map((c) => `
    <div ${linhaAttr}>
      <div>
        <span title="${c.titulo}" dir="auto">${c.titulo}</span>
        <span dir="ltr">${c.hora || '14:20'}</span>
        <span dir="auto">${c.previa || ''}</span>
        ${c.naoLidas ? `<span aria-label="${c.naoLidas} mensagens não lidas">${c.naoLidas}</span>` : ''}
      </div>
    </div>`).join('')
  return new JSDOM(`<body><div ${painelSel}>${linhas}</div></body>`)
}

// ---- carrega só a função de leitura, isolada do resto do content script -----
const fs = require('fs')
const src = fs.readFileSync('../autoconf-extension/wa-panel.js', 'utf8')
const inicio = src.indexOf('const SEL_PAINEL')
const fim = src.indexOf('let diagnostico')
const trecho = src.slice(inicio, src.indexOf('/**\n   * Rodapé honesto'))
// Recebe `window` também: a descoberta estrutural (usada quando o WhatsApp
// muda os nomes dos elementos) mede a geometria da tela.
const criar = new Function('document', 'window', `${trecho}; return lerConversas()`)
const lerConversas = (doc, win) => criar(doc, win || { innerWidth: 1280, innerHeight: 800 })

// ---- 1. leitura básica ------------------------------------------------------
{
  const dom = montarDom({ conversas: [
    { titulo: 'José Junior · Feirão 08/2023 · Kwid', previa: 'Oi, pode me passar o valor?', naoLidas: 2 },
    { titulo: 'Ana Costa · Feirão 07/2022 · Onix', previa: 'ok' },
    { titulo: '+55 11 96065-0122', previa: 'Bom dia', naoLidas: 1 },
  ] })
  const r = lerConversas(dom.window.document, dom.window)
  eq(r.ok, true, 'acha o painel padrão (#pane-side)')
  eq(r.linhas.length, 3, 'lê as 3 conversas')
  eq(r.linhas[0].titulo, 'José Junior · Feirão 08/2023 · Kwid', 'título vem do atributo title')
  eq(r.linhas[0].naoLidas, 2, 'conta as não lidas pelo aria-label')
  eq(r.linhas[1].naoLidas, 0, 'conversa lida não marca não lidas')
  eq(r.linhas[2].titulo, '+55 11 96065-0122', 'título pode ser telefone')
}

// ---- 2. fallback de seletor: WhatsApp em inglês, sem #pane-side ------------
{
  const dom = montarDom({
    painelSel: 'aria-label="Chat list"',
    linhaAttr: 'data-testid="cell-frame-container"',
    conversas: [{ titulo: 'Maria Silva', previa: 'oi', naoLidas: 1 }],
  })
  const r = lerConversas(dom.window.document, dom.window)
  eq(r.ok, true, 'cai para o seletor em inglês e o data-testid')
  eq(r.linhas.length, 1, 'lê a conversa pelo caminho alternativo')
}

// ---- 3. badge em inglês / espanhol ------------------------------------------
{
  const dom = new JSDOM(`<body><div id="pane-side">
    <div role="listitem"><span title="Fulano">Fulano</span>
      <span aria-label="3 unread messages">3</span></div>
    <div role="listitem"><span title="Zutano">Zutano</span>
      <span aria-label="1 mensaje no leído">1</span></div>
  </div></body>`)
  const r = lerConversas(dom.window.document, dom.window)
  eq(r.linhas[0].naoLidas, 3, 'badge em inglês')
  eq(r.linhas[1].naoLidas, 1, 'badge em espanhol')
}

// ---- 4. degradação: DOM que o leitor não reconhece --------------------------
{
  const vazio = new JSDOM('<body><div id="outra-coisa"></div></body>')
  const r = lerConversas(vazio.window.document)
  eq(r.ok, false, 'painel ausente devolve ok:false')
  eq(r.linhas.length, 0, 'sem linhas quando não reconhece')
  eq(typeof r.motivo, 'string', 'explica o motivo em vez de estourar')
}
{
  const semLinhas = new JSDOM('<body><div id="pane-side"></div></body>')
  const r = lerConversas(semLinhas.window.document)
  eq(r.ok, false, 'painel sem conversas devolve ok:false')
}
{
  const semTitulo = new JSDOM('<body><div id="pane-side"><div role="listitem"><span>sem title</span></div></div></body>')
  const r = lerConversas(semTitulo.window.document)
  eq(r.linhas.length, 0, 'linha sem título é descartada, não vira lixo')
}

// ---- 5. conciliação ponta a ponta -------------------------------------------
{
  const F = require('../autoconf-extension/feirao-core.js')
  const cfg = { ...F.DEFAULT_CONFIG, feiraoNome: 'Feirão 10 Dias Easy', campanhaCurta: 'Feirão' }
  const fila = [
    { id: 'a', nome: 'JOSÉ ARNALDO DE SOUZA JUNIOR', telefone: '5511960650122',
      veiculo: 'RENAULT KWID', dataCompra: '26/08/2023', toques: 1, status: 'aguardando_resposta' },
    { id: 'b', nome: 'ANA PAULA COSTA', telefone: '5511987654321',
      veiculo: 'CHEVROLET ONIX', dataCompra: '10/07/2022', toques: 1, status: 'aguardando_resposta' },
    { id: 'c', nome: 'PEDRO LIMA', telefone: '5511911112222', toques: 0, status: 'pendente' },
  ]
  const dom = montarDom({ conversas: [
    { titulo: F.nomeContato(fila[0], cfg), previa: 'quanto vale o meu?', naoLidas: 1 },
    { titulo: F.nomeContato(fila[1], cfg), previa: 'enviada', naoLidas: 0 },
    { titulo: 'Pedro Lima', previa: 'oi', naoLidas: 1 },
    { titulo: 'Mãe', previa: 'me liga', naoLidas: 5 },
  ] })
  const linhas = lerConversas(dom.window.document, dom.window).linhas

  const candidatos = fila.filter((c) => (c.toques || 0) > 0)
  const casados = linhas.map((l) => F.casarConversa(l, candidatos, cfg)).map((c) => (c ? c.id : null))
  eq(casados, ['a', 'b', null, null], 'casa só quem foi contatado; ignora Pedro (não tocado) e a Mãe')

  const comNova = linhas.filter((l, i) => casados[i] && l.naoLidas).map((l, i) => l.titulo)
  eq(comNova.length, 1, 'só uma conversa tem mensagem nova')
}

console.log(fail === 0
  ? '✅ leitor de conversas: todos os testes passaram.'
  : `❌ ${fail} falha(s) no leitor de conversas.`)
process.exit(fail ? 1 : 0)
