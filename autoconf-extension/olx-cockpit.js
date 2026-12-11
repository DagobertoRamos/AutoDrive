// Cockpit OLX — telas de acompanhamento (lê o que o service worker sincroniza).
;(() => {
  const el = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const nf = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
  const rs = (n) => `R$ ${nf(n)}`
  const pct = (a, b) => (b ? (100 * a) / b : 0)
  const dataBR = (t) => (t ? new Date(t).toLocaleDateString('pt-BR') : '—')
  const dataHoraBR = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
  function rel(t) {
    if (!t) return '—'
    const s = (t - Date.now()) / 1000, a = Math.abs(s)
    const v = a < 3600 ? `${Math.max(1, Math.round(a / 60))} min` : a < 172800 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86400)} dias`
    return s >= 0 ? `em ${v}` : `há ${v}`
  }
  const pl = (n, um, varios) => `${nf(n, Number.isInteger(n) ? 0 : 1)} ${Math.round(n) === 1 ? um : varios}`
  const TEMP = { HOT: ['Quente', 'r'], WARM: ['Morno', 'a'], COLD: ['Frio', 'b'] }
  const ORIGEM = { chat: 'Chat', autosFinancing: 'Simulação de financiamento', phone: 'Telefone', whatsapp: 'WhatsApp', email: 'E-mail' }
  const TITULOS = {
    visao: ['Visão geral', 'Desempenho dos anúncios da OLX'],
    anuncios: ['Anúncios', 'Cada anúncio: CEP atual, próxima troca, visitas e leads'],
    modelos: ['Modelos', 'Quais carros o público aceita melhor, e onde'],
    regioes: ['Regiões e CEPs', 'Onde os anúncios geram mais e menos leads'],
    leads: ['Leads', 'Contatos recebidos pela OLX'],
    rodizio: ['Rodízio de CEP', 'Troca automática do CEP dos anúncios'],
    publicar: ['Publicar carros', 'Robô que anuncia os carros da pasta'],
  }

  let D = {} // dados do storage
  let periodo = '30', secao = 'visao', busca = ''
  const ordem = { anuncios: ['leads', -1], modelos: ['leads', -1], ceps: ['lcd', -1] }

  // ---------- dados ----------
  const CHAVES = ['olxPlano', 'olxHoras', 'olxAds', 'olxDiaV2', 'olxLeads', 'olxSync', 'olxRodizio', 'olxRodizioCfg', 'olxRodizioLog', 'olxCepNomes', 'olxRodizioAgora', 'olxCarros']
  async function carregar() {
    const s = await chrome.storage.local.get(CHAVES)
    D = {
      ads: s.olxAds || {}, dia: s.olxDiaV2 || {}, leads: s.olxLeads || {}, sync: s.olxSync || {}, reg: s.olxRodizio || {},
      cfg: { ativo: true, modo: 'publico', horas: 48, porRodada: 6, antecipaMin: 40, maxDia: 80, raio: 50, aprender: true, agenda: null, ...(s.olxRodizioCfg || {}) },
      plano: s.olxPlano || null, horas: s.olxHoras || {}, log: s.olxRodizioLog || [], nomes: s.olxCepNomes || {},
      agora: s.olxRodizioAgora || null, carros: s.olxCarros || {},
    }
  }

  function dias() {
    const hoje = new Date(); hoje.setHours(12, 0, 0, 0)
    let n = Number(periodo)
    if (periodo === 'ciclo') n = Math.max(1, Math.ceil((Date.now() - OLX.ciclo(D.sync.plano).inicio) / 86400e3))
    const out = []
    for (let i = n - 1; i >= 0; i--) out.push(OLX.diaIso(new Date(hoje.getTime() - i * 86400e3)))
    return out
  }
  const diasAnteriores = (lista) => lista.map((d) => OLX.diaIso(new Date(Date.parse(`${d}T12:00:00`) - lista.length * 86400e3)))

  const chaveAd = (a) => a.listId
  // lead só traz a placa: acha o anúncio dessa placa que estava no ar no dia
  const regDaPlaca = (placa, dia) => { const xs = Object.values(D.reg).filter((r) => r.placa === placa); return xs.find((r) => dia && noAr(r, dia)) || xs.find((r) => !r.inativo) || xs[0] }
  const cidadeDe = (cep) => OLX.cepInfo(cep, D.nomes).cidade || '—'
  // carro estava no ar nesse dia? (pelo histórico do rodízio)
  function noAr(r, d) {
    if (!r?.hist?.length) return false
    const ini = Date.parse(`${d}T00:00:00`), fim = Date.parse(`${d}T23:59:59`)
    const primeiro = r.hist[0].de, ultimo = OLX.atual(r.hist)
    return primeiro <= fim && (!r.inativo || (ultimo.ate || Date.now()) >= ini)
  }

  // agrega tudo do período
  function agregar(ds) {
    const porAd = {}, porModelo = {}, porCep = {}, porCidade = {}, mapa = {}, porDia = {}
    const titulos = {}
    for (const a of Object.values(D.ads)) titulos[chaveAd(a)] = a.titulo
    for (const d of ds) {
      const md = D.dia[d] || {}
      porDia[d] = { v: 0, l: 0 }
      const chaves = new Set([...Object.keys(md), ...Object.keys(D.reg).filter((k) => noAr(D.reg[k], d))])
      for (const k of chaves) {
        const m = md[k] || {}
        const v = m.v || 0, l = OLX.somaLeads(m)
        porDia[d].v += v; porDia[d].l += l
        const titulo = titulos[k] || m.titulo || D.reg[k]?.titulo || k
        const ad = (porAd[k] ||= { k, v: 0, l: 0, chat: 0, fin: 0, outros: 0, serie: {} })
        ad.v += v; ad.l += l; ad.chat += m.chat || 0; ad.fin += m.fin || 0; ad.outros += (m.tel || 0) + (m.wa || 0) + (m.mail || 0); ad.serie[d] = v
        const modelo = OLX.modeloDe(titulo)
        const mo = (porModelo[modelo] ||= { modelo, ads: new Set(), v: 0, l: 0, exp: 0, cid: {} })
        mo.ads.add(k); mo.v += v; mo.l += l
        const r = D.reg[k]
        if (r && noAr(r, d)) {
          // o dia do carro é repartido entre os CEPs por onde ele passou
          // (pelo peso de audiência de cada hora em que esteve em cada um)
          mo.exp++
          for (const [cep, p] of Object.entries(OLX.fatiasDoDia(r.hist, d))) {
            const cid = cidadeDe(cep)
            const c = (porCep[cep] ||= { cep, exp: 0, v: 0, l: 0, carros: new Set() }); c.exp += p; c.v += v * p; c.l += l * p; c.carros.add(k)
            const ci = (porCidade[cid] ||= { cidade: cid, exp: 0, v: 0, l: 0, ceps: new Set() }); ci.exp += p; ci.v += v * p; ci.l += l * p; ci.ceps.add(cep)
            const mc = (mo.cid[cid] ||= { exp: 0, v: 0, l: 0 }); mc.exp += p; mc.v += v * p; mc.l += l * p
            ;(mapa[cid] ||= true)
          }
        }
      }
    }
    return { porAd, porModelo, porCep, porCidade, porDia, cidades: Object.keys(mapa).sort() }
  }

  // ---------- desenho: comum ----------
  function topo() {
    const [t, s] = TITULOS[secao]
    el('titulo').textContent = t; el('subtitulo').textContent = s
    const p = D.sync.plano, cic = OLX.ciclo(p)
    const chips = []
    if (p) {
      const usados = (p.total || 0) - (p.disponivel || 0)
      chips.push(`<span class="chip ${p.disponivel <= 2 ? 'alerta' : ''}">Cota <b>${usados}/${p.total}</b> · ${p.disponivel} livre${p.disponivel === 1 ? '' : 's'}</span>`)
      chips.push(`<span class="chip">Renova <b>${dataBR(cic.fim)}</b> (${rel(cic.fim)})</span>`)
      if (p.ouroTotal != null) chips.push(`<span class="chip">Destaque Ouro <b>${p.ouroResta}/${p.ouroTotal}</b></span>`)
    }
    el('planoChips').innerHTML = chips.join('')
    const s2 = D.sync
    el('syncInfo').innerHTML = s2.em
      ? `<span class="pt ${s2.erro ? 'ruim' : ''}"></span>Dados da OLX <b>${rel(s2.em)}</b>${s2.erro ? `<br><span style="color:#fca5a5">${esc(s2.erro)}</span>` : ''}<br>Atualiza sozinho a cada 20 min`
      : 'Ainda sem dados da OLX. Clique em <b>Atualizar dados</b>.'
    const fx = el('faixaErro')
    fx.hidden = !s2.erro; fx.textContent = s2.erro ? `Não consegui ler a OLX: ${s2.erro}` : ''
    el('navAds').textContent = Object.keys(D.ads).length || ''
    const novos = Object.values(D.leads).filter((l) => !l.visto).length
    el('navLeads').textContent = novos ? `${novos} novo${novos > 1 ? 's' : ''}` : ''
  }

  function ranking(itens, { nome, valor, sub, fmt = nf }) {
    if (!itens.length) return '<div class="vazio">Sem dados no período.</div>'
    const max = Math.max(...itens.map(valor), 1)
    return `<div class="rank">${itens.map((x) => `<div class="it"><div class="nm" title="${esc(nome(x))}">${esc(nome(x))}</div><div class="vl">${fmt(valor(x))}</div><div class="bar"><i style="width:${(100 * valor(x)) / max}%"></i></div>${sub ? `<div class="sb">${sub(x)}</div>` : ''}</div>`).join('')}</div>`
  }

  function graficoDias(porDia) {
    const ds = Object.keys(porDia)
    if (!ds.length) return '<div class="vazio">Sem dados.</div>'
    const W = 760, H = 220, pl = 34, pr = 30, pt = 12, pb = 26
    const mv = Math.max(...ds.map((d) => porDia[d].v), 1), ml = Math.max(...ds.map((d) => porDia[d].l), 1)
    const bw = (W - pl - pr) / ds.length
    const y = (v) => pt + (H - pt - pb) * (1 - v / mv)
    const yl = (v) => pt + (H - pt - pb) * (1 - v / ml)
    let s = `<svg viewBox="0 0 ${W} ${H}">`
    for (let i = 0; i <= 4; i++) { const v = (mv * i) / 4, yy = y(v); s += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="#eef0f6"/><text x="${pl - 6}" y="${yy + 3}" font-size="10" text-anchor="end" fill="#94a3b8">${nf(v)}</text>` }
    ds.forEach((d, i) => {
      const x = pl + i * bw, v = porDia[d].v
      s += `<rect x="${x + bw * 0.18}" y="${y(v)}" width="${bw * 0.64}" height="${H - pb - y(v)}" rx="3" fill="#c4b5fd"><title>${d.split('-').reverse().join('/')}: ${v} visitas, ${porDia[d].l} leads</title></rect>`
      if (ds.length <= 16 || i % Math.ceil(ds.length / 12) === 0) s += `<text x="${x + bw / 2}" y="${H - 8}" font-size="10" text-anchor="middle" fill="#94a3b8">${d.slice(8)}/${d.slice(5, 7)}</text>`
    })
    const pts = ds.map((d, i) => `${pl + i * bw + bw / 2},${yl(porDia[d].l)}`).join(' ')
    s += `<polyline points="${pts}" fill="none" stroke="#059669" stroke-width="2.2"/>`
    ds.forEach((d, i) => { if (porDia[d].l) s += `<circle cx="${pl + i * bw + bw / 2}" cy="${yl(porDia[d].l)}" r="3.5" fill="#059669"/>` })
    s += `<text x="${W - pr + 4}" y="${pt + 4}" font-size="10" fill="#059669">${ml}</text></svg>`
    return s
  }

  function spark(serie, ds) {
    const vals = ds.slice(-14).map((d) => serie[d] || 0)
    const m = Math.max(...vals, 1), W = 90, H = 24
    const pts = vals.map((v, i) => `${(i * W) / Math.max(1, vals.length - 1)},${H - 2 - ((H - 4) * v) / m}`).join(' ')
    return `<svg class="spark" width="${W}" height="${H}"><polyline points="${pts}" fill="none" stroke="#8b5cf6" stroke-width="1.6"/></svg>`
  }

  function cabecalho(tab, cols, chaveOrdem) {
    const [k, dir] = ordem[chaveOrdem] || []
    return `<thead><tr>${cols.map(([rot, campo, cls]) => `<th ${campo ? `data-ord="${campo}"` : ''} class="${cls || ''} ${campo && campo === k ? `ord ${dir > 0 ? 'asc' : ''}` : ''}">${rot}</th>`).join('')}</tr></thead>`
  }
  function ligarOrdem(tabEl, chaveOrdem) {
    tabEl.querySelectorAll('th[data-ord]').forEach((th) => th.addEventListener('click', () => {
      const c = th.dataset.ord, [k, dir] = ordem[chaveOrdem] || []
      ordem[chaveOrdem] = [c, k === c ? -dir : -1]; desenhar()
    }))
  }
  const ordenar = (lista, chaveOrdem) => { const [k, dir] = ordem[chaveOrdem] || []; return k ? lista.sort((a, b) => { const x = a[k], y = b[k]; return (typeof x === 'string' ? String(x).localeCompare(y) : (x || 0) - (y || 0)) * dir }) : lista }

  function proximaTroca(r) {
    const at = OLX.atual(r?.hist)
    if (!at) return null
    if (D.cfg.modo !== '48h' && D.plano?.dest?.[r.listId] && D.plano.dest[r.listId] !== (OLX.cepInfo(at.cep).cat || null)) return Math.max(Date.now() - 1, r.proximaTentativa || 0)
    let t = at.de + (Number(D.cfg.horas) || 48) * 3600e3
    if (D.cfg.modo !== '48h') {
      // a próxima faixa reduz o espaço do tipo de lugar onde o carro está? então ele pode mudar nela
      const ag = D.cfg.agenda || OLX.AGENDA_PADRAO, cat = OLX.cepInfo(at.cep).cat
      const fx = OLX.faixaEm(Date.now() + (D.cfg.antecipaMin || 0) * 60e3, ag), px = OLX.proximaFaixa(Date.now(), ag)
      if (cat && px && (px.mix[cat] || 0) < (fx.mix[cat] || 0)) t = Math.min(t, px.inicio - (D.cfg.antecipaMin || 0) * 60e3)
    }
    return Math.max(t, r.proximaTentativa || 0)
  }

  // ---------- seções ----------
  function visao() {
    const ds = dias(), ag = agregar(ds), ant = agregar(diasAnteriores(ds))
    const tv = Object.values(ag.porDia).reduce((s, x) => s + x.v, 0), tl = Object.values(ag.porDia).reduce((s, x) => s + x.l, 0)
    const av = Object.values(ant.porDia).reduce((s, x) => s + x.v, 0), al = Object.values(ant.porDia).reduce((s, x) => s + x.l, 0)
    const delta = (a, b) => (b ? `<span class="${a >= b ? 'up' : 'down'}">${a >= b ? '▲' : '▼'} ${nf(Math.abs(pct(a - b, b)))}%</span> vs. período anterior` : 'sem período anterior')
    const ads = Object.values(D.ads), n = ads.length
    const expTot = Object.values(ag.porCidade).reduce((s, c) => s + c.exp, 0), vExp = Object.values(ag.porCidade).reduce((s, c) => s + c.v, 0)
    const p = D.sync.plano
    const prox24 = Object.values(D.reg).filter((r) => !r.inativo && proximaTroca(r) && proximaTroca(r) - Date.now() < 86400e3).length
    const kpi = (r, v, d, extra = '') => `<div class="kpi"><div class="r">${r}</div><div class="v">${v}</div><div class="d">${d}</div>${extra}</div>`
    el('kpis').innerHTML = [
      kpi('Anúncios no ar', nf(n), `${ads.filter((a) => !a.telOculto).length ? `<span class="down">${ads.filter((a) => !a.telOculto).length} com telefone visível</span>` : 'todos com telefone oculto'}`),
      kpi('Visitas', nf(tv), delta(tv, av)),
      kpi('Leads', nf(tl), delta(tl, al)),
      kpi('Conversão', `${nf(pct(tl, tv), 1)}%`, 'leads a cada 100 visitas'),
      kpi('Leads por anúncio', nf(n ? tl / n : 0, 2), `${nf(expTot ? vExp / expTot : 0, 1)} visitas por carro/dia no ar`),
      p ? kpi('Cota do plano', `${p.total - p.disponivel}/${p.total}`, `renova ${dataBR(OLX.ciclo(p).fim)} · ${rel(OLX.ciclo(p).fim)}`, `<div class="barra-uso"><i style="width:${pct(p.total - p.disponivel, p.total)}%"></i></div>`) : '',
      kpi('Trocas de CEP (24 h)', nf(prox24), D.cfg.ativo ? `rodízio ligado · a cada ${D.cfg.horas} h` : '<span class="down">rodízio desligado</span>'),
    ].join('')
    el('grafDia').innerHTML = graficoDias(ag.porDia)

    // alertas
    const al2 = []
    if (D.sync.erro) al2.push(['erro', `Sincronização: ${esc(D.sync.erro)}`])
    for (const a of ads.filter((x) => !x.telOculto)) al2.push(['erro', `Telefone visível: <b>${esc(a.titulo)}</b> (${esc(a.placa)}) — edite e marque "Ocultar meu telefone".`])
    for (const r of Object.values(D.reg).filter((x) => !x.inativo && x.ultimoErro)) al2.push(['aviso', `Rodízio falhou em <b>${esc(OLX.modeloDe(r.titulo))} ${esc(r.placa)}</b>: ${esc(r.ultimoErro)} — tenta de novo ${rel(r.proximaTentativa)}.`])
    const ult3 = dias().slice(-3)
    const parados = ads.filter((a) => (a.publicadoEm || 0) < Date.now() - 3 * 86400e3 && ult3.every((d) => !(D.dia[d]?.[chaveAd(a)]?.v)))
    if (parados.length) al2.push(['aviso', `${parados.length} anúncio(s) sem nenhuma visita há 3 dias: ${parados.slice(0, 4).map((a) => esc(OLX.modeloDe(a.titulo)) + ' ' + esc(a.placa)).join(', ')}${parados.length > 4 ? '…' : ''}`])
    const naoVistos = Object.values(D.leads).filter((l) => !l.visto)
    if (naoVistos.length) al2.push(['aviso', `${naoVistos.length} lead(s) ainda não visualizado(s) na OLX — responda rápido.`])
    if (p && p.disponivel > 0) al2.push(['', `Sobra ${p.disponivel} anúncio(s) na cota até ${dataBR(OLX.ciclo(p).fim)}.`])
    if (!al2.length) al2.push(['ok', 'Tudo em ordem.'])
    el('alertas').innerHTML = al2.map(([c, t]) => `<li class="${c}">${t}</li>`).join('')

    const nomeAd = (x) => { const a = D.ads[x.k]; return a ? `${OLX.modeloDe(a.titulo)} ${a.placa}` : (D.reg[x.k]?.placa || x.k) }
    el('topAds').innerHTML = ranking(Object.values(ag.porAd).filter((x) => x.l || x.v).sort((a, b) => b.l - a.l || b.v - a.v).slice(0, 7), { nome: nomeAd, valor: (x) => x.l, sub: (x) => `${nf(x.v)} visitas · ${nf(pct(x.l, x.v), 1)}% conversão` })
    el('topModelos').innerHTML = ranking(Object.values(ag.porModelo).sort((a, b) => b.l - a.l || b.v - a.v).slice(0, 7), { nome: (x) => x.modelo, valor: (x) => x.l, sub: (x) => `${x.ads.size} anúncio(s) · ${nf(x.v)} visitas` })
    el('topCidades').innerHTML = ranking(Object.values(ag.porCidade).filter((x) => x.exp >= 2).sort((a, b) => b.l / b.exp - a.l / a.exp || b.v / b.exp - a.v / a.exp).slice(0, 7), { nome: (x) => x.cidade, valor: (x) => x.v / x.exp, fmt: (v) => `${nf(v, 1)} vis/dia`, sub: (x) => `${pl(x.l, 'lead', 'leads')} · ${nf(x.exp, 1)} carro-dias` })
  }

  function anuncios() {
    const ds = dias(), ag = agregar(ds)
    const cic = OLX.ciclo(D.sync.plano)
    let lista = Object.values(D.ads).map((a) => {
      const k = chaveAd(a), r = D.reg[k] || {}, m = ag.porAd[k] || { v: 0, l: 0, serie: {} }
      const usados = OLX.usadosNoCiclo(r.hist, cic.inicio).size
      const dNoAr = Math.max(1, Math.min(ds.length, Math.ceil((Date.now() - (a.publicadoEm || Date.now())) / 86400e3)))
      return { a, r, k, v: m.v, leads: m.l, conv: pct(m.l, m.v), vdia: m.v / dNoAr, serie: m.serie, usados, prox: proximaTroca(r) || 0, preco: a.preco, titulo: a.titulo, pub: a.publicadoEm || 0 }
    })
    if (busca) { const b = busca.toLowerCase(); lista = lista.filter((x) => `${x.a.titulo} ${x.a.placa} ${OLX.fmtCep(x.a.zip)} ${cidadeDe(x.a.zip)} ${OLX.cepInfo(x.a.zip, D.nomes).bairro}`.toLowerCase().includes(b)) }
    ordenar(lista, 'anuncios')
    const t = el('tabAds')
    t.innerHTML = cabecalho(t, [['', ''], ['Anúncio', 'titulo'], ['Preço', 'preco', 'n'], ['CEP atual', ''], ['Próxima troca', 'prox'], ['CEPs no ciclo', 'usados'], ['Visitas', 'v', 'n'], ['Leads', 'leads', 'n'], ['Conv.', 'conv', 'n'], ['Vis./dia', 'vdia', 'n'], ['Últimos 14 dias', ''], ['', '']], 'anuncios')
      + `<tbody>${lista.map((x) => {
        const info = OLX.cepInfo(x.a.zip, D.nomes), at = OLX.atual(x.r.hist)
        const prox = x.prox ? (x.prox <= Date.now() ? '<span class="tag a">na fila</span>' : `<span class="tag b">${rel(x.prox)}</span>`) : '—'
        const barra = `<div class="ciclo-bar" title="${x.usados} de ${OLX.CEPS.length} CEPs já usados neste ciclo">${OLX.CEPS.map((_, i) => `<i class="${i < x.usados - 1 ? 'u' : i === x.usados - 1 ? 'c' : ''}"></i>`).join('')}</div>`
        return `<tr>
          <td><img class="thumb" src="${esc(x.a.thumb)}" loading="lazy" alt=""></td>
          <td><div class="tt" title="${esc(x.a.titulo)}">${esc(x.a.titulo)}</div><div class="mut">${esc(x.a.placa)}${x.r.pasta ? ` · pasta ${esc(x.r.pasta)}` : ''} · no ar ${rel(x.pub)}${x.a.telOculto ? '' : ' · <span class="down">telefone visível</span>'}</div></td>
          <td class="n">${rs(x.a.preco)}</td>
          <td class="cep"><b>${esc(info.bairro)}</b>, ${esc(info.cidade)}<div class="mut">${esc(info.cep)} · desde ${dataHoraBR(at?.de)}</div></td>
          <td>${prox}${x.r.ultimoErro ? `<div class="mut down" title="${esc(x.r.ultimoErro)}">falhou</div>` : ''}</td>
          <td>${x.usados}/${OLX.CEPS.length}${barra}</td>
          <td class="n">${nf(x.v)}</td><td class="n"><b>${nf(x.leads)}</b></td><td class="n">${nf(x.conv, 1)}%</td><td class="n">${nf(x.vdia, 1)}</td>
          <td>${spark(x.serie, ds)}</td>
          <td><a class="btn claro mini" href="https://www.olx.com.br/vi/${esc(x.a.listId)}" target="_blank">Ver</a> <button class="btn claro mini" data-trocar="${esc(x.k)}">Trocar CEP</button></td>
        </tr>`
      }).join('') || '<tr><td colspan="12" class="vazio">Nenhum anúncio. Clique em "Atualizar dados".</td></tr>'}</tbody>`
    ligarOrdem(t, 'anuncios')
    t.querySelectorAll('[data-trocar]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(`Trocar agora o CEP do anúncio ${D.ads[b.dataset.trocar]?.placa || b.dataset.trocar}? O robô edita o anúncio na OLX (sem destaque).`)) return
      b.disabled = true; b.textContent = 'Trocando…'
      const r = await chrome.runtime.sendMessage({ type: 'olxRodizioAgora', chave: b.dataset.trocar }).catch((e) => ({ ok: false, erro: String(e) }))
      if (!r?.ok) alert(`Não deu: ${r?.erro || 'erro'}`)
      await atualizar()
    }))
  }

  function modelos() {
    const ds = dias(), ag = agregar(ds)
    const lista = Object.values(ag.porModelo).map((m) => {
      const cids = Object.entries(m.cid).filter(([, c]) => c.exp >= 2)
      const nota = ([, c]) => c.l / c.exp * 1000 + c.v / c.exp
      cids.sort((a, b) => nota(b) - nota(a))
      return { ...m, n: m.ads.size, leads: m.l, conv: pct(m.l, m.v), vad: m.exp ? m.v / m.exp : m.v / Math.max(1, m.ads.size * ds.length), lad: m.l / Math.max(1, m.ads.size), melhor: cids[0], pior: cids.length > 1 ? cids[cids.length - 1] : null }
    })
    ordenar(lista, 'modelos')
    const t = el('tabModelos')
    t.innerHTML = cabecalho(t, [['Modelo', 'modelo'], ['Anúncios', 'n', 'n'], ['Visitas', 'v', 'n'], ['Leads', 'leads', 'n'], ['Conversão', 'conv', 'n'], ['Vis./carro/dia', 'vad', 'n'], ['Leads/anúncio', 'lad', 'n'], ['Mais aceito em', ''], ['Menos aceito em', '']], 'modelos')
      + `<tbody>${lista.map((m) => `<tr>
        <td><b>${esc(m.modelo)}</b></td><td class="n">${m.n}</td><td class="n">${nf(m.v)}</td><td class="n"><b>${nf(m.leads)}</b></td><td class="n">${nf(m.conv, 1)}%</td><td class="n">${nf(m.vad, 1)}</td><td class="n">${nf(m.lad, 2)}</td>
        <td>${m.melhor ? `<span class="tag v">${esc(m.melhor[0])}</span> <span class="mut">${nf(m.melhor[1].v / m.melhor[1].exp, 1)} vis/dia · ${pl(m.melhor[1].l, 'lead', 'leads')}</span>` : '<span class="mut">pouca exposição</span>'}</td>
        <td>${m.pior ? `<span class="tag r">${esc(m.pior[0])}</span> <span class="mut">${nf(m.pior[1].v / m.pior[1].exp, 1)} vis/dia · ${pl(m.pior[1].l, 'lead', 'leads')}</span>` : '—'}</td>
      </tr>`).join('') || '<tr><td colspan="9" class="vazio">Sem dados no período.</td></tr>'}</tbody>`
    ligarOrdem(t, 'modelos')

    // mapa de calor modelo × cidade
    const cids = ag.cidades
    const max = Math.max(0.0001, ...lista.flatMap((m) => cids.map((c) => (m.cid[c]?.exp ? m.cid[c].v / m.cid[c].exp : 0))))
    el('mapaModelos').innerHTML = `<thead><tr><th>Modelo</th>${cids.map((c) => `<th style="text-align:center">${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      lista.map((m) => `<tr><td><b>${esc(m.modelo)}</b></td>${cids.map((c) => {
        const x = m.cid[c]
        if (!x?.exp) return '<td class="h" style="background:#fafbfd;color:#cbd5e1">—</td>'
        const v = x.v / x.exp, a = 0.08 + 0.82 * (v / max)
        return `<td class="h" style="background:rgba(109,40,217,${a.toFixed(2)});color:${a > 0.5 ? '#fff' : '#1e1b4b'}" title="${nf(x.exp, 1)} carro-dias · ${nf(x.v)} visitas · ${nf(x.l, 1)} leads">${nf(v, 1)}<small>${nf(x.l, 1)} lead${Math.round(x.l) === 1 ? '' : 's'}</small></td>`
      }).join('')}</tr>`).join('') || '<tr><td class="vazio">Sem dados.</td></tr>'}</tbody>`
  }

  function regioes() {
    const ds = dias(), ag = agregar(ds)
    const cids = Object.values(ag.porCidade).sort((a, b) => b.v / b.exp - a.v / a.exp)
    // barras horizontais
    if (!cids.length) el('grafCidades').innerHTML = '<div class="vazio">Sem dados de CEP ainda.</div>'
    else {
      const W = 520, lh = 30, H = cids.length * lh + 10, mx = Math.max(...cids.map((c) => c.v / c.exp), 0.01)
      el('grafCidades').innerHTML = `<svg viewBox="0 0 ${W} ${H}">${cids.map((c, i) => {
        const y = 6 + i * lh, w = (W - 200) * (c.v / c.exp) / mx
        return `<text x="0" y="${y + 15}" font-size="12" fill="#0f172a">${esc(c.cidade)}</text><rect x="130" y="${y + 3}" width="${Math.max(2, w)}" height="16" rx="4" fill="#a78bfa"/><text x="${136 + w}" y="${y + 15}" font-size="11" fill="#475569">${nf(c.v / c.exp, 1)} vis/dia · ${nf(c.l, 1)} lead${Math.round(c.l) === 1 ? '' : 's'}</text>`
      }).join('')}</svg>`
    }
    const firmes = cids.filter((c) => c.exp >= 3).sort((a, b) => b.l / b.exp - a.l / a.exp || b.v / b.exp - a.v / a.exp)
    const melhor = firmes[0] || cids[0], pior = firmes.length > 1 ? firmes[firmes.length - 1] : null
    const tv = cids.reduce((s, c) => s + c.v, 0), tl = cids.reduce((s, c) => s + c.l, 0)
    el('resumoRegioes').innerHTML = cids.length ? `<ul class="alertas">
      <li class="ok">Melhor região: <b>${esc(melhor.cidade)}</b> — ${pl(melhor.l, 'lead', 'leads')} em ${nf(melhor.exp, 1)} carro-dias (${nf(melhor.v / melhor.exp, 1)} visitas por carro/dia).</li>
      ${pior && pior !== melhor ? `<li class="erro">Região com menos resposta: <b>${esc(pior.cidade)}</b> — ${pl(pior.l, 'lead', 'leads')} em ${nf(pior.exp, 1)} carro-dias (${nf(pior.v / pior.exp, 1)} visitas por carro/dia).</li>` : ''}
      <li>${cids.length} cidades e ${Object.keys(ag.porCep).length} CEPs com carros no período · ${nf(tv)} visitas · ${nf(tl)} leads.</li>
      <li>O rodízio passa cada carro por um CEP diferente a cada ${D.cfg.horas} h; com o tempo esta leitura fica mais firme. Leads contam no CEP onde o carro estava no dia do contato.</li>
    </ul>` : '<div class="vazio">Os dados por região aparecem depois da primeira sincronização.</div>'

    const lista = Object.values(ag.porCep).map((c) => { const i = OLX.cepInfo(c.cep, D.nomes); return { ...c, bairro: i.bairro, cidade: i.cidade, carrosN: c.carros.size, vcd: c.v / c.exp, lcd: c.l / c.exp, conv: pct(c.l, c.v), nosso: i.nosso } })
    ordenar(lista, 'ceps')
    const comExp = lista.filter((c) => c.exp >= 3).sort((a, b) => b.lcd - a.lcd || b.vcd - a.vcd)
    const bons = new Set(comExp.slice(0, 5).filter((c) => c.l > 0).map((c) => c.cep)), ruins = new Set(comExp.slice(-5).filter((c) => !bons.has(c.cep)).map((c) => c.cep))
    const t = el('tabCeps')
    t.innerHTML = cabecalho(t, [['CEP', 'cep'], ['Bairro', 'bairro'], ['Cidade', 'cidade'], ['Carros', 'carrosN', 'n'], ['Carro-dias', 'exp', 'n'], ['Visitas', 'v', 'n'], ['Leads', 'l', 'n'], ['Vis./carro/dia', 'vcd', 'n'], ['Leads/carro/dia', 'lcd', 'n'], ['Conversão', 'conv', 'n']], 'ceps')
      + `<tbody>${lista.map((c) => `<tr class="${bons.has(c.cep) ? 'bom' : ruins.has(c.cep) ? 'ruim' : ''}">
        <td><b>${esc(OLX.fmtCep(c.cep))}</b>${c.nosso ? '' : ' <span class="tag">fora da lista</span>'}</td><td>${esc(c.bairro)}</td><td>${esc(c.cidade)}</td>
        <td class="n">${c.carrosN}</td><td class="n">${nf(c.exp, 1)}</td><td class="n">${nf(c.v)}</td><td class="n"><b>${nf(c.l)}</b></td><td class="n">${nf(c.vcd, 1)}</td><td class="n">${nf(c.lcd, 2)}</td><td class="n">${nf(c.conv, 1)}%</td>
      </tr>`).join('') || '<tr><td colspan="10" class="vazio">Sem dados.</td></tr>'}</tbody>`
    ligarOrdem(t, 'ceps')
  }

  function leads() {
    const ds = dias(), ini = ds[0]
    const lista = Object.values(D.leads).filter((l) => !l.dia || l.dia >= ini).sort((a, b) => (b.dia || '').localeCompare(a.dia || ''))
    const porOrigem = {}
    for (const l of lista) porOrigem[l.origem] = (porOrigem[l.origem] || 0) + 1
    const quentes = lista.filter((l) => l.temp === 'HOT').length
    el('kpisLeads').innerHTML = [
      `<div class="kpi"><div class="r">Leads no período</div><div class="v">${lista.length}</div><div class="d">${quentes} quentes</div></div>`,
      ...Object.entries(porOrigem).sort((a, b) => b[1] - a[1]).map(([o, n]) => `<div class="kpi"><div class="r">${esc(ORIGEM[o] || o)}</div><div class="v">${n}</div><div class="d">${nf(pct(n, lista.length))}% dos leads</div></div>`),
    ].join('')
    el('tabLeads').innerHTML = `<thead><tr><th>Data</th><th>Comprador</th><th>Origem</th><th>Temperatura</th><th>Carro</th><th>Onde o carro estava</th><th>Status</th></tr></thead><tbody>${
      lista.map((l) => {
        const r = regDaPlaca(l.placa, l.dia), cep = r ? OLX.cepNoDia(r.hist, l.dia) : '', i = cep ? OLX.cepInfo(cep, D.nomes) : null
        const ad = r ? D.ads[r.listId] : Object.values(D.ads).find((a) => a.placa === l.placa)
        return `<tr><td>${l.dia ? l.dia.split('-').reverse().join('/') : '—'}</td><td><b>${esc(l.nome || '—')}</b></td><td>${esc(ORIGEM[l.origem] || l.origem)}</td>
          <td>${TEMP[l.temp] ? `<span class="tag ${TEMP[l.temp][1]}">${TEMP[l.temp][0]}</span>` : l.temp ? `<span class="tag">${esc(l.temp)}</span>` : '—'}</td>
          <td>${esc(ad ? ad.titulo : l.modelo)}<div class="mut">${esc(l.placa)}</div></td>
          <td>${i ? `${esc(i.bairro)}, ${esc(i.cidade)}<div class="mut">${esc(i.cep)}</div>` : '<span class="mut">—</span>'}</td>
          <td>${l.visto ? '<span class="tag v">visto</span>' : '<span class="tag a">não visto</span>'}</td></tr>`
      }).join('') || '<tr><td colspan="7" class="vazio">Nenhum lead no período.</td></tr>'}</tbody>`
  }

  // ---------- estratégia / rodízio ----------
  const catTag = (c) => (c ? `<span class="cat ${c}">${esc(OLX.CATS[c].nome)}</span>` : '<span class="cat X">fora da lista</span>')
  const barraMix = (m) => `<div class="mixbar">${['RES', 'COM', 'TRA'].map((k) => (m[k] ? `<i style="width:${m[k]}%;background:${OLX.CATS[k].cor}" title="${OLX.CATS[k].nome}: ${nf(m[k])}%"></i>` : '')).join('')}</div>`
  const legenda = () => `<div class="legenda">${Object.entries(OLX.CATS).map(([k, c]) => `<span style="--c:${c.cor}" title="${esc(c.desc)}">${c.nome}</span>`).join('')}</div>`
  const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const agendaAtual = () => D.cfg.agenda || OLX.AGENDA_PADRAO

  function rodizio() {
    const cfg = D.cfg, agenda = agendaAtual(), agora = Date.now(), publico = cfg.modo !== '48h'
    el('cfgAtivo').checked = !!cfg.ativo
    el('cfgModo').value = publico ? 'publico' : '48h'
    el('cfgHoras').value = cfg.horas
    el('cfgAntecipa').value = cfg.antecipaMin
    el('cfgMaxDia').value = cfg.maxDia
    el('cfgPorRodada').value = cfg.porRodada
    el('cfgAprender').checked = !!cfg.aprender
    ;['cfgAntecipa', 'cfgAprender'].forEach((id) => (el(id).closest('label').style.opacity = publico ? '' : '.45'))

    const ativos = Object.entries(D.reg).filter(([, r]) => !r.inativo && r.listId)
    const n = ativos.length || 0
    const dist = { RES: 0, COM: 0, TRA: 0, X: 0 }
    for (const [, r] of ativos) dist[OLX.cepInfo(OLX.atual(r.hist)?.cep).cat || 'X']++
    const distPct = { RES: pct(dist.RES, n), COM: pct(dist.COM, n), TRA: pct(dist.TRA, n) }
    const fx = OLX.faixaEm(agora, agenda), prox = OLX.proximaFaixa(agora, agenda)
    const alvo = D.plano && agora - D.plano.em < 30 * 60e3 ? D.plano : null
    const hoje0 = new Date(); hoje0.setHours(0, 0, 0, 0)
    const trocasHoje = D.log.filter((l) => l.tipo === 'ok' && l.em >= hoje0.getTime()).length
    const base = OLX.BASE, porCat = { RES: 0, COM: 0, TRA: 0 }
    for (const b of base) porCat[b.cat] = (porCat[b.cat] || 0) + 1
    const kpi = (r, v, d, extra = '') => `<div class="kpi"><div class="r">${r}</div><div class="v" style="font-size:19px">${v}</div><div class="d">${d}</div>${extra}</div>`
    el('kpisEstrategia').innerHTML = publico
      ? kpi('Faixa agora', esc(fx.nome), `${OLX.NOME_TIPO[fx.tipo]}, desde ${fx.de}`, barraMix(fx.mix))
        + kpi('Próxima mudança', prox ? esc(prox.nome) : '—', prox ? `${dataHoraBR(prox.inicio)} · começa ${rel(prox.inicio - cfg.antecipaMin * 60e3)}` : '', prox ? barraMix(prox.mix) : '')
        + kpi('Frota agora', `${nf(n)} anúncios`, `${dist.RES} resid. · ${dist.COM} empresas · ${dist.TRA} trajeto${dist.X ? ` · ${dist.X} fora` : ''}`, barraMix(distPct))
        + kpi('Alvo do robô', alvo ? esc(alvo.faixa.nome) : 'aguardando rodada', alvo ? `${alvo.ajustado ? 'mix ajustado pelo aprendizado' : 'mix da agenda'} · ${['RES', 'COM', 'TRA'].filter((k) => alvo.mix[k]).map((k) => `${OLX.CATS[k].nome} ${nf(alvo.mix[k])}%`).join(' · ')}` : 'o robô roda a cada 5 min', alvo ? barraMix(alvo.mix) : '')
        + kpi('Trocas hoje', `${nf(trocasHoje)} / ${nf(cfg.maxDia)}`, 'limite diário de edições', '')
        + kpi('Base de CEPs', nf(base.length), `${porCat.RES} resid. · ${porCat.COM} empresas · ${porCat.TRA} trajeto`, '')
      : kpi('Modo', 'A cada ' + cfg.horas + ' h', 'sem seguir horário', '') + kpi('Trocas hoje', `${nf(trocasHoje)} / ${nf(cfg.maxDia)}`, 'limite diário', '') + kpi('Base de CEPs', nf(base.length), 'raio de 50 km da loja', '')

    const cic = OLX.ciclo(D.sync.plano), p = D.sync.plano
    el('cicloInfo').innerHTML = `Ciclo do plano: <b>${dataBR(cic.inicio)}</b> até <b>${dataBR(cic.fim)}</b>${p?.proximaRenovacao ? ' (lido da OLX — renova todo dia 10)' : ' (sem leitura da OLX — usando dia 10)'}.<br>`
      + (publico
        ? `O robô segue o público: em cada faixa de horário coloca a parte combinada dos anúncios em <b>bairros residenciais</b>, <b>polos de empresas</b> ou <b>corredores da volta para casa</b>, mexendo só nos carros necessários e começando ${cfg.antecipaMin} min antes. Quem fica ${cfg.horas} h no mesmo CEP troca por outro do mesmo tipo. Um carro <b>nunca repete um CEP no ciclo</b> e nunca divide CEP com outro carro.`
        : `Cada anúncio troca de CEP ${cfg.horas} h depois de publicado ou da última troca, sem repetir CEP no ciclo.`)
    const ag = D.agora
    el('rodizioAgora').hidden = !ag
    if (ag) { const i = ag.para ? OLX.cepInfo(ag.para, D.nomes) : null; el('rodizioAgora').innerHTML = ag.placa ? `Trocando agora: <b>${esc(ag.placa)}</b> ${OLX.fmtCep(ag.de)} → <b>${OLX.fmtCep(ag.para)}</b> (${esc(i.bairro)}, ${esc(i.cidade)}) ${ag.cat ? catTag(ag.cat) : ''}…` : 'Lendo a OLX…' }
    el('btnRodar').disabled = !!ag

    // agenda editável
    const linhas = []
    for (const tipo of ['util', 'sab', 'dom']) (agenda[tipo] || []).forEach((f, i) => {
      const m = OLX.normMix(f.mix), on = fx.tipo === tipo && fx.de === f.de
      linhas.push(`<tr class="${on ? 'agora' : ''}"><td>${i === 0 ? `<b>${OLX.NOME_TIPO[tipo]}</b>` : ''}</td><td><input type="time" data-t="${tipo}" data-i="${i}" data-c="de" value="${esc(f.de)}" style="width:90px"></td>
        <td>${esc(f.nome)}${on ? ' <span class="tag v">agora</span>' : ''}</td>
        ${['RES', 'COM', 'TRA'].map((k) => `<td class="n"><input type="number" min="0" max="100" step="5" data-t="${tipo}" data-i="${i}" data-c="${k}" value="${Math.round(m[k])}"></td>`).join('')}
        <td style="min-width:140px">${barraMix(m)}</td></tr>`)
    })
    el('tabAgenda').innerHTML = `<thead><tr><th>Dia</th><th>Início</th><th>Faixa</th>${['RES', 'COM', 'TRA'].map((k) => `<th class="n">${catTag(k)}</th>`).join('')}<th>Mix</th></tr></thead><tbody>${linhas.join('')}</tbody>`
    el('agendaSalva').innerHTML = D.cfg.agenda ? 'agenda personalizada' : 'agenda padrão'

    // aprendizado
    const ap = OLX.aprender({ dia: D.dia, horas: D.horas, reg: D.reg })
    const temHora = Object.keys(D.horas).length > 0
    el('notaAprend').textContent = temHora ? 'últimos 21 dias · hora a hora quando há leitura' : 'últimos 21 dias · estimado pelo dia (a leitura hora a hora começa agora)'
    const lin = (k, x) => `<tr><td>${catTag(k)}</td><td class="n">${nf(x?.exp || 0, 1)}</td><td class="n">${x?.exp ? nf(x.v / x.exp, 1) : '—'}</td><td class="n">${x?.exp ? nf((x.l / x.exp) * 7, 1) : '—'}</td></tr>`
    const fxs = Object.values(ap.porFaixaCat).sort((a, b) => ['util', 'sab', 'dom'].indexOf(a.tipo) - ['util', 'sab', 'dom'].indexOf(b.tipo) || a.de.localeCompare(b.de))
    el('aprendizado').innerHTML = `<table class="tab"><thead><tr><th>Tipo de lugar</th><th class="n">Exposição (carro-dias)</th><th class="n">Visitas por carro/dia</th><th class="n">Leads por carro/semana</th></tr></thead><tbody>${['RES', 'COM', 'TRA'].map((k) => lin(k, ap.porCat[k])).join('')}</tbody></table>`
      + (fxs.length
        ? `<h4 style="margin:14px 0 6px;font-size:12px">Por faixa de horário — visitas (+20 por lead) por carro-hora, só leitura hora a hora</h4><table class="tab"><thead><tr><th>Faixa</th>${['RES', 'COM', 'TRA'].map((k) => `<th class="n">${catTag(k)}</th>`).join('')}</tr></thead><tbody>${fxs.map((f) => `<tr><td>${esc(f.nome)} <span class="mut">${OLX.NOME_TIPO[f.tipo]} ${f.de}</span></td>${['RES', 'COM', 'TRA'].map((k) => { const x = f.cats[k]; return `<td class="n">${x?.exp ? `${nf((x.v + 20 * x.l) / (x.exp * 24), 2)} <span class="mut">por carro-hora · ${nf(x.exp * 24, 0)} h</span>` : '—'}</td>` }).join('')}</tr>`).join('')}</tbody></table>`
        : '<div class="info" style="margin-top:12px">Ainda sem leitura hora a hora. A cada 15 min o robô lê o acumulado de visitas de hoje na OLX; a diferença entre leituras mostra em que hora e em que CEP cada visita entrou. Com uns 3 a 5 dias de leitura (Chrome aberto) esta tabela mostra qual tipo de lugar rende em cada faixa, e o mix passa a se ajustar sozinho.</div>')
      + legenda()

    // visitas por hora
    const hs = Array.from({ length: 24 }, (_, h) => ap.porHora[h] || { v: 0, l: 0, exp: 0 })
    const tot = hs.reduce((a, x) => a + x.v, 0)
    el('notaHoras').textContent = tot ? `${nf(tot)} visitas medidas hora a hora` : 'aguardando leituras'
    if (!tot) el('grafHoras').innerHTML = '<div class="vazio" style="padding:30px;text-align:center;color:#94a3b8">O gráfico aparece depois das primeiras horas de leitura. Até lá o robô usa a curva padrão de audiência dos classificados (pico à noite).</div>'
    else {
      const W = 560, H = 190, pl0 = 30, pb = 22, mx = Math.max(...hs.map((x) => x.v), 1), bw = (W - pl0) / 24
      let g = `<svg viewBox="0 0 ${W} ${H}" width="100%">`
      hs.forEach((x, h) => {
        const hh = ((H - pb - 8) * x.v) / mx, f = OLX.faixaEm(new Date(2026, 11, 14, h, 30).getTime(), agenda)
        const cor = OLX.CATS[Object.entries(f.mix).sort((a, b) => b[1] - a[1])[0][0]].cor
        g += `<rect x="${pl0 + h * bw + 2}" y="${H - pb - hh}" width="${bw - 4}" height="${hh}" rx="3" fill="${cor}" opacity=".85"><title>${h}h: ${nf(x.v)} visitas, ${nf(x.l, 1)} leads</title></rect>`
        if (h % 3 === 0) g += `<text x="${pl0 + h * bw + bw / 2}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#94a3b8">${h}h</text>`
      })
      el('grafHoras').innerHTML = g + `<text x="${pl0 - 4}" y="14" font-size="10" text-anchor="end" fill="#94a3b8">${nf(mx)}</text></svg><div class="nota">Cor = tipo de lugar que a agenda de dia útil prioriza naquela hora.</div>`
    }

    // anúncios: onde estão e para onde vão
    const lista = ativos.map(([k, r]) => ({ k, r, prox: proximaTroca(r) || 0 })).sort((a, b) => a.prox - b.prox)
    el('tabProx').innerHTML = `<thead><tr><th>Anúncio</th><th>Onde está</th><th>Plano da faixa</th><th>Próxima troca</th><th>CEPs usados no ciclo</th></tr></thead><tbody>${
      lista.map(({ k, r, prox }) => {
        const at = OLX.atual(r.hist), i = OLX.cepInfo(at?.cep, D.nomes)
        const dest = publico ? alvo?.dest?.[k] : null
        const usados = [...OLX.usadosNoCiclo(r.hist, cic.inicio)]
        const porTipo = { RES: 0, COM: 0, TRA: 0 }; usados.forEach((c) => { const t = OLX.cepInfo(c).cat; if (t) porTipo[t]++ })
        return `<tr><td><b>${esc(OLX.modeloDe(r.titulo))}</b> <span class="mut">${esc(r.placa || k)}</span></td>
          <td class="cep">${catTag(i.cat)} ${esc(i.bairro)}, ${esc(i.cidade)}<div class="mut">${esc(i.cep)}${i.km ? ` · ${nf(i.km, 0)} km da loja` : ''} · desde ${dataHoraBR(at?.de)}</div></td>
          <td>${dest ? (dest === i.cat ? `<span class="mut">fica em</span> ${catTag(dest)}` : `<span class="mut">vai para</span> ${catTag(dest)}`) : '<span class="mut">—</span>'}</td>
          <td class="cep">${prox <= Date.now() ? '<span class="tag a">na fila</span>' : `<span class="tag b">${rel(prox)}</span>`}<div class="mut">${dataHoraBR(prox)}</div>${r.ultimoErro ? `<div class="mut down" title="${esc(r.ultimoErro)}">última tentativa falhou</div>` : ''}</td>
          <td><span class="mut">${usados.length} no ciclo:</span> ${['RES', 'COM', 'TRA'].map((t) => `<span class="cat ${t}" title="de ${porCat[t]} CEPs">${porTipo[t]}/${porCat[t]}</span>`).join(' ')}</td></tr>`
      }).join('') || '<tr><td colspan="5" class="vazio">Sem anúncios registrados. Clique em "Atualizar dados".</td></tr>'}</tbody>`

    // base de CEPs por cidade
    const cid = {}
    for (const b of base) { const c = (cid[b.cidade] ||= { cidade: b.cidade, km: 0, n: 0, RES: 0, COM: 0, TRA: 0 }); c[b.cat]++; c.n++; c.km += b.km || 0 }
    el('notaBase').textContent = `${nf(base.length)} CEPs em ${Object.keys(cid).length} cidades, até 50 km da loja (Av. dos Autonomistas, Osasco)`
    el('tabBase').innerHTML = `<thead><tr><th>Cidade</th><th class="n">Distância média</th>${['RES', 'COM', 'TRA'].map((k) => `<th class="n">${catTag(k)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${
      Object.values(cid).sort((a, b) => a.km / a.n - b.km / b.n).map((c) => `<tr><td>${esc(c.cidade)}</td><td class="n">${nf(c.km / c.n, 0)} km</td>${['RES', 'COM', 'TRA'].map((k) => `<td class="n">${c[k] || '<span class="mut">—</span>'}</td>`).join('')}<td class="n"><b>${c.n}</b></td></tr>`).join('')}</tbody>`

    el('tabLog').innerHTML = `<thead><tr><th>Quando</th><th></th><th>O que aconteceu</th></tr></thead><tbody>${
      D.log.slice(0, 200).map((l) => `<tr><td class="mut" style="white-space:nowrap">${dataHoraBR(l.em)}</td><td>${l.tipo === 'ok' ? '<span class="tag v">trocado</span>' : l.tipo === 'erro' ? '<span class="tag r">erro</span>' : '<span class="tag">aviso</span>'}</td><td>${esc(l.texto)}${l.para ? ` <span class="mut">(${esc(OLX.cepInfo(l.para, D.nomes).bairro)}, ${esc(OLX.cepInfo(l.para, D.nomes).cidade)})</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="vazio">Nenhuma troca ainda.</td></tr>'}</tbody>`
  }

  function desenhar() {
    topo()
    if (secao === 'visao') visao()
    else if (secao === 'anuncios') anuncios()
    else if (secao === 'modelos') modelos()
    else if (secao === 'regioes') regioes()
    else if (secao === 'leads') leads()
    else if (secao === 'rodizio') rodizio()
  }
  async function atualizar() { await carregar(); desenhar() }

  // ---------- eventos ----------
  el('nav').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-sec]'); if (!a) return
    secao = a.dataset.sec
    document.querySelectorAll('#nav a').forEach((x) => x.classList.toggle('on', x === a))
    document.querySelectorAll('.sec').forEach((s) => s.classList.toggle('on', s.id === `sec-${secao}`))
    el('periodo').style.visibility = ['rodizio', 'publicar'].includes(secao) ? 'hidden' : ''
    location.hash = secao
    desenhar()
  })
  el('periodo').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-p]'); if (!b) return
    periodo = b.dataset.p
    el('periodo').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b))
    desenhar()
  })
  el('buscaAds').addEventListener('input', (e) => { busca = e.target.value.trim(); anuncios() })
  el('btnSync').addEventListener('click', async () => {
    const b = el('btnSync'); b.disabled = true; b.textContent = 'Lendo a OLX…'
    const r = await chrome.runtime.sendMessage({ type: 'olxCockpitSync' }).catch((e) => ({ ok: false, erro: String(e) }))
    b.disabled = false; b.textContent = 'Atualizar dados'
    if (!r?.ok && r?.erro) alert(r.erro)
    await atualizar()
  })
  const salvarCfg = async () => {
    const lim = (v, a, b, d) => Math.min(b, Math.max(a, Number(v) || d))
    const cfg = { ...D.cfg, ativo: el('cfgAtivo').checked, modo: el('cfgModo').value, horas: lim(el('cfgHoras').value, 12, 240, 48), antecipaMin: lim(el('cfgAntecipa').value, 0, 120, 40), maxDia: lim(el('cfgMaxDia').value, 5, 200, 80), porRodada: lim(el('cfgPorRodada').value, 1, 15, 6), aprender: el('cfgAprender').checked }
    await chrome.storage.local.set({ olxRodizioCfg: cfg })
  }
  ;['cfgAtivo', 'cfgModo', 'cfgHoras', 'cfgAntecipa', 'cfgMaxDia', 'cfgPorRodada', 'cfgAprender'].forEach((id) => el(id).addEventListener('change', salvarCfg))
  el('tabAgenda').addEventListener('change', async (e) => {
    const inp = e.target.closest('input[data-t]'); if (!inp) return
    const ag = JSON.parse(JSON.stringify(agendaAtual())), f = ag[inp.dataset.t][Number(inp.dataset.i)]
    if (inp.dataset.c === 'de') { if (!/^\d{2}:\d{2}$/.test(inp.value)) return; f.de = inp.value; ag[inp.dataset.t].sort((a, b) => a.de.localeCompare(b.de)) }
    else f.mix = { ...OLX.normMix(f.mix), [inp.dataset.c]: Math.max(0, Math.min(100, Number(inp.value) || 0)) }
    await chrome.storage.local.set({ olxRodizioCfg: { ...D.cfg, agenda: ag } })
  })
  el('btnAgendaPadrao').addEventListener('click', async () => { await chrome.storage.local.set({ olxRodizioCfg: { ...D.cfg, agenda: null } }) })
  el('btnRodar').addEventListener('click', async () => {
    el('btnRodar').disabled = true
    const r = await chrome.runtime.sendMessage({ type: 'olxRodizioAgora' }).catch((e) => ({ ok: false, erro: String(e) }))
    if (!r?.ok) alert(r?.erro || 'falhou')
    else if (!r.devidos) alert('Nenhum anúncio com troca vencida agora.')
    await atualizar()
  })
  let pendente = null
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !Object.keys(ch).some((k) => CHAVES.includes(k))) return
    clearTimeout(pendente); pendente = setTimeout(atualizar, 400)
  })
  setInterval(() => { if (secao !== 'publicar') topo() }, 60000)

  const h = location.hash.slice(1)
  if (TITULOS[h]) document.querySelector(`#nav a[data-sec="${h}"]`)?.click()
  atualizar().then(() => { if (!D.sync.em) el('btnSync').click() })
})()
