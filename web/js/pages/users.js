import { initPage } from '../layout.js'
import { db, collection, doc, getDocs, query, orderBy, limit, updateDoc, writeBatch, serverTimestamp } from '../firebase.js'
import { ROLE_LABELS } from '../constants.js'
import { createUserAsAdmin } from '../auth.js'
import { audit } from '../db.js'
import { $, esc, errorMessage, fmtDateTime, formToObject, openModal, confirmDialog, pill, setBusy, toast, emptyState } from '../ui.js'

const { main, profile } = await initPage({ key: 'users', title: 'Users', adminOnly: true })

main.innerHTML = `
  <div class="row-between">
    <div class="tabs" id="tabs">
      <button class="tab active" data-view="users">Users</button>
      <button class="tab" data-view="audit">Audit log</button>
    </div>
    <button class="btn btn-primary" id="addBtn">+ Add user</button>
  </div>
  <div id="pending"></div>
  <section class="card"><div class="table-wrap" id="table">Loading…</div></section>`

let users = []
let view = 'users'

async function load() {
  try {
    if (view === 'audit') return loadAudit()
    const snap = await getDocs(collection(db, 'users'))
    users = snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(a.userId).localeCompare(String(b.userId)))
    render()
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

function render() {
  const waiting = users.filter((u) => !u.active && u.approved === false)
  $('#pending').innerHTML = waiting.length
    ? `<section class="card highlight"><h3 class="card-title">Account requests waiting for approval</h3>
        ${waiting
          .map(
            (u) => `<div class="row-between request-row"><div><strong>${esc(u.userId)}</strong> · ${esc(u.name)}
              <div class="small muted">${esc(u.email)} · ${esc(u.phone || 'no phone')} · requested ${esc(fmtDateTime(u.createdAt))}</div></div>
              <div class="actions"><button class="btn btn-sm btn-success" data-approve="${esc(u.id)}">Approve</button>
              <button class="btn btn-sm btn-danger" data-remove="${esc(u.id)}">Reject</button></div></div>`,
          )
          .join('')}</section>`
    : ''

  if (!users.length) {
    $('#table').innerHTML = emptyState('No users')
    return
  }
  $('#table').innerHTML = `
    <table class="table">
      <thead><tr><th>User ID</th><th>Name</th><th>Role</th><th>Contact</th><th>Status</th><th></th></tr></thead>
      <tbody>${users
        .map((u) => {
          const status = u.active ? 'ACTIVE' : u.approved === false ? 'WAITING' : 'INACTIVE'
          return `<tr>
            <td><strong>${esc(u.userId)}</strong></td>
            <td>${esc(u.name)}<div class="small muted">${esc(u.designation || '')}${u.station ? ` · ${esc(u.station)}` : ''}</div></td>
            <td>${esc(ROLE_LABELS[u.role] || u.role)}</td>
            <td class="small">${esc(u.email)}<br/>${esc(u.phone || '')}</td>
            <td>${pill(status, status === 'WAITING' ? 'Waiting approval' : undefined)}</td>
            <td class="actions">
              <button class="btn btn-sm btn-ghost" data-edit="${esc(u.id)}">Edit</button>
              ${u.id !== profile.id ? `<button class="btn btn-sm btn-danger" data-remove="${esc(u.id)}">Remove access</button>` : ''}
            </td></tr>`
        })
        .join('')}</tbody>
    </table>
    <p class="small muted">"Remove access" deletes the E-Challan profile, so the login stops working here.
      To delete the login itself, use Firebase console → Authentication → Users.</p>`
}

async function loadAudit() {
  const snap = await getDocs(query(collection(db, 'audit'), orderBy('at', 'desc'), limit(150)))
  $('#pending').innerHTML = ''
  $('#table').innerHTML = snap.empty
    ? emptyState('No audit entries yet.')
    : `<table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${snap.docs
        .map((item) => {
          const a = item.data()
          return `<tr><td class="small">${esc(fmtDateTime(a.at))}</td><td>${esc(a.actor)}</td><td>${esc(a.action)}</td><td class="small">${esc(a.detail)}</td></tr>`
        })
        .join('')}</tbody></table>`
}

function userForm(u = {}) {
  const editing = Boolean(u.id)
  return `
    <form id="userForm" class="stack">
      <div class="form-grid">
        <div class="field"><label>User ID</label><input name="userId" required ${editing ? 'disabled' : ''} value="${esc(u.userId || '')}" placeholder="OFFICER101" /></div>
        <div class="field"><label>Full name</label><input name="name" required value="${esc(u.name || '')}" /></div>
        <div class="field"><label>Email</label><input name="email" type="email" required ${editing ? 'disabled' : ''} value="${esc(u.email || '')}" /></div>
        <div class="field"><label>Mobile</label><input name="phone" value="${esc(u.phone || '')}" /></div>
        <div class="field"><label>Role</label><select name="role">
          <option value="officer" ${u.role !== 'admin' ? 'selected' : ''}>Traffic Officer</option>
          <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Administrator</option></select></div>
        <div class="field"><label>Designation</label><input name="designation" value="${esc(u.designation || '')}" /></div>
        <div class="field"><label>Station</label><input name="station" value="${esc(u.station || '')}" /></div>
        ${editing ? '' : '<div class="field"><label>Initial password (min 8)</label><input name="password" type="password" required minlength="8" /></div>'}
      </div>
      ${editing && u.id !== profile.id ? `<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''} /> Account active</label>` : ''}
    </form>`
}

