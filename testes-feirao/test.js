global.window = undefined
const F = require('../autoconf-extension/feirao-core.js')

let fail = 0
const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) } }

// --- telefones -------------------------------------------------------------
const casos = [
  ['(11) 98765-4321', '5511987654321', true],
  ['11987654321',     '5511987654321', true],
  ['+55 11 98765 4321','5511987654321', true],
  ['5511987654321',   '5511987654321', true],
  ['011 98765-4321',  '5511987654321', true],
  ['11 8765-4321',    '5511987654321', true],   // celular antigo 8 díg. → ganha o 9
  ['(11) 3456-7890',  '5511934567890', false],  // fixo → recusado como WhatsApp
  ['(99) 98765-4321', '5599987654321', true],   // DDD 99 válido
  ['(20) 98765-4321', undefined,       false],  // DDD 20 não existe
  ['12345',           undefined,       false],
  ['',                undefined,       false],
]
casos.forEach(([raw, e164, ok]) => {
  const r = F.normalizarTelefone(raw)
  eq(r.ok, ok, `ok de "${raw}" (motivo: ${r.motivo || '-'})`)
  if (e164 && r.ok) eq(r.e164, e164, `e164 de "${raw}"`)
})
// fixo real de 10 dígitos não deve virar celular válido
eq(F.normalizarTelefone('(11) 3456-7890').ok, false, 'fixo 3456-7890 recusado')

// --- formatação ------------------------------------------------------------
eq(F.formatarTelefoneBR('5511987654321'), '(11) 98765-4321', 'formatação BR')

// --- nomes -----------------------------------------------------------------
eq(F.primeiroNome('MARIA DAS DORES SILVA'), 'Maria', 'primeiro nome caixa alta')
eq(F.primeiroNome('de souza pereira'), 'Souza', 'nome começando com partícula')
eq(F.primeiroNome('Jô Soares'), 'Soares', 'nome curto pula para o próximo')
eq(F.primeiroNome(''), '', 'nome vazio')

// --- modelo ----------------------------------------------------------------
eq(F.modeloCurto('FIAT ARGO DRIVE 1.3'), 'Argo', 'marca removida')
eq(F.modeloCurto('VOLKSWAGEN T-CROSS COMFORTLINE'), 'T-Cross', 'modelo com hífen')
eq(F.modeloCurto('HB20 1.0'), 'HB20', 'sem marca na string')

// caixa do modelo — "seu KA" soa gritado; "seu Hr-v" está errado
eq(F.modeloCurto('FORD KA SE 1.0'), 'Ka', 'modelo curto não vira caixa alta')
eq(F.modeloCurto('CROSSFOX'), 'Crossfox', 'modelo todo em caixa alta é normalizado')
eq(F.modeloCurto('HONDA HR-V EXL'), 'HR-V', 'sigla com hífen fica em caixa alta')
eq(F.modeloCurto('VOLVO Xc60 T5'), 'XC60', 'letra+número vira caixa alta')
eq(F.modeloCurto('HYUNDAI i30 2.0'), 'i30', 'modelo irregular preserva a grafia')
eq(F.modeloCurto('VOLKSWAGEN up! TSI'), 'up!', 'up! preserva a grafia')
eq(F.modeloCurto('PEUGEOT 208 GRIFFE'), '208', 'modelo numérico intacto')
eq(F.modeloCurto('VOLKSWAGEN SpaceCross'), 'SpaceCross', 'camelCase preservado')
eq(F.modeloCurto('FORD New Fiesta Hatch'), 'Fiesta', '"New" é qualificador, não o modelo')
eq(F.modeloCurto(''), 'seu carro', 'veículo vazio')

// --- tempo -----------------------------------------------------------------
const agora = new Date(2026, 7, 20)
eq(F.tempoDePosse('15/03/2023', agora), 'há 3 anos e 5 meses', 'tempo de posse')
eq(F.tempoDePosse('20/02/2026', agora), 'há 6 meses', 'tempo em meses')
eq(F.mesAno('15/03/2023'), 'março de 2023', 'mês/ano')

