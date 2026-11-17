// =============================================================================
// test-deteccao.js — o cenário que estava quebrado: cliente respondeu, você
// ABRIU a conversa (o balãozinho de não lidas some) e a extensão nunca marcava.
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

// ---- extrai o leitor real do content script --------------------------------
const src = fs.readFileSync('../autoconf-extension/wa-panel.js', 'utf8')
const trecho = src.slice(src.indexOf('const SEL_PAINEL'), src.indexOf('/**\n   * Rodapé honesto'))
const lerConversas = new Function('document', `${trecho}; return lerConversas()`)

/**
 * Monta uma linha da lista como o WhatsApp Web desenha.
 * @param naoLidas  badge de mensagens novas
 * @param tique     ícone de entrega — só existe quando a ÚLTIMA mensagem é NOSSA
 */
function linha({ titulo, previa = '', naoLidas = 0, tique = false, tipoTique = 'status-dblcheck' }) {
  return `
  <div role="listitem">
    <span title="${titulo}" dir="auto">${titulo}</span>
    <span dir="ltr">14:20</span>
    ${tique ? `<span data-icon="${tipoTique}" aria-label="Entregue"></span>` : ''}
    <span dir="auto">${previa}</span>
    ${naoLidas ? `<span aria-label="${naoLidas} mensagens não lidas">${naoLidas}</span>` : ''}
  </div>`
}
const painel = (linhas) => new JSDOM(`<body><div id="pane-side">${linhas.join('')}</div></body>`)

// ---- 1. o sinal de "quem falou por último" ---------------------------------
{
  const dom = painel([
    linha({ titulo: 'A', previa: 'Oi, quanto vale o meu?', naoLidas: 2 }),           // respondeu, não lido
    linha({ titulo: 'B', previa: 'Pode ser amanhã de manhã' }),                      // respondeu, JÁ LIDO
    linha({ titulo: 'C', previa: 'Olá, aqui é o Beto...', tique: true }),            // só nós falamos
    linha({ titulo: 'D', previa: 'Olá, aqui é o Beto...', tique: true, tipoTique: 'msg-time' }), // enviando
    linha({ titulo: 'E', previa: 'Você: obrigado!' }),                               // prefixo nosso
    linha({ titulo: 'F', previa: 'Rascunho: oi tudo' }),                             // rascunho
    linha({ titulo: 'G', previa: '' }),                                              // conversa vazia
  ])
  const l = lerConversas(dom.window.document).linhas
  const byT = (t) => l.find((x) => x.titulo === t)

  eq([byT('A').naoLidas, byT('A').ultimaDele], [2, true], 'não lido e dele → resposta')
  eq([byT('B').naoLidas, byT('B').ultimaDele], [0, true], 'JÁ LIDO mas a última é dele → resposta (era o bug)')
  eq([byT('C').ultimaNossa, byT('C').ultimaDele], [true, false], 'tiquinho de entrega = última é nossa')
  eq(byT('D').ultimaDele, false, 'ícone de "enviando" também conta como nossa')
  eq(byT('E').ultimaDele, false, 'prefixo "Você:" conta como nossa')
  eq(byT('F').ultimaDele, false, 'rascunho não é resposta')
  eq(byT('G').ultimaDele, false, 'conversa sem prévia não é resposta')
}

