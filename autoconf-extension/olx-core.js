// Núcleo do Robô / Cockpit OLX — usado pelo painel (olx.html) e pelo
// service worker (olx-rodizio.js). Sem DOM: só dados e regras.
;(function (g) {
  // CEPs de rodízio (zona oeste da Grande SP, perto da loja de Osasco).
  // [cep, endereço — bairro, cidade]
  const CEPS = [
    ['06013-000', 'R. Antônio Agu — Centro, Osasco'],
    ['06020-015', 'Av. dos Autonomistas — Vila Yara, Osasco'],
    ['06010-060', 'Av. Maria Campos — Centro, Osasco'],
    ['06060-010', 'Av. Analice Sakatauskas — Bela Vista, Osasco'],
    ['06086-075', 'Av. Santo Antônio — Vila Osasco, Osasco'],
    ['06233-020', 'Av. Getúlio Vargas — Piratininga, Osasco'],
    ['06194-025', 'Av. Visc. de Nova Granada — Km 18, Osasco'],
    ['06122-160', 'Av. Gen. Pedro Pinho — Pestana, Osasco'],
    ['06065-155', 'Av. Visc. de Nova Granada — Jaguaribe, Osasco'],
    ['06311-000', 'Av. Rui Barbosa — Centro, Carapicuíba'],
    ['06310-160', 'Av. Dep. Emílio Carlos — Vila Caldas, Carapicuíba'],
    ['06330-010', 'Av. Marginal do Ribeirão — Pq. Jandaia, Carapicuíba'],
    ['06310-260', 'R. Consolação — Vila Gustavo Correia, Carapicuíba'],
    ['06341-150', 'R. Tiradentes — Pq. Santa Teresa, Carapicuíba'],
    ['06401-015', 'Av. Henriqueta Mendes Guerra — Centro, Barueri'],
    ['06401-125', 'Av. Arnaldo R. Bittencourt — Centro, Barueri'],
    ['06454-000', 'Alameda Rio Negro — Alphaville, Barueri'],
    ['06460-000', 'Av. Tamboré — Tamboré, Barueri'],
    ['06414-007', 'Av. Sebastião Davino dos Reis — Jd. Tupanci, Barueri'],
    ['06700-075', 'R. Senador Feijó — Centro, Cotia'],
    ['06709-150', 'Av. São Camilo — Granja Viana, Cotia'],
    ['06707-000', 'Rod. Raposo Tavares km 26–28 — Granja Viana, Cotia'],
    ['06717-100', 'Av. Prof. Manoel José Pedroso — Pq. Bahia, Cotia'],
    ['06653-005', 'Av. Rubens Caramez — Centro, Itapevi'],
    ['06653-020', 'Av. Cesário de Abreu — Centro, Itapevi'],
    ['06694-000', 'Av. Presidente Vargas — Nova Itapevi, Itapevi'],
    ['06541-038', 'Av. Yojiro Takaoka — Alphaville, Santana de Parnaíba'],
    ['06525-001', 'Estr. Tenente Marques — Fazendinha, Santana de Parnaíba'],
    ['06600-080', 'R. Conceição Sammartino — Centro, Jandira'],
    ['06618-000', 'Av. Antônio Bardella — Jd. São Luiz, Jandira'],
  ]
  const dig = (s) => String(s || '').replace(/\D/g, '')
  const fmtCep = (s) => { const d = dig(s); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(s || '') }

  // nomes = cache vindo da busca de CEP da OLX: { '06454000': { bairro, cidade } }
  function cepInfo(cep, nomes = {}) {
    const d = dig(cep)
    const nosso = CEPS.find(([c]) => dig(c) === d)
    if (nosso) {
      const [rua, resto = ''] = nosso[1].split(' — ')
      const i = resto.lastIndexOf(', ')
      return { cep: fmtCep(d), rua, bairro: i >= 0 ? resto.slice(0, i) : resto, cidade: i >= 0 ? resto.slice(i + 2) : '', nosso: true }
    }
    const n = nomes[d] || {}
    return { cep: fmtCep(d), rua: n.rua || '', bairro: n.bairro || '—', cidade: n.cidade || '—', nosso: false }
  }

  // Ciclo do plano da OLX (a renovação vem da própria OLX: account_plan).
  function ciclo(plano, agora = Date.now()) {
    let ini = plano?.ultimaRenovacao ? Date.parse(plano.ultimaRenovacao) : NaN
    let fim = plano?.proximaRenovacao ? Date.parse(plano.proximaRenovacao) : NaN
    if (!(ini <= agora && agora < fim)) {
      // sem dado da OLX: renovação todo dia 10 (confirmado no plano em 11/12/2026)
      const d = new Date(agora), dia = 10
      const a = new Date(d.getFullYear(), d.getMonth() - (d.getDate() < dia ? 1 : 0), dia)
      ini = a.getTime(); fim = new Date(a.getFullYear(), a.getMonth() + 1, dia).getTime()
    }
    return { inicio: ini, fim }
  }

  const atual = (hist) => (hist && hist.length ? hist[hist.length - 1] : null)
  // CEPs que o carro já usou neste ciclo (qualquer período que encoste no ciclo)
  function usadosNoCiclo(hist, inicioCiclo) {
    return new Set((hist || []).filter((h) => (h.ate || Infinity) >= inicioCiclo).map((h) => dig(h.cep)))
  }
  // hash simples p/ espalhar os carros pelos CEPs de forma estável
  const hash = (s) => {
    let h = 2166136261
    for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) }
    h ^= h >>> 16; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16
    return h >>> 0
  }

  // Escolhe o próximo CEP: nunca um já usado no ciclo; prefere o CEP com menos
  // carros agora, depois outra cidade (gira a região), depois espalha por hash.
  function escolherCep(placa, hist, inicioCiclo, ocupacao = {}) {
    const usados = usadosNoCiclo(hist, inicioCiclo)
    const cidadeAtual = cepInfo(atual(hist)?.cep).cidade
    const cand = CEPS.map(([c]) => dig(c)).filter((c) => !usados.has(c))
    if (!cand.length) return null
    cand.sort((a, b) => (ocupacao[a] || 0) - (ocupacao[b] || 0)
      || (cepInfo(a).cidade === cidadeAtual) - (cepInfo(b).cidade === cidadeAtual)
      || hash(placa + a) - hash(placa + b))
    return cand[0]
  }

  // CEP do carro num dia (meio-dia local) — para atribuir visitas/leads ao CEP.
  function cepNoDia(hist, diaIso) {
    if (!hist || !hist.length) return ''
    const t = Date.parse(`${diaIso}T12:00:00`)
    let r = hist[0]
    for (const h of hist) if (h.de <= t) r = h
    return dig(r.cep)
  }

  const diaIso = (d = new Date()) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
  const somaLeads = (m) => (m?.chat || 0) + (m?.tel || 0) + (m?.wa || 0) + (m?.mail || 0) + (m?.fin || 0)

  // "Volkswagen T-Cross Highline 1.4…" → "Volkswagen T-Cross"
  function modeloDe(titulo) {
    const p = String(titulo || '').replace(/\s+/g, ' ').trim().split(' ')
    return p.slice(0, 2).join(' ') || '—'
  }

  // Roda na página de destaques (adquirir.olx.com.br), depois de anunciar OU de
  // editar: escolhe a opção grátis e finaliza. Autocontida (vai por executeScript).
  async function finalizarSemDestaque() {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const txt = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim()
    for (let i = 0; i < 60; i++) {
      const alvo = [...document.querySelectorAll('label, [role=radio], div, li')].filter((e) => /(Anunciar|Continuar) sem destacar/i.test(txt(e)) && e.querySelector('input[type=radio]'))
        .sort((a, b) => txt(a).length - txt(b).length)[0]
      if (alvo) {
        const r = alvo.querySelector('input[type=radio]')
        if (!r.checked) { r.click(); await sleep(800) }
        // trava: a tela às vezes abre com um destaque PAGO marcado (ex.: Diamante).
        // Só segue se a única opção marcada for a grátis.
        const pagos = [...document.querySelectorAll('input[type=radio]')].filter((x) => x !== r && x.checked)
        if (!r.checked || pagos.length) { await sleep(1000); continue }
        const btn = [...document.querySelectorAll('button')].find((b) => /Finalizar (an[úu]ncio|edi[çc][ãa]o)/i.test(txt(b)) && !b.disabled)
        if (btn) {
          btn.click()
          for (let j = 0; j < 20; j++) {
            await sleep(1000)
            const corpo = document.body.innerText
            if (/sucesso|processando/i.test(corpo)) {
              const cota = corpo.match(/[^\n]*(último anúncio|limite)[^\n]*/i)?.[0] || ''
              return { ok: true, cota }
            }
          }
          return { ok: true, cota: '', incerto: true }
        }
      }
      await sleep(1000)
    }
    return { ok: false, erro: 'não achei "sem destacar" / "Finalizar" na tela de destaques' }
  }

  g.OLX = { CEPS, dig, fmtCep, cepInfo, ciclo, atual, usadosNoCiclo, escolherCep, cepNoDia, diaIso, somaLeads, modeloDe, finalizarSemDestaque }
})(typeof self !== 'undefined' ? self : window)