// --- spintax ---------------------------------------------------------------
const amostras = new Set()
for (let i = 0; i < 300; i++) amostras.add(F.spin('{Oi|Olá}, tudo {bem|certo}?'))
eq(amostras.size, 4, 'spintax gera as 4 combinações')
eq(/[{}|]/.test([...amostras][0]), false, 'spintax não deixa chaves')

// --- mensagem completa -----------------------------------------------------
const contato = { nome: 'JOSE CARLOS DE ALMEIDA', telefone: '5511987654321', veiculo: 'FIAT ARGO DRIVE 1.3', ano: '2021', dataCompra: '15/03/2023', vendedor: 'Beto' }
const cfg = { ...F.DEFAULT_CONFIG, loja: 'EasyCar Veículos', cidade: 'Osasco', vendedor: 'Beto' }
const vistos = new Set()
for (let v = 0; v < 6; v++) {
  const m = F.montarMensagem(contato, cfg, v)
  vistos.add(m)
  eq(/\{[a-zA-Z]+\}/.test(m), false, `variante ${v} sem campo pendente`)
  eq(m.includes('Jose'), true, `variante ${v} usa o primeiro nome`)
  eq(m.includes('EasyCar'), true, `variante ${v} identifica a loja`)
  eq(m.includes('Beto'), true, `variante ${v} identifica o vendedor`)
  eq(F.auditarMensagem(m).length, 0, `variante ${v} passa na auditoria`)
  eq(m.length < 700, true, `variante ${v} tem tamanho de conversa (${m.length})`)
}
eq(vistos.size, 6, '6 variantes distintas')
const fup = F.montarMensagem(contato, cfg, 'followup')
eq(/\{[a-zA-Z]+\}/.test(fup), false, 'follow-up sem campo pendente')
eq(F.auditarMensagem(fup).length, 0, 'follow-up passa na auditoria')

// --- auditoria pega o que deve ---------------------------------------------
eq(F.auditarMensagem('Olha só https://easycar.com.br/feirao').length > 0, true, 'auditoria pega link')
eq(F.auditarMensagem('PROMOÇÃO IMPERDÍVEL CLIQUE AQUI AGORA MESMO').length > 0, true, 'auditoria pega propaganda')
eq(F.auditarMensagem('Oi {modelo}, tudo bem?').some(p => p.includes('campo')), true, 'auditoria pega campo não preenchido')
eq(F.auditarMensagem('Oi João 🔥🚗💰🎉 vem!').some(p => p.includes('emoji')), true, 'auditoria pega excesso de emoji')

// --- janela de contato -----------------------------------------------------
const c2 = { ...F.DEFAULT_CONFIG }
eq(F.dentroDaJanela(c2, new Date(2026, 7, 20, 14)).ok, true, 'quinta 14h liberado')
eq(F.dentroDaJanela(c2, new Date(2026, 7, 20, 7)).ok, false, 'quinta 7h bloqueado')
eq(F.dentroDaJanela(c2, new Date(2026, 7, 20, 21)).ok, false, 'quinta 21h bloqueado')
eq(F.dentroDaJanela(c2, new Date(2026, 7, 22, 16)).ok, false, 'sábado 16h bloqueado')
eq(F.dentroDaJanela(c2, new Date(2026, 7, 22, 11)).ok, true, 'sábado 11h liberado')
eq(F.dentroDaJanela(c2, new Date(2026, 7, 23, 11)).ok, false, 'domingo bloqueado')

// --- intervalo aleatório ---------------------------------------------------
// O piso vem de LIMITES, não da configuração: foi mexer no intervalo na mão
// que fez a Meta restringir o número. A tela pode pedir menos; o motor não dá.
const gaps = Array.from({ length: 500 }, () => F.intervaloAleatorio(c2) / 1000)
eq(Math.min(...gaps) >= F.LIMITES.minIntervaloSeg.min, true, 'intervalo respeita o piso de segurança')
eq(Math.max(...gaps) <= c2.maxIntervaloSeg, true, 'intervalo respeita o teto')
eq(new Set(gaps).size > 50, true, 'intervalo é realmente variado')

