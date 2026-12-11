// Robô de anúncio OLX — roda DENTRO da aba www2.olx.com.br/desapega.
// Injetado pelo painel (olx.js) via chrome.scripting. Recebe um carro e anda
// pelas telas do "Desapega" (mapeadas em README-OLX-ANUNCIO.md) até a tela de
// PREÇO. ⚠️ O "Continuar" do preço é o que PUBLICA: só é clicado com
// publicar=true. A tela de destaques (outro domínio) é tratada pelo painel.
;(() => {
  if (window.__olxRobo) return
  window.__olxRobo = true

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const visivel = (el) => !!el && !!(el.offsetParent || el.getClientRects().length)
  const txt = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim()
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const progresso = (texto) => { try { chrome.runtime.sendMessage({ type: 'olxProgresso', texto }) } catch {} }

  async function esperar(fn, ms = 20000, passo = 300) {
    const fim = Date.now() + ms
    while (Date.now() < fim) {
      try { const v = fn(); if (v) return v } catch {}
      await sleep(passo)
    }
    return null
  }

  function setValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }

  const botoes = () => [...document.querySelectorAll('button')].filter(visivel)
  const botaoTexto = (t) => botoes().find((b) => txt(b) === t)
  const continuarBtn = () => botoes().find((b) => txt(b) === 'Continuar' && b.classList.contains('olx-core-button--primary'))
    || botoes().find((b) => txt(b) === 'Continuar')

  async function continuar(ms = 20000) {
    const b = await esperar(() => { const x = continuarBtn(); return x && !x.disabled ? x : null }, ms)
    if (!b) throw new Error('o botão Continuar não habilitou (campo obrigatório faltando?)')
    b.click()
  }

  function chip(texto) {
    return [...document.querySelectorAll('button.olx-core-chip')].filter(visivel).find((c) => txt(c) === texto)
  }
  async function marcarChip(texto) {
    const c = chip(texto)
    if (c && c.getAttribute('data-selected') !== 'true') { c.click(); await sleep(150) }
  }

  // Avisos que a OLX abre no meio do caminho e só pedem para seguir em frente
  // (ex.: "Adicione mais fotos…" quando há menos de 6 fotos).
  const SEGUIR = ['Continuar sem adicionar']
  function fecharAvisos() {
    const b = SEGUIR.map(botaoTexto).find(Boolean)
    if (b) { b.click(); return true }
    return false
  }

  // Telefone NUNCA aparece no anúncio: acha qualquer checkbox/switch cujo rótulo
  // fale de telefone e deixa no estado "escondido".
  async function esconderTelefone() {
    const els = [...document.querySelectorAll('input[type=checkbox], [role=switch], [role=checkbox]')]
    for (const el of els) {
      const lbl = (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest('label')
      // OLX: switch "Exibir meu telefone no anúncio" (deve ficar desligado) ou
      // checkbox "Ocultar meu telefone neste anúncio" (deve ficar marcado)
      let rot = el.getAttribute('aria-label') || txt(lbl) || ''
      if (!rot) { let p = el.parentElement; for (let i = 0; i < 3 && p && txt(p).length < 4; i++) p = p.parentElement; rot = txt(p).slice(0, 160) }
      const r = semAcento(rot)
      if (!/telefone|celular|whats/.test(r)) continue
      const ligado = el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true'
      const querLigado = /ocultar|esconder|nao (mostrar|exibir)|privad/.test(r)
      if (ligado !== querLigado) { (el.matches('input') && !visivel(el) && lbl ? lbl : el).click(); await sleep(300); progresso(`telefone escondido (${rot.slice(0, 60)})`) }
    }
  }

  const titulos = () => [...document.querySelectorAll('h1, h2, h3')].filter(visivel).map(txt).join(' | ')

  // Qual tela está na frente? A ordem importa (modal por cima da placa; preço antes de tudo).
  function tela() {
    if ([...document.querySelectorAll('button.model-card')].some(visivel)) return 'modelos'
    if (visivel(document.getElementById('price')) || botaoTexto('Inserir preço manual')) return 'preco'
    if (visivel(document.getElementById('zipcode'))) return 'cep'
    if (visivel(document.getElementById('body-text-area'))) return 'descricao'
    if (document.getElementById('lastStepImageInput')) return 'fotos'
    if (document.querySelector('input[type=file][aria-label="Enviar vídeo"]') || /Adicione um v[íi]deo/i.test(titulos())) return 'video'
    if (botaoTexto('Combinado, vamos continuar')) return 'intro2'
    if (chip('IPVA pago')) return 'mais'
    if (chip('Airbag')) return 'itens'
    if (visivel(document.getElementById('mileage'))) return 'km'
    if (visivel(document.getElementById('cartype')) || visivel(document.getElementById('gearbox'))) return 'tecnicos'
    if (visivel(document.getElementById('digit-0'))) return 'placa'
    if (botaoTexto('Entendi, vamos começar')) return 'intro1'
    if ([...document.querySelectorAll('div.subcategory-item')].some(visivel)) return 'subcategoria'
    if (document.querySelector('[aria-label^="Selecionar categoria Automóveis"]')) return 'categoria'
    // Tela nova que a OLX marcou como opcional: só seguir.
    if (/\(opcional\)/i.test(titulos()) && continuarBtn()) return 'opcional'
    return null
  }

  const ITENS = [
    // null = sempre marca (todo seminovo recente tem)
    ['Airbag', null],
    ['Ar Condicionado', null],
    ['Trava elétrica', null],
    ['Vidro elétrico', null],
    ['Alarme', /alarme/],
    ['Camera de ré', /camera de re/],
    ['Sensor de ré', /sensor(es)? de (re|estacionamento)/],
    ['Teto Solar', /teto solar|teto panoramico/],
    ['Bancos de Couro', /couro/],
    ['Conexão USB', /usb|multimidia|carplay/],
    ['Volante multifuncional', /multifuncional/],
    ['Interface Bluetooth', /bluetooth|multimidia|carplay|android auto/],
    ['Som', /\bsom\b|multimidia|radio/],
    ['Computador de bordo', /computador de bordo|painel digital/],
    ['Navegador GPS', /gps|navegador/],
    ['Controle automático de velocidade', /piloto automatico|controle de cruzeiro|cruise|controle automatico de velocidade/],
    ['Tração 4x4', /4x4|\bawd\b|quattro|4wd/],
    ['Rodas de liga leve', /liga leve/],
  ]
  const MAIS = [
    ['IPVA pago', /ipva[^\n]{0,15}pago/],
    ['Com chave reserva', /duas chaves|chave reserva|2 chaves/],
    ['Com manual', /manual do proprietario|com manual/],
    ['Único dono', /unico dono/],
    ['Revisões feitas em concessionária', /revis[oõ]es? (feitas )?(em|na) concessionaria/],
  ]

  function escolherModelo(carro) {
    const cards = [...document.querySelectorAll('button.model-card')].filter(visivel)
    if (cards.length <= 1) return cards[0]
    const alvo = semAcento(`${carro.titulo || ''} ${carro.pasta || ''}`).split(/[^a-z0-9.]+/).filter((w) => w.length > 1)
    let melhor = cards[0], nota = -1
    for (const c of cards) {
      const t = semAcento(txt(c))
      const n = alvo.reduce((s, w) => s + (t.includes(w) ? 1 : 0), 0)
      if (n > nota) { nota = n; melhor = c }
    }
    return melhor
  }

  async function enviarFotos(fotos) {
    const input = document.getElementById('lastStepImageInput')
    const dt = new DataTransfer()
    for (let i = 0; i < fotos.length; i++) {
      const blob = await (await fetch(fotos[i].dataUrl)).blob()
      dt.items.add(new File([blob], fotos[i].nome, { type: blob.type || 'image/jpeg' }))
    }
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    progresso(`Subindo ${fotos.length} fotos…`)
    const ok = await esperar(() => document.querySelectorAll('button.image-item-button').length >= fotos.length, 180000, 1000)
    if (!ok) throw new Error(`só ${document.querySelectorAll('button.image-item-button').length} de ${fotos.length} fotos subiram`)
    await garantirFotos(fotos)
  }

  // ---- conferência das fotos: nada de "Erro ao carregar" nem rodinha girando ----
  const ERRO_FOTO = /erro ao carregar esta imagem/i
  function quadroDe(el) {
    // sobe até o quadro da foto (o que tem o botão ⋮ / image-item-button)
    let p = el
    for (let i = 0; i < 8 && p; i++, p = p.parentElement) {
      if (p.querySelector?.('button.image-item-button') || p.matches?.('[class*=image-item]')) return p
    }
    return el.parentElement
  }
  function fotosComErro() {
    const nos = [...document.querySelectorAll('p, span, div')].filter((e) => visivel(e) && ERRO_FOTO.test(e.textContent || '') && e.children.length === 0)
    return [...new Set(nos.map(quadroDe))].filter(Boolean)
  }
  function fotosCarregando() {
    // grade das fotos = ancestral comum dos quadros
    const q = document.querySelector('button.image-item-button')
    let area = q ? quadroDe(q).parentElement : null
    while (area && area.querySelectorAll('button.image-item-button').length < document.querySelectorAll('button.image-item-button').length) area = area.parentElement
    if (!area) return 0
    // rodinha = qualquer elemento visível animado na grade
    const animados = [...area.querySelectorAll('svg, svg *, div, span')].filter((e) => visivel(e) && getComputedStyle(e).animationName !== 'none').length
    if (animados) return animados
    return [...area.querySelectorAll('[role=progressbar], [class*=spinner], [class*=Spinner], [class*=loading], [class*=Loading]')].filter(visivel).length
  }
  function numeroDoQuadro(q) {
    if (/foto de capa/i.test(txt(q))) return 1
    const m = txt(q).match(/^\s*(\d{1,2})\b/) || txt(q).match(/\b(\d{2})\b/)
    return m ? Number(m[1]) : 0
  }
  async function excluirQuadro(q) {
    const menu = q.querySelector('button.image-item-button') || [...q.querySelectorAll('button')].find(visivel)
    if (!menu) return false
    menu.click(); await sleep(600)
    const opc = [...document.querySelectorAll('button, li, [role=menuitem], a')].filter(visivel)
      .find((b) => /^(excluir|remover|apagar|deletar)( foto| imagem)?$/i.test(txt(b)))
    if (!opc) { document.body.click(); return false }
    opc.click(); await sleep(800)
    const conf = [...document.querySelectorAll('button')].filter(visivel).find((b) => /^(excluir|remover|sim|confirmar)$/i.test(txt(b)))
    if (conf) { conf.click(); await sleep(800) }
    return true
  }
  async function garantirFotos(fotos) {
    for (let ciclo = 0; ciclo < 3; ciclo++) {
      // 1) espera as rodinhas e vai clicando "Tentar novamente" nas que deram erro
      for (let rodada = 0; rodada < 6; rodada++) {
        await esperar(() => fotosCarregando() === 0, 60000, 1000)
        const erros = fotosComErro()
        if (!erros.length) { progresso('Todas as fotos carregaram.'); return }
        progresso(`${erros.length} foto(s) com erro — tentando de novo (${rodada + 1})`)
        for (const q of erros) {
          const b = [...q.querySelectorAll('button, a, span')].find((x) => visivel(x) && /^tentar novamente$/i.test(txt(x)))
          b?.click(); await sleep(400)
        }
        await sleep(6000)
      }
      // 2) ainda com erro: apaga essas e sobe as mesmas fotos de novo
      const erros = fotosComErro()
      const nums = erros.map(numeroDoQuadro).filter((n) => n >= 1 && n <= fotos.length)
      progresso(`Apagando ${erros.length} foto(s) que não carregaram e subindo de novo…`)
      for (const q of erros) await excluirQuadro(q)
      await sleep(1500)
      const reenviar = (nums.length ? nums.map((n) => fotos[n - 1]) : []).filter(Boolean)
      if (reenviar.length) {
        const input = document.getElementById('lastStepImageInput')
        const dt = new DataTransfer()
        for (const f of reenviar) {
          const blob = await (await fetch(f.dataUrl)).blob()
          dt.items.add(new File([blob], f.nome, { type: blob.type || 'image/jpeg' }))
        }
        input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(4000)
      }
    }
    // última conferência: o que sobrou com erro sai do anúncio
    await esperar(() => fotosCarregando() === 0, 60000, 1000)
    const resto = fotosComErro()
    for (const q of resto) await excluirQuadro(q)
    if (fotosComErro().length) throw new Error('fotos com erro de carregamento não saíram')
    const total = document.querySelectorAll('button.image-item-button').length
    if (total < 6) throw new Error(`só ${total} fotos carregaram`)
    progresso(`Fotos ok (${total}).`)
  }

  async function anunciar(carro, publicar, responder) {
    const desc = semAcento(carro.descricao)
    const feito = {}
    let anterior = null, repet = 0
    for (let volta = 0; volta < 80; volta++) {
      if (fecharAvisos()) { await sleep(1500); continue }
      const t = await esperar(tela, 25000)
      await esconderTelefone()
      if (!t) {
        const h = titulos().slice(0, 200)
        throw new Error(`tela não reconhecida${h ? `: "${h}"` : ''}`)
      }
      if (t === anterior) { if (++repet > 4) throw new Error(`parado na tela "${t}"`) } else repet = 0
      anterior = t
      progresso(`Tela: ${t}`)
      switch (t) {
        case 'categoria':
          document.querySelector('[aria-label^="Selecionar categoria Automóveis"]').click(); break
        case 'subcategoria': {
          const s = [...document.querySelectorAll('div.subcategory-item')].filter(visivel).find((d) => txt(d).includes('Carros, vans e utilitários'))
          if (!s) throw new Error('subcategoria "Carros, vans e utilitários" não apareceu')
          s.click(); break
        }
        case 'intro1': botaoTexto('Entendi, vamos começar').click(); break
        case 'placa': {
          const placa = String(carro.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
          if (placa.length !== 7) throw new Error('placa inválida ou faltando')
          for (let i = 0; i < 7; i++) {
            const el = document.getElementById(`digit-${i}`)
            el.focus(); setValue(el, placa[i]); await sleep(120)
          }
          await continuar()
          // Espera o modal de versão (ou um erro de placa).
          const r = await esperar(() => [...document.querySelectorAll('button.model-card')].some(visivel) ? 'ok'
            : (/n[ãa]o encontramos|placa inv[áa]lida/i.test(document.body.innerText) ? 'erro' : null), 25000)
          if (r === 'erro') throw new Error('a OLX não encontrou o veículo por essa placa')
          break
        }
        case 'modelos': {
          const c = escolherModelo(carro)
          c.click(); await sleep(400)
          progresso(`Versão: ${txt(c).slice(0, 80)}`)
          const b = await esperar(() => { const x = document.getElementById('models-modal-confirm-button'); return x && !x.disabled ? x : null }, 10000)
          if (!b) throw new Error('não deu para confirmar a versão')
          b.click(); break
        }
        case 'tecnicos': await continuar(); break
        case 'km': {
          const km = String(carro.km || '').replace(/\D/g, '')
          if (!km) throw new Error('quilometragem faltando')
          setValue(document.getElementById('mileage'), km); await sleep(400)
          await continuar(); break
        }
        case 'itens':
          for (const [nome, re] of ITENS) if (!re || re.test(desc)) await marcarChip(nome)
          await continuar(); break
        case 'mais':
          for (const [nome, re] of MAIS) if (re.test(desc)) await marcarChip(nome)
          { const q = document.getElementById('1'); if (q && !q.checked) q.click() } // Veículo quitado
          await continuar(); break
        case 'intro2': botaoTexto('Combinado, vamos continuar').click(); break
        case 'fotos':
          if (!feito.fotos) { await enviarFotos(carro.fotos); feito.fotos = true }
          await continuar(60000); break
        case 'video': case 'opcional': await continuar(); break
        case 'descricao': {
          const ta = document.getElementById('body-text-area')
          setValue(ta, String(carro.descricao || '').slice(0, 6000)); await sleep(500)
          await continuar(); break
        }
        case 'cep': {
          const cep = String(carro.cep || '').replace(/\D/g, '')
          if (cep.length !== 8) throw new Error('CEP inválido')
          const el = document.getElementById('zipcode')
          setValue(el, ''); await sleep(200)
          setValue(el, cep); await sleep(2500)
          await continuar(); break
        }
        case 'preco': {
          if (!visivel(document.getElementById('price'))) { botaoTexto('Inserir preço manual')?.click(); await sleep(600) }
          const el = await esperar(() => { const x = document.getElementById('price'); return visivel(x) ? x : null }, 8000)
          if (!el) throw new Error('campo de preço manual não apareceu')
          const preco = String(carro.preco || '').replace(/\D/g, '')
          if (!preco) throw new Error('preço faltando')
          setValue(el, preco); await sleep(500)
          if (el.value.replace(/\D/g, '') !== preco) throw new Error(`preço não ficou certo (${el.value})`)
          const troca = document.getElementById('toggle-switch-label-exchange') || document.querySelector('input[name=exchange]')
          if (troca && !!carro.troca !== troca.checked) { troca.click(); await sleep(300) }
          await esconderTelefone()
          if (!publicar) { responder({ ok: true, fase: 'revisao' }); return }
          const b = await esperar(() => { const x = continuarBtn(); return x && !x.disabled ? x : null }, 10000)
          if (!b) throw new Error('Continuar do preço não habilitou')
          await esconderTelefone()
          responder({ ok: true, fase: 'publicando' })
          await sleep(600); b.click()
          // se em 8 s ainda estiver no preço, clica de novo (o 1º clique às vezes não pega)
          for (let i = 0; i < 3; i++) {
            await sleep(8000)
            const x = continuarBtn()
            if (!x || tela() !== 'preco') break
            if (!x.disabled) x.click()
          }
          return
        }
      }
      // espera a tela mudar (ou um aviso aparecer) antes de reavaliar
      await esperar(() => tela() !== t || SEGUIR.some(botaoTexto), 15000)
      await sleep(500)
    }
    throw new Error('fluxo longo demais (mais de 80 passos)')
  }

  // Edição de anúncio já publicado (rodízio de CEP): formulário único da OLX.
  // Responde ANTES de clicar em "Editar anúncio" (a página navega em seguida).
  async function trocarCep(cep, responder) {
    cep = String(cep || '').replace(/\D/g, '')
    if (cep.length !== 8) throw new Error('CEP inválido')
    // o formulário só está pronto quando o CEP atual já veio preenchido
    // ⚠️ o campo de CEP é RECRIADO pela OLX a cada mudança: sempre buscar de novo
    // pelo id e nunca apagar antes (apagar gera um campo novo e o valor some).
    const Z = () => document.getElementById('zipcode')
    const z0 = await esperar(() => { const x = Z(); return x && x.value.replace(/\D/g, '').length === 8 ? x : null }, 45000)
    if (!z0) throw new Error('o formulário de edição não carregou (CEP vazio)')
    if (!(await esperar(() => document.getElementById('ad_insertion_submit_button'), 15000))) throw new Error('botão "Editar anúncio" não apareceu')
    await esperar(() => !fotosCarregando(), 30000)
    await sleep(3000)
    const antes = z0.value.replace(/\D/g, '')
    const local = () => [...document.querySelectorAll('body *')].filter((e) => e.childElementCount === 0 && visivel(e) && / - [A-Z]{2}$/.test(txt(e))).map(txt).join(' | ')
    const erroCampo = () => [...document.querySelectorAll('body *')].some((e) => e.childElementCount === 0 && visivel(e) && /campo obrigat[óo]rio|CEP (deve|inv[áa]lido|n[ãa]o encontrado)/i.test(txt(e)))
    let ok = false
    for (let t = 0; t < 3 && !ok; t++) {
      const z = Z()
      z.scrollIntoView({ block: 'center' }); z.focus(); z.select()
      if (!document.execCommand('insertText', false, cep)) setValue(z, cep)
      await sleep(3500) // a OLX busca o bairro/cidade do CEP
      ok = Z()?.value.replace(/\D/g, '') === cep && !!local() && !erroCampo()
    }
    if (!ok) throw new Error(`o CEP ${cep} não ficou no campo (está "${Z()?.value || ''}"${erroCampo() ? ', com erro' : ''})`)
    await esconderTelefone()
    progresso(`CEP ${antes} → ${cep} (${local()}); salvando a edição…`)
    responder({ ok: true, antes, local: local() })
    await sleep(500)
    document.getElementById('ad_insertion_submit_button').click()
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg?.type === 'olxTrocarCep') {
      let r = false
      const resp = (x) => { if (!r) { r = true; sendResponse(x) } }
      trocarCep(msg.cep, resp).catch((e) => resp({ ok: false, erro: String(e?.message || e) }))
      return true
    }
    if (msg?.type !== 'olxAnunciar') return
    let respondeu = false
    const responder = (r) => { if (!respondeu) { respondeu = true; sendResponse(r) } }
    anunciar(msg.carro, msg.publicar === true, responder)
      .then(() => responder({ ok: false, erro: 'terminou sem chegar ao preço' }))
      .catch((e) => responder({ ok: false, erro: String(e?.message || e), tela: tela() }))
    return true
  })
})()
