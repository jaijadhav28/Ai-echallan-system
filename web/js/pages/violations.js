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
  updateDoc,
  writeBatch,
  serverTimestamp,
} from '../firebase.js'
import { VIOLATIONS, VIOLATION_LABELS, VIOLATION_STATUS, DETECTOR_LABELS } from '../constants.js'
import { getRules, normalisePlate, registeredPlates, audit } from '../db.js'
import { issueChallan } from '../challan.js'
import { detectObjects, findTripleRiding } from '../detection.js'
import { readPlate } from '../anpr.js'
import { analyseFrameWithGroq } from '../groq.js'
import { annotateEvidence, cropToCanvas, fileToDataUrl, frameToCanvas, loadImage, toJpeg } from '../media.js'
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
  pct,
  setBusy,
  toast,
  emptyState,
} from '../ui.js'

const { main, settings, isAdmin, profile } = await initPage({ key: 'violations', title: 'Violations' })
const PAGE = 100

main.innerHTML = `
  <div class="row-between">
    <p class="muted">Every detection with its evidence, ready for officer review.</p>
    <button class="btn btn-primary" id="analyzeBtn">🔍 Analyse an image</button>
  </div>
  <div class="grid grid-4" id="stats"></div>
  <section class="card">
    <div class="filters">
      <select id="fStatus"><option value="">All statuses</option>${Object.values(VIOLATION_STATUS).map((s) => `<option value="${s}">${humanize(s)}</option>`).join('')}</select>
      <select id="fType"><option value="">All types</option>${VIOLATIONS.map((v) => `<option value="${v.code}">${esc(v.label)}</option>`).join('')}</select>
      <select id="fCamera"><option value="">All cameras</option></select>
      <input id="fSearch" placeholder="Search plate…" />
    </div>
    <div class="table-wrap" id="table">Loading…</div>
    <div class="center"><button class="btn btn-ghost" id="moreBtn" hidden>Load older violations</button></div>
  </section>`

let violations = []
let lastDoc = null
let rules = {}