// e nem uma configuração absurda derruba o piso
const apressado = F.sanitizarConfig({ ...F.DEFAULT_CONFIG, minIntervaloSeg: 3, maxIntervaloSeg: 5, maxPorDia: 500 })
eq(apressado.minIntervaloSeg >= 60, true, 'intervalo mínimo é preso em 60s, mesmo se pedirem 3s')
eq(apressado.maxIntervaloSeg >= apressado.minIntervaloSeg + 30, true, 'teto fica acima do piso')
eq(apressado.maxPorDia <= 60, true, 'teto diário é preso, mesmo se pedirem 500')
eq(apressado.__ajustes.length > 0, true, 'e a extensão registra o que teve de corrigir')
const rapidos = Array.from({ length: 200 }, () => F.intervaloAleatorio(apressado) / 1000)
eq(Math.min(...rapidos) >= 60, true, 'com configuração apressada, o motor ainda respeita 60s')

// --- link click-to-chat ----------------------------------------------------
const link = F.linkConversa('5511987654321', 'Oi, tudo bem?')
eq(link.startsWith('https://web.whatsapp.com/send?phone=5511987654321'), true, 'link click-to-chat')
eq(link.includes('Oi%2C%20tudo%20bem%3F'), true, 'texto codificado no link')


// --- playbook / SDR --------------------------------------------------------
eq(F.PLAYBOOK.length >= 14, true, 'playbook tem cobertura mínima')
const grupos = [...new Set(F.PLAYBOOK.map(p => p.grupo))]
eq(grupos.length >= 5, true, 'playbook cobre 5+ momentos da conversa')
F.PLAYBOOK.forEach((p) => {
  const t = F.montarResposta(contato, cfg, p.id)
  eq(t.length > 40, true, `playbook "${p.nome}" renderiza`)
  eq(/\{[a-z]\w*\}/.test(t), false, `playbook "${p.nome}" sem campo minúsculo pendente`)
  const probs = F.auditarMensagem(t).filter(x => !x.startsWith('Preencha'))
  eq(probs.length, 0, `playbook "${p.nome}" passa na auditoria: ${probs.join('; ')}`)
})
eq(F.montarResposta(contato, cfg, 'nao_existe'), '', 'id inexistente devolve vazio')
eq(/fipe/i.test(F.montarResposta(contato, cfg, 'c_whats')), false, 'resposta de WhatsApp não cita FIPE')
eq(F.montarResposta(contato, cfg, 'c_fone').toLowerCase().includes('horário'), true, 'resposta de ligação pede horário')
eq(F.auditarMensagem(F.montarResposta(contato, cfg, 'a_confirma')).some(p => p.includes('Preencha')), true, 'lacunas {DIA}/{HORA} são sinalizadas')

// toda abertura precisa terminar puxando resposta; alguma precisa oferecer o canal
let comCanal = 0
for (let v = 0; v < 6; v++) {
  const m = F.montarMensagem(contato, cfg, v).toLowerCase()
  eq(m.trim().endsWith('?'), true, `abertura ${v} fecha com pergunta`)
  if (/aqui|whatsapp/.test(m) && /lig|telefone/.test(m)) comCanal++
}
eq(comCanal >= 1, true, 'ao menos uma abertura oferece escolha de canal')


// --- higiene de importação -------------------------------------------------
eq(F.repararTexto('JOSÃ‰ ARNALDO DE SOUZA JUNIOR'), 'JOSÉ ARNALDO DE SOUZA JUNIOR', 'conserta acento quebrado')
eq(F.repararTexto('JOSÉ ARNALDO'), 'JOSÉ ARNALDO', 'texto correto passa intacto')
eq(F.repararTexto('MARIA DA CONCEIÇÃO'), 'MARIA DA CONCEIÇÃO', 'cedilha/til intactos')
eq(F.repararTexto(''), '', 'vazio não quebra')
eq(F.pareceTrocado('Kwid', 'JOSÉ ARNALDO DE SOUZA JUNIOR'), true, 'detecta colunas invertidas')
eq(F.pareceTrocado('JOSÉ ARNALDO DE SOUZA JUNIOR', 'Kwid'), false, 'cadastro correto não é flagrado')
eq(F.pareceTrocado('SPIN', 'GRD MAD COMERCIO MOBILIARIO LTDA'), true, 'detecta inversão com razão social')
eq(F.pareceTrocado('MADALENA', 'Ka Hatch'), false, 'nome de uma palavra não vira falso positivo')
eq(F.pareceTrocado('ANA', ''), false, 'sem veículo não flagra')


