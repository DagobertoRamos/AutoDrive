// =============================================================================
// test-agenda-nome.js — os dois defeitos que faziam UM contato só chegar na
// agenda do Google:
//   1. `contatoSalvo` (que só prova que um .vcf BAIXOU) barrava a gravação;
//   2. o nome usava o mês da COMPRA e não o da CAMPANHA.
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
const limpar = () => Object.keys(store).forEach((k) => delete store[k])

const AGO = Date.parse('2026-08-21T15:00:00-03:00')

;(async () => {
  // ---- 1. pendentesGoogle ignora contatoSalvo -------------------------------
  await F.saveConfig({ feiraoNome: 'Feirão 10 Dias Easy', campanhaCurta: 'Feirão' })
  await F.saveQueue([
    // o caso do Beto: .vcf exportado meses atrás, nunca importado na agenda
    { id: '1', nome: 'PRISCILA SANTOS', telefone: '5511911111111', veiculo: 'FIAT UNO',
      dataCompra: '14/08/2019', toques: 1, ultimoToqueEm: AGO, contatoSalvo: true },
    { id: '2', nome: 'BRUNO DIAS', telefone: '5511922222222', veiculo: 'KWID',
      toques: 1, ultimoToqueEm: AGO, contatoSalvo: true, vcardPendente: false },
    // já está no Google de verdade — não pode voltar
    { id: '3', nome: 'CARLA LIMA', telefone: '5511933333333', veiculo: 'ARGO',
      toques: 2, contatoSalvo: true, googleResourceName: 'people/c123' },
    // nunca chamado — só entra com { todos: true }
    { id: '4', nome: 'DANIEL ROCHA', telefone: '5511944444444', veiculo: 'HB20' },
    // não se grava quem pediu para sair, nem número inválido
    { id: '5', nome: 'ELISA PIRES', telefone: '5511955555555', status: 'optout', toques: 1 },
    { id: '6', nome: 'FABIO NUNES', telefone: '1133334444', toques: 1 },
  ])

  eq((await F.vcardPendentes()).map((c) => c.id), [],
    'vcardPendentes continua respeitando contatoSalvo (o arquivo já saiu)')
  eq((await F.pendentesGoogle()).map((c) => c.id), ['1', '2'],
    'pendentesGoogle ignora contatoSalvo e devolve quem falta na agenda')
  eq((await F.pendentesGoogle({ todos: true })).map((c) => c.id), ['1', '2', '4'],
    'todos: inclui quem ainda não foi chamado')
  eq((await F.pendentesGoogle({ todos: true })).some((c) => c.id === '3'), false,
    'quem tem googleResourceName nunca duplica')
  eq((await F.pendentesGoogle({ todos: true })).some((c) => c.id === '5'), false, 'opt-out fica fora')
  eq((await F.pendentesGoogle({ todos: true })).some((c) => c.id === '6'), false, 'fixo fica fora')

  // ---- 2. o gatilho automático só conta o Google se estiver conectado -------
  await F.saveConfig({ salvarContatoAuto: 'auto', salvarContatoLote: 2, salvarContatoMinutos: 30 })
  await F.registrarGravacaoAgenda([], AGO)          // carimba "acabei de gravar"
  let d = await F.deveGravarAgenda(AGO + 60000)
  eq(d.gravar, false, 'sem conta do Google conectada, a fila herdada do .vcf não fica pedindo gravação')

  store.feiraoGoogleToken = { access_token: 'TOK', exp: AGO + 3600000 }
  d = await F.deveGravarAgenda(AGO + 60000)
  eq([d.gravar, d.pendentesGoogle.length], [true, 2],
    'com o Google conectado, quem só tem .vcf volta a ser pendente')

  // ---- 3. o nome usa o mês da CAMPANHA -------------------------------------
  limpar()
  const cfg = { ...F.DEFAULT_CONFIG, campanhaCurta: 'Feirão' }
  const priscila = {
    nome: 'PRISCILA SANTOS', veiculo: 'FIAT UNO VIVACE 1.0',
    dataCompra: '14/08/2019', ultimoToqueEm: Date.parse('2026-08-20T11:00:00-03:00'),
  }
  eq(F.nomeContato(priscila, cfg), 'Priscila Santos · Feirão 08/2026 · Uno',
    'mês da campanha (quando foi chamado), não da compra')
  eq(F.nomeContato({ ...priscila, ultimoToqueEm: 0 }, { ...cfg, padraoContato: '{nomeCurto} · {mesAno}' }),
    'Priscila Santos · 08/2019', '{mesAno} continua sendo a data da compra, para quem quiser')

  // ---- 4. migração v3 troca o token no padrão já salvo ---------------------
  limpar()
  await F.saveConfig({ migracao: 2, padraoContato: '{nomeCurto} · {campanha} {mesAno} · {modelo}' })
  let m = await F.migrarConfig()
  eq(m.migrou, true, 'migra de 2 para 3')
  eq((await F.getConfig()).padraoContato, '{nomeCurto} · {campanha} {mesAnoCampanha} · {modelo}',
    'padrão salvo passa a usar o mês da campanha')

  limpar()
  await F.saveConfig({ migracao: 2, padraoContato: '{primeiroNome} ({placa})' })
  await F.migrarConfig()
  eq((await F.getConfig()).padraoContato, '{primeiroNome} ({placa})',
    'padrão personalizado sem mesAno fica intacto')

  limpar()
  await F.saveConfig({ migracao: 3, padraoContato: '{nomeCurto} · {mesAno}' })
  await F.migrarConfig()
  eq((await F.getConfig()).padraoContato, '{nomeCurto} · {mesAno}',
    'quem já está na v3 não é mexido de novo')

  console.log(fail === 0
    ? '✅ agenda do Google e nome da campanha: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
