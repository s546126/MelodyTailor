window.setTimeout(() => {
  if (window.__melodyReady) return
  const boot = document.getElementById('boot')
  if (!boot) return
  boot.hidden = false
  boot.className = 'boot is-error'
  boot.textContent = 'The phrase engine did not load. From the repository root run node studio/serve.mjs and open the printed local address. Opening this file directly keeps the modules from starting.'
}, 4000)
