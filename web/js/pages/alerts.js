import { initPage } from '../layout.js'
import { db, collection, doc, getDocs, query, orderBy, limit, updateDoc, writeBatch, serverTimestamp } from '../firebase.js'
import { $, esc, errorMessage, fmtDateTime, pill, toast, confirmDialog, emptyState } from '../ui.js'

const { main, isAdmin, profile } = await initPage({ key: 'alerts', title: 'Maintenance Alerts' })

main.innerHTML = `
  <p class="muted">Raised automatically when a camera station that was online stops sending frames for about a minute.
    Resolved automatically when the station starts again.</p>
  <section class="card">
    <div class="filters">
      <div class="tabs" id="tabs">
        <button class="tab active" data-filter="OPEN">Open</button>
        <button class="tab" data-filter="ACKNOWLEDGED">Acknowledged</button>
        <button class="tab" data-filter="RESOLVED">Resolved</button>
        <button class="tab" data-filter="">All</button>
      </div>
      <span class="spacer"></span>
      ${isAdmin ? '<button class="btn btn-ghost btn-sm" id="clearBtn">Clear resolved</button>' : ''}
    </div>
    <div id="list">Loading…</div>
  </section>`

let alerts = []
let filter = 'OPEN'

async function load() {
  try {
    const snap = await getDocs(query(collection(db, 'alerts'), orderBy('createdAt', 'desc'), limit(200)))
    alerts = snap.docs.map((item) => ({ id: item.id, ...item.data() }))
    render()
  } catch (error) {
    $('#list').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

function render() {
  const rows = alerts.filter((a) => !filter || a.status === filter)
  if (!rows.length) {
    $('#list').innerHTML = emptyState(filter === 'OPEN' ? 'No open alerts. All cameras are healthy.' : 'Nothing here.')
    return
  }
  $('#list').innerHTML = rows
    .map(
      (a) => `
      <div class="alert-item">
        <div>
          <div class="row">${pill(a.status)} <strong>${esc(a.cameraName || a.cameraId)}</strong> <span class="small muted">${esc(a.location || '')}</span></div>
          <p>${esc(a.message)}</p>
          <div class="small muted">Raised ${esc(fmtDateTime(a.createdAt))} · last frame ${esc(fmtDateTime(a.lastSeen))}
            ${a.acknowledgedBy ? ` · acknowledged by ${esc(a.acknowledgedBy)}` : ''}
            ${a.resolvedAt ? ` · resolved ${esc(fmtDateTime(a.resolvedAt))}${a.resolution ? ` (${esc(a.resolution)})` : ''}` : ''}</div>
        </div>
        <div class="actions">
          ${a.status === 'OPEN' ? `<button class="btn btn-sm btn-ghost" data-ack="${esc(a.id)}">Acknowledge</button>` : ''}
          ${a.status !== 'RESOLVED' ? `<button class="btn btn-sm btn-primary" data-resolve="${esc(a.id)}">Resolve</button>` : ''}
        </div>
      </div>`,
    )
    .join('')
}

$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-filter]')
  if (!tab) return
  filter = tab.dataset.filter
  $('#tabs').querySelectorAll('.tab').forEach((item) => item.classList.toggle('active', item === tab))
  render()
})

$('#list').addEventListener('click', async (event) => {
  const ack = event.target.closest('[data-ack]')
  const resolve = event.target.closest('[data-resolve]')
  try {
    if (ack) {
      await updateDoc(doc(db, 'alerts', ack.dataset.ack), { status: 'ACKNOWLEDGED', acknowledgedBy: profile.userId, acknowledgedAt: serverTimestamp() })
    } else if (resolve) {
      const note = window.prompt('What fixed it? (optional)', '')
      if (note === null) return
      await updateDoc(doc(db, 'alerts', resolve.dataset.resolve), {
        status: 'RESOLVED',
        resolution: note || 'Resolved by officer',
        resolvedBy: profile.userId,
        resolvedAt: serverTimestamp(),
      })
    } else return
    load()
  } catch (error) {
    toast(errorMessage(error), 'error')
  }
})

$('#clearBtn')?.addEventListener('click', async () => {
  const resolved = alerts.filter((a) => a.status === 'RESOLVED')
  if (!resolved.length) return toast('No resolved alerts to clear')
  if (!(await confirmDialog(`Delete ${resolved.length} resolved alert(s)?`, { confirmLabel: 'Delete', danger: true }))) return
  try {
    const batch = writeBatch(db)
    resolved.slice(0, 450).forEach((a) => batch.delete(doc(db, 'alerts', a.id)))
    await batch.commit()
    toast('Resolved alerts cleared', 'success')
    load()
  } catch (error) {
    toast(errorMessage(error), 'error')
  }
})

load()
