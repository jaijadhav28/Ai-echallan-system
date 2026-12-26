// Shared page chrome: auth guard, sidebar, top bar, open-alert badge and the
// background camera health check.
import { requireStaff, logout } from './auth.js'
import { db, collection, query, where, onSnapshot } from './firebase.js'
import { getSettings, checkCameraHealth } from './db.js'
import { DEFAULT_SETTINGS, ROLE_LABELS } from './constants.js'
import { esc, watchTables } from './ui.js'
import { onInstallChange, promptInstall } from './pwa.js'

// Phone bottom bar: the four most used screens; "More" opens the full menu.
const BOTTOM_NAV = [
  { href: 'dashboard.html', key: 'dashboard', label: 'Home', icon: '📊' },
  { href: 'camera.html', key: 'camera', label: 'Camera', icon: '📷' },
  { href: 'violations.html', key: 'violations', label: 'Violations', icon: '🚨' },
  { href: 'challans.html', key: 'challans', label: 'Challans', icon: '🧾' },
]

const NAV = [
  { href: 'dashboard.html', key: 'dashboard', label: 'Dashboard', icon: '📊' },
  { href: 'live.html', key: 'live', label: 'Live Monitoring', icon: '🖥️' },
  { href: 'camera.html', key: 'camera', label: 'Camera Station', icon: '📷' },
  { href: 'cameras.html', key: 'cameras', label: 'Cameras', icon: '🎥' },
  { href: 'violations.html', key: 'violations', label: 'Violations', icon: '🚨' },
  { href: 'challans.html', key: 'challans', label: 'Challans', icon: '🧾' },
  { href: 'vehicles.html', key: 'vehicles', label: 'Vehicles', icon: '🏍️' },
  { href: 'reports.html', key: 'reports', label: 'Reports', icon: '📈' },
  { href: 'alerts.html', key: 'alerts', label: 'Maintenance Alerts', icon: '🔧', badge: true },
  { href: 'rules.html', key: 'rules', label: 'Violation Rules', icon: '⚖️' },
  { href: 'users.html', key: 'users', label: 'Users', icon: '👥', adminOnly: true },
  { href: 'settings.html', key: 'settings', label: 'Settings', icon: '⚙️' },
]

export async function initPage({ key, title, adminOnly = false }) {
  const session = await requireStaff({ adminOnly })
  const { profile } = session
  const settings = await getSettings().catch(() => ({ ...DEFAULT_SETTINGS }))
  const isAdmin = profile.role === 'admin'

  document.title = `${title} · AI E-Challan`
  const app = document.getElementById('app')
  app.className = 'shell'
  app.innerHTML = `
    <aside class="sidebar">
      <div class="brand">
        <span class="brand-mark">AI</span>
        <div><strong>E-Challan</strong><small>${esc(settings.officeName)}</small></div>
      </div>
      <nav class="nav">
        ${NAV.filter((item) => !item.adminOnly || isAdmin)
          .map(
            (item) => `<a href="${item.href}" class="${item.key === key ? 'active' : ''}">
              <span class="nav-icon">${item.icon}</span><span>${esc(item.label)}</span>
              ${item.badge ? '<span class="badge" data-alert-badge hidden>0</span>' : ''}
            </a>`,
          )
          .join('')}
      </nav>
      <div class="sidebar-foot">
        <button class="nav-btn" data-install hidden><span class="nav-icon">📲</span><span>Install app</span></button>
        <div class="sidebar-user">
          <strong>${esc(profile.name || profile.userId)}</strong>
          <small>${esc(profile.userId)} · ${esc(ROLE_LABELS[profile.role] || profile.role)}</small>
        </div>
        <button class="nav-btn" data-logout><span class="nav-icon">🚪</span><span>Log out</span></button>
      </div>
    </aside>
    <div class="sidebar-backdrop"></div>
    <div class="main">
      <header class="topbar">
        <button class="menu-btn" aria-label="Open menu">☰</button>
        <h1>${esc(title)}</h1>
        <div class="user-chip">
          <div class="user-text"><strong>${esc(profile.name || profile.userId)}</strong>
            <small>${esc(profile.userId)} · ${esc(ROLE_LABELS[profile.role] || profile.role)}</small></div>
          <button class="btn btn-ghost btn-sm" data-logout>Log out</button>
        </div>
      </header>
      <main class="content" id="content"></main>
    </div>
    <nav class="bottom-nav" aria-label="Main">
      ${BOTTOM_NAV.map(
        (item) => `<a href="${item.href}" class="${item.key === key ? 'active' : ''}"><span class="bn-icon">${item.icon}</span><span>${item.label}</span></a>`,
      ).join('')}
      <button type="button" class="${BOTTOM_NAV.some((item) => item.key === key) ? '' : 'active'}" data-more>
        <span class="bn-icon">☰<span class="badge bn-badge" data-alert-badge hidden>0</span></span><span>More</span>
      </button>
    </nav>`
  document.body.classList.add('has-bottom-nav')

  const setMenu = (open) => document.body.classList.toggle('sidebar-open', open)
  app.querySelector('.menu-btn').addEventListener('click', () => setMenu(true))
  app.querySelector('[data-more]').addEventListener('click', () => setMenu(!document.body.classList.contains('sidebar-open')))
  app.querySelector('.sidebar-backdrop').addEventListener('click', () => setMenu(false))
  app.querySelectorAll('.nav a').forEach((link) => link.addEventListener('click', () => setMenu(false)))
  document.addEventListener('keydown', (event) => event.key === 'Escape' && setMenu(false))
  app.querySelectorAll('[data-logout]').forEach((button) =>
    button.addEventListener('click', async () => {
      await logout()
      location.replace('index.html')
    }),
  )
  const installButton = app.querySelector('[data-install]')
  onInstallChange((available) => (installButton.hidden = !available))
  installButton.addEventListener('click', () => {
    setMenu(false)
    promptInstall()
  })

  watchTables(document.body) // body, so tables in pop-up dialogs are covered too
  watchOpenAlerts(app)
  startHealthCheck(settings)

  return { ...session, settings, isAdmin, main: app.querySelector('#content') }
}

function watchOpenAlerts(root) {
  const badges = [...root.querySelectorAll('[data-alert-badge]')]
  if (!badges.length) return
  onSnapshot(
    query(collection(db, 'alerts'), where('status', '==', 'OPEN')),
    (snap) => {
      for (const badge of badges) {
        badge.textContent = String(snap.size)
        badge.hidden = snap.size === 0
      }
    },
    () => {},
  )
}

function startHealthCheck(settings) {
  const run = () => checkCameraHealth(settings).catch((error) => console.warn('Camera health check', error))
  setTimeout(run, 4000)
  setInterval(run, 60000)
}
