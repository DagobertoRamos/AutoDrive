// =============================================================================
// test-cards.js — os cards do topo da tela de campanha.
//   1. contam pela SITUAÇÃO do cliente, não por um status exato (era por isso
//      que "responderam" ficava em 0 enquanto a conversa acontecia);
//   2. são clicáveis e filtram a tabela;
//   3. a tela se redesenha sozinha quando a fila muda em outra aba.
// =============================================================================
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch (e) {
  console.log('⏭  jsdom não instalado — pulei. Rode: npm i jsdom'); process.exit(0)
}
const fs = require('fs')
const path = require('path')
const DIR = path.join(__dirname, '..', 'feirao')

const HOJE = Date.now()
const fila = [
  // nunca chamado
  { id: '1', nome: 'ANA COSTA', telefone: '5511911111111', veiculo: 'ONIX', status: 'pendente', toques: 0 },
  { id: '2', nome: 'BRUNO DIAS', telefone: '5511922222222', veiculo: 'KWID', status: 'pendente', toques: 0 },
  // chamado hoje, ainda sem resposta
  { id: '3', nome: 'CARLA LIMA', telefone: '5511933333333', veiculo: 'ARGO',
    status: 'aguardando_resposta', toques: 1, ultimoToqueEm: HOJE },
  // chamado há dias, sem resposta
  { id: '4', nome: 'DANIEL ROCHA', telefone: '5511944444444', veiculo: 'HB20',
    status: 'aguardando_resposta', toques: 1, ultimoToqueEm: HOJE - 5 * 86400000 },
  // responderam — e cada um num estágio diferente do funil
  { id: '5', nome: 'ELISA PIRES', telefone: '5511955555555', veiculo: 'UNO',
    status: 'em_atendimento', toques: 1, ultimoToqueEm: HOJE, respondeuEm: HOJE },
  { id: '6', nome: 'FABIO NUNES', telefone: '5511966666666', veiculo: 'GOL',
    status: 'agendado', toques: 1, respondeuEm: HOJE, agendadoPara: '2026-08-25T10:00' },
  { id: '7', nome: 'GISELE ALVES', telefone: '5511977777777', veiculo: 'KA',
    status: 'vendeu', toques: 2, respondeuEm: HOJE },
  { id: '8', nome: 'HELIO BRAGA', telefone: '5511988888888', veiculo: 'CRETA',
    status: 'sem_interesse', toques: 1, respondeuEm: HOJE },
  // não perturbe
  { id: '9', nome: 'IVAN MELO', telefone: '5511999999999', veiculo: 'T-CROSS', status: 'optout', toques: 1 },
]

const store = {
  feiraoQueue: fila,
  feiraoConfig: { migracao: 3, maxPorDia: 40, horaInicio: 9, horaFim: 19 },
  feiraoState: { day: null, sentToday: 0 },
  feiraoBlocklist: ['5511999999999'],
}
const ouvintes = []

const html = fs.readFileSync(path.join(DIR, 'campanha.html'), 'utf8')
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x/campanha.html' })
const w = dom.window

w.chrome = {
  runtime: { id: 'x', getURL: (p) => 'chrome-extension://x/' + p, sendMessage: (m, cb) => cb && cb({ ok: false }), lastError: null },
  storage: {
    local: {
      get: (k, cb) => cb(typeof k === 'string' ? { [k]: store[k] }
        : Array.isArray(k) ? k.reduce((a, x) => (a[x] = store[x], a), {}) : { ...store }),
      set: (o, cb) => { Object.assign(store, o); cb && cb() },
    },
    onChanged: { addListener: (fn) => ouvintes.push(fn) },
  },
  downloads: { download: () => {} },
}
w.alert = () => {}
w.scrollTo = () => {}
w.Element.prototype.scrollIntoView = function () {}

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

const rodar = (arq) => w.eval(fs.readFileSync(path.join(DIR, arq), 'utf8'))
rodar('feirao-core.js')
rodar('campanha.js')

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const cards = () => [...w.document.querySelectorAll('#metrics .metric')]
  .map((b) => [b.querySelector('span').textContent, Number(b.querySelector('b').textContent)])
const linhas = () => w.document.querySelectorAll('#tabela tbody tr').length

;(async () => {
  await esperar(200)

  eq(cards(), [
    ['na fila', 9],
    ['a chamar', 2],
    ['enviados hoje', 2],
    ['aguardando', 2],
    ['responderam', 4],
    ['não perturbe', 1],
  ], 'cada card conta pela situação do cliente, não por um status exato')

  // o defeito relatado: 4 pessoas responderam, e o card mostrava 0
  const resp = cards().find(([l]) => l === 'responderam')
  eq(resp[1] > 0, true, 'quem respondeu e já virou atendimento/agendado/venda continua contando')

  // ---- clicar no card filtra a tabela ---------------------------------------
  const botao = (rotulo) => [...w.document.querySelectorAll('#metrics .metric')]
    .find((b) => b.querySelector('span').textContent === rotulo)

  eq(typeof botao('responderam').onclick === 'function' || botao('responderam').tagName, 'BUTTON',
    'o card é um botão de verdade')

  botao('responderam').dispatchEvent(new w.MouseEvent('click', { bubbles: true }))
  await esperar(200)
  eq(linhas(), 4, 'clicar em "responderam" deixa na tabela só quem respondeu')
  eq(botao('responderam').className.includes('metric-on'), true, 'o card clicado fica destacado')
  eq(w.document.getElementById('tab-fila').className.includes('hidden'), false,
    'clicar leva para a aba da fila')

  botao('a chamar').dispatchEvent(new w.MouseEvent('click', { bubbles: true }))
  await esperar(200)
  eq(linhas(), 2, 'clicar em "a chamar" mostra só quem ainda não foi chamado')

  botao('não perturbe').dispatchEvent(new w.MouseEvent('click', { bubbles: true }))
  await esperar(200)
  eq(linhas(), 1, 'clicar em "não perturbe" mostra só quem saiu da campanha')

  botao('na fila').dispatchEvent(new w.MouseEvent('click', { bubbles: true }))
  await esperar(200)
  eq(linhas(), 9, 'clicar em "na fila" volta a mostrar todos')

  // ---- atualiza sozinho quando a fila muda em outra aba ---------------------
  eq(ouvintes.length > 0, true, 'a tela escuta mudanças no armazenamento')
  store.feiraoQueue = fila.map((c) => (c.id === '3'
    ? { ...c, status: 'respondeu', respondeuEm: Date.now() } : c))
  ouvintes.forEach((fn) => fn({ feiraoQueue: { newValue: store.feiraoQueue } }, 'local'))
  await esperar(600)
  eq(cards().find(([l]) => l === 'responderam')[1], 5,
    'resposta chegando pelo painel do WhatsApp atualiza os cards sem recarregar a página')
  eq(cards().find(([l]) => l === 'aguardando')[1], 1, 'e o card de aguardando cai junto')

  console.log(fail === 0
    ? '✅ cards do topo: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