async function loadPage(reset = false) {
  try {
    if (reset) {
      violations = []
      lastDoc = null
    }
    const parts = [collection(db, 'violations'), orderBy('detectedAt', 'desc')]
    if (lastDoc) parts.push(startAfter(lastDoc))
    parts.push(limit(PAGE))
    const snap = await getDocs(query(...parts))
    lastDoc = snap.docs[snap.docs.length - 1] || lastDoc
    violations.push(...snap.docs.map((item) => ({ id: item.id, ...item.data() })))
    $('#moreBtn').hidden = snap.size < PAGE
    fillCameraFilter()
    render()
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

function fillCameraFilter() {
  const select = $('#fCamera')
  const current = select.value
  const ids = [...new Set(violations.map((v) => v.cameraId).filter(Boolean))].sort()
  select.innerHTML = '<option value="">All cameras</option>' + ids.map((id) => `<option>${esc(id)}</option>`).join('')
  select.value = current
}

function filtered() {
  const status = $('#fStatus').value
  const type = $('#fType').value
  const camera = $('#fCamera').value
  const search = normalisePlate($('#fSearch').value)
  return violations.filter(
    (v) =>
      (!status || v.status === status) &&
      (!type || v.violationType === type) &&
      (!camera || v.cameraId === camera) &&
      (!search || normalisePlate(v.plateNumber).includes(search)),
  )
}

function render() {
  const count = (status) => violations.filter((v) => v.status === status).length
  $('#stats').innerHTML = [
    ['Loaded', violations.length, 'most recent first'],
    ['Pending review', count(VIOLATION_STATUS.PENDING), 'need an officer decision'],
    ['Approved', count(VIOLATION_STATUS.APPROVED), 'no challan yet'],
    ['Challan issued', count(VIOLATION_STATUS.CHALLANED), 'sent to owners'],
  ]
    .map(([label, value, hint]) => `<div class="card stat"><span class="stat-label">${label}</span><span class="stat-value">${value}</span><span class="stat-hint">${hint}</span></div>`)
    .join('')

  const rows = filtered()
  if (!rows.length) {
    $('#table').innerHTML = emptyState('No violations match these filters.')
    return
  }
  $('#table').innerHTML = `
    <table class="table">
      <thead><tr><th>Evidence</th><th>Violation</th><th>Camera</th><th>Plate</th><th>Confidence</th><th>Detected</th><th>Status</th></tr></thead>
      <tbody>${rows
        .map(
          (v) => `<tr class="clickable" data-id="${esc(v.id)}">
            <td>${v.thumb ? `<img class="thumb" src="${esc(v.thumb)}" alt="" />` : '<div class="thumb-empty"></div>'}</td>
            <td><strong>${esc(v.violationLabel)}</strong><div class="small muted">${esc(DETECTOR_LABELS[v.detector] || v.detector || '')}</div></td>
            <td>${esc(v.cameraId)}<div class="small muted">${esc(v.location || '')}</div></td>
            <td>${esc(v.plateNumber || '—')}${v.plateRegistered ? ' <span class="small" title="Registered vehicle">✓</span>' : ''}</td>
            <td>${esc(pct(v.confidence))}</td>
            <td class="small">${esc(fmtDateTime(v.detectedAt))}</td>
            <td>${pill(v.status)}</td></tr>`,
        )
        .join('')}</tbody>
    </table>`
}

for (const id of ['#fStatus', '#fType', '#fCamera']) $(id).addEventListener('change', render)
$('#fSearch').addEventListener('input', render)
$('#moreBtn').addEventListener('click', () => loadPage(false))
$('#table').addEventListener('click', (event) => {
  const row = event.target.closest('[data-id]')
  if (row) openDetail(row.dataset.id)
})

// ------------------------------------------------------------------ detail --
async function openDetail(id) {
  let violation = violations.find((v) => v.id === id)
  if (!violation) {
    const snap = await getDoc(doc(db, 'violations', id))
    if (!snap.exists()) return toast('Violation not found', 'error')
    violation = { id: snap.id, ...snap.data() }
  }
  const rule = rules[violation.violationType] || {}
  const vehicleSnap = violation.plateNumber ? await getDoc(doc(db, 'vehicles', normalisePlate(violation.plateNumber))).catch(() => null) : null
  const vehicle = vehicleSnap?.exists() ? vehicleSnap.data() : null
  const open = violation.status !== VIOLATION_STATUS.CHALLANED

  const modal = openModal({
    title: `${violation.violationLabel} · ${violation.cameraId}`,
    wide: true,
    body: `
      <div class="detail-grid">
        <div><img class="evidence-img" id="evidenceImg" src="${esc(violation.thumb || '')}" alt="Evidence" />
          <p class="small muted" id="evidenceNote">Loading full evidence image…</p></div>
        <div class="stack">
          <div class="kv">
            <div><span>Status</span><b>${pill(violation.status)}</b></div>
            <div><span>Detected</span><b>${esc(fmtDateTime(violation.detectedAt))}</b></div>
            <div><span>Camera</span><b>${esc(violation.cameraId)} · ${esc(violation.location || '')}</b></div>
            <div><span>Detector</span><b>${esc(DETECTOR_LABELS[violation.detector] || violation.detector || '—')}</b></div>
            <div><span>Confidence</span><b>${esc(pct(violation.confidence))}</b></div>
            <div><span>Reason</span><b>${esc(violation.reason || '—')}</b></div>
            <div><span>Plate</span><b>${esc(violation.plateNumber || 'not read')} <span class="small muted">${esc(violation.plateSource || '')}</span></b></div>
            <div><span>Owner</span><b>${vehicle ? `${esc(vehicle.ownerName || 'unknown')} ${vehicle.ownerPhone ? `· ${esc(vehicle.ownerPhone)}` : ''}` : 'Not in Vehicles register'}</b></div>
            <div><span>Fine (rule)</span><b>${esc(fmtMoney(rule.fineAmount))} · ${esc(rule.section || '')}</b></div>
            ${violation.challanNumber ? `<div><span>Challan</span><b><a href="challans.html?n=${encodeURIComponent(violation.challanNumber)}">${esc(violation.challanNumber)}</a></b></div>` : ''}
            ${violation.remarks ? `<div><span>Remarks</span><b>${esc(violation.remarks)}</b></div>` : ''}
          </div>
          ${
            open
              ? `<form id="reviewForm" class="stack">
                  <div class="form-grid">
                    <div class="field"><label>Number plate (correct it if needed)</label><input name="plate" value="${esc(violation.plateNumber || '')}" placeholder="MH12AB1234" /></div>
                    <div class="field"><label>Fine amount (₹)</label><input name="fine" type="number" min="0" value="${esc(rule.fineAmount ?? '')}" /></div>
                  </div>
                  <div class="field"><label>Remarks</label><input name="remarks" value="${esc(violation.remarks || '')}" /></div>
                </form>`
              : ''
          }
        </div>
      </div>`,
    footer: `
      ${isAdmin ? '<button class="btn btn-danger" data-act="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      ${
        open
          ? `<button class="btn btn-ghost" data-act="reject">Reject</button>
             <button class="btn btn-ghost" data-act="approve">Approve only</button>
             <button class="btn btn-primary" data-act="issue">Approve &amp; issue challan</button>`
          : '<button class="btn btn-ghost" data-close>Close</button>'
      }`,
  })

  getDoc(doc(db, 'evidence', id))
    .then((snap) => {
      if (snap.exists() && snap.data().image) $('#evidenceImg', modal.el).src = snap.data().image
      $('#evidenceNote', modal.el).textContent = snap.exists() ? '' : 'Full image not available (showing thumbnail).'
    })
    .catch(() => {
      $('#evidenceNote', modal.el).textContent = 'Could not load the full image.'
    })

  modal.foot?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]')
    if (!button) return
    const act = button.dataset.act
    const form = $('#reviewForm', modal.el)
    const plate = form ? normalisePlate(form.plate.value) : ''
    const remarks = form ? form.remarks.value.trim() : ''
    setBusy(button, true)
    try {
      if (act === 'delete') {
        if (!(await confirmDialog('Delete this violation and its evidence?', { confirmLabel: 'Delete', danger: true }))) return
        const batch = writeBatch(db)
        batch.delete(doc(db, 'violations', id))
        batch.delete(doc(db, 'evidence', id))
        await batch.commit()
        audit(profile, 'VIOLATION_DELETED', `${violation.violationLabel} ${violation.plateNumber || ''}`)
        toast('Violation deleted', 'success')
      } else {
        const changes = {
          status: act === 'reject' ? VIOLATION_STATUS.REJECTED : VIOLATION_STATUS.APPROVED,
          remarks,
          reviewedBy: profile.userId,
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
        if (plate && plate !== normalisePlate(violation.plateNumber)) {
          changes.plateNumber = plate
          changes.plateSource = 'OFFICER_CORRECTED'
        }
        if (act === 'issue' && !plate) throw new Error('Enter the number plate before issuing a challan')
        await updateDoc(doc(db, 'violations', id), changes)
        if (act === 'issue') {
          const fine = form.fine.value === '' ? undefined : Number(form.fine.value)
          const challan = await issueChallan(id, { actor: profile.userId, fineAmount: fine, plateNumber: plate })
          audit(profile, 'CHALLAN_ISSUED', `${challan.challanNumber} for ${challan.plateNumber}`)
          toast(`Challan ${challan.challanNumber} issued`, 'success', 6000)
        } else {
          toast(`Violation ${act === 'reject' ? 'rejected' : 'approved'}`, 'success')
        }
      }
      modal.close()
      loadPage(true)
    } catch (error) {
      toast(errorMessage(error), 'error', 6000)
    } finally {
      setBusy(button, false)
    }
  })
}

