import {
  getSession,
  login,
  logout,
  sendReset,
  isSetupDone,
  createFirstAdmin,
  requestAccount,
} from '../auth.js'
import { $, esc, formToObject, setBusy, toast } from '../ui.js'

const root = document.getElementById('app')

const MESSAGES = {
  inactive: 'Your account is inactive or waiting for approval. Contact the administrator.',
  noprofile: 'This login has no E-Challan profile. Ask the administrator to add you.',
}

async function start() {
  const session = await getSession()
  if (session?.profile?.active) {
    location.replace('dashboard.html')
    return
  }
  if (session) await logout()

  let setupDone = true
  try {
    setupDone = await isSetupDone()
  } catch (error) {
    root.innerHTML = configProblem(error)
    return
  }
  render(setupDone ? 'login' : 'setup')
  const msg = new URLSearchParams(location.search).get('msg')
  if (msg && MESSAGES[msg]) showNotice(MESSAGES[msg], 'error')
}

function configProblem(error) {
  return `
    <div class="auth-page"><div class="auth-card">
      <h2>Firebase is not ready</h2>
      <p class="muted">The app could not read Firestore: <code>${esc(error.code || error.message)}</code></p>
      <ol class="small">
        <li>Firebase console → <b>Firestore Database</b> → create the database.</li>
        <li>Firestore → <b>Rules</b> → paste the contents of <code>web/firestore.rules</code> → Publish.</li>
        <li>Authentication → <b>Sign-in method</b> → enable <b>Email/Password</b>.</li>
        <li>Open this page through a web server (see README), not by double-clicking the file.</li>
      </ol>
      <button class="btn btn-primary" onclick="location.reload()">Try again</button>
    </div></div>`
}

function shell(content, tabs = '') {
  return `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <span class="brand-mark">AI</span>
          <div><h2>AI E-Challan</h2><p class="muted small">Camera detected traffic enforcement</p></div>
        </div>
        ${tabs}
        <div id="notice"></div>
        ${content}
      </div>
      <p class="auth-foot small muted">Vehicle owner? <a href="notice.html">Look up your challan</a></p>
    </div>`
}

function tabsHtml(active) {
  const tab = (key, label) =>
    `<button type="button" class="tab ${active === key ? 'active' : ''}" data-tab="${key}">${label}</button>`
  return `<div class="tabs">${tab('login', 'Log in')}${tab('forgot', 'Forgot password')}${tab('request', 'Request account')}</div>`
}

function showNotice(message, type = 'info') {
  const box = $('#notice')
  if (box) box.innerHTML = `<div class="${type === 'error' ? 'error-box' : 'info-box'}">${esc(message)}</div>`
}

function render(view) {
  if (view === 'setup') {
    root.innerHTML = shell(`
      <div class="info-box">First-time setup: create the <b>administrator</b> account. This screen appears only once.</div>
      <form id="form" class="stack">
        <div class="field"><label>Administrator User ID</label><input name="userId" required placeholder="ADMIN001" /></div>
        <div class="field"><label>Full name</label><input name="name" required /></div>
        <div class="field"><label>Email (used for password reset)</label><input name="email" type="email" required /></div>
        <div class="field"><label>Mobile number</label><input name="phone" inputmode="tel" /></div>
        <div class="field"><label>Password (min 8 characters)</label><input name="password" type="password" required minlength="8" /></div>
        <button class="btn btn-primary btn-block" type="submit">Create administrator</button>
      </form>`)
    $('#form').addEventListener('submit', async (event) => {
      event.preventDefault()
      const button = event.submitter
      setBusy(button, true, 'Creating…')
      try {
        await createFirstAdmin(formToObject(event.target))
        toast('Administrator created', 'success')
        location.replace('dashboard.html')
      } catch (error) {
        showNotice(error.message, 'error')
      } finally {
        setBusy(button, false)
      }
    })
    return
  }

  if (view === 'login') {
    root.innerHTML = shell(
      `<form id="form" class="stack">
        <div class="field"><label>User ID or email</label><input name="id" required autocomplete="username" placeholder="ADMIN001" /></div>
        <div class="field"><label>Password</label><input name="password" type="password" required autocomplete="current-password" /></div>
        <button class="btn btn-primary btn-block" type="submit">Log in</button>
      </form>`,
      tabsHtml('login'),
    )
    $('#form').addEventListener('submit', async (event) => {
      event.preventDefault()
      const button = event.submitter
      const data = formToObject(event.target)
      setBusy(button, true, 'Signing in…')
      try {
        await login(data.id, event.target.password.value)
        location.replace('dashboard.html')
      } catch (error) {
        showNotice(error.message, 'error')
        setBusy(button, false)
      }
    })
  }

  if (view === 'forgot') {
    root.innerHTML = shell(
      `<form id="form" class="stack">
        <p class="small muted">Firebase emails a reset link to the address on the account.</p>
        <div class="field"><label>User ID or email</label><input name="id" required /></div>
        <button class="btn btn-primary btn-block" type="submit">Send reset email</button>
      </form>`,
      tabsHtml('forgot'),
    )
    $('#form').addEventListener('submit', async (event) => {
      event.preventDefault()
      const button = event.submitter
      setBusy(button, true, 'Sending…')
      try {
        await sendReset(formToObject(event.target).id)
        showNotice('If the account exists, a reset email is on its way. Check the inbox and spam folder.')
      } catch (error) {
        showNotice(error.message, 'error')
      } finally {
        setBusy(button, false)
      }
    })
  }

  if (view === 'request') {
    root.innerHTML = shell(
      `<form id="form" class="stack">
        <p class="small muted">Traffic officers can request an account. An administrator must approve it before you can log in.</p>
        <div class="field"><label>Officer batch / User ID</label><input name="userId" required placeholder="OFFICER101" /></div>
        <div class="field"><label>Full name</label><input name="name" required /></div>
        <div class="field"><label>Email</label><input name="email" type="email" required /></div>
        <div class="field"><label>Mobile number</label><input name="phone" inputmode="tel" /></div>
        <div class="field"><label>Password (min 8 characters)</label><input name="password" type="password" required minlength="8" /></div>
        <button class="btn btn-primary btn-block" type="submit">Send request</button>
      </form>`,
      tabsHtml('request'),
    )
    $('#form').addEventListener('submit', async (event) => {
      event.preventDefault()
      const button = event.submitter
      setBusy(button, true, 'Sending…')
      try {
        await requestAccount(formToObject(event.target))
        event.target.reset()
        showNotice('Request sent. You can log in once an administrator approves it.')
      } catch (error) {
        showNotice(error.message, 'error')
      } finally {
        setBusy(button, false)
      }
    })
  }

  root.querySelectorAll('[data-tab]').forEach((button) =>
    button.addEventListener('click', () => render(button.dataset.tab)),
  )
}

start()
