// =============================================================================
// test-cronometro.js — o contador tem que atualizar em SILÊNCIO.
//
// A v0.14.0 chamava render() a cada segundo, ou seja, reconstruía o painel
// inteiro (innerHTML = '') 60 vezes por minuto. Resultado: pisca-pisca, rolagem
// pulando e texto perdendo o foco enquanto você lê.
// =============================================================================
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch (e) {
  console.log('⏭  jsdom não instalado — pulei. Rode: npm i jsdom'); process.exit(0)
}
const fs = require('fs')

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

// ---- extrai o cronômetro real do content script ----------------------------
const src = fs.readFileSync('../autoconf-extension/wa-panel.js', 'utf8')
// recorta exatamente as duas funções do cronômetro, nada além
const ini = src.indexOf('  function pararCronometro()')
const fimIni = src.indexOf('  function iniciarCronometro(')
const fecha = src.indexOf('\n  }\n', src.indexOf('}, 1000)', fimIni)) + 4
const trecho = src.slice(ini, fecha)
const fmt = src.slice(src.indexOf('  function fmtEspera(ms) {'), src.indexOf('  function pararCronometro()'))

const dom = new JSDOM('<body><div id="feirao-panel"><div id="feirao-body"></div></div></body>')
const doc = dom.window.document

// relógio controlado, para o teste não depender de tempo real
let agora = 0
const timers = []
const setIntervalFake = (fn, ms) => { const t = { fn, ms, prox: ms, vivo: true }; timers.push(t); return t }
const clearIntervalFake = (t) => { if (t) t.vivo = false }
const avancar = (ms) => {
  for (let passo = 0; passo < ms; passo += 100) {
    agora += 100
    timers.filter((t) => t.vivo).forEach((t) => {
      if (agora >= t.prox) { t.prox += t.ms; t.fn() }
    })
  }
}

let renders = 0
const ctx = {
  document: doc,
  panel: doc.getElementById('feirao-panel'),
  setInterval: setIntervalFake,
  clearInterval: clearIntervalFake,
  render: () => { renders++ },
}

const montar = new Function('ctx', `
  const { document, panel, setInterval, clearInterval, render } = ctx
  let tickTimer = null
  ${fmt}
  ${trecho}
  return { iniciarCronometro, pararCronometro, fmtEspera }
`)
const { iniciarCronometro, pararCronometro, fmtEspera } = montar(ctx)

// ---- 1. só o texto muda; o painel não é redesenhado ------------------------
{
  renders = 0; timers.length = 0; agora = 0
  const body = doc.getElementById('feirao-body')
  body.innerHTML = '<div id="aviso"></div><button id="btn"></button>'
  const aviso = doc.getElementById('aviso')
  const btn = doc.getElementById('btn')
  const marca = doc.createElement('span')      // testemunha: some se houver re-render
  marca.id = 'testemunha'
  body.appendChild(marca)

  iniciarCronometro([
    { no: aviso, molde: (t) => `Libera em ${t}` },
    { no: btn, molde: (t) => `Aguarde ${t}` },
  ], 5000, () => { renders++ })

  eq(aviso.textContent, 'Libera em 5s', 'pinta o tempo já na largada')
  eq(btn.textContent, 'Aguarde 5s', 'o botão também recebe o contador')

  avancar(1000)
  eq(aviso.textContent, 'Libera em 4s', 'conta para baixo')
  eq(renders, 0, 'NÃO redesenha o painel a cada segundo (era esse o pisca-pisca)')
  eq(!!doc.getElementById('testemunha'), true, 'o conteúdo em volta permanece intacto')

  avancar(3000)
  eq(aviso.textContent, 'Libera em 1s', 'segue contando sem redesenhar')
  eq(renders, 0, 'quatro segundos, zero redesenhos')

  avancar(1000)
  eq(renders, 1, 'redesenha UMA vez, quando o tempo zera e o botão libera')
  eq(timers.filter((t) => t.vivo).length, 0, 'o cronômetro se encerra sozinho')
}

// ---- 2. não acumula cronômetros ao redesenhar ------------------------------
{
  renders = 0; timers.length = 0; agora = 0
  const aviso = doc.getElementById('aviso')
  iniciarCronometro([{ no: aviso, molde: (t) => t }], 10000)
  iniciarCronometro([{ no: aviso, molde: (t) => t }], 10000)
  iniciarCronometro([{ no: aviso, molde: (t) => t }], 10000)
  eq(timers.filter((t) => t.vivo).length, 1, 'chamar de novo substitui, não empilha')
  pararCronometro()
  eq(timers.filter((t) => t.vivo).length, 0, 'parar encerra de verdade')
}

// ---- 3. nó removido da tela não quebra o cronômetro ------------------------
{
  renders = 0; timers.length = 0; agora = 0
  const body = doc.getElementById('feirao-body')
  body.innerHTML = '<div id="some"></div>'
  const some = doc.getElementById('some')
  iniciarCronometro([{ no: some, molde: (t) => t }], 4000, () => { renders++ })
  some.remove()                       // simula um render() no meio do caminho
  avancar(2000)
  eq(renders, 0, 'nó fora da tela não dispara nada')
  avancar(2000)
  eq(renders, 1, 'e o fim do tempo continua funcionando')
}

// ---- 4. espera zero ou negativa não cria cronômetro ------------------------
{
  timers.length = 0
  iniciarCronometro([], 0)
  iniciarCronometro([], -500)
  eq(timers.filter((t) => t.vivo).length, 0, 'sem espera, sem cronômetro')
}

console.log(fail === 0
  ? '✅ cronômetro silencioso: todos os testes passaram.'
  : `❌ ${fail} falha(s).`)
process.exit(fail ? 1 : 0)
