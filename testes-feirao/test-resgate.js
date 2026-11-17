// Modo resgate: lista antiga, sem gancho de campanha e sem dado do carro.
// O que este teste protege:
//   1. nenhuma combinação possível viola a política comercial;
//   2. nenhum texto do resgate depende de dado que a gente não tem
//      ({modelo}, {veiculo}, {feiraoNome}, {beneficios}, {tempo}, {mesAno});
//   3. toda mensagem se identifica (loja + vendedor) e oferece saída;
//   4. o modo troca a família de texto e aperta o ritmo de verdade.
global.window = undefined
require('../autoconf-extension/feirao-resgate.js')
const F = require('../autoconf-extension/feirao-core.js')
const R = globalThis.FEIRAO_RESGATE

let fail = 0
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FALHOU:', msg) } }
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} → ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)

const VARS = {
  primeiroNome: 'José', nome: 'José Junior', vendedor: 'Dagoberto EasyCar',
  cargo: 'especialista em negócios', loja: 'EasyCar Veículos',
  cidade: 'Osasco', saudacao: 'Boa tarde', saudacaoMin: 'boa tarde',
}
const render = (t) => String(t).replace(/\{(\w+)\}/g, (m, k) => (VARS[k] !== undefined ? VARS[k] : m))

// --- 1. política comercial em TODA combinação -------------------------------
function varrer(blocos, rotulo) {
  const terceiro = blocos.oportunidade || blocos.apresentacao
  let combinacoes = 0
  let piores = []
  for (const a of blocos.abertura) {
    for (const p of blocos.ponte) {
      for (const t of terceiro) {
        for (const q of blocos.pergunta) {
          combinacoes++
          // spin com semente fixa não cobre os dois lados do {a|b}; então
          // testamos as duas pontas de cada alternância, que é onde mora o risco.
          const cru = [a, p, t, q].join('\n\n')
          const ladoA = cru.replace(/\{([^{}|]+)\|([^{}]+)\}/g, '$1')
          const ladoB = cru.replace(/\{([^{}|]+)\|([^{}]+)\}/g, '$2')
          for (const texto of [render(ladoA), render(ladoB)]) {
            const v = F.validarPolitica(texto)
            if (!v.ok && piores.length < 3) piores.push(v.bloqueios.map((b) => b.nome + ': "' + b.trecho + '"').join(' | '))
            ok(v.ok, `${rotulo}: violação da política → ${v.bloqueios.map((b) => b.nome).join(', ')}`)
          }
        }
      }
    }
  }
  if (piores.length) console.log('  exemplos:', piores.join(' /// '))
  return combinacoes
}
const combResgate = varrer(R.BLOCOS_RESGATE, 'resgate')
const combRetomada = varrer(R.BLOCOS_RETOMADA, 'retomada')
ok(combResgate >= 500, `poucas combinações no resgate (${combResgate}) — repetição fica visível`)
ok(combRetomada >= 60, `poucas combinações na retomada (${combRetomada})`)

// --- 2. nada depende de dado que não temos ----------------------------------
const PROIBIDOS = /\{(modelo|veiculo|feiraoNome|feiraoAte|beneficios|tempo|tempoSem|mesAno|anoMinimo|placa)\}/
const todosOsTextos = []
;[R.BLOCOS_RESGATE, R.BLOCOS_RETOMADA].forEach((b) => {
  Object.values(b).forEach((lista) => lista.forEach((t) => todosOsTextos.push(t)))
})
;[...R.TEMPLATES_RESGATE, ...R.TEMPLATES_RETOMADA, ...R.PLAYBOOK_RESGATE].forEach((t) => todosOsTextos.push(t.texto))
todosOsTextos.forEach((t) => ok(!PROIBIDOS.test(t), `texto do resgate depende de dado inexistente: "${String(t).slice(0, 60)}…"`))

// --- 3. identificação e saída ------------------------------------------------
R.TEMPLATES_RESGATE.forEach((t) => {
  ok(/\{loja\}/.test(t.texto), `${t.id}: não diz de qual loja é`)
  ok(/\{vendedor\}/.test(t.texto), `${t.id}: não diz quem está falando`)
  ok(/\{cidade\}/.test(t.texto), `${t.id}: não diz a cidade`)
  ok(/\{cargo\}/.test(t.texto), `${t.id}: não diz o que você faz (cargo)`)
  // A saída na mesma mensagem é o que converte "denunciar" em "responder que não quer".
  ok(/(não te chame mais|não quiser receber|não te procure|tire seu contato|paro por aqui|não te incomode)/i.test(t.texto),
    `${t.id}: sem porta de saída na própria mensagem`)
  ok(/\?/.test(t.texto), `${t.id}: não termina em pergunta`)
  ok(F.validarPolitica(render(t.texto)).ok, `${t.id}: viola a política`)
})
R.TEMPLATES_RETOMADA.forEach((t) => ok(F.validarPolitica(render(t.texto)).ok, `${t.id}: viola a política`))
R.PLAYBOOK_RESGATE.forEach((t) => ok(F.validarPolitica(render(t.texto)).ok, `playbook ${t.id}: viola a política`))

