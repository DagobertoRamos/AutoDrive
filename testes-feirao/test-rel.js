// =============================================================================
// _test-rel.js — follow-up e relatórios contra uma fila simulada.
// Usa um chrome.storage falso em memória, para exercitar as funções async reais.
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
    loja: 'EasyCar Veículos', vendedor: 'Beto', feiraoNome: 'Feirão 10 Dias Easy',
    campanhaCurta: 'Feirão', followUpDias: 4, retomarDias: 3, maxToques: 2,
  })

  await F.saveQueue([
    // respondeu rápido e agendou para daqui uma semana → sem tarefa pendente
    { id: '1', nome: 'ANA COSTA', telefone: '5511911111111', status: 'agendado', toques: 1,
      varianteUsada: 0, ultimoToqueEm: atras(6), respondeuEm: atras(6) + 3600000,
      agendadoPara: '2026-08-28T10:00', atualizadoEm: atras(5), veiculo: 'ONIX' },
    // agendou, compareceu
    { id: '2', nome: 'BRUNO DIAS', telefone: '5511922222222', status: 'compareceu', toques: 1,
      varianteUsada: 0, ultimoToqueEm: atras(7), respondeuEm: atras(7) + 7200000,
      agendadoPara: '2026-08-19T14:00', atualizadoEm: atras(4), veiculo: 'KWID' },
    // horário passou e ninguém marcou nada → no-show
    { id: '3', nome: 'CARLA MENDES', telefone: '5511933333333', status: 'agendado', toques: 1,
      varianteUsada: 1, ultimoToqueEm: atras(5), respondeuEm: atras(5),
      agendadoPara: '2026-08-20T09:00', atualizadoEm: atras(3), veiculo: 'ARGO' },
    // visita amanhã, sem lembrete → lembrete de véspera
    { id: '4', nome: 'DANIEL ROCHA', telefone: '5511944444444', status: 'agendado', toques: 1,
      varianteUsada: 1, ultimoToqueEm: atras(2), respondeuEm: atras(2),
      agendadoPara: '2026-08-22T16:00', atualizadoEm: atras(1), veiculo: 'HB20' },
    // respondeu, esfriou e não agendou → retomar
    { id: '5', nome: 'ELISA PRADO', telefone: '5511955555555', status: 'respondeu', toques: 1,
      varianteUsada: 2, ultimoToqueEm: atras(5), respondeuEm: atras(4), veiculo: 'CRETA' },
    // respondeu ontem — ainda quente, NÃO deve virar tarefa
    { id: '6', nome: 'FABIO LUZ', telefone: '5511966666666', status: 'respondeu', toques: 1,
      varianteUsada: 2, ultimoToqueEm: atras(2), respondeuEm: atras(1), veiculo: 'TORO' },
    // não respondeu e o prazo venceu → follow-up
    { id: '7', nome: 'GISELE AMARAL', telefone: '5511977777777', status: 'aguardando_resposta',
      toques: 1, varianteUsada: 3, ultimoToqueEm: atras(6), veiculo: 'FIT' },
    // não respondeu mas o prazo ainda não venceu → nada
    { id: '8', nome: 'HELIO SANTOS', telefone: '5511988888888', status: 'aguardando_resposta',
      toques: 1, varianteUsada: 3, ultimoToqueEm: atras(1), veiculo: 'ONIX' },
    // pediu para não receber → fora de tudo
    { id: '9', nome: 'IVAN PEREIRA', telefone: '5511999999999', status: 'optout', toques: 1,
      varianteUsada: 4, ultimoToqueEm: atras(8), atualizadoEm: atras(8), veiculo: 'GOL' },
    // nunca contatado
    { id: '10', nome: 'JULIA NUNES', telefone: '5511900000000', status: 'pendente', toques: 0, veiculo: 'UNO' },
  ])

  // ---- tarefas de hoje ------------------------------------------------------
  const t = await F.tarefasDeHoje(agora)
  const tipos = t.map((x) => `${x.tipo}:${x.contato.id}`)
  eq(tipos, ['lembrete:4', 'noshow:3', 'retomar:5', 'followup:7'],
    'tarefas certas, na ordem de prioridade')
  eq(t.every((x) => x.contato.status !== 'optout'), true, 'opt-out nunca vira tarefa')
  eq(t.find((x) => x.tipo === 'lembrete').playbook, 'a_lembrete', 'lembrete traz o texto do playbook')
  eq(t.find((x) => x.tipo === 'noshow').playbook, 'a_faltou', 'no-show traz o texto de recuperação')

  // lembrete marcado não reaparece
  await F.marcarLembreteEnviado('4')
  const t2 = await F.tarefasDeHoje(agora)
  eq(t2.some((x) => x.tipo === 'lembrete'), false, 'lembrete some depois de enviado')

  // ---- relatório ------------------------------------------------------------
  const r = await F.relatorio(agora)
  eq(r.total, 10, 'total da fila')
  eq(r.contatados, 9, 'contatados = quem tem toque')
  eq(r.responderam, 6, 'responderam inclui agendou/compareceu/faltou')
  eq(r.agendaram, 4, 'agendaram')
  eq(r.compareceram, 1, 'compareceram')
  eq(r.optout, 1, 'opt-out contado')
  eq(r.naFila, 1, 'ainda na fila')
  eq(Math.round(r.taxaResposta * 100), 67, 'taxa de resposta = 6/9')
  eq(Math.round(r.taxaAgenda * 100), 67, 'taxa de agendamento = 4/6')
  eq(Math.round(r.taxaComparecimento * 100), 25, 'comparecimento = 1/4')

  const v0 = r.porVariante[0]
  eq([v0.enviados, v0.respostas, v0.agendamentos], [2, 2, 2], 'variante 1: 2 envios, 2 respostas, 2 agendamentos')
  eq(r.porVariante[3].respostas, 0, 'variante 4 não teve resposta')
  eq(r.porVariante.length, 6, 'as 6 aberturas aparecem, mesmo sem uso')

  eq(r.medianaRespostaMs > 0, true, 'mediana de resposta calculada')

  // divisão por zero não pode virar NaN
  await F.saveQueue([])
  const vazio = await F.relatorio(agora)
  eq(vazio.taxaResposta, null, 'fila vazia devolve null, não NaN')
  eq(vazio.total, 0, 'fila vazia não quebra o relatório')
  eq(typeof F.resumoTexto(vazio, { feiraoNome: 'X' }), 'string', 'resumo da fila vazia ainda é texto')

  // ---- resumo em texto ------------------------------------------------------
  await F.saveQueue([
    { id: '1', nome: 'ANA', telefone: '5511911111111', status: 'agendado', toques: 1,
      varianteUsada: 0, ultimoToqueEm: atras(2), respondeuEm: atras(2) + 3600000, agendadoPara: '2026-08-22T10:00' },
  ])
  const r2 = await F.relatorio(agora)
  const txt = F.resumoTexto(r2, { feiraoNome: 'Feirão 10 Dias Easy' })
  eq(txt.includes('Feirão 10 Dias Easy'), true, 'resumo nomeia a campanha')
  eq(/Contatados: 1 de 1/.test(txt), true, 'resumo traz os contatados')
  eq(/NaN|undefined|Infinity/.test(txt), false, 'resumo não vaza NaN nem undefined')

  console.log(fail === 0
    ? '✅ follow-up e relatórios: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
