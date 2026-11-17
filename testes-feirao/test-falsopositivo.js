// =============================================================================
// test-falsopositivo.js — o bug que marcou como "respondeu" quem não respondeu.
//
// Causa: `ultimaDele = !ultimaNossa`. Quando o seletor do ícone de entrega para
// de casar com o DOM do WhatsApp, a ausência vira universal e a lista inteira é
// marcada. Detector que falha ABERTO corrompe dados em silêncio.
// =============================================================================
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch (e) {
  console.log('⏭  jsdom não instalado — pulei. Rode: npm i jsdom'); process.exit(0)
}

const store = {}
global.chrome = {
  storage: {
    local: {
      get: (k, cb) => cb(typeof k === 'string' ? { [k]: store[k] } : k.reduce((a, x) => (a[x] = store[x], a), {})),
      set: (o, cb) => { Object.assign(store, o); cb && cb() },
    },
  },
}
global.window = undefined
const F = require('../autoconf-extension/feirao-core.js')
const fs = require('fs')

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

const src = fs.readFileSync('../autoconf-extension/wa-panel.js', 'utf8')
const trecho = src.slice(src.indexOf('const SEL_PAINEL'), src.indexOf('/**\n   * Rodapé honesto'))
const lerConversas = new Function('document', `${trecho}; return lerConversas()`)

/**
 * `tique` = ícone de entrega reconhecível. `tiqueDesconhecido` simula o WhatsApp
 * ter mudado a marcação: o ícone ESTÁ na tela, mas com atributos que o nosso
 * seletor não conhece — exatamente o cenário que quebrou a v0.12.1.
 */
function linha({ titulo, previa = '', naoLidas = 0, tique = false, tiqueDesconhecido = false }) {
  const icone = tique ? '<span data-icon="status-dblcheck" aria-label="Entregue"></span>'
    : tiqueDesconhecido ? '<span data-icon="glifo-novo-9x7" aria-label="✓✓"></span>' : ''
  return `
  <div role="listitem">
    <span title="${titulo}" dir="auto">${titulo}</span>
    <span dir="ltr">14:20</span>
    ${icone}
    <span dir="auto">${previa}</span>
    ${naoLidas ? `<span aria-label="${naoLidas} mensagens não lidas">${naoLidas}</span>` : ''}
  </div>`
}
const painel = (l) => new JSDOM(`<body><div id="pane-side">${l.join('')}</div></body>`)

// ---- 1. O CENÁRIO DO BUG: WhatsApp mudou e o seletor ficou cego ------------
{
  // ninguém tem tique porque o atributo mudou de nome — o leitor não reconhece
  const dom = painel([
    linha({ titulo: 'A', previa: 'Olá, aqui é o Beto da EasyCar', tiqueDesconhecido: true }),
    linha({ titulo: 'B', previa: 'Olá, aqui é o Beto da EasyCar', tiqueDesconhecido: true }),
    linha({ titulo: 'C', previa: 'Olá, aqui é o Beto da EasyCar', tiqueDesconhecido: true }),
  ])
  const r = lerConversas(dom.window.document)
  eq(r.calibrado, false, 'sem nenhum tique reconhecido, o detector se declara NÃO calibrado')
  eq(r.linhas.every((l) => l.ultimaDele === false), true,
    'não calibrado ⇒ ninguém é marcado como tendo respondido (antes, marcava TODOS)')
}

// ---- 2. calibrado: o sinal volta a valer ----------------------------------
{
  const dom = painel([
    linha({ titulo: 'A', previa: 'Olá, aqui é o Beto', tique: true }),     // nossa
    linha({ titulo: 'B', previa: 'quanto vale o meu?' }),                   // dele, já lida
    linha({ titulo: 'C', previa: 'oi', naoLidas: 2 }),                      // dele, não lida
  ])
  const r = lerConversas(dom.window.document)
  eq(r.calibrado, true, 'com pelo menos um tique, o detector se considera calibrado')
  const por = (t) => r.linhas.find((l) => l.titulo === t)
  eq(por('A').ultimaDele, false, 'quem tem tique não conta como resposta')
  eq(por('B').ultimaDele, true, 'sem tique e com prévia = respondeu, mesmo já lida')
  eq(por('C').naoLidas, 2, 'não lidas continua sendo lido')
}

