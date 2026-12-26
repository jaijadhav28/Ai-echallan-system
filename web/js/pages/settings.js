import { initPage } from '../layout.js'
import { db, doc, updateDoc, serverTimestamp } from '../firebase.js'
import { firebaseConfig } from '../firebase-config.js'
import { saveSettings, seedDemoData, audit } from '../db.js'
import { changePassword } from '../auth.js'
import { testGroq, resolveModel } from '../groq.js'
import { DEFAULT_SETTINGS } from '../constants.js'
import { $, esc, errorMessage, formToObject, setBusy, toast } from '../ui.js'

const { main, settings, isAdmin, profile } = await initPage({ key: 'settings', title: 'Settings' })
const lock = isAdmin ? '' : 'disabled'
const checked = (value) => (value ? 'checked' : '')

main.innerHTML = `
  ${isAdmin ? '' : '<div class="info-box">Only an administrator can change system settings. You can update your own profile and password below.</div>'}
  <div class="grid grid-2">
    <form class="card stack" id="officeForm">
      <h3 class="card-title">RTO office</h3>
      <div class="field"><label>Office name</label><input name="officeName" value="${esc(settings.officeName)}" ${lock} /></div>
      <div class="form-grid">
        <div class="field"><label>RTO code</label><input name="rtoCode" value="${esc(settings.rtoCode)}" ${lock} /></div>
        <div class="field"><label>State</label><input name="state" value="${esc(settings.state)}" ${lock} /></div>
      </div>
      <div class="field"><label>Contact number (shown on notices)</label><input name="contactNumber" value="${esc(settings.contactNumber)}" ${lock} /></div>
      ${isAdmin ? '<button class="btn btn-primary" type="submit">Save</button>' : ''}
    </form>

    <form class="card stack" id="challanForm">
      <h3 class="card-title">Challans &amp; payment</h3>
      <label class="check"><input type="checkbox" name="autoChallan" ${checked(settings.autoChallan)} ${lock} />
        Issue challans automatically (only when the plate exactly matches a registered vehicle)</label>
      <div class="field"><label>Days to pay</label><input type="number" min="1" name="dueDays" value="${esc(settings.dueDays)}" ${lock} /></div>
      <div class="field"><label>Payment link for owners (optional, e.g. a Razorpay payment page)</label>
        <input name="paymentLink" type="url" placeholder="https://rzp.io/l/..." value="${esc(settings.paymentLink)}" ${lock} /></div>
      <div class="field"><label>Payment instructions on the notice</label><textarea name="paymentInstructions" rows="2" ${lock}>${esc(settings.paymentInstructions)}</textarea></div>
      ${isAdmin ? '<button class="btn btn-primary" type="submit">Save</button>' : ''}
    </form>

    <form class="card stack" id="detectForm">
      <h3 class="card-title">Detection</h3>
      <div class="form-grid">
        <div class="field"><label>Analyse a frame every (ms)</label><input type="number" min="150" step="50" name="detectEveryMs" value="${esc(settings.detectEveryMs)}" ${lock} /></div>
        <div class="field"><label>Same violation cooldown (s)</label><input type="number" min="5" name="cooldownSec" value="${esc(settings.cooldownSec)}" ${lock} /></div>
        <div class="field"><label>Minimum confidence (0–1)</label><input type="number" min="0.1" max="1" step="0.05" name="minConfidence" value="${esc(settings.minConfidence)}" ${lock} /></div>
        <div class="field"><label>Live snapshot every (s)</label><input type="number" min="2" name="snapshotIntervalSec" value="${esc(settings.snapshotIntervalSec)}" ${lock} /></div>
        <div class="field"><label>Groq vision check every (s)</label><input type="number" min="5" name="groqIntervalSec" value="${esc(settings.groqIntervalSec)}" ${lock} /></div>
      </div>
      <p class="small muted">Firestore's free plan allows about 20,000 writes a day. One camera sending a snapshot every 5 s uses about 720 writes an hour.</p>
      ${isAdmin ? '<button class="btn btn-primary" type="submit">Save</button>' : ''}
    </form>

    <form class="card stack" id="aiForm">
      <h3 class="card-title">AI &amp; OCR</h3>
      ${
        isAdmin
          ? `<div class="field"><label>Groq API key (optional – enables helmet / container checks)</label>
               <input name="groqApiKey" type="password" autocomplete="off" value="${esc(settings.groqApiKey)}" placeholder="gsk_..." /></div>
             <div class="form-grid">
               <div class="field"><label>Groq vision model</label><input name="groqModel" value="${esc(resolveModel(settings.groqModel, 'vision'))}" placeholder="${esc(DEFAULT_SETTINGS.groqModel)}" /><span class="small muted">Must accept images. Leave empty for the default.</span></div>
               <div class="field"><label>Groq text model</label><input name="groqTextModel" value="${esc(resolveModel(settings.groqTextModel, 'text'))}" placeholder="${esc(DEFAULT_SETTINGS.groqTextModel)}" /><span class="small muted">Leave empty for the default.</span></div>
             </div>
             <div class="field"><label>Plate reading</label><select name="ocrEngine">
               <option value="auto" ${settings.ocrEngine === 'auto' ? 'selected' : ''}>Automatic (OCR.Space if a key is set, else Tesseract.js)</option>
               <option value="tesseract" ${settings.ocrEngine === 'tesseract' ? 'selected' : ''}>Tesseract.js only (free, runs in the browser)</option>
               <option value="ocrspace" ${settings.ocrEngine === 'ocrspace' ? 'selected' : ''}>OCR.Space only</option>
               <option value="off" ${settings.ocrEngine === 'off' ? 'selected' : ''}>Off (officers type the plate)</option></select></div>
             <div class="field"><label>OCR.Space API key (optional)</label><input name="ocrApiKey" type="password" autocomplete="off" value="${esc(settings.ocrApiKey)}" /></div>
             <p class="small muted">These keys are used from the browser, so every signed-in user can see them. Use keys you are comfortable sharing with your team.</p>
             <div class="row"><button class="btn btn-primary" type="submit">Save</button><button class="btn btn-ghost" type="button" id="testGroq">Test Groq</button></div>`
          : `<div class="kv compact"><div><span>Groq vision</span><b>${settings.groqApiKey ? 'Configured' : 'Not configured'}</b></div>
             <div><span>Plate reading</span><b>${esc(settings.ocrEngine)}</b></div></div>`
      }
    </form>

    <form class="card stack" id="profileForm">
      <h3 class="card-title">My profile</h3>
      <div class="kv compact"><div><span>User ID</span><b>${esc(profile.userId)}</b></div><div><span>Email</span><b>${esc(profile.email)}</b></div></div>
      <div class="field"><label>Name</label><input name="name" value="${esc(profile.name)}" required /></div>
      <div class="field"><label>Mobile</label><input name="phone" value="${esc(profile.phone || '')}" /></div>
      <button class="btn btn-primary" type="submit">Save profile</button>
    </form>

    <form class="card stack" id="passwordForm">
      <h3 class="card-title">Change password</h3>
      <div class="field"><label>Current password</label><input type="password" name="current" required autocomplete="current-password" /></div>
      <div class="field"><label>New password (min 8)</label><input type="password" name="next" required minlength="8" autocomplete="new-password" /></div>
      <button class="btn btn-primary" type="submit">Change password</button>
    </form>

    ${
      isAdmin
        ? `<section class="card stack">
            <h3 class="card-title">Demo data</h3>
            <p class="small">Adds three cameras (CAM-01 to CAM-03) and three fictional vehicles
              (MH12AB1234, MH14CD5678, KA01EF9012). Existing records are not changed.</p>
            <button class="btn btn-ghost" id="seedBtn">Load demo data</button>
          </section>`
        : ''
    }

    <section class="card stack">
      <h3 class="card-title">System</h3>
      <div class="kv compact">
        <div><span>Firebase project</span><b>${esc(firebaseConfig.projectId)}</b></div>
        <div><span>Signed in as</span><b>${esc(profile.userId)} (${esc(profile.role)})</b></div>
        <div><span>Page address</span><b>${esc(location.origin)}</b></div>
        <div><span>Camera access here</span><b>${window.isSecureContext ? 'Allowed (secure page)' : 'Blocked – open over https or localhost'}</b></div>
      </div>
    </section>
  </div>`

