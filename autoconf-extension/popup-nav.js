// Navegação por abas do popup (só visual; os IDs que o popup.js usa não mudam).
;(() => {
  const abrir = (nome) => {
    document.querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome))
    document.querySelectorAll('[data-painel]').forEach((p) => p.classList.toggle('ativo', p.dataset.painel === nome))
    try { localStorage.setItem('popupAba', nome) } catch {}
  }
  document.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => abrir(b.dataset.aba)))
  document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => abrir(b.dataset.ir)))
  let inicial = 'inicio'
  try { inicial = localStorage.getItem('popupAba') || 'inicio' } catch {}
  if (!document.querySelector(`[data-painel="${inicial}"]`)) inicial = 'inicio'
  abrir(inicial)
  try { document.getElementById('versaoExt').textContent = 'v' + chrome.runtime.getManifest().version } catch {}
})()
