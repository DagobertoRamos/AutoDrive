// =============================================================================
// unidas-login.js — login automático da Ficha Única (conta Microsoft).
//
// Roda na tela /login da Ficha Única e no login.microsoftonline.com, mas só age
// nas abas que o background marcou como "login da Ficha Única" (a que veio do
// vendaseminovos). Nas outras abas da Microsoft não faz nada.
//
//   /login da Ficha Única → clica "Login conta Microsoft"
//   Escolha uma conta     → clica a conta salva
//   E-mail / Senha        → preenche e avança (senha recusada = para e avisa)
//   Duas etapas (número)  → manda o número para o AutoDrive ("confirme o login
//                           com o código XX") e espera a aprovação no celular
//   Pedido expirou        → pede outro (até 2 vezes) e avisa o número novo
//   Continuar conectado?  → marca "não mostrar de novo" e clica Sim
// Login e senha ficam só neste PC (chrome.storage.local).
//
// 0.74.0 — duas travas corrigidas:
//   • na volta da Microsoft a Ficha Única apaga o "?code=" do endereço e ainda
//     leva alguns segundos para entrar; clicar no botão nessa hora recomeçava o
//     login e gastava as 3 tentativas. Agora espera a entrada terminar;
//   • a Microsoft só troca de tela (e-mail → senha) quando a animação termina, e
//     em aba de segundo plano o Chrome não roda animação. Agora o fim da
//     animação é avisado pela extensão quando a aba está escondida.
// =============================================================================
(() => {
  'use strict'
  if (window.__adUnidasLoginLoaded) return
  window.__adUnidasLoginLoaded = true

  const MS = /login\.microsoftonline\.com$/.test(location.hostname)
  const send = (msg) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r || null) }) } catch (e) { resolve(null) }
  })
  // o campo de senha "fantasma" (moveOffScreen/aria-hidden) da tela de e-mail não conta
  const visivel = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && !el.classList.contains('moveOffScreen')

  /**
   * Aba escondida: a Microsoft fica presa esperando a animação de troca de tela.
   * Avisa que ela terminou (com a tela parada o aviso não tem efeito).
   */
  function destravarAnimacao() {
    if (!document.hidden) return
    document.querySelector('#lightbox')?.dispatchEvent(new Event('animationend', { bubbles: true }))
  }

  function digitar(input, valor) {
    input.focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, valor)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  let ultimaAcao = 0, ultimoNumero = '', reenvios = 0, avisouAprovar = false, avisouCodigo = false, parado = false
  const agir = (fn) => { ultimaAcao = Date.now(); fn() }

  async function passoMicrosoft(ctx) {
    if (parado || Date.now() - ultimaAcao < 2500) return
    const email = ctx.email, senha = ctx.senha

    // Senha ou e-mail recusados: não insiste (evita bloquear a conta).
    const erroSenha = texto('#passwordError') || texto('#i0118Error')
    const erroEmail = texto('#usernameError')
    if (erroSenha || erroEmail) {
      parado = true
      await send({ type: 'unidasLoginEvento', evento: 'RECUSADO', mensagem: (erroSenha || erroEmail).slice(0, 200) })
      return
    }

    // Escolha uma conta
    const tiles = q('#tilesHolder')
    if (tiles) {
      const alvo = [...tiles.querySelectorAll('[data-test-id]')].find((t) => (t.getAttribute('data-test-id') || '').toLowerCase() === email.toLowerCase())
      const outra = q('#otherTile') || q('#otherTileText')
      if (alvo) return agir(() => alvo.click())
      if (outra) return agir(() => outra.click())
    }

    // E-mail
    const inEmail = q('input[name="loginfmt"]')
    if (inEmail) {
      if (!email) return
      return agir(() => { digitar(inEmail, email); setTimeout(() => q('#idSIButton9')?.click(), 400) })
    }

    // Senha
    const inSenha = q('input[name="passwd"]')
    if (inSenha) {
      if (!senha) return
      return agir(() => { digitar(inSenha, senha); setTimeout(() => q('#idSIButton9')?.click(), 400) })
    }

    // Duas etapas: escolher "aprovar no app" quando a Microsoft pergunta o método
    const provas = q('#idDiv_SAOTCS_Proofs')
    if (provas) {
      const app = provas.querySelector('[data-value="PhoneAppNotification"]') || provas.querySelector('[data-value="PhoneAppOTP"]') || provas.querySelector('[role="button"], .table')
      if (app) return agir(() => app.click())
    }

    // Duas etapas com número (Microsoft Authenticator)
    const numero = texto('#idRichContext_DisplaySign').replace(/\D/g, '')
    if (numero && numero !== ultimoNumero) {
      ultimoNumero = numero
      ultimaAcao = Date.now()
      await send({ type: 'unidasLoginEvento', evento: 'MFA', codigo: numero })
      return
    }
    // Aprovação sem número
    if (!numero && !avisouAprovar && (q('#idDiv_SAOTCAS_Title') || q('#idDiv_SAOTCAS_Description'))) {
      avisouAprovar = true; ultimaAcao = Date.now()
      await send({ type: 'unidasLoginEvento', evento: 'MFA', codigo: '' })
      return
    }

    // Código digitado (SMS / app): a extensão não tem o código — avisa uma vez
    if (q('#idTxtBx_SAOTCC_OTC') && !avisouCodigo) {
      avisouCodigo = true; ultimaAcao = Date.now()
      await send({ type: 'unidasLoginEvento', evento: 'CODIGO_MANUAL' })
      return
    }

    // Pedido expirou / foi negado: pede outro (até 2 vezes)
    const reenviar = q('#idA_SAASTO_Resend') || q('#idA_SAASDS_Resend')
    if (reenviar) {
      if (reenvios >= 2) { parado = true; await send({ type: 'unidasLoginEvento', evento: 'MFA_EXPIROU' }); return }
      reenvios++; ultimoNumero = ''; avisouAprovar = false
      return agir(() => reenviar.click())
    }

    // Continuar conectado?
    const kmsi = document.querySelector('#KmsiCheckboxField')
    if (kmsi && visivel(q('#idSIButton9'))) {
      return agir(() => { if (!kmsi.checked) kmsi.click(); setTimeout(() => q('#idSIButton9')?.click(), 300) })
    }
  }

  // Voltou da Microsoft nesta carga da página? (o endereço original guarda o ?code=
  // mesmo depois que o site o apaga da barra)
  const voltouDaMicrosoft = () => { try { return /[?&]code=/.test(performance.getEntriesByType('navigation')[0].name) } catch (e) { return false } }
  const ESPERA_ENTRADA = 45_000

  async function passoFichaUnica() {
    if (Date.now() - ultimaAcao < 15000) return
    // ainda concluindo a entrada: clicar agora recomeçaria o login do zero
    if (voltouDaMicrosoft() && performance.now() < ESPERA_ENTRADA) return
    const btn = [...document.querySelectorAll('button')].find((b) => /conta microsoft/i.test(b.textContent || '') && visivel(b))
    if (!btn) return
    ultimaAcao = Date.now()
    // o background limita as tentativas (evita laço se a Microsoft não deixar entrar)
    const ctx = await send({ type: 'unidasLoginCtx', clicar: true })
    if (ctx && ctx.ok) btn.click()
  }

  async function iniciar() {
    if (!MS) {
      // Ficha Única é SPA: a tela de login pode aparecer sem recarregar a página.
      setInterval(async () => {
        if (!/^\/login/.test(location.pathname) || /[?&]code=/.test(location.search)) return
        await passoFichaUnica().catch(() => {})
      }, 2000)
      return
    }
    const ctx = await send({ type: 'unidasLoginCtx' })
    if (!ctx || !ctx.ok) return // aba que não é do login da Ficha Única, ou login automático desligado
    const fim = Date.now() + 6 * 60_000
    const tick = async () => {
      if (Date.now() > fim || parado) return
      try { destravarAnimacao(); await passoMicrosoft(ctx) } catch (e) { /* tela mudou no meio: tenta no próximo ciclo */ }
      setTimeout(tick, 1000)
    }
    setTimeout(tick, 1500)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar)
  else iniciar()
})()