async function saveSection(form, pick) {
  const button = form.querySelector('[type=submit]')
  setBusy(button, true, 'Saving…')
  try {
    const data = formToObject(form)
    const changes = pick(data)
    await saveSettings(changes)
    audit(profile, 'SETTINGS_UPDATED', Object.keys(changes).filter((k) => !/key/i.test(k)).join(', ') || 'keys')
    toast('Settings saved', 'success')
  } catch (error) {
    toast(errorMessage(error), 'error')
  } finally {
    setBusy(button, false)
  }
}

if (isAdmin) {
  $('#officeForm').addEventListener('submit', (event) => {
    event.preventDefault()
    saveSection(event.target, (d) => ({ officeName: d.officeName, rtoCode: d.rtoCode, state: d.state, contactNumber: d.contactNumber }))
  })
  $('#challanForm').addEventListener('submit', (event) => {
    event.preventDefault()
    saveSection(event.target, (d) => ({
      autoChallan: d.autoChallan,
      dueDays: Math.max(1, Number(d.dueDays) || 30),
      paymentLink: d.paymentLink,
      paymentInstructions: d.paymentInstructions,
    }))
  })
  $('#detectForm').addEventListener('submit', (event) => {
    event.preventDefault()
    saveSection(event.target, (d) => ({
      detectEveryMs: Math.max(150, Number(d.detectEveryMs) || 500),
      cooldownSec: Math.max(5, Number(d.cooldownSec) || 60),
      minConfidence: Math.min(1, Math.max(0.1, Number(d.minConfidence) || 0.55)),
      snapshotIntervalSec: Math.max(2, Number(d.snapshotIntervalSec) || 5),
      groqIntervalSec: Math.max(5, Number(d.groqIntervalSec) || 15),
    }))
  })
  $('#aiForm').addEventListener('submit', (event) => {
    event.preventDefault()
    saveSection(event.target, (d) => ({
      groqApiKey: d.groqApiKey,
      groqModel: d.groqModel,
      groqTextModel: d.groqTextModel,
      ocrEngine: d.ocrEngine,
      ocrApiKey: d.ocrApiKey,
    }))
  })
  $('#testGroq').addEventListener('click', async (event) => {
    const form = $('#aiForm')
    const button = event.currentTarget
    setBusy(button, true, 'Testing…')
    try {
      const reply = await testGroq({
        groqApiKey: form.groqApiKey.value.trim(),
        groqModel: form.groqModel.value.trim(),
        groqTextModel: form.groqTextModel.value.trim(),
      })
      toast(`Groq works. ${reply}`, 'success', 7000)
    } catch (error) {
      toast(error.message, 'error', 7000)
    } finally {
      setBusy(button, false)
    }
  })
  $('#seedBtn').addEventListener('click', async (event) => {
    const button = event.currentTarget
    setBusy(button, true, 'Loading…')
    try {
      const result = await seedDemoData()
      audit(profile, 'DEMO_DATA_LOADED', `${result.cameras} cameras, ${result.vehicles} vehicles`)
      toast(`Added ${result.cameras} camera(s) and ${result.vehicles} vehicle(s)`, 'success')
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setBusy(button, false)
    }
  })
}

$('#profileForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  setBusy(button, true, 'Saving…')
  try {
    const data = formToObject(event.target)
    await updateDoc(doc(db, 'users', profile.id), { name: data.name, phone: data.phone, updatedAt: serverTimestamp() })
    toast('Profile saved', 'success')
  } catch (error) {
    toast(errorMessage(error), 'error')
  } finally {
    setBusy(button, false)
  }
})

$('#passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  setBusy(button, true, 'Updating…')
  try {
    await changePassword(event.target.current.value, event.target.next.value)
    event.target.reset()
    toast('Password changed', 'success')
  } catch (error) {
    toast(error.message, 'error')
  } finally {
    setBusy(button, false)
  }
})
