// Progressive Web App support, loaded by every page:
// - registers the service worker (sw.js) so the app can be installed,
// - shows an "Install app" banner when the browser allows installing,
// - on iPhone/iPad (no install prompt) explains "Share → Add to Home Screen".
const DISMISS_KEY = 'echallan-install-dismissed'
let deferredPrompt = null
const listeners = new Set()

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true

export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** True when an install button would do something useful on this device. */
export const canInstall = () => !isStandalone() && (Boolean(deferredPrompt) || isIOS())

/** Run fn whenever installability changes (used by the sidebar button). */
export function onInstallChange(fn) {
  listeners.add(fn)
  fn(canInstall())
}
const notify = () => listeners.forEach((fn) => fn(canInstall()))

export async function promptInstall() {
  if (deferredPrompt) {
    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }))
    deferredPrompt = null
    notify()
    hideBanner()
    return outcome
  }
  if (isIOS()) showIOSHelp()
  return 'ios-help'
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname)
  if (!secure) return
  navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Service worker not registered', error))
}

// ------------------------------------------------------------------ banner --
function banner() {
  return document.getElementById('installBanner')
}

function hideBanner() {
  banner()?.remove()
}

function showBanner() {
  if (banner() || isStandalone() || localStorage.getItem(DISMISS_KEY)) return
  const el = document.createElement('div')
  el.id = 'installBanner'
  el.className = 'install-banner'
  el.innerHTML = `
    <img src="assets/icons/icon-192.png" alt="" width="40" height="40" />
    <div class="install-text"><strong>Install E-Challan</strong><span>Open it from your home screen like an app.</span></div>
    <button class="btn btn-primary btn-sm" data-install>Install</button>
    <button class="icon-btn" data-dismiss aria-label="Not now">&times;</button>`
  el.querySelector('[data-install]').addEventListener('click', () => promptInstall())
  el.querySelector('[data-dismiss]').addEventListener('click', () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()))
    hideBanner()
  })
  document.body.append(el)
}

function showIOSHelp() {
  if (document.getElementById('iosHelp')) return
  const el = document.createElement('div')
  el.id = 'iosHelp'
  el.className = 'modal-overlay'
  el.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>Install on iPhone / iPad</h3><button class="icon-btn" data-close aria-label="Close">&times;</button></div>
      <div class="modal-body stack">
        <ol class="steps">
          <li>Open this page in <b>Safari</b>.</li>
          <li>Tap the <b>Share</b> button <span aria-hidden="true">(square with an arrow ↑)</span>.</li>
          <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </ol>
        <p class="small muted">E-Challan then opens full-screen from its icon, like a normal app.</p>
      </div>
    </div>`
  el.addEventListener('click', (event) => {
    if (event.target === el || event.target.closest('[data-close]')) el.remove()
  })
  document.body.append(el)
}

// ------------------------------------------------------------------- setup --
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault() // we show our own banner instead of the browser's mini-bar
  deferredPrompt = event
  notify()
  if (document.body) showBanner()
  else window.addEventListener('DOMContentLoaded', showBanner, { once: true })
})

window.addEventListener('appinstalled', () => {
  deferredPrompt = null
  notify()
  hideBanner()
})

registerServiceWorker()

// iPhone users never get beforeinstallprompt: offer the help banner once.
if (isIOS() && !isStandalone()) {
  const start = () => setTimeout(showBanner, 2500)
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}