// --- 4. link em mensagem fria é bloqueado -----------------------------------
;['Dá uma olhada em https://easycar.com.br/estoque', 'manda no wa.me/5511999999999', 'veja em www.easycar.com.br/ofertas']
  .forEach((t) => ok(!F.validarPolitica(t).ok, `link deveria ser bloqueado: "${t}"`))
ok(F.validarPolitica('Posso te mostrar o que temos disponível?').ok, 'texto sem link foi bloqueado à toa')

// --- 5. o modo troca a família de texto -------------------------------------
const cfgFeirao = { modo: 'feirao', loja: 'EasyCar', vendedor: 'Dagoberto EasyCar', cargo: 'especialista em negócios', cidade: 'Osasco' }
const cfgResgate = { modo: 'resgate', loja: 'EasyCar', vendedor: 'Dagoberto EasyCar', cargo: 'especialista em negócios', cidade: 'Osasco' }
const frio = { id: 'c1', nome: 'José Junior', telefone: '5511999999999' }
const esfriou = { id: 'c2', nome: 'Maria Silva', telefone: '5511888888888', respondeuEm: Date.now() - 86400000 }

eq(F.familiaDe(cfgFeirao, frio).tipo, 'feirao', 'modo feirão usa a família do feirão')
eq(F.familiaDe(cfgResgate, frio).tipo, 'resgate', 'modo resgate usa a família fria')
eq(F.familiaDe(cfgResgate, esfriou).tipo, 'retomada', 'quem já respondeu recebe retomada, não mensagem fria')

const msgResgate = F.montarMensagem(frio, cfgResgate, 0)
ok(/EasyCar/.test(msgResgate) && /Dagoberto EasyCar/.test(msgResgate) && /especialista em negócios/.test(msgResgate),
  'mensagem de resgate não se identifica com nome + cargo + loja')

// no resgate quem fala é você, não o vendedor antigo do registro
const comVendedorAntigo = { id: 'c3', nome: 'Carlos', telefone: '5511777777777', vendedor: 'Darcio' }
ok(!/Darcio/.test(F.montarMensagem(comVendedorAntigo, cfgResgate, 1)), 'resgate usou o vendedor antigo do registro em vez de você')
ok(/Darcio/.test(F.montarMensagem(comVendedorAntigo, cfgFeirao, 1)), 'o feirão deveria continuar assinando com o vendedor do registro')
ok(!/\{[a-zA-Z]+\}/.test(msgResgate), `sobrou placeholder na mensagem: ${(msgResgate.match(/\{[a-zA-Z]+\}/) || [])[0]}`)
ok(F.validarPolitica(msgResgate).ok, 'mensagem montada no modo resgate viola a política')

const msgRetomada = F.montarMensagem(esfriou, cfgResgate, 0)
ok(/retomar|ficou pra depois|tempo passou|conversar sobre carro/i.test(msgRetomada), 'retomada não fala da conversa anterior')

// mensagem do mesmo contato é sempre a mesma (semente determinística)
eq(F.montarMensagem(frio, cfgResgate, 0), msgResgate, 'a mensagem do contato mudou entre duas montagens')

// --- 6. o ritmo do resgate é limite, não sugestão ---------------------------
const apertado = F.sanitizarConfig({ modo: 'resgate', maxPorDia: 60, maxToques: 2, alertaRejeicaoPct: 30, horaInicio: 8, horaFim: 21, sabadoFim: 18, domingo: true, minIntervaloSeg: 60, maxIntervaloSeg: 240 })
eq(apertado.maxPorDia, 25, 'resgate deveria limitar a 25/dia')
eq(apertado.maxToques, 1, 'resgate não pode ter 2º toque frio')
eq(apertado.alertaRejeicaoPct, 10, 'freio do resgate deveria ser 10%')
eq(apertado.horaInicio, 10, 'janela do resgate começa 10h')
eq(apertado.horaFim, 18, 'janela do resgate termina 18h')
eq(apertado.domingo, false, 'resgate não manda domingo')
ok(apertado.minIntervaloSeg >= 90, 'intervalo mínimo do resgate deveria ser 90s')

const feirao = F.sanitizarConfig({ modo: 'feirao', maxPorDia: 40, maxToques: 2, horaInicio: 9, horaFim: 19, domingo: false })
eq(feirao.maxPorDia, 40, 'o feirão não pode ser afetado pelo limite do resgate')
eq(feirao.maxToques, 2, 'o feirão continua com 2 toques')

console.log(fail ? `\n${fail} verificação(ões) falharam` : `\nModo resgate OK — ${combResgate} combinações frias e ${combRetomada} de retomada, todas dentro da política`)
process.exit(fail ? 1 : 0)
