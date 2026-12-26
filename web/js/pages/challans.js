import { initPage } from '../layout.js'
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  orderBy,
  limit,
  startAfter,
  where,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from '../firebase.js'
import { CHALLAN_STATUS, PAYMENT_METHODS, VIOLATION_STATUS } from '../constants.js'
import { normalisePlate, audit } from '../db.js'
import { recordPayment, setChallanStatus, challanMessage, smsLink, whatsappLink, noticeUrl, noticeId } from '../challan.js'
import {
  $,
  esc,
  errorMessage,
  fmtDateTime,
  fmtMoney,
  humanize,
  openModal,
  confirmDialog,
  pill,
  setBusy,
  toast,
  copyText,
  emptyState,
  ymd,
} from '../ui.js'

const { main, settings, isAdmin, profile } = await initPage({ key: 'challans', title: 'Challans' })
const PAGE = 100

main.innerHTML = `
  <div class="grid grid-4" id="stats"></div>
  <section class="card">
    <div class="filters">
      <select id="fStatus"><option value="">All statuses</option>${Object.values(CHALLAN_STATUS).map((s) => `<option value="${s}">${humanize(s)}</option>`).join('')}</select>
      <input id="fSearch" placeholder="Search challan number or plate…" />
    </div>
    <div class="table-wrap" id="table">Loading…</div>
    <div class="center"><button class="btn btn-ghost" id="moreBtn" hidden>Load older challans</button></div>
  </section>`

let challans = []
let lastDoc = null

