// Núcleo do Robô / Cockpit OLX — usado pelo painel (olx.html) e pelo
// service worker (olx-rodizio.js). Sem DOM: só dados e regras.
;(function (g) {
  // CEPs de rodízio (zona oeste da Grande SP, perto da loja de Osasco).
  // [cep, endereço — bairro, cidade]
  // CEPs de rodízio — base completa em olx-ceps.js (OLX_CEPS_BASE, 500+ CEPs
  // num raio de 50 km da loja, cada um com tipo de público). Os 30 primeiros
  // são os originais da zona oeste. Formato compatível com o painel: [cep, nome].
  const CEPS_ORIGINAIS = [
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
  const BASE = (g.OLX_CEPS_BASE || []).map(([cep, rua, bairro, cidade, cat, km, lat, lon]) => ({ cep, rua, bairro, cidade, cat, km, lat, lon }))
  const POR_CEP = {}
  for (const b of BASE) POR_CEP[b.cep] = b
  const CEPS = BASE.length ? BASE.map((b) => [`${b.cep.slice(0, 5)}-${b.cep.slice(5)}`, `${b.rua} — ${b.bairro}, ${b.cidade}`]) : CEPS_ORIGINAIS
  const dig = (s) => String(s || '').replace(/\D/g, '')
  const fmtCep = (s) => { const d = dig(s); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(s || '') }

  // nomes = cache vindo da busca de CEP da OLX: { '06454000': { bairro, cidade } }
  function cepInfo(cep, nomes = {}) {
    const d = dig(cep)
    const b = POR_CEP[d]
    if (b) return { cep: fmtCep(d), rua: b.rua, bairro: b.bairro, cidade: b.cidade, cat: b.cat, km: b.km, nosso: true }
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

  // Região usada para espalhar os carros: cidade, e na capital a zona pelo CEP.
  const ZONAS_SP = { '01': 'SP Centro', '02': 'SP Norte', '03': 'SP Leste', '04': 'SP Sul', '05': 'SP Oeste', '08': 'SP Leste' }
  function regiaoDe(cep) {
    const i = cepInfo(cep), d = dig(cep)
    return /^s[ãa]o paulo$/i.test(i.cidade || '') ? (ZONAS_SP[d.slice(0, 2)] || 'SP') : (i.cidade || '—')
  }

  // Escolhe o próximo CEP. Regras fixas: nunca um CEP já usado pelo carro no
  // ciclo e nunca um CEP com outro carro agora. Depois pesa: desempenho já
  // medido da região, proximidade da loja, não repetir a região de agora e
  // não juntar dois carros do mesmo modelo na mesma região.
  //  opc = { cat, raio, perfRegiao: {regiao: taxa}, modelo, modelosNaRegiao: {regiao: Set}, carrosNaRegiao: {regiao: n} }
  function escolherCep(placa, hist, inicioCiclo, ocupacao = {}, opc = {}) {
    const usados = usadosNoCiclo(hist, inicioCiclo)
    const regAtual = atual(hist) ? regiaoDe(atual(hist).cep) : ''
    const base = BASE.length ? BASE : CEPS.map(([c]) => ({ cep: dig(c), cidade: cepInfo(c).cidade, cat: 'RES', km: 0 }))
    const cand = base.filter((b) => !usados.has(b.cep) && (!opc.cat || b.cat === opc.cat) && (!opc.raio || !b.km || b.km <= opc.raio))
    if (!cand.length) return null
    const perf = opc.perfRegiao || {}, vals = Object.values(perf).filter((x) => x > 0)
    const maxP = vals.length ? Math.max(...vals) : 1, medP = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
    const nota = (b) => {
      const rg = regiaoDe(b.cep)
      const p = vals.length ? (perf[rg] ?? medP) / maxP : 0.5
      const perto = 1 - Math.min(1, (b.km || 25) / 50)
      return -10 * (ocupacao[b.cep] || 0)
        + 0.40 * p + 0.35 * perto + 0.25 * (hash(placa + b.cep) / 4294967296)
        - 0.40 * (opc.modelo && opc.modelosNaRegiao?.[rg]?.has(opc.modelo) ? 1 : 0)
        - 0.06 * (opc.carrosNaRegiao?.[rg] || 0)
        - 0.15 * (rg === regAtual ? 1 : 0)
    }
    cand.sort((a, b) => nota(b) - nota(a))
    return cand[0].cep
  }

  // ======================================================================
  // Estratégia "seguir o público": o dia é dividido em faixas e cada faixa
  // diz em que tipo de lugar a frota deve estar (mix em % dos anúncios).
  //   RES = onde as pessoas moram · COM = polos de trabalho · TRA = trajeto
  // ======================================================================
  const CATS = {
    RES: { nome: 'Residencial', cor: '#7c3aed', desc: 'bairros onde as pessoas moram' },
    COM: { nome: 'Empresas', cor: '#0284c7', desc: 'polos de trabalho e comércio' },
    TRA: { nome: 'Trajeto', cor: '#d97706', desc: 'corredores, estações e terminais da volta' },
  }
  const AGENDA_PADRAO = {
    util: [
      { de: '05:00', nome: 'Saindo de casa', mix: { RES: 100 } },
      { de: '08:00', nome: 'No trabalho', mix: { COM: 70, RES: 30 } },
      { de: '17:00', nome: 'Voltando para casa', mix: { TRA: 60, RES: 40 } },
      { de: '19:00', nome: 'Em casa', mix: { RES: 100 } },
    ],
    sab: [
      { de: '05:00', nome: 'Sábado em casa', mix: { RES: 100 } },
      { de: '10:00', nome: 'Sábado na rua', mix: { RES: 70, TRA: 30 } },
      { de: '18:00', nome: 'Em casa', mix: { RES: 100 } },
    ],
    dom: [{ de: '05:00', nome: 'Domingo em casa', mix: { RES: 100 } }],
  }
  // Peso de audiência por hora (classificados: pico à noite). Só é usado para
  // repartir as visitas de um DIA entre os CEPs por onde o carro passou,
  // quando ainda não há a leitura hora a hora.
  const CURVA = [1.6, 0.9, 0.5, 0.3, 0.3, 0.5, 1.4, 2.8, 3.8, 4.4, 4.7, 4.9, 5.0, 4.9, 4.7, 4.6, 4.7, 5.0, 5.6, 6.6, 7.4, 7.4, 6.0, 3.6]
  const minDe = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0) }
  const tipoDia = (d) => { const w = new Date(d).getDay(); return w === 0 ? 'dom' : w === 6 ? 'sab' : 'util' }
  const NOME_TIPO = { util: 'dia útil', sab: 'sábado', dom: 'domingo' }
  function normMix(mix) {
    const m = { RES: 0, COM: 0, TRA: 0 }
    for (const k of Object.keys(m)) m[k] = Math.max(0, Number(mix?.[k]) || 0)
    const t = m.RES + m.COM + m.TRA
    if (!t) return { RES: 100, COM: 0, TRA: 0 }
    for (const k of Object.keys(m)) m[k] = (100 * m[k]) / t
    return m
  }
  // Faixa em vigor no instante t (antes da 1ª faixa do dia vale a última de ontem)
  function faixaEm(t, agenda = AGENDA_PADRAO) {
    const d = new Date(t), min = d.getHours() * 60 + d.getMinutes()
    let f = [...(agenda[tipoDia(d)] || [])].reverse().find((x) => minDe(x.de) <= min), dia = d
    if (!f) {
      dia = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)
      const l = agenda[tipoDia(dia)] || []
      f = l[l.length - 1]
    }
    if (!f) return { nome: '—', mix: normMix({ RES: 100 }), inicio: t, tipo: tipoDia(d), de: '00:00' }
    const inicio = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), 0, minDe(f.de)).getTime()
    return { ...f, mix: normMix(f.mix), inicio, tipo: tipoDia(dia) }
  }
  const mesmoMix = (a, b) => ['RES', 'COM', 'TRA'].every((k) => Math.abs((a?.[k] || 0) - (b?.[k] || 0)) < 0.5)
  // Próxima faixa que MUDA o mix (ignora divisões só de nome)
  function proximaFaixa(t, agenda = AGENDA_PADRAO) {
    const at = faixaEm(t, agenda)
    for (let m = 5; m <= 8 * 1440; m += 5) {
      const f = faixaEm(t + m * 60e3, agenda)
      if (f.inicio !== at.inicio && !mesmoMix(f.mix, at.mix)) return f
    }
    return null
  }
  // Quantos carros em cada tipo (maior resto)
  function cotas(mix, n) {
    const m = normMix(mix), q = {}, resto = []
    let soma = 0
    for (const k of ['RES', 'COM', 'TRA']) { const x = (m[k] * n) / 100; q[k] = Math.floor(x); soma += q[k]; resto.push([x - q[k], k]) }
    resto.sort((a, b) => b[0] - a[0])
    for (let i = 0; soma < n; i++, soma++) q[resto[i % 3][1]]++
    return q
  }
  // Decide o tipo de lugar de cada carro nesta faixa, mexendo no mínimo de
  // carros: quem já está no tipo certo fica; as vagas que sobram vão para os
  // carros com mais aptidão medida para aquele tipo (empate: sorteio do dia).
  //   carros = [{ k, cat, modelo, placa }]  apt(modelo, cat) → 1 = média
  function planejar(carros, mix, apt = () => 1, semente = '') {
    const q = cotas(mix, carros.length), dest = {}, livres = new Set(carros.map((c) => c.k))
    const sorteio = (c) => hash(semente + (c.placa || c.k))
    for (const cat of ['COM', 'TRA', 'RES']) {
      const ja = carros.filter((c) => livres.has(c.k) && c.cat === cat).sort((a, b) => apt(b.modelo, cat) - apt(a.modelo, cat) || sorteio(a) - sorteio(b))
      for (const c of ja.slice(0, q[cat])) { dest[c.k] = cat; livres.delete(c.k); q[cat]-- }
    }
    const ganho = (c, cat) => apt(c.modelo, cat) - apt(c.modelo, c.cat || 'RES')
    for (const cat of ['COM', 'TRA', 'RES']) {
      while (q[cat] > 0 && livres.size) {
        const c = carros.filter((x) => livres.has(x.k)).sort((a, b) => ganho(b, cat) - ganho(a, cat) || sorteio(a) - sorteio(b))[0]
        dest[c.k] = cat; livres.delete(c.k); q[cat]--
      }
    }
    return dest
  }

  // Repartição de um dia do carro entre os CEPs por onde passou (pesos somam 1)
  function fatiasDoDia(hist, d) {
    const r = {}
    if (!hist || !hist.length) return r
    const base = Date.parse(`${d}T00:00:00`), ult = hist[hist.length - 1]
    let tot = 0
    for (let h = 0; h < 24; h++) {
      const t = base + (h * 60 + 30) * 60e3
      let x = null
      for (const e of hist) if (e.de <= t) x = e
      if (!x || (x === ult && x.ate && x.ate < t)) continue
      const c = dig(x.cep)
      r[c] = (r[c] || 0) + CURVA[h]; tot += CURVA[h]
    }
    if (!tot) return { [dig((hist.find((e) => e.de >= base) || hist[0]).cep)]: 1 }
    for (const c of Object.keys(r)) r[c] /= tot
    return r
  }
  // CEP em que o carro esteve (no ar) num instante
  function cepEm(hist, t) {
    let x = null
    for (const e of hist || []) if (e.de <= t) x = e
    return x && !(x.ate && x.ate < t && x === hist[hist.length - 1]) ? dig(x.cep) : ''
  }

  // Aprendizado: visitas e leads por tipo de lugar, por modelo e por região.
  //  • horas = leitura hora a hora (olxHoras: {listId: {'AAAA-MM-DDTHH': {v,l}}})
  //    — é o dado bom: cada hora vai para o CEP em que o carro estava.
  //  • dia   = leitura diária (olxDiaV2), repartida pela CURVA (aproximação)
  //    — usada só nos dias sem leitura hora a hora.
  function aprender({ dia = {}, horas = {}, reg = {}, dias = 21, agora = Date.now() } = {}) {
    const hoje = diaIso(new Date(agora)), lim = diaIso(new Date(agora - dias * 86400e3))
    const porCat = {}, porModeloCat = {}, porRegiao = {}, porFaixaCat = {}, porHora = {}
    const soma = (o, v, l, p) => { o.exp += p; o.v += v; o.l += l }
    const novo = () => ({ exp: 0, v: 0, l: 0 })
    const diasComHora = {}
    const lanca = (k, cep, v, l, p, t) => {
      const r = reg[k]
      const i = cepInfo(cep), cat = i.cat || 'RES', rg = regiaoDe(cep), mod = modeloDe(r?.titulo)
      soma(porCat[cat] ||= novo(), v, l, p)
      soma((porModeloCat[mod] ||= {})[cat] ||= novo(), v, l, p)
      soma(porRegiao[rg] ||= novo(), v, l, p)
      if (t != null) {
        const f = faixaEm(t), fk = `${f.tipo} ${f.de}`
        soma((porFaixaCat[fk] ||= { nome: f.nome, tipo: f.tipo, de: f.de, cats: {} }).cats[cat] ||= novo(), v, l, p)
        const h = new Date(t).getHours()
        soma(porHora[h] ||= novo(), v, l, p)
      }
    }
    for (const [k, hs] of Object.entries(horas)) {
      const r = reg[k]
      if (!r?.hist?.length) continue
      for (const [hk, m] of Object.entries(hs)) {
        const d = hk.slice(0, 10)
        if (d < lim) continue
        const t = Date.parse(`${hk}:30:00`)
        const cep = cepEm(r.hist, t)
        if (!cep) continue
        ;(diasComHora[k] ||= new Set()).add(d)
        lanca(k, cep, m.v || 0, m.l || 0, 1 / 24, t)
      }
    }
    for (const d of Object.keys(dia).sort()) {
      if (d < lim || d >= hoje) continue
      for (const [k, m] of Object.entries(dia[d] || {})) {
        const r = reg[k]
        if (!r?.hist?.length || diasComHora[k]?.has(d)) continue
        const v = m.v || 0, l = somaLeads(m)
        for (const [cep, p] of Object.entries(fatiasDoDia(r.hist, d))) lanca(k, cep, v * p, l * p, p, null)
      }
    }
    // taxa = (visitas + 20 × leads) por carro-dia de exposição
    const taxa = (x, min = 0.5) => (x && x.exp >= min ? (x.v + 20 * x.l) / x.exp : null)
    const perfRegiao = {}
    for (const [rg, x] of Object.entries(porRegiao)) { const t = taxa(x, 1); if (t != null) perfRegiao[rg] = t }
    function apt(modelo, cat) {
      const m = porModeloCat[modelo]
      if (!m) return 1
      const ts = Object.values(m).map((x) => taxa(x)).filter((x) => x != null)
      const t = taxa(m[cat])
      if (t == null || ts.length < 2) return 1
      const med = ts.reduce((a, b) => a + b, 0) / ts.length
      return med ? t / med : 1
    }
    return { porCat, porModeloCat, porRegiao, porFaixaCat, porHora, perfRegiao, apt, taxa }
  }
  // Mix da faixa ajustado pelo que já foi medido NAQUELA faixa (precisa de
  // pelo menos 2 carro-dias de exposição em cada tipo): o tipo que rende mais
  // ganha peso, limitado entre metade e o dobro do plano, nunca abaixo de 10%.
  function mixAdaptado(faixa, ap) {
    const base = normMix(faixa.mix)
    const fx = ap?.porFaixaCat?.[`${faixa.tipo} ${faixa.de}`]
    if (!fx) return { mix: base, ajustado: false }
    const tipos = Object.keys(base).filter((k) => base[k] > 0)
    const ts = {}
    for (const k of tipos) { const t = ap.taxa(fx.cats[k], 2); if (t == null) return { mix: base, ajustado: false }; ts[k] = t }
    if (tipos.length < 2) return { mix: base, ajustado: false }
    const med = tipos.reduce((a, k) => a + ts[k], 0) / tipos.length
    const m = {}
    for (const k of tipos) m[k] = Math.max(10, base[k] * Math.min(2, Math.max(0.5, med ? ts[k] / med : 1)))
    return { mix: normMix(m), ajustado: true, taxas: ts }
  }

  // CEP principal do carro num dia (o de maior peso de audiência) — leads só têm a data
  function cepNoDia(hist, d) {
    const f = Object.entries(fatiasDoDia(hist, d)).sort((a, b) => b[1] - a[1])[0]
    return f ? f[0] : ''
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

  g.OLX = { CEPS, BASE, CATS, AGENDA_PADRAO, CURVA, NOME_TIPO, regiaoDe, faixaEm, proximaFaixa, normMix, cotas, planejar, fatiasDoDia, cepEm, aprender, mixAdaptado, tipoDia, dig, fmtCep, cepInfo, ciclo, atual, usadosNoCiclo, escolherCep, cepNoDia, diaIso, somaLeads, modeloDe, finalizarSemDestaque }
})(typeof self !== 'undefined' ? self : window)
