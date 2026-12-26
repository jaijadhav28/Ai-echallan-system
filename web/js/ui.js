// Small UI toolkit: escaping, formatting, toasts, modals, CSV, script loading.

export const $ = (selector, root = document) => root.querySelector(selector)
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

export function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}

export function el(html) {
  const template = document.createElement('template')
  template.innerHTML = html.trim()
  return template.content.firstElementChild
}

// ----------------------------------------------------------------- dates --
export function toDate(value) {
  if (!value) return null
  if (value instanceof Date) return value
  if (typeof value.toDate === 'function') return value.toDate()
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000)
  if (typeof value === 'number' || typeof value === 'string') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  return null
}

export function toMillis(value) {
  const date = toDate(value)
  return date ? date.getTime() : 0
}

export function fmtDateTime(value) {
  const date = toDate(value)
  if (!date) return '—'
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function fmtDate(value) {
  const date = toDate(value)
  if (!date) return '—'
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function ymd(value = new Date()) {
  const date = toDate(value) || new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function timeAgo(value) {
  const ms = toMillis(value)
  if (!ms) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

export function fmtMoney(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

export function pct(value) {
  return `${Math.round(Number(value || 0) * 100)}%`
}

export function humanize(value) {
  const text = String(value || '').toLowerCase().replace(/_/g, ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ----------------------------------------------------------------- pills --
const PILL_TONES = {
  PENDING_REVIEW: 'amber',
  APPROVED: 'blue',
  REJECTED: 'gray',
  CHALLAN_ISSUED: 'green',
  PENDING: 'amber',
  PAID: 'green',
  CANCELLED: 'gray',
  DISPUTED: 'red',
  OPEN: 'red',
  ACKNOWLEDGED: 'amber',
  RESOLVED: 'green',
  ONLINE: 'green',
  OFFLINE: 'red',
  STOPPED: 'gray',
  DISABLED: 'gray',
  NEVER: 'gray',
  ACTIVE: 'green',
  INACTIVE: 'gray',
  WAITING: 'amber',
}

export function pill(status, label) {
  const tone = PILL_TONES[status] || 'gray'
  return `<span class="pill pill-${tone}">${esc(label || humanize(status))}</span>`
}

// ---------------------------------------------------------------- errors --
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  const code = error?.code || ''
  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return 'Permission denied by Firestore. Check that firestore.rules is published and your account is active.'
  }
  if (code === 'unavailable') return 'Cannot reach Firebase. Check the internet connection.'
  if (code === 'failed-precondition') return `Firestore needs an index or setup step: ${error.message}`
  return error?.message || fallback
}

// ---------------------------------------------------------------- toasts --
let toastWrap = null

export function toast(message, type = 'info', ms = 3800) {
  if (!toastWrap) {
    toastWrap = el('<div class="toast-wrap"></div>')
    document.body.append(toastWrap)
  }
  const item = el(`<div class="toast toast-${type}"></div>`)
  item.textContent = message
  toastWrap.append(item)
  setTimeout(() => item.remove(), ms)
}

// ---------------------------------------------------------------- modals --
export function openModal({ title, body = '', footer = '', wide = false, onClose } = {}) {
  const overlay = el(`
    <div class="modal-overlay">
      <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head"><h3></h3><button class="icon-btn" data-close aria-label="Close">&times;</button></div>
        <div class="modal-body"></div>
        <div class="modal-foot"></div>
      </div>
    </div>`)
  overlay.querySelector('h3').textContent = title || ''
  const bodyEl = overlay.querySelector('.modal-body')
  const footEl = overlay.querySelector('.modal-foot')
  if (typeof body === 'string') bodyEl.innerHTML = body
  else if (body) bodyEl.append(body)
  if (!footer) footEl.remove()
  else if (typeof footer === 'string') footEl.innerHTML = footer
  else footEl.append(footer)

  const onKey = (event) => {
    if (event.key === 'Escape') close()
  }
  function close() {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
    if (onClose) onClose()
  }
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-close]')) close()
  })
  document.addEventListener('keydown', onKey)
  document.body.append(overlay)
  return { el: overlay, body: bodyEl, foot: footEl, close }
}

export function confirmDialog(message, { confirmLabel = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false
    const modal = openModal({
      title: 'Please confirm',
      body: `<p>${esc(message)}</p>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(confirmLabel)}</button>`,
      onClose: () => {
        if (!answered) resolve(false)
      },
    })
    modal.el.querySelector('[data-ok]').addEventListener('click', () => {
      answered = true
      modal.close()
      resolve(true)
    })
  })
}

// ------------------------------------------------------------------ misc --
export function setBusy(button, busy, busyLabel = 'Please wait…') {
  if (!button) return
  if (busy) {
    button.dataset.label = button.innerHTML
    button.disabled = true
    button.textContent = busyLabel
  } else {
    button.disabled = false
    if (button.dataset.label) button.innerHTML = button.dataset.label
  }
}

export function formToObject(form) {
  const data = {}
  for (const element of form.elements) {
    if (!element.name) continue
    if (element.type === 'checkbox') data[element.name] = element.checked
    else if (element.type === 'password') data[element.name] = element.value
    else if (element.type === 'number') data[element.name] = element.value === '' ? null : Number(element.value)
    else data[element.name] = element.value.trim()
  }
  return data
}

export function downloadCsv(filename, headers, rows) {
  const cell = (value) => {
    const text = String(value ?? '')
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const csv = [headers.map(cell).join(','), ...rows.map((row) => row.map(cell).join(','))].join('\n')
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    toast('Copied to clipboard', 'success')
  } catch {
    window.prompt('Copy this text:', text)
  }
}

const scriptCache = new Map()

export function loadScript(url) {
  if (!scriptCache.has(url)) {
    scriptCache.set(
      url,
      new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = url
        script.async = true
        script.onload = () => resolve()
        script.onerror = () => {
          scriptCache.delete(url)
          reject(new Error(`Could not load ${url}. Check the internet connection.`))
        }
        document.head.append(script)
      }),
    )
  }
  return scriptCache.get(url)
}

const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js'

export async function makeChart(canvas, config) {
  await loadScript(CHART_JS)
  return new window.Chart(canvas, config)
}

export const CHART_COLORS = ['#2563eb', '#f59e0b', '#dc2626', '#7c3aed', '#059669', '#0891b2']

export function emptyState(message) {
  return `<div class="empty">${esc(message)}</div>`
}

// ------------------------------------------------------- phone-friendly tables --
// On narrow screens CSS shows each table row as a card. Every cell needs to
// know its column name for that, so copy the <th> text into data-label.
export function labelTable(table) {
  const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim())
  if (!headers.length) return
  table.classList.add('responsive')
  for (const row of table.querySelectorAll('tbody tr')) {
    ;[...row.children].forEach((cell, index) => {
      if (!cell.hasAttribute('data-label')) cell.setAttribute('data-label', headers[index] || '')
    })
  }
}

/** Label every `.table` inside root now and whenever pages re-render. */
export function watchTables(root = document.body) {
  const run = () => root.querySelectorAll('table.table').forEach(labelTable)
  run()
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      run()
    })
  }).observe(root, { childList: true, subtree: true })
}
