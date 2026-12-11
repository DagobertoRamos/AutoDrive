// Painel do Robô OLX: lê a pasta "Anúncios OLX", monta a fila e conduz a aba
// da OLX (olx-robo.js faz as telas; aqui ficam fotos, fila e a tela de destaques).

// 30 CEPs da região (conferidos no ViaCEP em 10/12/2026), distribuídos por população.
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
const CHAVE = 'olxCarros'
const FOTO_OK = /\.(jpe?g|png|webp)$/i
const IGNORAR = /^(output|tmp)$/i

const $ = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let carros = [] // { pasta, titulo, descricao, fotos:[File], placa, km, preco, cep, marcado, status, anuncioId }
let salvos = {}
let rodando = false, pararPedido = false

function log(t) {
  const h = new Date().toLocaleTimeString('pt-BR')
  $('log').textContent += `[${h}] ${t}\n`
  $('log').scrollTop = $('log').scrollHeight
}

chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'olxProgresso') log(`  · ${m.texto}`) })

// ---------- leitura da pasta ----------
const lerTexto = (f) => f ? f.text().then((t) => t.replace(/^\uFEFF/, '')) : Promise.resolve('')

function extrairDescricao(texto) {
  if (!texto) return ''
  const linhas = texto.split(/\r?\n/)
  const i = linhas.findIndex((l) => /^\s*DESCRI[ÇC][ÃA]O:?\s*$/i.test(l))
  let corpo = (i >= 0 ? linhas.slice(i + 1) : linhas)
  corpo = corpo.filter((l) => !/whats\s?app|\(?\b\d{2}\)?\s?9\d{4}[-\s]?\d{4}\b|^\s*observa[çc][ãa]o:/i.test(l))
  return corpo.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000)
}
function extrairTitulo(texto) {
  const m = texto.match(/T[ÍI]TULO[^\n]*\n\s*([^\n]+)/i)
  return m ? m[1].trim() : ''
}
const num = (s) => (String(s || '').match(/[\d.]+/) || [''])[0].replace(/\./g, '')

// PLANILHA-OLX.csv na raiz da pasta (separador ;): pasta;placa;km;preco;marcar;…;obs
// Quando existe, ela manda em placa/KM/preço/marcado de cada carro.
function lerPlanilha(texto) {
  const linhas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
  if (!linhas.length) return {}
  const cab = linhas[0].split(';').map((c) => c.trim().toLowerCase())
  const mapa = {}
  for (const l of linhas.slice(1)) {
    const v = l.split(';'), o = {}
    cab.forEach((c, i) => { o[c] = (v[i] || '').trim() })
    if (o.pasta) mapa[o.pasta] = o
  }
  return mapa
}

async function lerPasta(files) {
  const porCarro = new Map()
  let planilha = {}
  for (const f of files) {
    const partes = f.webkitRelativePath.split('/')
    if (partes.length === 2 && /^planilha-olx\.csv$/i.test(partes[1])) planilha = lerPlanilha(await f.text())
    if (partes.length < 3) continue
    const pasta = partes[1]
    if (IGNORAR.test(pasta)) continue
    if (!porCarro.has(pasta)) porCarro.set(pasta, [])
    porCarro.get(pasta).push({ f, resto: partes.slice(2) })
  }
  const lista = []
  for (const [pasta, itens] of [...porCarro].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { numeric: true }))) {
    const tratadas = [...new Set(itens.filter((x) => x.resto.length > 1 && /^fotos tratadas/i.test(x.resto[0])).map((x) => x.resto[0]))].sort()
    const sub = tratadas[tratadas.length - 1]
    let fotos = sub ? itens.filter((x) => x.resto[0] === sub && x.resto.length === 2 && FOTO_OK.test(x.resto[1]))
      : itens.filter((x) => x.resto.length === 1 && FOTO_OK.test(x.resto[0]))
    fotos = fotos.map((x) => x.f).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true })).slice(0, 20)
    const acha = (nome) => (sub && itens.find((x) => x.resto[0] === sub && x.resto[1] === nome)?.f) || itens.find((x) => x.resto.length === 1 && x.resto[0] === nome)?.f
    const desc = await lerTexto(acha('DESCRICAO_OLX.txt'))
    const leg = await lerTexto(acha('LEGENDA-OLX.txt'))
    const base = desc || leg
    lista.push({
      pasta,
      titulo: extrairTitulo(leg) || extrairTitulo(desc) || pasta,
      descricao: extrairDescricao(desc) || extrairDescricao(leg),
      fotos,
      placa: '',
      km: num((base + leg).match(/KM:\s*([\d.]+)/i)?.[1]),
      preco: num(leg.match(/PRE[ÇC]O:\s*R\$\s*([\d.]+)/i)?.[1]),
      finalPlaca: leg.match(/FINAL DA PLACA:\s*(\w)/i)?.[1] || '',
    })
  }
  return { lista, planilha }
}

