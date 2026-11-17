// =============================================================================
// test-auditoria.js — auditoria por grupo, status manual e gravação automática
// da agenda. Usa um chrome.storage falso em memória.
// =============================================================================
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

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}

const DIA = 86400000
const agora = Date.parse('2026-08-21T15:00:00-03:00')
const atras = (d) => agora - d * DIA

;(async () => {
  await F.saveConfig({
    loja: 'EasyCar', vendedor: 'Beto', feiraoNome: 'Feirão 10 Dias Easy',
    campanhaCurta: 'Feirão', salvarContatoAuto: 'auto', salvarContatoLote: 3,
    salvarContatoMinutos: 30,
  })

  const base = () => ([
    { id: '1', nome: 'ANA COSTA', telefone: '5511911111111', veiculo: 'ONIX',
      dataCompra: '10/07/2022', status: 'agendado', toques: 1, ultimoToqueEm: atras(5),
      respondeuEm: atras(5), agendadoPara: '2026-08-19T10:00' },              // horário vencido
    { id: '2', nome: 'BRUNO DIAS', telefone: '5511922222222', veiculo: 'KWID',
      status: 'aguardando_resposta', toques: 1, ultimoToqueEm: atras(9) },     // chamado, sem resposta
    { id: '3', nome: 'CARLA LIMA', telefone: '5511933333333', veiculo: 'ARGO',
      status: 'aguardando_resposta', toques: 1, ultimoToqueEm: atras(2) },
    { id: '4', nome: 'DANIEL ROCHA', telefone: '5511944444444', veiculo: 'HB20',
      status: 'pendente', toques: 0 },                                         // nunca chamado
    { id: '5', nome: 'ELISA PRADO', telefone: '5511955555555', veiculo: 'CRETA',
      status: 'optout', toques: 1, ultimoToqueEm: atras(6) },
    { id: '6', nome: 'FABIO LUZ', telefone: '5511966666666', veiculo: 'TORO',
      status: 'sem_whatsapp', toques: 1, ultimoToqueEm: atras(4) },
    { id: '7', nome: 'GILDO FIXO', telefone: '1141817756', veiculo: 'GOL',
      status: 'pendente', toques: 0 },                                         // fixo: nunca sai
    { id: '8', nome: 'HELENA SÁ', telefone: '5511988888888', veiculo: 'FIT',
      status: 'respondeu', toques: 0, respondeuEm: atras(1) },                 // resposta órfã
  ])

  await F.saveQueue(base())

  // ---- grupos ---------------------------------------------------------------
  const a = await F.auditoria(agora)
  eq(a.total, 8, 'total auditado')
  eq(a.grupos.nao_chamados.itens.map((c) => c.id), ['4', '7'], 'ainda não chamei')
  eq(a.grupos.em_conversa.itens.map((c) => c.id), ['1', '8'], 'em conversa (agendado e quem respondeu)')
  eq(a.grupos.sem_resposta.itens.map((c) => c.id), ['2', '3'], 'chamei e aguardo resposta')
  eq(a.grupos.nao_contatar.itens.map((c) => c.id), ['5', '6'], 'opt-out e sem WhatsApp juntos')
  eq(a.grupos.outros.itens.length, 0, 'ninguém sobra fora dos grupos')

  // cada cliente cai em UM grupo só
  const soma = Object.values(a.grupos).reduce((n, g) => n + g.itens.length, 0)
  eq(soma, 8, 'grupos são mutuamente exclusivos')

  // ---- espera ---------------------------------------------------------------
  eq(a.esperando.map((x) => x.contato.id), ['2', '3'], 'fila de espera ordenada por tempo')
  eq(a.esperando[0].dias, 9, 'dias sem resposta calculados')

  // ---- alertas --------------------------------------------------------------
  const tipos = a.alertas.map((x) => x.tipo)
  eq(tipos.includes('sem_celular'), true, 'aponta quem não tem celular válido')
  eq(tipos.includes('agenda_vencida'), true, 'aponta agendamento vencido sem desfecho')
  eq(tipos.includes('resposta_orfa'), true, 'aponta resposta sem registro de envio')
  eq(a.alertas.find((x) => x.tipo === 'sem_celular').n, 1, 'um único telefone fixo')

  // ---- status manual --------------------------------------------------------
  await F.definirStatusManual('2', 'respondeu')
  const q1 = await F.getQueue()
  const c2 = q1.find((c) => c.id === '2')
  eq(c2.status, 'respondeu', 'status trocado na mão')
  eq(c2.statusManual, true, 'marca que foi manual')
  eq(c2.toques, 1, 'troca manual NÃO conta toque novo')
  eq(!!c2.respondeuEm, true, 'marcar como respondeu carimba a hora')

  // opt-out manual entra na lista de bloqueio; voltar atrás, sai
  await F.definirStatusManual('3', 'optout')
  eq((await F.getBlocklist()).includes('5511933333333'), true, 'opt-out manual entra no bloqueio')
  await F.definirStatusManual('3', 'pendente')
  eq((await F.getBlocklist()).includes('5511933333333'), false, 'desfazer opt-out sai do bloqueio')
  const c3 = (await F.getQueue()).find((c) => c.id === '3')
  eq(c3.respondeuEm, null, 'voltar para "a chamar" limpa o carimbo de resposta')

  eq(await F.definirStatusManual('nao-existe', 'respondeu'), null, 'id inexistente não quebra')

  const log = await F.getLog()
  eq(log.filter((e) => e.tipo === 'status_manual').length >= 3, true, 'log registra as trocas manuais')

  // ---- gravação automática da agenda ----------------------------------------
  // Regra nova: vale como pendente TODO mundo que já foi chamado e ainda não
  // está na agenda — mesmo sem a marca `vcardPendente`, que só passou a existir
  // a partir da v0.10 e deixaria os contatos antigos órfãos para sempre.
  await F.saveQueue(base().map((c) => ({ ...c, vcardPendente: false, contatoSalvo: false })))
  let d = await F.deveGravarAgenda(agora)
  eq(d.pendentes.map((c) => c.id).sort(), ['1', '2', '3', '8'],
    'backfill: pega quem tem toque ou resposta, sem depender da marca')
  eq(d.gravar, true, 'com pendentes herdados, grava')

  // quem não entra, e por quê
  eq(d.pendentes.some((c) => c.id === '4'), false, 'quem nunca foi chamado fica de fora')
  eq(d.pendentes.some((c) => c.id === '5'), false, 'opt-out fica de fora')
  eq(d.pendentes.some((c) => c.id === '6'), false, 'quem não tem WhatsApp fica de fora')
  eq(d.pendentes.some((c) => c.id === '7'), false, 'telefone fixo fica de fora')

  await F.registrarGravacaoAgenda(d.pendentes.map((c) => c.id), agora)
  let q = await F.getQueue()
  eq(q.filter((c) => c.contatoSalvo).length, 4, 'marcados como gravados')
  eq((await F.vcardPendentes()).length, 0, 'nada mais pendente logo após gravar')

  // dois novos chamados, pouco tempo depois: espera juntar o lote de 3
  q = await F.getQueue()
  q.find((c) => c.id === '4').toques = 1
  q.find((c) => c.id === '4').status = 'aguardando_resposta'
  await F.saveQueue(q)
  d = await F.deveGravarAgenda(agora + 60000)
  eq([d.gravar, d.pendentes.length], [false, 1], 'abaixo do lote e dentro da janela: espera')

  // fecha o lote de 3
  q = await F.getQueue()
  q.find((c) => c.id === '2').contatoSalvo = false
  q.find((c) => c.id === '3').contatoSalvo = false
  await F.saveQueue(q)
  eq((await F.deveGravarAgenda(agora + 60000)).gravar, true, 'fechou o lote, grava')

  // ou vence o tempo, mesmo com um só
  q = await F.getQueue()
  q.find((c) => c.id === '2').contatoSalvo = true
  q.find((c) => c.id === '3').contatoSalvo = true
  await F.saveQueue(q)
  eq((await F.deveGravarAgenda(agora + 31 * 60000)).gravar, true, 'passou a janela de minutos, grava')

  // modo desligado não grava nada
  await F.saveConfig({ salvarContatoAuto: 'nao' })
  eq((await F.deveGravarAgenda(agora + 99 * 60000)).gravar, false, 'modo desligado não grava')

  console.log(fail === 0
    ? '✅ auditoria, status manual e agenda automática: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