// ---- 3. a segunda trava: eco da nossa própria mensagem ---------------------
{
  const nossa = 'Olá, José! Boa tarde. Aqui é o Beto, da EasyCar Veículos'
  eq(F.ecoDaNossaMensagem('Olá, José! Boa tarde. Aqui é o Beto, da Eas...', nossa), true,
    'prévia truncada da nossa mensagem é reconhecida como nossa')
  eq(F.ecoDaNossaMensagem('Ola Jose Boa tarde Aqui e o Beto da EasyCar', nossa), true,
    'reconhece mesmo sem acento e sem pontuação')
  eq(F.ecoDaNossaMensagem('quanto vale o meu carro?', nossa), false,
    'texto diferente não é confundido com o nosso')
  eq(F.ecoDaNossaMensagem('', nossa), false, 'prévia vazia não casa')
  eq(F.ecoDaNossaMensagem('oi', nossa), false, 'prévia curta demais não casa')
  eq(F.ecoDaNossaMensagem('qualquer coisa', ''), false, 'sem texto enviado guardado, não afirma nada')
}

;(async () => {
  // ---- 4. conciliação com as duas travas ----------------------------------
  await F.saveConfig({ feiraoNome: 'Feirão', campanhaCurta: 'Feirão' })
  const nossa = 'Ola Ana! Aqui e o Beto, da EasyCar Veiculos. Estamos com o Feirao'
  await F.saveQueue([
    { id: 'a', nome: 'ANA COSTA', telefone: '5511911111111', status: 'aguardando_resposta',
      toques: 1, ultimoTextoEnviado: nossa },
    { id: 'b', nome: 'BRUNO DIAS', telefone: '5511922222222', status: 'aguardando_resposta',
      toques: 1, ultimoTextoEnviado: nossa },
  ])

  // O DOM está calibrado, mas a prévia da Ana é o eco da NOSSA mensagem —
  // isso acontece quando o ícone dela não renderizou ainda.
  const linhas = [
    { titulo: 'ANA COSTA', previa: nossa.slice(0, 40), naoLidas: 0, ultimaDele: true, calibrado: true },
    { titulo: 'BRUNO DIAS', previa: 'me manda as opções', naoLidas: 0, ultimaDele: true, calibrado: true },
  ]
  const r = await F.conciliarRespostas(linhas)
  eq(r.novas.map((c) => c.id), ['b'], 'a trava de texto salva a Ana; o Bruno respondeu de verdade')

  // ---- 5. desfazer o estrago ----------------------------------------------
  await F.saveQueue([
    { id: '1', nome: 'AUTO 1', telefone: '5511911111111', status: 'respondeu', toques: 1,
      respondeuEm: Date.now(), respostaDetectada: true, previaResposta: 'x' },
    { id: '2', nome: 'AUTO 2', telefone: '5511922222222', status: 'respondeu', toques: 1,
      respondeuEm: Date.now(), respostaDetectada: true },
    { id: '3', nome: 'EU MARQUEI', telefone: '5511933333333', status: 'em_atendimento', toques: 1,
      respondeuEm: Date.now(), respostaDetectada: true, statusManual: true },
    { id: '4', nome: 'NUNCA TOCADO', telefone: '5511944444444', status: 'respondeu', toques: 0,
      respondeuEm: Date.now(), respostaDetectada: true },
    { id: '5', nome: 'INTACTO', telefone: '5511955555555', status: 'agendado', toques: 1,
      respondeuEm: Date.now(), agendadoPara: '2026-09-01T10:00' },
  ])
  const rev = await F.reverterRespostasAutomaticas()
  eq(rev.revertidos, 3, 'reverte só o que o detector marcou')
  const q = await F.getQueue()
  const by = (id) => q.find((c) => c.id === id)
  eq(by('1').status, 'aguardando_resposta', 'quem tinha toque volta para aguardando')
  eq(by('1').respondeuEm, null, 'carimbo de resposta apagado')
  eq(by('3').status, 'em_atendimento', 'o que VOCÊ ajustou na mão não é tocado')
  eq(by('4').status, 'pendente', 'quem nunca foi chamado volta para a fila')
  eq(by('5').status, 'agendado', 'quem não veio do detector fica intacto')

  // ---- 6. taxonomia de status ---------------------------------------------
  const ids = F.STATUS_MANUAIS.map((s) => s.id)
  ;['aguardando_resposta', 'nao_respondeu', 'em_atendimento', 'sem_interesse',
    'bloqueou', 'aceita_promocoes', 'trocar_futuro', 'vendeu', 'negociando'].forEach((id) => {
    eq(ids.includes(id), true, `status "${id}" existe`)
  })
  eq(F.rotuloStatus('aguardando_resposta'), 'aguardando cliente responder', 'rótulo pedido')
  eq(F.STATUS_MANUAIS.every((s) => s.grupo), true, 'todo status pertence a um grupo do funil')

  // bloqueio entra e sai da lista de não perturbe
  await F.saveQueue([{ id: 'x', nome: 'X', telefone: '5511900000000', status: 'aguardando_resposta', toques: 1 }])
  await F.definirStatusManual('x', 'bloqueou')
  eq((await F.getBlocklist()).includes('5511900000000'), true, 'quem bloqueou o número entra no não perturbe')
  await F.definirStatusManual('x', 'em_atendimento')
  eq((await F.getBlocklist()).includes('5511900000000'), false, 'desfazer tira do não perturbe')

  // opt-in de promoções vira marcador permanente
  await F.definirStatusManual('x', 'aceita_promocoes')
  let cx = (await F.getQueue())[0]
  eq(cx.aceitaPromocoes, true, 'opt-in vira marcador')
  eq(!!cx.aceitaPromocoesEm, true, 'com data — é o que a LGPD pede que você prove')
  await F.definirStatusManual('x', 'em_atendimento')
  cx = (await F.getQueue())[0]
  eq(cx.aceitaPromocoes, true, 'o marcador sobrevive à troca de status')

  // "vai trocar no futuro" agenda a retomada
  await F.definirStatusManual('x', 'trocar_futuro')
  cx = (await F.getQueue())[0]
  eq(cx.retomarEm > Date.now(), true, 'trocar no futuro já nasce com data de retomada')

  // ---- 7. tarefas com os status novos -------------------------------------
  const agora = Date.now()
  await F.saveConfig({ retomarDias: 3, followUpDias: 4, maxToques: 2 })
  await F.saveQueue([
    { id: 'p', nome: 'PARADO', telefone: '5511911111111', status: 'em_atendimento',
      toques: 1, atualizadoEm: agora - 5 * 86400000 },
    { id: 'f', nome: 'FUTURO', telefone: '5511922222222', status: 'trocar_futuro',
      toques: 1, retomarEm: agora - 86400000 },
    { id: 'b', nome: 'BLOQUEOU', telefone: '5511933333333', status: 'bloqueou',
      toques: 1, atualizadoEm: agora - 30 * 86400000 },
    { id: 'v', nome: 'VENDEU', telefone: '5511944444444', status: 'vendeu',
      toques: 1, atualizadoEm: agora - 30 * 86400000 },
  ])
  const t = await F.tarefasDeHoje(agora)
  const tipos = t.map((x) => `${x.tipo}:${x.contato.id}`)
  eq(tipos.includes('parado:p'), true, 'atendimento parado vira tarefa')
  eq(tipos.includes('retomar_futuro:f'), true, 'chegou a data de "vai trocar no futuro"')
  eq(tipos.some((x) => x.endsWith(':b')), false, 'quem bloqueou nunca vira tarefa')
  eq(tipos.some((x) => x.endsWith(':v')), false, 'quem já comprou sai da fila de tarefas')

  console.log(fail === 0
    ? '✅ falso positivo, taxonomia e tarefas: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