// ---------- tabela ----------
async function carregarSalvos() { salvos = (await chrome.storage.local.get(CHAVE))[CHAVE] || {} }
// "rodando" só vale por 12 min: painel fechado/parado no meio não pode travar o carro para sempre
const rodandoVivo = (x) => x?.status === 'rodando' && Date.now() - (x.rodandoEm || 0) < 12 * 60000
async function salvar() {
  // relê antes de gravar: com dois painéis abertos (fila dividida), um não apaga o "publicado" do outro
  const atual = (await chrome.storage.local.get(CHAVE))[CHAVE] || {}
  salvos = { ...salvos, ...atual }
  for (const c of carros) {
    const antes = salvos[c.pasta] || {}
    const pub = (antes.status === 'publicado' && c.status !== 'publicado') || (rodandoVivo(antes) && !c.status)
    salvos[c.pasta] = pub ? antes : { placa: c.placa, km: c.km, preco: c.preco, cep: c.cep, marcado: c.marcado, status: c.status, anuncioId: c.anuncioId, rodandoEm: c.status === 'rodando' ? (c.rodandoEm || Date.now()) : 0 }
  }
  await chrome.storage.local.set({ [CHAVE]: salvos })
}

function faltando(c) {
  const f = []
  if (String(c.placa).replace(/[^A-Z0-9]/gi, '').length !== 7) f.push('placa')
  if (!c.km) f.push('KM')
  if (!c.preco) f.push('preço')
  if (!c.fotos.length) f.push('fotos')
  if (!c.descricao) f.push('descrição')
  return f
}

function situacao(c) {
  if (c.status === 'publicado') return `<span class="ok">✓ Publicado${c.anuncioId ? ` (id ${c.anuncioId})` : ''}</span>`
  if (c.status?.startsWith('erro')) return `<span class="err">${c.status}</span>`
  if (c.status === 'rodando') return '<span class="run">Anunciando…</span>'
  const f = faltando(c)
  return f.length ? `<span class="err">Falta: ${f.join(', ')}</span>` : 'Pronto'
}

function desenhar() {
  const tb = $('linhas')
  if (!carros.length) { tb.innerHTML = '<tr><td colspan="8" class="st">Nenhum carro encontrado.</td></tr>'; return }
  tb.innerHTML = ''
  carros.forEach((c, i) => {
    const tr = document.createElement('tr')
    const opts = CEPS.map(([cep, nome]) => `<option value="${cep}" ${cep === c.cep ? 'selected' : ''}>${cep} · ${nome}</option>`).join('')
    tr.innerHTML = `
      <td><input type="checkbox" data-k="marcado" ${c.marcado ? 'checked' : ''} ${c.status === 'publicado' ? 'disabled' : ''}></td>
      <td title="${c.titulo.replace(/"/g, '&quot;')}"><b>${c.pasta}</b><div class="st" style="color:#6b7280">${c.obs || (c.titulo !== c.pasta ? c.titulo : '')}</div></td>
      <td>${c.fotos.length}</td>
      <td><input type="text" data-k="placa" value="${c.placa}" placeholder="${c.finalPlaca ? `final ${c.finalPlaca}` : 'ABC1D23'}" maxlength="8" style="width:92px;text-transform:uppercase"></td>
      <td><input type="text" data-k="km" value="${c.km}" style="width:80px"></td>
      <td><input type="text" data-k="preco" value="${c.preco}" style="width:90px"></td>
      <td><select data-k="cep">${opts}</select></td>
      <td class="st" data-sit>${situacao(c)}</td>`
    tr.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k
      const marca = () => { if (el.type === 'text') el.classList.toggle('falta', faltando(c).some((x) => x.toLowerCase() === ({ placa: 'placa', km: 'km', preco: 'preço' })[k])) }
      marca()
      el.addEventListener('change', async () => {
        c[k] = el.type === 'checkbox' ? el.checked : (k === 'placa' ? el.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : k === 'cep' ? el.value : el.value.replace(/\D/g, ''))
        if (el.type === 'text') el.value = c[k]
        marca(); tr.querySelector('[data-sit]').innerHTML = situacao(c)
        await salvar()
      })
    })
    tb.appendChild(tr)
  })
  const prontos = carros.filter((c) => c.status !== 'publicado' && !faltando(c).length).length
  const publicados = carros.filter((c) => c.status === 'publicado').length
  $('resumo').textContent = `${carros.length} carros · ${prontos} prontos · ${publicados} publicados`
  $('comecar').disabled = rodando || !carros.length
}