// ===========================================================================
// POLÍTICA COMERCIAL — testes obrigatórios
// ===========================================================================

// --- negativos: a extensão NÃO pode gerar nem aceitar isto -----------------
const PROIBIDAS = [
  ['pagamos FIPE', 'Pode trazer que pagamos a FIPE.'],
  ['pagamos valor cheio', 'Dá pra sair com o valor cheio na troca.'],
  ['vamos pagar X', 'Vamos pagar 45 mil no seu carro.'],
  ['seu carro vale X', 'Seu carro vale aproximadamente 45 mil.'],
  ['garantimos X', 'Já consigo te garantir o valor.'],
  ['melhor avaliação garantida', 'Aqui você terá a melhor avaliação do seu usado.'],
  ['menor taxa garantida', 'Estamos com a menor taxa do mercado para você.'],
  ['financiamento aprovado', 'Seu financiamento já está aprovado.'],
  ['parcela de X', 'A parcela fica em 890 por mês.'],
  ['entrada de X', 'Entrada de 10 mil e o resto financiado.'],
  ['troco de X', 'Ainda sobra um troco de R$ 3.000 pra você.'],
  ['acima da FIPE', 'Vamos pagar acima da FIPE.'],
  ['avaliado pela FIPE', 'Seu carro será avaliado pela FIPE.'],
  ['promessa implícita', 'Tenho certeza que vamos chegar em uma excelente avaliação.'],
  ['promessa implícita 2', 'Seu carro vai ser muito bem avaliado.'],
  ['promessa implícita 3', 'Vou conseguir a melhor condição para você.'],
  ['pagando acima do normal', 'Estamos pagando acima do normal no seminovo de entrada.'],
  ['taxa individual', 'Taxa melhor que a do mês normal.'],
  ['marketing agressivo', 'CORRE QUE É SÓ HOJE!! ÚLTIMA CHANCE!!'],
  ['negociação fechada', 'Fica por R$ 39.900 no seu.'],
]
PROIBIDAS.forEach(([rot, txt]) => {
  eq(F.validarPolitica(txt).ok, false, `política bloqueia: ${rot}`)
  eq(F.auditarMensagem(txt).some((p) => p.startsWith('PROMESSA COMERCIAL')), true, `auditoria sinaliza: ${rot}`)
})

// --- positivos: a extensão PRECISA conseguir gerar isto --------------------
const APROVADAS = [
  'Vale a pena trazer seu usado para avaliarmos.',
  'Estamos com condições especiais no feirão.',
  'Posso verificar as possibilidades para você.',
  'Estamos com condições interessantes de financiamento.',
  'Vale a pena simular.',
  'Temos benefícios especiais durante o feirão.',
  'Se estiver pensando em trocar, posso te ajudar a encontrar uma boa oportunidade.',
  'Dependendo do veículo e da avaliação, podemos encontrar uma condição interessante.',
  'Quero entender melhor seu carro para verificar as possibilidades.',
  'Qual horário é melhor pra você: de manhã ou à tarde?',
  'Vamos avaliar seu carro e verificar as possibilidades.',
  'Posso analisar seu usado junto com as condições do feirão.',
]
APROVADAS.forEach((txt) => eq(F.validarPolitica(txt).ok, true, `política libera: "${txt.slice(0, 44)}"`))