// ----------------------------------------------------------------- analyse --
$('#analyzeBtn').addEventListener('click', () => {
  const modal = openModal({
    title: 'Analyse an image',
    wide: true,
    body: `
      <div class="stack">
        <p class="small muted">Runs the same in-browser detection (and Groq vision if configured) on a photo, then reads the plate.</p>
        <input type="file" accept="image/*" id="analyzeFile" />
        <div id="analyzeResult"></div>
      </div>`,
  })
  const input = $('#analyzeFile', modal.el)
  input.addEventListener('change', async () => {
    const file = input.files[0]
    if (!file) return
    const box = $('#analyzeResult', modal.el)
    box.innerHTML = '<p>Analysing… (the first run downloads the AI model)</p>'
    try {
      const image = await loadImage(await fileToDataUrl(file))
      const predictions = await detectObjects(image)
      const findings = findTripleRiding(predictions).map((hit) => ({
        type: 'TRIPLE_RIDING',
        confidence: hit.confidence,
        box: hit.box,
        reason: `${hit.riders.length} persons detected on one motorcycle`,
        detector: 'UPLOAD_ANALYSIS',
      }))
      let groqNote = 'Groq vision not configured (helmet / container checks skipped).'
      if (settings.groqApiKey) {
        try {
          const result = await analyseFrameWithGroq(toJpeg(frameToCanvas(image, 1024), 0.8), settings, 'Uploaded image')
          for (const item of result.detections) {
            findings.push({ type: item.type, confidence: item.confidence, box: null, reason: item.reason, detector: 'GROQ_VISION', plateHint: item.plateText })
          }
          groqNote = result.scene ? `Groq: ${result.scene}` : 'Groq vision checked the image.'
        } catch (error) {
          groqNote = `Groq failed: ${error.message}`
        }
      }

      const plates = await registeredPlates().catch(() => new Set())
      const hint = normalisePlate(findings.find((f) => f.plateHint)?.plateHint)
      const vehicleBox = predictions.find((p) => ['motorcycle', 'car', 'bus', 'truck'].includes(p.cls))?.box
      const plate =
        hint.length >= 6
          ? { plate: hint, source: 'AI_VISION', registered: plates.has(hint) }
          : await readPlate(vehicleBox ? cropToCanvas(image, vehicleBox, 0.1) : frameToCanvas(image, 1600), settings, plates).catch(
              () => ({ plate: '', source: 'NO_READ', registered: false }),
            )

      const objectBoxes = predictions.map((p) => ({ box: p.box, label: `${p.cls} ${Math.round(p.score * 100)}%`, colour: p.cls === 'person' ? '#3b82f6' : '#22c55e' }))
      const preview = annotateEvidence(image, objectBoxes, `Uploaded image · ${file.name}`)
      box.innerHTML = `
        <img class="evidence-img" src="${esc(preview)}" alt="" />
        <div class="kv compact">
          <div><span>Objects</span><b>${esc(predictions.map((p) => p.cls).join(', ') || 'none')}</b></div>
          <div><span>Plate</span><b>${esc(plate.plate || 'not read')}${plate.registered ? ' ✓ registered' : ''}</b></div>
          <div><span>AI note</span><b>${esc(groqNote)}</b></div>
        </div>
        ${
          findings.length
            ? `<h4>Findings</h4><ul>${findings.map((f) => `<li><b>${esc(VIOLATION_LABELS[f.type])}</b> ${esc(pct(f.confidence))} – ${esc(f.reason)}</li>`).join('')}</ul>
               <button class="btn btn-primary" id="recordBtn">Record ${findings.length} violation(s)</button>`
            : '<div class="info-box">No violation found automatically. You can still record one from the Camera Station using the report buttons.</div>'
        }`

      $('#recordBtn', modal.el)?.addEventListener('click', async (event) => {
        setBusy(event.currentTarget, true, 'Saving…')
        try {
          for (const finding of findings) {
            const boxes = finding.box ? [{ box: finding.box, label: VIOLATION_LABELS[finding.type], colour: '#dc2626' }] : []
            const banner = `EVIDENCE | UPLOAD | ${new Date().toLocaleString('en-IN')}`
            const ref = doc(collection(db, 'violations'))
            const batch = writeBatch(db)
            batch.set(ref, {
              cameraId: 'UPLOAD',
              cameraName: 'Uploaded image',
              location: 'Uploaded evidence',
              violationType: finding.type,
              violationLabel: VIOLATION_LABELS[finding.type],
              confidence: Math.round(finding.confidence * 1000) / 1000,
              detector: finding.detector,
              reason: finding.reason,
              box: finding.box ? finding.box.map(Math.round) : null,
              plateNumber: plate.plate || '',
              plateSource: plate.source || '',
              plateRegistered: Boolean(plate.registered),
              thumb: annotateEvidence(image, boxes, banner, 320, 0.6),
              detectedAt: serverTimestamp(),
              status: VIOLATION_STATUS.PENDING,
              reviewedBy: '',
              challanId: null,
              challanNumber: null,
              source: 'UPLOAD',
              createdBy: profile.userId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
            batch.set(doc(db, 'evidence', ref.id), { image: annotateEvidence(image, boxes, banner), violationId: ref.id, createdAt: serverTimestamp() })
            await batch.commit()
          }
          toast('Recorded for review', 'success')
          modal.close()
          loadPage(true)
        } catch (error) {
          toast(errorMessage(error), 'error')
          setBusy(event.currentTarget, false)
        }
      })
    } catch (error) {
      box.innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
    }
  })
})

rules = await getRules().catch(() => ({}))
await loadPage(true)
const wanted = new URLSearchParams(location.search).get('id')
if (wanted) openDetail(wanted)