async function loadPage(reset = false) {
  try {
    if (reset) {
      challans = []
      lastDoc = null
    }
    const parts = [collection(db, 'challans'), orderBy('issuedAt', 'desc')]
    if (lastDoc) parts.push(startAfter(lastDoc))
    parts.push(limit(PAGE))
    const snap = await getDocs(query(...parts))
    lastDoc = snap.docs[snap.docs.length - 1] || lastDoc
    challans.push(...snap.docs.map((item) => ({ id: item.id, ...item.data() })))
    $('#moreBtn').hidden = snap.size < PAGE
    render()
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

const today = ymd()
const isOverdue = (c) => c.status === CHALLAN_STATUS.PENDING && c.dueDate && c.dueDate < today

function render() {
  const pending = challans.filter((c) => c.status === CHALLAN_STATUS.PENDING)
  const paid = challans.filter((c) => c.status === CHALLAN_STATUS.PAID)
  $('#stats').innerHTML = [
    ['Challans loaded', challans.length, fmtMoney(challans.reduce((t, c) => t + Number(c.fineAmount || 0), 0)) + ' total'],
    ['Unpaid', pending.length, fmtMoney(pending.reduce((t, c) => t + Number(c.fineAmount || 0), 0)) + ' due'],
    ['Paid', paid.length, fmtMoney(paid.reduce((t, c) => t + Number(c.amountPaid || 0), 0)) + ' collected'],
    ['Overdue', challans.filter(isOverdue).length, 'past the due date'],
  ]
    .map(([label, value, hint]) => `<div class="card stat"><span class="stat-label">${label}</span><span class="stat-value">${value}</span><span class="stat-hint">${esc(hint)}</span></div>`)
    .join('')

  const status = $('#fStatus').value
  const search = normalisePlate($('#fSearch').value)
  const rows = challans.filter(
    (c) =>
      (!status || c.status === status) &&
      (!search || normalisePlate(c.plateNumber).includes(search) || normalisePlate(c.challanNumber).includes(search)),
  )
  if (!rows.length) {
    $('#table').innerHTML = emptyState('No challans match. Challans are issued from the Violations page.')
    return
  }
  $('#table').innerHTML = `
    <table class="table">
      <thead><tr><th>Challan</th><th>Vehicle</th><th>Violation</th><th>Fine</th><th>Issued</th><th>Due</th><th>Owner notified</th><th>Status</th></tr></thead>
      <tbody>${rows
        .map(
          (c) => `<tr class="clickable" data-id="${esc(c.id)}">
            <td><strong>${esc(c.challanNumber)}</strong></td>
            <td>${esc(c.plateNumber)}<div class="small muted">${esc(c.ownerName || 'owner unknown')}</div></td>
            <td>${esc(c.violationLabel)}<div class="small muted">${esc(c.cameraId || '')}</div></td>
            <td>${esc(fmtMoney(c.fineAmount))}</td>
            <td class="small">${esc(fmtDateTime(c.issuedAt))}</td>
            <td class="small ${isOverdue(c) ? 'text-red' : ''}">${esc(c.dueDate || '—')}</td>
            <td class="small">${esc(humanize(c.notifyStatus || 'NOT_SENT'))}</td>
            <td>${pill(c.status)}</td></tr>`,
        )
        .join('')}</tbody>
    </table>`
}

$('#fStatus').addEventListener('change', render)
$('#fSearch').addEventListener('input', render)
$('#moreBtn').addEventListener('click', () => loadPage(false))
$('#table').addEventListener('click', (event) => {
  const row = event.target.closest('[data-id]')
  if (row) openDetail(challans.find((c) => c.id === row.dataset.id))
})

// ------------------------------------------------------------------ detail --
function openDetail(challan) {
  if (!challan) return
  const message = challanMessage(challan, settings)
  const pending = challan.status === CHALLAN_STATUS.PENDING
  const modal = openModal({
    title: `Challan ${challan.challanNumber}`,
    wide: true,
    body: `
      <div class="detail-grid">
        <div>
          <img class="evidence-img" id="evidenceImg" src="${esc(challan.thumb || '')}" alt="Evidence" />
          <div class="kv compact">
            <div><span>Status</span><b>${pill(challan.status)}${isOverdue(challan) ? ' <span class="text-red small">overdue</span>' : ''}</b></div>
            <div><span>Violation</span><b>${esc(challan.violationLabel)} · ${esc(challan.section || '')}</b></div>
            <div><span>Location</span><b>${esc(challan.location || challan.cameraId || '—')}</b></div>
            <div><span>Detected</span><b>${esc(fmtDateTime(challan.detectedAt))}</b></div>
            <div><span>Issued</span><b>${esc(fmtDateTime(challan.issuedAt))} by ${esc(challan.issuedBy)}</b></div>
            <div><span>Fine</span><b>${esc(fmtMoney(challan.fineAmount))} · due ${esc(challan.dueDate)}</b></div>
            ${challan.payment ? `<div><span>Payment</span><b>${esc(humanize(challan.payment.method))} ${esc(challan.payment.reference || '')} · by ${esc(challan.payment.recordedBy || '')} · ${esc(fmtDateTime(challan.paidAt))}</b></div>` : ''}
            ${challan.remarks ? `<div><span>Remarks</span><b>${esc(challan.remarks)}</b></div>` : ''}
          </div>
        </div>
        <div class="stack">
          <form id="ownerForm" class="card-inner stack">
            <h4>Vehicle owner</h4>
            <div class="form-grid">
              <div class="field"><label>Plate</label><input value="${esc(challan.plateNumber)}" disabled /></div>
              <div class="field"><label>Owner name</label><input name="ownerName" value="${esc(challan.ownerName || '')}" /></div>
              <div class="field"><label>Mobile number</label><input name="ownerPhone" inputmode="tel" value="${esc(challan.ownerPhone || '')}" /></div>
            </div>
            <button class="btn btn-ghost btn-sm" type="submit">Save owner details</button>
          </form>

          <div class="card-inner stack">
            <h4>Notify the owner</h4>
            <textarea rows="7" readonly>${esc(message)}</textarea>
            <div class="row wrap">
              <a class="btn btn-sm btn-primary" data-notify="SMS" href="${esc(smsLink(challan.ownerPhone, message))}">Send SMS</a>
              <a class="btn btn-sm btn-ghost" data-notify="WHATSAPP" target="_blank" rel="noopener" href="${esc(whatsappLink(challan.ownerPhone, message))}">WhatsApp</a>
              <button class="btn btn-sm btn-ghost" data-copy-msg>Copy message</button>
              <button class="btn btn-sm btn-ghost" data-copy-link>Copy notice link</button>
            </div>
            <p class="small muted">SMS opens the messaging app on this device with the text filled in.</p>
          </div>

          ${
            pending
              ? `<form id="payForm" class="card-inner stack">
                  <h4>Record payment</h4>
                  <div class="form-grid">
                    <div class="field"><label>Method</label><select name="method">${PAYMENT_METHODS.map((m) => `<option value="${m.value}">${esc(m.label)}</option>`).join('')}</select></div>
                    <div class="field"><label>Receipt / UTR reference</label><input name="reference" /></div>
                  </div>
                  <button class="btn btn-success" type="submit">Mark ${esc(fmtMoney(challan.fineAmount))} as paid</button>
                </form>`
              : ''
          }
        </div>
      </div>`,
    footer: `
      ${isAdmin && challan.status !== CHALLAN_STATUS.PAID ? '<button class="btn btn-danger" data-act="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button class="btn btn-ghost" data-act="print">Print</button>
      ${pending ? '<button class="btn btn-ghost" data-act="dispute">Mark disputed</button><button class="btn btn-ghost" data-act="cancel">Cancel challan</button>' : ''}
      ${[CHALLAN_STATUS.DISPUTED, CHALLAN_STATUS.CANCELLED].includes(challan.status) ? '<button class="btn btn-ghost" data-act="reopen">Reopen</button>' : ''}`,
  })

  if (challan.violationId) {
    getDoc(doc(db, 'evidence', challan.violationId))
      .then((snap) => {
        if (snap.exists() && snap.data().image) $('#evidenceImg', modal.el).src = snap.data().image
      })
      .catch(() => {})
  }

  const markNotified = (channel) =>
    updateDoc(doc(db, 'challans', challan.id), { notifyStatus: `SHARED_${channel}`, notifiedAt: serverTimestamp() }).catch(() => {})

  modal.el.querySelectorAll('[data-notify]').forEach((link) =>
    link.addEventListener('click', (event) => {
      if (!challan.ownerPhone && link.dataset.notify === 'SMS') {
        event.preventDefault()
        toast('Add the owner mobile number first', 'error')
        return
      }
      markNotified(link.dataset.notify)
    }),
  )
  $('[data-copy-msg]', modal.el).addEventListener('click', () => {
    copyText(message)
    markNotified('COPIED')
  })
  $('[data-copy-link]', modal.el).addEventListener('click', () => copyText(noticeUrl(challan.challanNumber, challan.plateNumber)))

  $('#ownerForm', modal.el).addEventListener('submit', async (event) => {
    event.preventDefault()
    const ownerName = event.target.ownerName.value.trim()
    const ownerPhone = event.target.ownerPhone.value.trim()
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'challans', challan.id), { ownerName, ownerPhone, updatedAt: serverTimestamp() })
      batch.set(doc(db, 'vehicles', challan.plateNumber), { ownerName, ownerPhone, updatedAt: serverTimestamp() }, { merge: true })
      await batch.commit()
      toast('Owner details saved', 'success')
      modal.close()
      await loadPage(true)
      openDetail(challans.find((c) => c.id === challan.id))
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  })

  $('#payForm', modal.el)?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = event.submitter
    setBusy(button, true, 'Saving…')
    try {
      await recordPayment(challan, {
        method: event.target.method.value,
        reference: event.target.reference.value.trim(),
        actor: profile.userId,
      })
      audit(profile, 'PAYMENT_RECORDED', `${challan.challanNumber} ${fmtMoney(challan.fineAmount)}`)
      toast('Payment recorded', 'success')
      modal.close()
      loadPage(true)
    } catch (error) {
      toast(errorMessage(error), 'error')
      setBusy(button, false)
    }
  })

  modal.foot.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]')
    if (!button) return
    const act = button.dataset.act
    if (act === 'print') return printChallan(challan, message)
    try {
      if (act === 'delete') {
        if (!(await confirmDialog(`Delete challan ${challan.challanNumber}? The violation goes back to "Approved".`, { confirmLabel: 'Delete', danger: true }))) return
        const batch = writeBatch(db)
        batch.delete(doc(db, 'challans', challan.id))
        batch.delete(doc(db, 'publicNotices', noticeId(challan.challanNumber, challan.plateNumber)))
        if (challan.violationId) {
          batch.update(doc(db, 'violations', challan.violationId), {
            status: VIOLATION_STATUS.APPROVED,
            challanId: null,
            challanNumber: null,
            updatedAt: serverTimestamp(),
          })
        }
        await batch.commit()
        audit(profile, 'CHALLAN_DELETED', challan.challanNumber)
        toast('Challan deleted', 'success')
      } else {
        const status = { dispute: CHALLAN_STATUS.DISPUTED, cancel: CHALLAN_STATUS.CANCELLED, reopen: CHALLAN_STATUS.PENDING }[act]
        const remarks = act === 'reopen' ? challan.remarks : window.prompt('Reason / remarks (optional):', challan.remarks || '')
        if (remarks === null) return
        await setChallanStatus(challan, status, remarks, profile.userId)
        audit(profile, `CHALLAN_${status}`, challan.challanNumber)
        toast(`Challan ${humanize(status).toLowerCase()}`, 'success')
      }
      modal.close()
      loadPage(true)
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  })
}

