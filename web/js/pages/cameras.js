import { initPage } from '../layout.js'
import { db, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp } from '../firebase.js'
import { DIRECTIONS } from '../constants.js'
import { cameraState, CAMERA_STATE_LABELS, newCameraDoc, audit } from '../db.js'
import { $, esc, errorMessage, formToObject, openModal, confirmDialog, pill, setBusy, timeAgo, toast, copyText, emptyState } from '../ui.js'

const { main, settings, isAdmin, profile } = await initPage({ key: 'cameras', title: 'Cameras' })

main.innerHTML = `
  <div class="row-between">
    <p class="muted">A camera here is a named location. Any phone or laptop becomes that camera by opening its station link.</p>
    ${isAdmin ? '<button class="btn btn-primary" id="addBtn">+ Add camera</button>' : ''}
  </div>
  <section class="card"><div class="table-wrap" id="table">Loading…</div></section>`

let cameras = []

async function load() {
  try {
    const snap = await getDocs(collection(db, 'cameras'))
    cameras = snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => a.id.localeCompare(b.id))
    render()
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

function stationLink(id) {
  return new URL(`camera.html?camera=${encodeURIComponent(id)}`, location.href).toString()
}

function render() {
  if (!cameras.length) {
    $('#table').innerHTML = emptyState(isAdmin ? 'No cameras yet. Add one, or load demo data in Settings.' : 'No cameras yet.')
    return
  }
  $('#table').innerHTML = `
    <table class="table">
      <thead><tr><th>Camera</th><th>Location</th><th>Direction rule</th><th>Status</th><th>Last frame</th><th>Violations</th><th></th></tr></thead>
      <tbody>${cameras
        .map((camera) => {
          const stateKey = cameraState(camera, settings)
          return `<tr>
            <td><strong>${esc(camera.id)}</strong><div class="small muted">${esc(camera.name || '')}</div></td>
            <td>${esc(camera.location || '—')}</td>
            <td class="small">${esc(DIRECTIONS.find((d) => d.value === (camera.allowedDirection || 'ANY'))?.label || 'Any')}</td>
            <td>${pill(stateKey, CAMERA_STATE_LABELS[stateKey])}${camera.detectionEnabled === false ? '<div class="small muted">AI paused</div>' : ''}</td>
            <td class="small">${esc(timeAgo(camera.lastSeen))}</td>
            <td>${esc(camera.violationCount || 0)}</td>
            <td class="actions">
              <a class="btn btn-sm btn-primary" href="camera.html?camera=${encodeURIComponent(camera.id)}">Open station</a>
              <button class="btn btn-sm btn-ghost" data-copy="${esc(camera.id)}">Copy link</button>
              ${isAdmin ? `<button class="btn btn-sm btn-ghost" data-edit="${esc(camera.id)}">Edit</button>
              <button class="btn btn-sm btn-danger" data-delete="${esc(camera.id)}">Delete</button>` : ''}
            </td></tr>`
        })
        .join('')}</tbody>
    </table>`
}

function cameraForm(camera = {}) {
  const editing = Boolean(camera.id)
  return `
    <form id="cameraForm" class="stack">
      <div class="form-grid">
        <div class="field"><label>Camera ID</label><input name="id" required ${editing ? 'disabled' : ''} value="${esc(camera.id || '')}" placeholder="CAM-04" /></div>
        <div class="field"><label>Name</label><input name="name" required value="${esc(camera.name || '')}" placeholder="Camera 4" /></div>
      </div>
      <div class="field"><label>Location</label><input name="location" value="${esc(camera.location || '')}" placeholder="Station Road Junction" /></div>
      <div class="field"><label>Description</label><input name="description" value="${esc(camera.description || '')}" /></div>
      <div class="field"><label>Permitted traffic direction (for wrong-side detection)</label>
        <select name="allowedDirection">${DIRECTIONS.map((d) => `<option value="${d.value}" ${d.value === (camera.allowedDirection || 'ANY') ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}</select>
        <span class="small muted">As seen in the camera picture. Leave "Any" if the road is two-way.</span></div>
      <label class="check"><input type="checkbox" name="enabled" ${camera.enabled === false ? '' : 'checked'} /> Camera enabled</label>
      <label class="check"><input type="checkbox" name="detectionEnabled" ${camera.detectionEnabled === false ? '' : 'checked'} /> AI detection enabled</label>
    </form>`
}

function openEditor(camera) {
  const editing = Boolean(camera)
  const modal = openModal({
    title: editing ? `Edit ${camera.id}` : 'Add camera',
    body: cameraForm(camera || {}),
    footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Save</button>',
  })
  modal.el.querySelector('[data-save]').addEventListener('click', async (event) => {
    const form = modal.el.querySelector('#cameraForm')
    if (!form.reportValidity()) return
    const data = formToObject(form)
    const button = event.currentTarget
    setBusy(button, true, 'Saving…')
    try {
      if (editing) {
        await updateDoc(doc(db, 'cameras', camera.id), {
          name: data.name,
          location: data.location,
          description: data.description,
          allowedDirection: data.allowedDirection,
          enabled: data.enabled,
          detectionEnabled: data.detectionEnabled,
          updatedAt: serverTimestamp(),
        })
        audit(profile, 'CAMERA_UPDATED', camera.id)
      } else {
        const id = data.id.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
        if (!id) throw new Error('Camera ID can use letters, numbers, - and _')
        const ref = doc(db, 'cameras', id)
        if ((await getDoc(ref)).exists()) throw new Error(`Camera ${id} already exists`)
        await setDoc(ref, newCameraDoc({ ...data, id }))
        audit(profile, 'CAMERA_CREATED', id)
      }
      modal.close()
      toast('Camera saved', 'success')
      load()
    } catch (error) {
      toast(errorMessage(error), 'error')
      setBusy(button, false)
    }
  })
}

$('#addBtn')?.addEventListener('click', () => openEditor(null))

$('#table').addEventListener('click', async (event) => {
  const copy = event.target.closest('[data-copy]')
  const edit = event.target.closest('[data-edit]')
  const remove = event.target.closest('[data-delete]')
  if (copy) copyText(stationLink(copy.dataset.copy))
  if (edit) openEditor(cameras.find((item) => item.id === edit.dataset.edit))
  if (remove) {
    const id = remove.dataset.delete
    if (!(await confirmDialog(`Delete camera ${id}? Its violations and challans are kept.`, { confirmLabel: 'Delete', danger: true }))) return
    try {
      await deleteDoc(doc(db, 'cameras', id))
      audit(profile, 'CAMERA_DELETED', id)
      toast('Camera deleted', 'success')
      load()
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }
})

load()