function openEditor(u) {
  const editing = Boolean(u)
  const modal = openModal({
    title: editing ? `Edit ${u.userId}` : 'Add user',
    body: userForm(u || {}),
    footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Save</button>',
  })
  modal.el.querySelector('[data-save]').addEventListener('click', async (event) => {
    const form = modal.el.querySelector('#userForm')
    if (!form.reportValidity()) return
    const data = formToObject(form)
    const button = event.currentTarget
    setBusy(button, true, 'Saving…')
    try {
      if (editing) {
        const changes = {
          name: data.name,
          phone: data.phone,
          role: u.id === profile.id ? u.role : data.role,
          designation: data.designation,
          station: data.station,
          updatedAt: serverTimestamp(),
        }
        if (u.id !== profile.id) {
          changes.active = Boolean(data.active)
          if (changes.active) changes.approved = true
        }
        await updateDoc(doc(db, 'users', u.id), changes)
        audit(profile, 'USER_UPDATED', u.userId)
      } else {
        await createUserAsAdmin(data, profile)
        audit(profile, 'USER_CREATED', `${data.userId.toUpperCase()} (${data.role})`)
      }
      modal.close()
      toast('User saved', 'success')
      load()
    } catch (error) {
      toast(errorMessage(error), 'error', 6000)
      setBusy(button, false)
    }
  })
}

$('#addBtn').addEventListener('click', () => openEditor(null))
$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-view]')
  if (!tab) return
  view = tab.dataset.view
  $('#tabs').querySelectorAll('.tab').forEach((item) => item.classList.toggle('active', item === tab))
  $('#addBtn').hidden = view !== 'users'
  load()
})

main.addEventListener('click', async (event) => {
  const approve = event.target.closest('[data-approve]')
  const remove = event.target.closest('[data-remove]')
  const edit = event.target.closest('[data-edit]')
  if (edit) return openEditor(users.find((u) => u.id === edit.dataset.edit))
  try {
    if (approve) {
      const u = users.find((item) => item.id === approve.dataset.approve)
      await updateDoc(doc(db, 'users', u.id), { active: true, approved: true, updatedAt: serverTimestamp() })
      audit(profile, 'USER_APPROVED', u.userId)
      toast(`${u.userId} approved`, 'success')
      load()
    }
    if (remove) {
      const u = users.find((item) => item.id === remove.dataset.remove)
      if (!(await confirmDialog(`Remove ${u.userId}'s access to E-Challan?`, { confirmLabel: 'Remove', danger: true }))) return
      const batch = writeBatch(db)
      batch.delete(doc(db, 'users', u.id))
      if (u.userId) batch.delete(doc(db, 'userIndex', u.userId))
      await batch.commit()
      audit(profile, 'USER_REMOVED', u.userId)
      toast('Access removed', 'success')
      load()
    }
  } catch (error) {
    toast(errorMessage(error), 'error')
  }
})

load()
