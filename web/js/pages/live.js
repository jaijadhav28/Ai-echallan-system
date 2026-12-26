import { initPage } from '../layout.js'
import { db, collection, doc, query, orderBy, limit, onSnapshot, updateDoc, serverTimestamp } from '../firebase.js'
import { cameraState, CAMERA_STATE_LABELS } from '../db.js'
import { $, esc, errorMessage, pill, pct, timeAgo, toast, emptyState } from '../ui.js'

const { main, settings, isAdmin } = await initPage({ key: 'live', title: 'Live Monitoring' })

main.innerHTML = `
  <div class="row-between">
    <p class="muted">Each camera is a phone or laptop running the <b>Camera Station</b> page.
      Snapshots refresh every ${esc(settings.snapshotIntervalSec)} s.</p>
    <a class="btn btn-primary" href="camera.html">📷 Open Camera Station</a>
  </div>
  <div class="cam-grid" id="grid"><div class="card">Loading cameras…</div></div>
  <section class="card">
    <div class="card-head"><h3 class="card-title">Latest violations</h3><a href="violations.html">View all →</a></div>
    <div id="feed" class="feed">Loading…</div>
  </section>`

let cameras = []

function render() {
  const grid = $('#grid')
  if (!cameras.length) {
    grid.innerHTML = `<div class="card">${emptyState('No cameras yet.')}<p class="center"><a class="btn btn-primary" href="cameras.html">Add a camera</a></p></div>`
    return
  }
  const online = cameras.filter((camera) => cameraState(camera, settings) === 'ONLINE').length
  grid.innerHTML =
    cameras
      .map((camera) => {
        const stateKey = cameraState(camera, settings)
        const live = stateKey === 'ONLINE'
        return `
        <article class="cam-tile">
          <div class="cam-frame">
            ${camera.snapshot ? `<img src="${esc(camera.snapshot)}" alt="${esc(camera.id)}" class="${live ? '' : 'stale'}" />` : `<div class="cam-placeholder">No picture yet</div>`}
            <span class="cam-badge">${pill(stateKey, CAMERA_STATE_LABELS[stateKey])}</span>
          </div>
          <div class="cam-meta">
            <div class="row-between"><strong>${esc(camera.id)} · ${esc(camera.name || '')}</strong>
              <span class="small muted">${camera.detectionEnabled === false ? 'AI paused' : 'AI on'}</span></div>
            <div class="small muted">${esc(camera.location || 'Location not set')}</div>
            <div class="small">Last frame: ${esc(timeAgo(camera.lastSeen))} · ${esc(camera.fps || 0)} det/s · ${esc(camera.violationCount || 0)} violations</div>
            ${camera.deviceLabel ? `<div class="small muted">Device: ${esc(camera.deviceLabel)}</div>` : ''}
          </div>
          <div class="cam-actions">
            <a class="btn btn-sm btn-ghost" href="camera.html?camera=${encodeURIComponent(camera.id)}">Open station</a>
            <button class="btn btn-sm btn-ghost" data-detect="${esc(camera.id)}">${camera.detectionEnabled === false ? 'Resume AI' : 'Pause AI'}</button>
            ${isAdmin ? `<button class="btn btn-sm btn-ghost" data-enable="${esc(camera.id)}">${camera.enabled === false ? 'Enable' : 'Disable'}</button>` : ''}
          </div>
        </article>`
      })
      .join('') +
    `<article class="cam-tile summary-tile">
        <h3>System status</h3>
        <div class="big-number">${online}/${cameras.length}</div>
        <p class="muted">cameras online</p>
        <p class="small">Groq vision: ${settings.groqApiKey ? 'on' : 'off'}<br/>Auto challan: ${settings.autoChallan ? 'on' : 'off'}</p>
      </article>`
}

$('#grid').addEventListener('click', async (event) => {
  const detect = event.target.closest('[data-detect]')
  const enable = event.target.closest('[data-enable]')
  const id = detect?.dataset.detect || enable?.dataset.enable
  if (!id) return
  const camera = cameras.find((item) => item.id === id)
  try {
    if (detect) {
      await updateDoc(doc(db, 'cameras', id), { detectionEnabled: camera.detectionEnabled === false, updatedAt: serverTimestamp() })
    } else {
      await updateDoc(doc(db, 'cameras', id), { enabled: camera.enabled === false, updatedAt: serverTimestamp() })
    }
  } catch (error) {
    toast(errorMessage(error), 'error')
  }
})

onSnapshot(
  collection(db, 'cameras'),
  (snap) => {
    cameras = snap.docs
      .map((item) => ({ id: item.id, ...item.data({ serverTimestamps: 'estimate' }) }))
      .sort((a, b) => a.id.localeCompare(b.id))
    render()
  },
  (error) => {
    $('#grid').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  },
)
setInterval(render, 5000)

onSnapshot(
  query(collection(db, 'violations'), orderBy('detectedAt', 'desc'), limit(8)),
  (snap) => {
    const feed = $('#feed')
    if (snap.empty) {
      feed.innerHTML = emptyState('No violations recorded yet.')
      return
    }
    feed.innerHTML = snap.docs
      .map((item) => {
        const v = item.data({ serverTimestamps: 'estimate' })
        return `
        <a class="feed-item" href="violations.html?id=${encodeURIComponent(item.id)}">
          ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" />` : '<div class="thumb-empty"></div>'}
          <div><strong>${esc(v.violationLabel)}</strong> ${pill(v.status)}
            <div class="small muted">${esc(v.cameraId)} · ${esc(v.plateNumber || 'plate not read')} · ${esc(pct(v.confidence))} · ${esc(timeAgo(v.detectedAt))}</div></div>
        </a>`
      })
      .join('')
  },
  (error) => {
    $('#feed').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  },
)
