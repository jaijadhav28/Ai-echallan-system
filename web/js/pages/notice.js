// Public page for vehicle owners: look up a challan with its number + plate.
import { db, doc, getDoc } from '../firebase.js'
import { noticeId } from '../challan.js'
import { normalisePlate } from '../db.js'
import { $, esc, fmtDateTime, fmtMoney, pill, setBusy } from '../ui.js'

const root = document.getElementById('app')
const params = new URLSearchParams(location.search)

root.innerHTML = `
  <div class="public-page">
    <div class="auth-brand"><span class="brand-mark">AI</span>
      <div><h2>E-Challan notice</h2><p class="muted small">Check a traffic challan issued to your vehicle</p></div></div>
    <form id="form" class="card stack">
      <div class="form-grid">
        <div class="field"><label>Challan number</label><input name="c" required placeholder="CH2026120300001" /></div>
        <div class="field"><label>Vehicle number</label><input name="p" required placeholder="MH12AB1234" /></div>
      </div>
      <button class="btn btn-primary" type="submit">Find challan</button>
    </form>
    <div id="result"></div>
  </div>`

const form = $('#form')
form.c.value = params.get('c') || ''
form.p.value = params.get('p') || ''

form.addEventListener('submit', (event) => {
  event.preventDefault()
  lookup(event.submitter)
})

async function lookup(button) {
  const challanNumber = form.c.value.trim().toUpperCase()
  const plate = normalisePlate(form.p.value)
  const result = $('#result')
  if (!challanNumber || !plate) return
  setBusy(button, true, 'Searching…')
  try {
    const snap = await getDoc(doc(db, 'publicNotices', noticeId(challanNumber, plate)))
    if (!snap.exists()) {
      result.innerHTML = '<div class="error-box">No challan found for this challan number and vehicle number.</div>'
      return
    }
    const n = snap.data()
    const payable = n.status === 'PENDING'
    result.innerHTML = `
      <div class="card notice-card">
        <div class="row-between"><h3>Challan ${esc(n.challanNumber)}</h3>${pill(n.status)}</div>
        <div class="kv">
          <div><span>Vehicle</span><b>${esc(n.plateNumber)}</b></div>
          <div><span>Violation</span><b>${esc(n.violationLabel)}</b></div>
          <div><span>Law section</span><b>${esc(n.section || '—')}</b></div>
          <div><span>Location</span><b>${esc(n.location || '—')}</b></div>
          <div><span>Detected</span><b>${esc(fmtDateTime(n.detectedAt))}</b></div>
          <div><span>Fine</span><b>${esc(fmtMoney(n.fineAmount))}</b></div>
          <div><span>Pay before</span><b>${esc(n.dueDate)}</b></div>
          <div><span>Issued by</span><b>${esc(n.officeName || 'RTO')}</b></div>
        </div>
        ${n.evidence ? `<img class="evidence-img" src="${esc(n.evidence)}" alt="Evidence image" />` : ''}
        ${
          payable
            ? `<div class="info-box">${esc(n.paymentInstructions || 'Pay at the RTO counter.')}
               ${n.contactNumber ? `<br/>Contact: ${esc(n.contactNumber)}` : ''}</div>
               ${n.paymentLink && /^https?:\/\//i.test(n.paymentLink) ? `<a class="btn btn-primary" href="${esc(n.paymentLink)}" target="_blank" rel="noopener">Pay online</a>` : ''}`
            : `<div class="info-box">This challan is ${esc(String(n.status).toLowerCase())}. No payment is due.</div>`
        }
      </div>`
  } catch (error) {
    result.innerHTML = `<div class="error-box">Could not load the challan: ${esc(error.message)}</div>`
  } finally {
    setBusy(button, false)
  }
}

if (form.c.value && form.p.value) lookup(form.querySelector('button'))
