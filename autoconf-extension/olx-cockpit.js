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
  const pl = (n, um, varios) => `${nf(n)} ${n === 1 ? um : varios}`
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
  const CHAVES = ['olxAds', 'olxDiaV2', 'olxLeads', 'olxSync', 'olxRodizio', 'olxRodizioCfg', 'olxRodizioLog', 'olxCepNomes', 'olxRodizioAgora', 'olxCarros']
  async function carregar() {
    const s = await chrome.storage.local.get(CHAVES)
    D = {
      ads: s.olxAds || {}, dia: s.olxDiaV2 || {}, leads: s.olxLeads || {}, sync: s.olxSync || {}, reg: s.olxRodizio || {},
      cfg: { ativo: true, horas: 48, porRodada: 4, ...(s.olxRodizioCfg || {}) }, log: s.olxRodizioLog || [], nomes: s.olxCepNomes || {},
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
          const cep = OLX.cepNoDia(r.hist, d)
          const cid = cidadeDe(cep)
          const c = (porCep[cep] ||= { cep, exp: 0, v: 0, l: 0, carros: new Set() }); c.exp++; c.v += v; c.l += l; c.carros.add(k)
          const ci = (porCidade[cid] ||= { cidade: cid, exp: 0, v: 0, l: 0, ceps: new Set() }); ci.exp++; ci.v += v; ci.l += l; ci.ceps.add(cep)
          mo.exp++
          const mc = (mo.cid[cid] ||= { exp: 0, v: 0, l: 0 }); mc.exp++; mc.v += v; mc.l += l
          ;(mapa[cid] ||= true)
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
    const t = at.de + (Number(D.cfg.horas) || 48) * 3600e3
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
    el('topCidades').innerHTML = ranking(Object.values(ag.porCidade).filter((x) => x.exp >= 2).sort((a, b) => b.l / b.exp - a.l / a.exp || b.v / b.exp - a.v / a.exp).slice(0, 7), { nome: (x) => x.cidade, valor: (x) => x.v / x.exp, fmt: (v) => `${nf(v, 1)} vis/dia`, sub: (x) => `${pl(x.l, 'lead', 'leads')} · ${x.exp} carro-dias` })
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
        return `<td class="h" style="background:rgba(109,40,217,${a.toFixed(2)});color:${a > 0.5 ? '#fff' : '#1e1b4b'}" title="${x.exp} carro-dias · ${x.v} visitas · ${x.l} leads">${nf(v, 1)}<small>${x.l} lead${x.l === 1 ? '' : 's'}</small></td>`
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
        return `<text x="0" y="${y + 15}" font-size="12" fill="#0f172a">${esc(c.cidade)}</text><rect x="130" y="${y + 3}" width="${Math.max(2, w)}" height="16" rx="4" fill="#a78bfa"/><text x="${136 + w}" y="${y + 15}" font-size="11" fill="#475569">${nf(c.v / c.exp, 1)} vis/dia · ${c.l} lead${c.l === 1 ? '' : 's'}</text>`
      }).join('')}</svg>`
    }
    const firmes = cids.filter((c) => c.exp >= 3).sort((a, b) => b.l / b.exp - a.l / a.exp || b.v / b.exp - a.v / a.exp)
    const melhor = firmes[0] || cids[0], pior = firmes.length > 1 ? firmes[firmes.length - 1] : null
    const tv = cids.reduce((s, c) => s + c.v, 0), tl = cids.reduce((s, c) => s + c.l, 0)
    el('resumoRegioes').innerHTML = cids.length ? `<ul class="alertas">
      <li class="ok">Melhor região: <b>${esc(melhor.cidade)}</b> — ${pl(melhor.l, 'lead', 'leads')} em ${melhor.exp} carro-dias (${nf(melhor.v / melhor.exp, 1)} visitas por carro/dia).</li>
      ${pior && pior !== melhor ? `<li class="erro">Região com menos resposta: <b>${esc(pior.cidade)}</b> — ${pl(pior.l, 'lead', 'leads')} em ${pior.exp} carro-dias (${nf(pior.v / pior.exp, 1)} visitas por carro/dia).</li>` : ''}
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
        <td class="n">${c.carrosN}</td><td class="n">${c.exp}</td><td class="n">${nf(c.v)}</td><td class="n"><b>${nf(c.l)}</b></td><td class="n">${nf(c.vcd, 1)}</td><td class="n">${nf(c.lcd, 2)}</td><td class="n">${nf(c.conv, 1)}%</td>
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

  function rodizio() {
    el('cfgAtivo').checked = !!D.cfg.ativo
    el('cfgHoras').value = D.cfg.horas
    el('cfgPorRodada').value = D.cfg.porRodada
    const cic = OLX.ciclo(D.sync.plano), p = D.sync.plano
    el('cicloInfo').innerHTML = `Ciclo atual do plano: <b>${dataBR(cic.inicio)}</b> até <b>${dataBR(cic.fim)}</b>${p?.proximaRenovacao ? ' (datas lidas da própria OLX — o plano renova todo dia 10)' : ' (sem leitura da OLX ainda — usando dia 10)'}.<br>
      Cada anúncio troca de CEP ${D.cfg.horas} h depois de publicado ou da última troca e <b>nunca repete um CEP dentro do ciclo</b> (${OLX.CEPS.length} CEPs na lista). Na renovação a lista libera de novo.`
    const ag = D.agora
    el('rodizioAgora').hidden = !ag
    if (ag) el('rodizioAgora').innerHTML = ag.placa ? `Trocando agora: <b>${esc(ag.placa)}</b> ${OLX.fmtCep(ag.de)} → <b>${OLX.fmtCep(ag.para)}</b> (${esc(OLX.cepInfo(ag.para).bairro)}, ${esc(OLX.cepInfo(ag.para).cidade)})…` : 'Lendo a OLX…'
    el('btnRodar').disabled = !!ag

    const lista = Object.entries(D.reg).filter(([, r]) => !r.inativo).map(([k, r]) => ({ k, r, prox: proximaTroca(r) || 0 })).sort((a, b) => a.prox - b.prox)
    el('tabProx').innerHTML = `<thead><tr><th>Anúncio</th><th>CEP atual</th><th>Troca</th><th>CEPs usados no ciclo</th></tr></thead><tbody>${
      lista.map(({ k, r, prox }) => {
        const at = OLX.atual(r.hist), i = OLX.cepInfo(at?.cep, D.nomes)
        const usados = [...OLX.usadosNoCiclo(r.hist, cic.inicio)].map((c) => OLX.cepInfo(c, D.nomes))
        return `<tr><td><b>${esc(OLX.modeloDe(r.titulo))}</b> <span class="mut">${esc(r.placa || k)}</span></td>
          <td class="cep">${esc(i.bairro)}, ${esc(i.cidade)}<div class="mut">${esc(i.cep)}</div></td>
          <td class="cep">${prox <= Date.now() ? '<span class="tag a">na fila</span>' : `<span class="tag b">${rel(prox)}</span>`}<div class="mut">${dataHoraBR(prox)}</div>${r.ultimoErro ? `<div class="mut down" title="${esc(r.ultimoErro)}">última tentativa falhou</div>` : ''}</td>
          <td><span class="mut">${usados.length}/${OLX.CEPS.length}:</span> ${usados.map((u) => `<span class="tag p" title="${esc(u.cep)}">${esc(u.bairro)}</span>`).join(' ')}</td></tr>`
      }).join('') || '<tr><td colspan="4" class="vazio">Sem anúncios registrados. Clique em "Atualizar dados".</td></tr>'}</tbody>`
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
    const cfg = { ativo: el('cfgAtivo').checked, horas: Math.max(12, Number(el('cfgHoras').value) || 48), porRodada: Math.min(15, Math.max(1, Number(el('cfgPorRodada').value) || 4)) }
    await chrome.storage.local.set({ olxRodizioCfg: cfg })
  }
  ;['cfgAtivo', 'cfgHoras', 'cfgPorRodada'].forEach((id) => el(id).addEventListener('change', salvarCfg))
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