// ---------- fotos: PNG de ~3 MB vira JPEG ~400 KB (como no teste manual) ----------
async function fotoParaDataUrl(file) {
  const bmp = await createImageBitmap(file)
  const max = 1920, k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const cv = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k))
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height)
  const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
  return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob) })
}

// ---------- fila ----------
async function esperarAba(tabId, cond, ms) {
  const fim = Date.now() + ms
  while (Date.now() < fim) {
    if (pararPedido) return null
    const t = await chrome.tabs.get(tabId).catch(() => null)
    if (!t) return null
    if (cond(t)) return t
    await sleep(1000)
  }
  return null
}

// Roda na página de destaques (adquirir.olx.com.br): "Anunciar sem destacar" + "Finalizar anúncio".
async function finalizarSemDestaque() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const txt = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 60; i++) {
    const alvo = [...document.querySelectorAll('label, [role=radio], div, li')].filter((e) => /Anunciar sem destacar/i.test(txt(e)) && e.querySelector('input[type=radio]'))
      .sort((a, b) => txt(a).length - txt(b).length)[0]
    if (alvo) {
      const r = alvo.querySelector('input[type=radio]')
      if (!r.checked) { r.click(); await sleep(500) }
      const btn = [...document.querySelectorAll('button')].find((b) => /Finalizar an[úu]ncio/i.test(txt(b)) && !b.disabled)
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
  return { ok: false, erro: 'não achei "Anunciar sem destacar"/"Finalizar anúncio"' }
}

async function anunciarCarro(c) {
  const publicar = $('publicar').checked
  log(`▶ ${c.pasta} — placa ${c.placa}, ${c.fotos.length} fotos, CEP ${c.cep}${publicar ? '' : ' (revisão)'}`)
  const fotos = []
  for (const f of c.fotos) fotos.push({ nome: f.name.replace(/\.\w+$/, '.jpg'), dataUrl: await fotoParaDataUrl(f) })
  const aba = await chrome.tabs.create({ url: 'https://www2.olx.com.br/desapega', active: true })
  chrome.runtime.sendMessage({ type: 'olxFoco', tabId: aba.id }).catch(() => {})
  try { return await anunciarNaAba(c, aba, fotos, publicar) } catch (e) {
    if (!/tela de destaques/i.test(String(e?.message || e))) chrome.tabs.remove(aba.id).catch(() => {})
    throw e
  } finally { chrome.runtime.sendMessage({ type: 'olxFoco', tabId: null }).catch(() => {}) }
}

async function anunciarNaAba(c, aba, fotos, publicar) {
  const pronta = await esperarAba(aba.id, (t) => t.status === 'complete', 60000)
  if (!pronta) throw new Error('a OLX não abriu')
  await sleep(2500)
  if (!/olx\.com\.br/.test(pronta.url || '') || /login|entrar|acesso/i.test(pronta.url || '')) throw new Error('OLX pediu login — entre na conta e rode de novo')
  await chrome.scripting.executeScript({ target: { tabId: aba.id }, files: ['olx-robo.js'] })
  const carro = { pasta: c.pasta, titulo: c.titulo, descricao: c.descricao, fotos, placa: c.placa, km: c.km, preco: c.preco, cep: c.cep, troca: $('troca').checked }
  const r = await chrome.tabs.sendMessage(aba.id, { type: 'olxAnunciar', carro, publicar })
  if (!r?.ok) throw new Error(`${r?.erro || 'falhou'}${r?.tela ? ` (tela: ${r.tela})` : ''}`)
  if (r.fase === 'revisao') log('  ⏸ Parado no preço. Confira e clique "Continuar" na OLX (espero até 20 min).')
  const dest = await esperarAba(aba.id, (t) => /adquirir\.olx\.com\.br\/destaques/.test(t.url || ''), publicar ? 90000 : 20 * 60000)
  if (!dest) throw new Error(pararPedido ? 'parado' : 'não chegou na tela de destaques (anúncio pode não ter sido criado — confira em Meus anúncios)')
  c.anuncioId = new URL(dest.url).searchParams.get('legacyAdId') || ''
  log(`  Anúncio criado${c.anuncioId ? ` (id ${c.anuncioId})` : ''}. Marcando "sem destaque"…`)
  await esperarAba(aba.id, (t) => t.status === 'complete', 30000)
  await sleep(2000)
  const [{ result: fin } = {}] = await chrome.scripting.executeScript({ target: { tabId: aba.id }, func: finalizarSemDestaque })
  if (!fin?.ok) log(`  ⚠ ${fin?.erro || 'não finalizei a tela de destaques'} — o anúncio já existe; finalize à mão (sem destaque).`)
  if (fin?.cota) log(`  ⚠ OLX avisou: ${fin.cota}`)
  await sleep(1500)
  chrome.tabs.remove(aba.id).catch(() => {})
  return fin?.cota || ''
}

async function rodarFila() {
  const fila = carros.filter((c) => c.marcado && c.status !== 'publicado')
  if (!fila.length) { log('Nada marcado para anunciar.'); return }
  const incompletos = fila.filter((c) => faltando(c).length)
  if (incompletos.length) log(`Pulando ${incompletos.length} sem dados: ${incompletos.map((c) => `${c.pasta} (${faltando(c).join(', ')})`).join('; ')}`)
  const ok = fila.filter((c) => !faltando(c).length)
  rodando = true; pararPedido = false
  $('comecar').disabled = true; $('parar').disabled = false
  let feitos = 0
  const podeRepetir = (c) => c.status?.startsWith('erro') && !/login|tela de destaques|parado/i.test(c.status)
  for (let rodada = 0; rodada < 3 && !pararPedido; rodada++) {
  const lista = rodada === 0 ? ok : ok.filter(podeRepetir)
  if (!lista.length) break
  if (rodada) { log(`↻ Rodada ${rodada + 1}: tentando de novo ${lista.length} que deram erro (${lista.map((c) => c.pasta).join(', ')})…`); await sleep(10000) }
  for (const c of lista) {
    if (pararPedido) break
    const outro = ((await chrome.storage.local.get(CHAVE))[CHAVE] || {})[c.pasta]
    if (outro && (outro.status === 'publicado' || rodandoVivo(outro))) { log(`  ↷ ${c.pasta} já está com o outro painel — pulando.`); if (outro.status === 'publicado') c.status = 'publicado'; desenhar(); continue }
    c.status = 'rodando'; c.rodandoEm = Date.now(); await salvar(); desenhar()
    try {
      const cota = await anunciarCarro(c)
      c.status = 'publicado'; c.marcado = false; feitos++
      log(`  ✓ ${c.pasta} publicado.`)
      await salvar(); desenhar()
      if (/último anúncio|limite/i.test(cota)) { log('■ A OLX avisou que acabou a cota. Fila parada.'); pararPedido = true; break }
    } catch (e) {
      c.status = `erro: ${String(e?.message || e)}`
      log(`  ✗ ${c.pasta}: ${c.status}`)
      await salvar(); desenhar()
      if (/login/i.test(c.status)) break
    }
    if (!pararPedido && c !== lista[lista.length - 1]) await sleep(Math.max(5, Number($('pausa').value) || 20) * 1000)
  }
  if (lista.some((c) => /login|cota/i.test(c.status || ''))) break
  }
  const sobraram = ok.filter((c) => c.status?.startsWith('erro'))
  if (sobraram.length) log(`⚠ Ficaram com erro: ${sobraram.map((c) => `${c.pasta} (${c.status})`).join('; ')}`)
  rodando = false
  $('parar').disabled = true
  log(`Fila encerrada: ${feitos} publicado(s).`)
  desenhar()
}

// ---------- eventos ----------
$('escolher').addEventListener('click', () => $('pasta').click())
$('pasta').addEventListener('change', async (e) => {
  const files = [...e.target.files]
  if (!files.length) return
  log(`Lendo ${files.length} arquivos…`)
  await carregarSalvos()
  const { lista: lidos, planilha } = await lerPasta(files)
  const temPlanilha = Object.keys(planilha).length > 0
  carros = lidos.map((c, i) => {
    const s = salvos[c.pasta] || {}
    const pl = planilha[c.pasta]
    const base = { ...c, placa: s.placa || c.placa, km: s.km || c.km, preco: s.preco || c.preco, cep: s.cep || CEPS[i % CEPS.length][0], marcado: s.marcado ?? true, status: s.status === 'publicado' ? 'publicado' : '', anuncioId: s.anuncioId || '', obs: '' }
    if (pl) {
      base.placa = (pl.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      base.km = (pl.km || '').replace(/\D/g, '') || base.km
      base.preco = (pl.preco || '').replace(/\D/g, '')
      base.marcado = pl.marcar === '1'
      base.obs = [pl.modelo, pl.cor, pl.loja, pl.cupom && pl.cupom !== '-' ? `bônus ${pl.bonus} (${pl.cupom})` : '', pl.obs].filter(Boolean).join(' · ')
    }
    return base
  })
  await salvar()
  log(`${carros.length} carros encontrados${temPlanilha ? ' — placa, KM e preço vieram da PLANILHA-OLX.csv' : ''}.`)
  desenhar()
})
$('comecar').addEventListener('click', () => { if (!rodando) rodarFila() })
$('parar').addEventListener('click', () => { pararPedido = true; log('Parada pedida — termina o carro atual.') })
$('marcarTodos').addEventListener('click', async () => {
  const livres = carros.filter((c) => c.status !== 'publicado')
  const v = !livres.every((c) => c.marcado)
  livres.forEach((c) => { c.marcado = v })
  await salvar(); desenhar()
})