// ---- 2. conciliação ponta a ponta ------------------------------------------
;(async () => {
  await F.saveConfig({ feiraoNome: 'Feirão 10 Dias Easy', campanhaCurta: 'Feirão' })
  const cfg = await F.getConfig()

  const fila = [
    { id: 'a', nome: 'ANA COSTA', telefone: '5511911111111', veiculo: 'ONIX',
      dataCompra: '10/07/2022', status: 'aguardando_resposta', toques: 1, ultimoToqueEm: Date.now() - 3600000 },
    { id: 'b', nome: 'BRUNO DIAS', telefone: '5511922222222', veiculo: 'KWID',
      dataCompra: '01/03/2023', status: 'aguardando_resposta', toques: 1, ultimoToqueEm: Date.now() - 7200000 },
    { id: 'c', nome: 'CARLA LIMA', telefone: '5511933333333', veiculo: 'ARGO',
      dataCompra: '05/05/2022', status: 'concluido', toques: 2, ultimoToqueEm: Date.now() - 86400000 },
    { id: 'd', nome: 'DANIEL ROCHA', telefone: '5511944444444', status: 'pendente', toques: 0 },
  ]
  await F.saveQueue(fila)

  const dom = painel([
    // Ana: respondeu e ele JÁ LEU — cenário que não funcionava
    linha({ titulo: F.nomeContato(fila[0], cfg), previa: 'quanto vale o meu?' }),
    // Bruno: só nós falamos
    linha({ titulo: F.nomeContato(fila[1], cfg), previa: 'Olá, Bruno! Aqui é o Beto', tique: true }),
    // Carla: já concluída (2 toques) e respondeu agora
    linha({ titulo: '+55 11 93333-3333', previa: 'me liga amanhã', naoLidas: 1 }),
    // Daniel nunca foi chamado: não pode ser marcado
    linha({ titulo: 'Daniel Rocha', previa: 'oi', naoLidas: 3 }),
    // ruído
    linha({ titulo: 'Mãe', previa: 'me liga', naoLidas: 5 }),
  ])

  const linhas = lerConversas(dom.window.document).linhas
  const r = await F.conciliarRespostas(linhas)

  eq(r.novas.map((c) => c.id).sort(), ['a', 'c'], 'marca Ana (já lida) e Carla (não lida)')
  eq(r.casadas, 3, 'casou Ana, Bruno e Carla — Daniel e Mãe ficam de fora')
  eq(r.semPar.includes('Mãe'), true, 'devolve os títulos sem par para diagnóstico')

  const q = await F.getQueue()
  eq(q.find((c) => c.id === 'a').status, 'respondeu', 'Ana virou respondeu')
  eq(q.find((c) => c.id === 'a').previaResposta, 'quanto vale o meu?', 'guarda a prévia da resposta')
  eq(!!q.find((c) => c.id === 'a').respostaDetectada, true, 'marca que foi detecção automática')
  eq(q.find((c) => c.id === 'b').status, 'aguardando_resposta', 'Bruno continua aguardando')
  eq(q.find((c) => c.id === 'd').status, 'pendente', 'Daniel intocado — nunca foi chamado')

  // rodar de novo não pode duplicar nem re-carimbar
  const antes = q.find((c) => c.id === 'a').respondeuEm
  const r2 = await F.conciliarRespostas(linhas)
  eq(r2.novas.length, 0, 'segunda varredura não remarca ninguém')
  eq((await F.getQueue()).find((c) => c.id === 'a').respondeuEm, antes, 'carimbo de hora preservado')

  // ---- 3. migração de configuração -----------------------------------------
  await F.saveConfig({ salvarContatoAuto: 'lote', migracao: 0 })
  const m = await F.migrarConfig()
  eq(m.migrou, true, 'migração roda quando a versão é antiga')
  eq((await F.getConfig()).salvarContatoAuto, 'auto', "'lote' herdado vira 'auto'")
  eq((await F.migrarConfig()).migrou, false, 'migração não roda duas vezes')

  // quem escolheu 'nao' de propósito não é atropelado
  await F.saveConfig({ salvarContatoAuto: 'nao', migracao: 0 })
  await F.migrarConfig()
  eq((await F.getConfig()).salvarContatoAuto, 'nao', 'escolha explícita do usuário é respeitada')

  // ---- 4. backfill dos já chamados -----------------------------------------
  await F.saveConfig({ salvarContatoAuto: 'auto', salvarContatoLote: 2, salvarContatoMinutos: 30 })
  await F.saveQueue([
    // chamado antes da marca existir: sem vcardPendente, mas com toques
    { id: 'x1', nome: 'VELHO CONTATO', telefone: '5511955555555', toques: 1, status: 'aguardando_resposta' },
    { id: 'x2', nome: 'OUTRO VELHO', telefone: '5511966666666', toques: 2, status: 'concluido' },
    { id: 'x3', nome: 'JA SALVO', telefone: '5511977777777', toques: 1, contatoSalvo: true, status: 'concluido' },
    { id: 'x4', nome: 'NAO PERTURBE', telefone: '5511988888888', toques: 1, status: 'optout' },
    { id: 'x5', nome: 'NUNCA CHAMADO', telefone: '5511999999999', toques: 0, status: 'pendente' },
  ])
  const pend = await F.vcardPendentes()
  eq(pend.map((c) => c.id).sort(), ['x1', 'x2'],
    'pega quem já foi chamado mesmo sem a marca; ignora salvo, opt-out e não chamado')
  eq((await F.deveGravarAgenda()).gravar, true, 'com backfill, a gravação automática dispara')

  console.log(fail === 0
    ? '✅ detecção de resposta e gravação: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
