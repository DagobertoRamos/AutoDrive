// =============================================================================
// test-google.js — módulo do Google Contatos com fetch e chrome.identity
// simulados. Não toca na internet nem na conta de ninguém.
// =============================================================================
const store = {}
let chamadas = []          // registro de tudo que foi para a "rede"
let respostas = []         // fila de respostas simuladas
let authRetorno = null     // o que o launchWebAuthFlow vai devolver

global.chrome = {
  runtime: { id: 'abcdefghijklmnopabcdefghijklmnop', lastError: null },
  identity: {
    getRedirectURL: () => 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/',
    launchWebAuthFlow: (opts, cb) => {
      chamadas.push({ tipo: 'auth', url: opts.url, interactive: opts.interactive })
      const r = typeof authRetorno === 'function' ? authRetorno(opts) : authRetorno
      if (r === null) { chrome.runtime.lastError = { message: 'sem retorno' }; cb(undefined); chrome.runtime.lastError = null }
      else cb(r)
    },
  },
  storage: {
    local: {
      get: (k, cb) => cb(typeof k === 'string' ? { [k]: store[k] } : k.reduce((a, x) => (a[x] = store[x], a), {})),
      set: (o, cb) => { Object.assign(store, o); cb && cb() },
    },
  },
}

global.fetch = async (url, opts = {}) => {
  chamadas.push({ tipo: 'fetch', url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
  const r = respostas.shift()
  if (!r) return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) }
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    text: async () => JSON.stringify(r.corpo || {}),
    json: async () => r.corpo || {},
  }
}

const G = require('../autoconf-extension/google-contatos.js')

let fail = 0
const eq = (a, b, m) => {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  if (!ok) { fail++; console.log('FALHOU:', m, '→', JSON.stringify(a), '≠', JSON.stringify(b)) }
}
const limpar = () => { chamadas = []; respostas = []; Object.keys(store).forEach((k) => delete store[k]) }