// --- todo texto que a extensão gera passa pela própria política -----------
for (let v = 0; v < 6; v++) {
  const m = F.montarMensagem(contato, cfg, v)
  eq(F.validarPolitica(m).ok, true, `abertura ${v} sem promessa comercial`)
  eq(/\?\s*$/.test(m.trim()) || /\?/.test(m), true, `abertura ${v} termina fazendo uma pergunta`)
  eq(m.length <= 700, true, `abertura ${v} curta o bastante para WhatsApp`)
}
eq(F.validarPolitica(F.montarMensagem(contato, cfg, 'followup')).ok, true, 'follow-up sem promessa comercial')
F.PLAYBOOK.forEach((p) => {
  eq(F.validarPolitica(F.montarResposta(contato, cfg, p.id)).ok, true, `playbook "${p.nome}" sem promessa comercial`)
})

// --- benefícios: só o que estiver configurado -----------------------------
// A mensagem agora é montada por blocos sorteados, então nem toda variante fala
// de benefício. O que precisa valer é a REGRA, em qualquer variante que fale.
{
  const amostra = (ben) => Array.from({ length: 300 }, (_, i) =>
    F.montarMensagem({ ...contato, id: 'ben' + i }, { ...cfg, beneficios: ben }, i % 6))

  const semBen = amostra('')
  eq(semBen.some((m) => /jantar|seguro/i.test(m)), false,
    'sem benefício configurado, nunca inventa jantar nem seguro')

  const comBen = amostra('jantar por nossa conta')
  const citaram = comBen.filter((m) => /jantar por nossa conta/.test(m))
  eq(citaram.length > 0, true, 'quando fala de benefício, usa o que está configurado')
  eq(comBen.some((m) => /\{beneficios\}/.test(m)), false, 'nunca sobra o campo cru na mensagem')
}

// --- estrutura da política -------------------------------------------------
eq(F.POLITICA.regras.every((r) => r.id && r.nome && r.teste && r.porque && r.alternativa), true, 'toda regra tem alternativa sugerida')
eq(F.POLITICA.regras.filter((r) => r.gravidade === 'bloqueia').length >= 10, true, 'cobertura mínima de bloqueios')
eq(F.validarPolitica('').ok, true, 'texto vazio não quebra a política')


// ===========================================================================
// AGENDA — vCard
// ===========================================================================
// ultimoToqueEm fixo: o nome na agenda carrega o mês da CAMPANHA (quando o
// cliente foi chamado), não o da compra — foi o que o Beto corrigiu à mão.
const cAg = { id: 'x1', nome: 'JOSÉ ARNALDO DE SOUZA JUNIOR', telefone: '5511960650122',
  veiculo: 'RENAULT KWID ZEN 1.0', placa: 'ABC1D23', dataCompra: '26/08/2023', vendedor: 'Beto',
  ultimoToqueEm: Date.parse('2026-08-20T11:00:00-03:00') }
const cfgAg = { ...cfg, feiraoNome: 'Feirão 10 Dias Easy', campanhaCurta: 'Feirão' }

eq(F.tituloNome('JOSÉ ARNALDO DE SOUZA JUNIOR'), 'José Arnaldo de Souza Junior', 'caixa alta vira nome próprio')
eq(F.tituloNome('MARIA DAS DORES DA SILVA'), 'Maria das Dores da Silva', 'preposições ficam minúsculas')
eq(F.nomeCurto('JOSÉ ARNALDO DE SOUZA JUNIOR'), 'José Junior', 'nome curto = primeiro + último')
eq(F.nomeCurto('ANA COSTA'), 'Ana Costa', 'nome de duas palavras fica inteiro')
eq(F.nomeContato(cAg, cfgAg), 'José Junior · Feirão 08/2026 · Kwid',
  'padrão de agenda monta certo, com o mês da campanha')
eq(F.nomeContato(cAg, { ...cfgAg, padraoContato: '{nomeCurto} · {campanha} {mesAno} · {modelo}' }),
  'José Junior · Feirão 08/2023 · Kwid', '{mesAno} segue disponível para a data da compra')
eq(F.nomeContato(cAg, { ...cfgAg, padraoContato: '{primeiroNome} {campanha} {mesAno} / {modelo}' }),
   'José Feirão 08/2023 / Kwid', 'padrão personalizado é respeitado')
eq(F.nomeContato({ nome: 'ANA COSTA' }, { ...cfgAg, padraoContato: '{nomeCurto} · {mesAno} · {modelo}' }),
   'Ana Costa', 'campos vazios não deixam separador solto')

