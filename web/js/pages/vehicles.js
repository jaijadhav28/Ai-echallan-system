import { initPage } from '../layout.js'
import { db, collection, doc, getDoc, getDocs, query, where, setDoc, deleteDoc, serverTimestamp } from '../firebase.js'
import { normalisePlate, audit } from '../db.js'
import {
  $,
  esc,
  errorMessage,
  fmtDateTime,
  fmtMoney,
  formToObject,
  openModal,
  confirmDialog,
  pill,
  setBusy,
  toast,
  toDate,
  emptyState,
} from '../ui.js'

const { main, isAdmin, profile } = await initPage({ key: 'vehicles', title: 'Vehicles' })

main.innerHTML = `
  <div class="row-between">
    <p class="muted">The local vehicle register. Plates that match an entry here exactly are marked "registered", and the owner's details go onto the challan.</p>
    <button class="btn btn-primary" id="addBtn">+ Add vehicle</button>
  </div>
  <section class="card">
    <div class="filters"><input id="search" placeholder="Search plate or owner…" /></div>
    <div class="table-wrap" id="table">Loading…</div>
  </section>`

let vehicles = []

async function load() {
  try {
    const snap = await getDocs(collection(db, 'vehicles'))
    vehicles = snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => a.id.localeCompare(b.id))
    render()
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

function render() {
  const term = $('#search').value.trim().toUpperCase()
  const rows = vehicles.filter(
    (v) => !term || v.id.includes(normalisePlate(term) || '§') || String(v.ownerName || '').toUpperCase().includes(term),
  )
  if (!rows.length) {
    $('#table').innerHTML = emptyState('No vehicles found.')
    return
  }
  $('#table').innerHTML = `
    <table class="table">
      <thead><tr><th>Plate</th><th>Owner</th><th>Mobile</th><th>Vehicle</th><th>Violations</th><th>Fines</th><th>Paid</th><th></th></tr></thead>
      <tbody>${rows
        .map(
          (v) => `<tr>
            <td><strong>${esc(v.id)}</strong><div class="small muted">${esc(v.source || '')}</div></td>
            <td>${esc(v.ownerName || '—')}</td>
            <td>${esc(v.ownerPhone || '—')}</td>
            <td class="small">${esc([v.vehicleType, v.makeModel, v.colour].filter(Boolean).join(' · ') || '—')}</td>
            <td>${esc(v.violationCount || 0)}</td>
            <td>${esc(fmtMoney(v.totalFine))}</td>
            <td>${esc(fmtMoney(v.totalPaid))}</td>
            <td class="actions">
              <button class="btn btn-sm btn-ghost" data-history="${esc(v.id)}">History</button>
              <button class="btn btn-sm btn-ghost" data-edit="${esc(v.id)}">Edit</button>
              ${isAdmin ? `<button class="btn btn-sm btn-danger" data-delete="${esc(v.id)}">Delete</button>` : ''}
            </td></tr>`,
        )
        .join('')}</tbody>
    </table>`
}

function openEditor(vehicle) {
  const editing = Boolean(vehicle)
  const v = vehicle || {}
  const modal = openModal({
    title: editing ? `Edit ${v.id}` : 'Add vehicle',
    body: `
      <form id="vehicleForm" class="stack">
        <div class="form-grid">
          <div class="field"><label>Number plate</label><input name="plate" required ${editing ? 'disabled' : ''} value="${esc(v.id || '')}" placeholder="MH12AB1234" /></div>
          <div class="field"><label>Vehicle type</label><input name="vehicleType" value="${esc(v.vehicleType || 'Two Wheeler')}" /></div>
          <div class="field"><label>Owner name</label><input name="ownerName" value="${esc(v.ownerName || '')}" /></div>
          <div class="field"><label>Owner mobile</label><input name="ownerPhone" inputmode="tel" value="${esc(v.ownerPhone || '')}" /></div>
          <div class="field"><label>Make / model</label><input name="makeModel" value="${esc(v.makeModel || '')}" /></div>
          <div class="field"><label>Colour</label><input name="colour" value="${esc(v.colour || '')}" /></div>
        </div>
        <div class="field"><label>Address</label><input name="ownerAddress" value="${esc(v.ownerAddress || '')}" /></div>
      </form>`,
    footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Save</button>',
  })
  modal.el.querySelector('[data-save]').addEventListener('click', async (event) => {
    const form = modal.el.querySelector('#vehicleForm')
    if (!form.reportValidity()) return
    const data = formToObject(form)
    const plate = editing ? v.id : normalisePlate(data.plate)
    const button = event.currentTarget
    if (!/^[A-Z0-9]{6,12}$/.test(plate)) return toast('Enter a valid number plate (letters and numbers only)', 'error')
    setBusy(button, true, 'Saving…')
    try {
      const ref = doc(db, 'vehicles', plate)
      if (!editing && (await getDoc(ref)).exists()) throw new Error(`${plate} is already registered`)
      const fields = {
        plateNumber: plate,
        ownerName: data.ownerName,
        ownerPhone: data.ownerPhone,
        ownerAddress: data.ownerAddress,
        vehicleType: data.vehicleType,
        makeModel: data.makeModel,
        colour: data.colour,
        updatedAt: serverTimestamp(),
      }
      await setDoc(
        ref,
        editing ? fields : { ...fields, source: 'MANUAL', violationCount: 0, totalFine: 0, totalPaid: 0, createdAt: serverTimestamp() },
        { merge: true },
      )
      audit(profile, editing ? 'VEHICLE_UPDATED' : 'VEHICLE_CREATED', plate)
      modal.close()
      toast('Vehicle saved', 'success')
      load()
    } catch (error) {
      toast(errorMessage(error), 'error')
      setBusy(button, false)
    }
  })
}

async function showHistory(plate) {
  const modal = openModal({ title: `History · ${plate}`, wide: true, body: '<p>Loading…</p>' })
  try {
    const snap = await getDocs(query(collection(db, 'challans'), where('plateNumber', '==', plate)))
    const rows = snap.docs.map((item) => item.data()).sort((a, b) => (toDate(b.issuedAt) || 0) - (toDate(a.issuedAt) || 0))
    modal.body.innerHTML = rows.length
      ? `<table class="table"><thead><tr><th>Challan</th><th>Violation</th><th>Fine</th><th>Issued</th><th>Status</th></tr></thead><tbody>${rows
          .map(
            (c) => `<tr><td><a href="challans.html?n=${encodeURIComponent(c.challanNumber)}">${esc(c.challanNumber)}</a></td>
              <td>${esc(c.violationLabel)}</td><td>${esc(fmtMoney(c.fineAmount))}</td><td class="small">${esc(fmtDateTime(c.issuedAt))}</td><td>${pill(c.status)}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : emptyState('No challans for this vehicle.')
  } catch (error) {
    modal.body.innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

$('#addBtn').addEventListener('click', () => openEditor(null))
$('#search').addEventListener('input', render)
$('#table').addEventListener('click', async (event) => {
  const history = event.target.closest('[data-history]')
  const edit = event.target.closest('[data-edit]')
  const remove = event.target.closest('[data-delete]')
  if (history) showHistory(history.dataset.history)
  if (edit) openEditor(vehicles.find((v) => v.id === edit.dataset.edit))
  if (remove) {
    const plate = remove.dataset.delete
    if (!(await confirmDialog(`Remove ${plate} from the register? Its challans are kept.`, { confirmLabel: 'Delete', danger: true }))) return
    try {
      await deleteDoc(doc(db, 'vehicles', plate))
      audit(profile, 'VEHICLE_DELETED', plate)
      toast('Vehicle removed', 'success')
      load()
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }
})

load()