;(async () => {
  // ---- extração do token do fragmento ---------------------------------------
  {
    const t = G.extrairToken('https://x.chromiumapp.org/#access_token=AAA&expires_in=3600&scope=contacts')
    eq(t.access_token, 'AAA', 'lê o access_token do fragmento')
    eq(t.expira_em > Date.now() + 3500 * 1000, true, 'calcula a expiração com margem')
    eq(t.expira_em < Date.now() + 3600 * 1000, true, 'margem de 60s aplicada — renova antes de falhar')
    eq(G.extrairToken('https://x/#error=access_denied').erro, 'access_denied', 'propaga a recusa do usuário')
    eq(!!G.extrairToken('https://x/#foo=1').erro, true, 'fragmento sem token vira erro')
    eq(!!G.extrairToken('').erro, true, 'retorno vazio não quebra')
  }

  // ---- montagem da URL de autorização ---------------------------------------
  {
    const u = new URL(G.montarUrlAuth('CID.apps.googleusercontent.com', true))
    eq(u.searchParams.get('response_type'), 'token', 'fluxo implícito — sem client_secret')
    eq(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/contacts', 'pede só o escopo de contatos')
    eq(u.searchParams.get('prompt'), null, 'na versão interativa não força prompt=none')
    const s = new URL(G.montarUrlAuth('CID', false))
    eq(s.searchParams.get('prompt'), 'none', 'renovação silenciosa usa prompt=none')
    eq(u.searchParams.get('redirect_uri'), 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/',
      'redirect_uri é o do Chrome — é isso que vai no Google Cloud')
  }

  // ---- autorização ----------------------------------------------------------
  limpar()
  {
    eq((await G.autorizar({})).motivo, 'sem_client_id', 'sem client_id, avisa em vez de abrir janela')

    await G.saveCfg({ clientId: 'CID' })
    authRetorno = 'https://x.chromiumapp.org/#access_token=T1&expires_in=3600'
    const a = await G.autorizar({ interativa: true })
    eq([a.ok, a.token], [true, 'T1'], 'autoriza e devolve o token')

    // segunda chamada não deve abrir janela nenhuma
    chamadas = []
    const b = await G.autorizar({ interativa: true })
    eq([b.ok, b.token], [true, 'T1'], 'reusa o token guardado')
    eq(chamadas.filter((c) => c.tipo === 'auth').length, 0, 'token válido não reabre o Google')
  }

  // ---- renovação silenciosa e queda para a tela de consentimento ------------
  limpar()
  {
    await G.saveCfg({ clientId: 'CID' })
    let tentativas = []
    authRetorno = (o) => {
      tentativas.push(o.interactive)
      return o.interactive ? 'https://x/#access_token=T2&expires_in=3600' : null
    }
    const a = await G.autorizar({ interativa: true })
    eq(tentativas, [false, true], 'tenta em silêncio primeiro, só então incomoda você')
    eq(a.token, 'T2', 'consegue o token na segunda tentativa')

    // sem permissão para interagir, falha em silêncio
    await G.desconectar()
    await G.saveCfg({ clientId: 'CID' })
    tentativas = []
    const b = await G.autorizar({ interativa: false })
    eq([b.ok, tentativas], [false, [false]], 'modo silencioso não abre janela nenhuma')
  }

  // ---- gravação em lote -----------------------------------------------------
  limpar()
  {
    await G.saveCfg({ clientId: 'CID' })
    authRetorno = 'https://x/#access_token=TOK&expires_in=3600'
    await G.autorizar({ interativa: true })

    const contatos = [
      { id: 'a', nome: 'ANA COSTA', veiculo: 'ONIX', placa: 'ABC1D23', dataCompra: '10/07/2022' },
      { id: 'b', nome: 'BRUNO DIAS', veiculo: 'KWID', dataCompra: '01/03/2023' },
    ]
    const entradas = contatos.map((c, i) => ({
      id: c.id, e164: '551191111111' + i, nome: c.nome, contato: c,
    }))

    respostas = [
      { status: 200, corpo: { contactGroups: [] } },                                   // lista de rótulos
      { status: 200, corpo: { resourceName: 'contactGroups/g1', name: 'Feirão' } },     // cria o rótulo
      { status: 200, corpo: { createdPeople: [
        { person: { resourceName: 'people/p1' } },
        { person: { resourceName: 'people/p2' } },
      ] } },
    ]
    const r = await G.salvarContatos(entradas, { feiraoNome: 'Feirão', loja: 'EasyCar' }, (c) => c.nome + ' · Feirão')

    eq(r.ok, true, 'gravação sem erros')
    eq(r.criados.map((x) => x.resourceName), ['people/p1', 'people/p2'], 'devolve os resourceName para nunca duplicar')

    const post = chamadas.find((c) => c.tipo === 'fetch' && /batchCreateContacts/.test(c.url))
    eq(!!post, true, 'usa a chamada em lote, não uma por contato')
    const p1 = post.body.contacts[0].contactPerson
    eq(p1.names[0].unstructuredName, 'ANA COSTA · Feirão', 'usa o nome formatado da campanha')
    eq(p1.phoneNumbers[0].value, '+5511911111110', 'telefone em E.164 com +')
    eq(p1.memberships[0].contactGroupMembership.contactGroupResourceName, 'contactGroups/g1',
      'entra no rótulo da campanha — é por ele que você apaga o lote depois')
    eq(/Placa: ABC1D23/.test(p1.biographies[0].value), true, 'notas levam placa e veículo')
    eq(p1.organizations[0].name, 'EasyCar', 'organização preenchida')
  }

  // ---- reaproveita rótulo já existente --------------------------------------
  limpar()
  {
    await G.saveCfg({ clientId: 'CID' })
    authRetorno = 'https://x/#access_token=TOK&expires_in=3600'
    await G.autorizar({ interativa: true })
    respostas = [
      { status: 200, corpo: { contactGroups: [
        { resourceName: 'contactGroups/existente', name: 'Feirão', groupType: 'USER_CONTACT_GROUP' },
      ] } },
      { status: 200, corpo: { createdPeople: [{ person: { resourceName: 'people/x' } }] } },
    ]
    await G.salvarContatos([{ id: 'a', e164: '5511911111111', nome: 'A', contato: { nome: 'A' } }],
      { feiraoNome: 'Feirão' }, (c) => c.nome)
    eq(chamadas.some((c) => c.method === 'POST' && /contactGroups$/.test(c.url)), false,
      'não cria rótulo duplicado se já existir um com o mesmo nome')
    eq((await G.getCfg()).grupoResourceName, 'contactGroups/existente', 'guarda o rótulo reaproveitado')
  }

  // ---- erros da API viram mensagem em português -----------------------------
  limpar()
  {
    await G.saveCfg({ clientId: 'CID' })
    authRetorno = 'https://x/#access_token=TOK&expires_in=3600'
    await G.autorizar({ interativa: true })
    respostas = [
      { status: 200, corpo: { contactGroups: [] } },
      { status: 200, corpo: { resourceName: 'contactGroups/g1' } },
      { status: 403, corpo: { error: { message: 'People API has not been used' } } },
    ]
    const r = await G.salvarContatos([{ id: 'a', e164: '5511911111111', nome: 'A', contato: { nome: 'A' } }],
      { feiraoNome: 'Feirão' }, (c) => c.nome)
    eq(r.ok, false, 'erro da API não passa despercebido')
    eq(/People API desativada/.test(r.erros[0].motivo), true, 'traduz 403 para a causa provável')
  }

  limpar()
  {
    await G.saveCfg({ clientId: 'CID' })
    authRetorno = 'https://x/#access_token=TOK&expires_in=3600'
    await G.autorizar({ interativa: true })
    respostas = [
      { status: 200, corpo: { contactGroups: [] } },
      { status: 200, corpo: { resourceName: 'contactGroups/g1' } },
      { status: 401, corpo: { error: { message: 'Invalid Credentials' } } },
    ]
    const r = await G.salvarContatos([{ id: 'a', e164: '5511911111111', nome: 'A', contato: { nome: 'A' } }],
      { feiraoNome: 'Feirão' }, (c) => c.nome)
    eq(/reconecte/.test(r.erros[0].motivo), true, '401 orienta a reconectar')
    eq(store[G.K_TOKEN], null, 'token inválido é descartado, para forçar nova autorização')
  }

  // ---- fatiamento respeita o limite da API ----------------------------------
  {
    const muitos = Array.from({ length: 401 }, (_, i) => i)
    const fatias = G.fatiar(muitos, G.LOTE_MAX)
    eq(fatias.length, 3, '401 contatos viram 3 chamadas')
    eq(fatias.every((f) => f.length <= 200), true, 'nenhuma fatia passa do limite de 200 da People API')
    eq(fatias.reduce((n, f) => n + f.length, 0), 401, 'ninguém se perde no fatiamento')
    eq(G.fatiar([], 10).length, 0, 'lista vazia não gera chamada')
  }

  // ---- desconectar limpa tudo -----------------------------------------------
  limpar()
  {
    await G.saveCfg({ clientId: 'CID', grupoResourceName: 'contactGroups/g1' })
    authRetorno = 'https://x/#access_token=TOK&expires_in=3600'
    await G.autorizar({ interativa: true })
    respostas = [{ status: 200, corpo: {} }]
    await G.desconectar()
    eq(store[G.K_TOKEN], null, 'token apagado')
    eq((await G.getCfg()).grupoResourceName, '', 'rótulo esquecido')
    eq((await G.getCfg()).clientId, 'CID', 'o client_id fica — você não precisa cadastrar de novo')
    eq(chamadas.some((c) => /revoke/.test(c.url)), true, 'revoga o token no Google, não só localmente')
  }

  console.log(fail === 0
    ? '✅ Google Contatos: todos os testes passaram.'
    : `❌ ${fail} falha(s).`)
  process.exit(fail ? 1 : 0)
})()