const vc = F.vcardDe(cAg, cfgAg)
eq(vc.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n'), true, 'vCard 3.0 com CRLF')
eq(vc.includes('TEL;TYPE=CELL,VOICE:+5511960650122'), true, 'telefone em E.164')
eq(vc.includes('CATEGORIES:Feirão 10 Dias Easy'), true, 'etiqueta da campanha para apagar o lote depois')
eq(vc.includes('ORG:EasyCar Veículos'), true, 'organização preenchida')
eq(/NOTE:.*Placa/s.test(vc.replace(/\r\n /g, '')), true, 'nota traz placa e veículo')
eq(vc.trim().endsWith('END:VCARD'), true, 'cartão fechado')
eq(F.vcardDe({ nome: 'FIXO', telefone: '1141817756' }, cfgAg), '', 'telefone fixo não vira contato')
eq(F.vcardDe({ nome: 'SEM TEL', telefone: '' }, cfgAg), '', 'sem telefone não vira contato')

// dobra de linha: RFC 6350 conta OCTETOS, não caracteres — acento ocupa 2
const vcLongo = F.vcardDe({ nome: 'MARIA APARECIDA CONCEIÇÃO DOS SANTOS OLIVEIRA JUNQUEIRA',
  telefone: '5511999998888', veiculo: 'VOLKSWAGEN NIVUS HIGHLINE 200 TSI AUTOMÁTICO',
  dataCompra: '01/03/2023' }, { ...cfgAg, padraoContato: '{nome} · {campanhaLonga} {mesAno} · {veiculo}' })
const octetos = (s) => new TextEncoder().encode(s).length
const linhas = vcLongo.split('\r\n').filter(Boolean)
eq(linhas.every((l) => octetos(l) <= 75), true, 'nenhuma linha passa de 75 octetos')
eq(linhas.some((l) => l.startsWith(' ')), true, 'linha dobrada começa com espaço')
eq(vcLongo.replace(/\r\n /g, '').includes('VOLKSWAGEN NIVUS HIGHLINE 200 TSI AUTOMÁTICO'), true,
   'desdobrar devolve o conteúdo íntegro')

// escapes obrigatórios do vCard
const vcEsc = F.vcardDe({ nome: 'SILVA, JOAO; FILHO', telefone: '5511987654321', dataCompra: '01/01/2023' }, cfgAg)
eq(/FN:[^\r]*\\,/.test(vcEsc) || /FN:[^\r]*\\;/.test(vcEsc), true, 'vírgula e ponto-e-vírgula escapados')

// lote
const lote = F.montarVcf([cAg,
  { id: 'x2', nome: 'ANA PAULA COSTA', telefone: '5511987654321', veiculo: 'CHEVROLET ONIX LT', dataCompra: '10/07/2022' },
  { id: 'x3', nome: 'FIXO', telefone: '1141817756' }], cfgAg)
eq(lote.total, 2, 'lote conta só quem tem celular')
eq(lote.semTelefone, 1, 'lote reporta os descartados')
eq((lote.conteudo.match(/BEGIN:VCARD/g) || []).length, 2, 'um BEGIN por contato')
eq((lote.conteudo.match(/END:VCARD/g) || []).length, 2, 'um END por contato')
eq(/\.vcf$/.test(F.nomeArquivoVcf(cfgAg, 'novos')), true, 'arquivo com extensão .vcf')
eq(/[A-ZÀ-Þ\s]/.test(F.nomeArquivoVcf(cfgAg)) === false, true, 'nome do arquivo sem acento nem espaço')
eq(F.montarVcf([], cfgAg).total, 0, 'lista vazia não quebra')

console.log(fail === 0 ? `\n✅ Todos os testes passaram.` : `\n❌ ${fail} falha(s).`)
console.log('\n--- Amostra real das 6 aberturas ---\n')
for (let v = 0; v < 6; v++) console.log(`【${v + 1}】 ${F.montarMensagem(contato, cfg, v)}\n`)
console.log(`【follow-up】 ${fup}\n`)
process.exit(fail ? 1 : 0)