function printChallan(challan, message) {
  const win = window.open('', '_blank')
  if (!win) return toast('Allow pop-ups to print', 'error')
  win.document.write(`<!DOCTYPE html><html><head><title>${esc(challan.challanNumber)}</title>
    <style>body{font-family:system-ui,sans-serif;padding:32px;color:#111}h1{margin:0 0 4px}table{border-collapse:collapse;width:100%;margin:16px 0}
    td{border:1px solid #ccc;padding:8px;vertical-align:top}td:first-child{width:35%;font-weight:600;background:#f5f5f5}img{max-width:100%;margin-top:12px}</style></head>
    <body><h1>${esc(settings.officeName)}</h1><div>${esc(settings.rtoCode)} · ${esc(settings.state)}${settings.contactNumber ? ` · ${esc(settings.contactNumber)}` : ''}</div>
    <h2>E-Challan ${esc(challan.challanNumber)}</h2>
    <table>
      <tr><td>Vehicle number</td><td>${esc(challan.plateNumber)}</td></tr>
      <tr><td>Owner</td><td>${esc(challan.ownerName || '—')}</td></tr>
      <tr><td>Violation</td><td>${esc(challan.violationLabel)} (${esc(challan.section || '')})</td></tr>
      <tr><td>Location</td><td>${esc(challan.location || challan.cameraId || '')}</td></tr>
      <tr><td>Detected</td><td>${esc(fmtDateTime(challan.detectedAt))}</td></tr>
      <tr><td>Fine</td><td>${esc(fmtMoney(challan.fineAmount))}</td></tr>
      <tr><td>Due date</td><td>${esc(challan.dueDate)}</td></tr>
      <tr><td>Status</td><td>${esc(humanize(challan.status))}</td></tr>
      <tr><td>Online notice</td><td>${esc(noticeUrl(challan.challanNumber, challan.plateNumber))}</td></tr>
    </table>
    ${challan.thumb ? `<img src="${esc(challan.thumb)}" alt="Evidence" />` : ''}
    <script>window.onload = () => window.print()<\/script></body></html>`)
  win.document.close()
}

// Deep link from the Violations page: challans.html?n=CH...
await loadPage(true)
const wanted = new URLSearchParams(location.search).get('n')
if (wanted) {
  let target = challans.find((c) => c.challanNumber === wanted)
  if (!target) {
    const snap = await getDocs(query(collection(db, 'challans'), where('challanNumber', '==', wanted), limit(1)))
    if (!snap.empty) target = { id: snap.docs[0].id, ...snap.docs[0].data() }
  }
  openDetail(target)
}
