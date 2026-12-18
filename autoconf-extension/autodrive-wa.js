// =============================================================================
// autodrive-wa.js — telefone do cliente no AutoDrive abre na aba do WhatsApp
// Web que JÁ está aberta.
//
// Sem a extensão, clicar no telefone (lead, lista de leads, respostas prontas)
// abre o link oficial wa.me numa aba NOVA — e um segundo WhatsApp Web derruba
// a sessão da aba que já estava conectada. Aqui o clique é desviado para o
// service worker, que acha a aba do WhatsApp Web e abre a conversa nela (com o
// texto pronto no campo, quando houver — quem envia é sempre o vendedor).
//
// Só vale com o WhatsApp Web aberto no navegador: sem aba dele, o service
// worker abre o mesmo link de antes (comportamento original).
// =============================================================================

(() => {
  'use strict'
  if (window.__autodriveWaLoaded) return
  window.__autodriveWaLoaded = true

  /** Telefone e texto de um link do WhatsApp (wa.me, api.whatsapp.com/send, web.whatsapp.com/send). */
  function lerLink(href) {
    let u
    try { u = new URL(href, location.href) } catch { return null }
    let telefone = ''
    if (u.hostname === 'wa.me') telefone = u.pathname.replace(/\D/g, '')
    else if (/^(api|web)\.whatsapp\.com$/.test(u.hostname) && /\/send/.test(u.pathname)) telefone = String(u.searchParams.get('phone') || '').replace(/\D/g, '')
    else return null
    if (telefone.length < 10) return null
    return { telefone, texto: u.searchParams.get('text') || '' }
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null
    if (!a) return
    const alvo = lerLink(a.getAttribute('href') || '')
    if (!alvo) return
    // Extensão recarregada/atualizada: o contexto desta página morreu. Deixa o
    // link seguir normal (aba nova) em vez de engolir o clique.
    if (!chrome?.runtime?.id) return
    e.preventDefault()
    const href = a.href
    try {
      chrome.runtime.sendMessage(
        { type: 'autodriveAbrirWhatsapp', telefone: alvo.telefone, texto: alvo.texto, nome: a.dataset.waNome || '', href },
        (r) => {
          if (chrome.runtime.lastError || !r) { window.open(href, '_blank', 'noopener'); return }
          if (!r.ok && r.error) window.alert(`WhatsApp: ${r.error}`)
        },
      )
    } catch {
      window.open(href, '_blank', 'noopener')
    }
  }, true)
})()
