// Camera Station: turns this phone / laptop into a traffic camera.
//   source (device camera, video file, image) → TensorFlow.js detection →
//   violation (+ evidence, plate) → optional automatic challan.
// It also sends a small snapshot + heartbeat so Live Monitoring can show it.
import { initPage } from '../layout.js'
import {
  db,
  collection,
  doc,
  getDocs,
  onSnapshot,
  updateDoc,
  writeBatch,
  serverTimestamp,
  increment,
} from '../firebase.js'
import { VIOLATIONS, VIOLATION_LABELS, VIOLATION_STATUS, DIRECTIONS } from '../constants.js'
import { getRules, registeredPlates, resolveCameraAlerts, normalisePlate, audit } from '../db.js'
import { loadModel, detectObjects, findTripleRiding, TripleRidingFilter, VehicleTracker } from '../detection.js'
import { readPlate } from '../anpr.js'
import { analyseFrameWithGroq } from '../groq.js'
import { issueChallan } from '../challan.js'
import { annotateEvidence, cropToCanvas, drawBoxes, frameToCanvas, sourceSize, toJpeg } from '../media.js'
import { $, esc, errorMessage, fmtMoney, pct, toast } from '../ui.js'

const { main, settings, profile } = await initPage({ key: 'camera', title: 'Camera Station' })

const SAMPLE_IMAGE = 'assets/sample_traffic.jpg'

main.innerHTML = `
  <div class="station">
    <section class="card">
      <div class="form-grid">
        <div class="field"><label>Camera</label><select id="cameraSelect"></select></div>
        <div class="field"><label>Video source</label>
          <select id="sourceSelect">
            <option value="device">This device's camera</option>
            <option value="video">Video file from this device</option>
            <option value="image">Image file from this device</option>
            <option value="sample">Built-in sample image</option>
          </select></div>
        <div class="field" id="deviceField"><label>Which camera</label><select id="deviceSelect"><option value="">Back camera (default)</option></select></div>
        <div class="field" id="fileField" hidden><label>File</label><input type="file" id="fileInput" /></div>
      </div>
      <div class="row">
        <button class="btn btn-primary" id="startBtn">▶ Start</button>
        <button class="btn btn-danger" id="stopBtn" disabled>■ Stop</button>
        <label class="check"><input type="checkbox" id="aiToggle" checked /> AI detection</label>
        <span class="muted small" id="statusText">Not started</span>
      </div>
    </section>

    <div class="station-grid">
      <section class="card stage-card">
        <div class="stage" id="stage">
          <div class="stage-empty" id="stageEmpty">Pick a camera and press Start.<br/>
            <span class="small muted">The browser will ask for camera permission.</span></div>
          <video id="video" playsinline muted hidden></video>
          <img id="image" alt="" hidden />
          <canvas id="overlay" class="overlay"></canvas>
        </div>
        <div class="row wrap manual" id="manual">
          <span class="small muted">Report what you see:</span>
          ${VIOLATIONS.map((v) => `<button class="btn btn-sm btn-ghost" data-manual="${v.code}">${esc(v.label)}</button>`).join('')}
        </div>
      </section>

      <aside class="stack">
        <section class="card">
          <h3 class="card-title">Status</h3>
          <div class="kv compact">
            <div><span>Model</span><b id="modelState">Not loaded</b></div>
            <div><span>Detection speed</span><b id="fpsState">—</b></div>
            <div><span>Objects in frame</span><b id="objectsState">—</b></div>
            <div><span>Direction rule</span><b id="directionState">—</b></div>
            <div><span>Groq vision</span><b>${settings.groqApiKey ? 'On (helmet / container)' : 'Off – no key'}</b></div>
            <div><span>Auto challan</span><b>${settings.autoChallan ? 'On (registered plates only)' : 'Off – officer review'}</b></div>
            <div><span>Recorded here</span><b id="countState">0</b></div>
          </div>
        </section>
        <section class="card">
          <h3 class="card-title">Last violation</h3>
          <div id="lastViolation" class="muted small">None yet.</div>
        </section>
        <section class="card">
          <h3 class="card-title">Activity log</h3>
          <div class="log" id="log"></div>
        </section>
      </aside>
    </div>
  </div>`

const video = $('#video')
const image = $('#image')
const overlay = $('#overlay')
const cameraSelect = $('#cameraSelect')
const sourceSelect = $('#sourceSelect')
const deviceSelect = $('#deviceSelect')
const fileInput = $('#fileInput')
const startBtn = $('#startBtn')
const stopBtn = $('#stopBtn')
const aiToggle = $('#aiToggle')

const state = {
  cameras: [],
  camera: null,
  cameraUnsub: null,
  stream: null,
  objectUrl: '',
  source: null,
  sourceKind: '',
  running: false,
  timers: [],
  busy: false,
  predictions: [],
  rules: {},
  plates: new Set(),
  tracker: new VehicleTracker(),
  triple: new TripleRidingFilter(3),
  cooldown: new Map(),
  recorded: 0,
  detectMs: 0,
  wakeLock: null,
}

// ----------------------------------------------------------------- helpers --
function log(message, type = 'info') {
  const box = $('#log')
  const item = document.createElement('div')
  item.className = `log-item log-${type}`
  item.textContent = `${new Date().toLocaleTimeString()}  ${message}`
  box.prepend(item)
  while (box.children.length > 60) box.lastChild.remove()
}

function setStatus(text) {
  $('#statusText').textContent = text
}

function cameraLabel(camera) {
  return `${camera.id} · ${camera.name || ''}${camera.location ? ` (${camera.location})` : ''}`
}

async function loadCameras() {
  const snap = await getDocs(collection(db, 'cameras'))
  state.cameras = snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => a.id.localeCompare(b.id))
  const wanted = new URLSearchParams(location.search).get('camera')
  if (!state.cameras.length) {
    cameraSelect.innerHTML = '<option value="">No cameras yet – add one on the Cameras page</option>'
    startBtn.disabled = true
    return
  }
  cameraSelect.innerHTML = state.cameras
    .map((camera) => `<option value="${esc(camera.id)}" ${camera.id === wanted ? 'selected' : ''}>${esc(cameraLabel(camera))}${camera.enabled === false ? ' – disabled' : ''}</option>`)
    .join('')
}

async function listDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((item) => item.kind === 'videoinput')
  const current = deviceSelect.value
  deviceSelect.innerHTML =
    '<option value="">Back camera (default)</option>' +
    devices
      .map((item, index) => `<option value="${esc(item.deviceId)}">${esc(item.label || `Camera ${index + 1}`)}</option>`)
      .join('')
  deviceSelect.value = current
}

function updateSourceFields() {
  const kind = sourceSelect.value
  $('#deviceField').hidden = kind !== 'device'
  $('#fileField').hidden = !(kind === 'video' || kind === 'image')
  fileInput.accept = kind === 'video' ? 'video/*' : 'image/*'
}

sourceSelect.addEventListener('change', updateSourceFields)
updateSourceFields()

// ------------------------------------------------------------------ source --
async function openSource() {
  const kind = sourceSelect.value
  video.hidden = true
  image.hidden = true
  $('#stageEmpty').hidden = true

  if (kind === 'device') {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot open the camera here. Use https:// (Firebase Hosting) or http://localhost.')
    }
    const constraints = deviceSelect.value
      ? { deviceId: { exact: deviceSelect.value }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    state.stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false })
    video.srcObject = state.stream
    video.loop = false
    await video.play()
    video.hidden = false
    state.source = video
    listDevices().catch(() => {})
    return state.stream.getVideoTracks()[0]?.label || 'Device camera'
  }

  if (kind === 'video') {
    const file = fileInput.files[0]
    if (!file) throw new Error('Choose a video file first')
    state.objectUrl = URL.createObjectURL(file)
    video.srcObject = null
    video.src = state.objectUrl
    video.loop = true
    await video.play()
    video.hidden = false
    state.source = video
    return `Video: ${file.name}`
  }

  const src = kind === 'sample' ? SAMPLE_IMAGE : null
  if (!src && !fileInput.files[0]) throw new Error('Choose an image file first')
  if (!src) state.objectUrl = URL.createObjectURL(fileInput.files[0])
  image.src = src || state.objectUrl
  await image.decode()
  image.hidden = false
  state.source = image
  return kind === 'sample' ? 'Sample image' : `Image: ${fileInput.files[0].name}`
}

function closeSource() {
  if (state.stream) state.stream.getTracks().forEach((track) => track.stop())
  state.stream = null
  video.pause()
  video.removeAttribute('src')
  video.srcObject = null
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
  state.objectUrl = ''
  state.source = null
}

// -------------------------------------------------------------- start/stop --
startBtn.addEventListener('click', start)
stopBtn.addEventListener('click', () => stop('Stopped by officer'))

async function start() {
  const camera = state.cameras.find((item) => item.id === cameraSelect.value)
  if (!camera) return toast('Choose a camera', 'error')
  if (camera.enabled === false) return toast('This camera is disabled. Enable it on the Cameras page.', 'error')

  startBtn.disabled = true
  setStatus('Starting…')
  try {
    state.rules = await getRules()
    state.plates = await registeredPlates().catch(() => new Set())
    const deviceLabel = await openSource()
    state.camera = camera
    state.sourceKind = sourceSelect.value
    state.running = true
    state.tracker.reset()
    state.triple = new TripleRidingFilter(3)
    state.cooldown.clear()
    state.groqStillDone = false
    cameraSelect.disabled = true
    sourceSelect.disabled = true
    stopBtn.disabled = false
    $('#directionState').textContent = DIRECTIONS.find((d) => d.value === (camera.allowedDirection || 'ANY'))?.label || 'Any'
    log(`Started ${camera.id} using ${deviceLabel}`, 'success')
    setStatus(`Running as ${camera.id}`)

    watchCameraDoc(camera.id)
    await updateDoc(doc(db, 'cameras', camera.id), {
      status: 'ONLINE',
      lastSeen: serverTimestamp(),
      deviceLabel: deviceLabel.slice(0, 80),
      source: state.sourceKind.toUpperCase(),
      updatedAt: serverTimestamp(),
    })
    resolveCameraAlerts(camera.id, profile).catch(() => {})
    requestWakeLock()

    sizeOverlay()
    loadModel()
      .then(() => {
        $('#modelState').textContent = 'Ready (TensorFlow.js)'
        log('Detection model loaded')
      })
      .catch((error) => {
        $('#modelState').textContent = 'Failed to load'
        log(`Model failed to load: ${error.message}. Manual reporting still works.`, 'error')
      })
    $('#modelState').textContent = 'Loading…'

    detectLoop()
    state.timers.push(setInterval(heartbeat, Math.max(2, Number(settings.snapshotIntervalSec) || 5) * 1000))
    heartbeat()
    if (settings.groqApiKey) {
      state.timers.push(setInterval(groqPass, Math.max(5, Number(settings.groqIntervalSec) || 15) * 1000))
    }
  } catch (error) {
    closeSource()
    $('#stageEmpty').hidden = false
    startBtn.disabled = false
    setStatus('Not started')
    const message =
      error.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access in the browser and try again.'
        : errorMessage(error)
    toast(message, 'error', 6000)
    log(message, 'error')
  }
}

async function stop(reason) {
  if (!state.running) return
  state.running = false
  state.timers.forEach((timer) => clearInterval(timer))
  state.timers = []
  if (state.cameraUnsub) state.cameraUnsub()
  state.cameraUnsub = null
  closeSource()
  overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height)
  if (state.wakeLock) state.wakeLock.release().catch(() => {})
  state.wakeLock = null
  const camera = state.camera
  state.camera = null
  startBtn.disabled = false
  stopBtn.disabled = true
  cameraSelect.disabled = false
  sourceSelect.disabled = false
  $('#stageEmpty').hidden = false
  video.hidden = true
  image.hidden = true
  setStatus('Stopped')
  log(reason || 'Stopped')
  if (camera) {
    await updateDoc(doc(db, 'cameras', camera.id), { status: 'STOPPED', fps: 0, updatedAt: serverTimestamp() }).catch(() => {})
  }
}

function watchCameraDoc(cameraId) {
  state.cameraUnsub = onSnapshot(doc(db, 'cameras', cameraId), (snap) => {
    if (!snap.exists()) {
      stop('Camera was deleted by an administrator')
      return
    }
    const data = snap.data()
    state.camera = { ...state.camera, ...data, id: cameraId }
    if (data.enabled === false) stop('Camera was disabled by an administrator')
    else if (data.detectionEnabled === false && aiToggle.checked) {
      aiToggle.checked = false
      log('AI detection paused from Live Monitoring')
    } else if (data.detectionEnabled !== false && !aiToggle.checked && state.lastRemoteDetection === false) {
      aiToggle.checked = true
      log('AI detection resumed from Live Monitoring')
    }
    state.lastRemoteDetection = data.detectionEnabled !== false
  })
}

async function requestWakeLock() {
  try {
    state.wakeLock = await navigator.wakeLock?.request('screen')
  } catch {
    /* optional: keeps phone screens awake while streaming */
  }
}

window.addEventListener('pagehide', () => {
  if (state.running && state.camera) {
    updateDoc(doc(db, 'cameras', state.camera.id), { status: 'STOPPED', updatedAt: serverTimestamp() }).catch(() => {})
  }
})

// --------------------------------------------------------------- detection --
function sizeOverlay() {
  const { width, height } = sourceSize(state.source)
  overlay.width = width || 1
  overlay.height = height || 1
}

function drawOverlay() {
  const ctx = overlay.getContext('2d')
  ctx.clearRect(0, 0, overlay.width, overlay.height)
  drawBoxes(
    ctx,
    state.predictions.map((item) => ({
      box: item.box,
      label: `${item.cls}${item.trackId ? ` #${item.trackId}` : ''} ${Math.round(item.score * 100)}%`,
      colour: item.cls === 'person' ? '#3b82f6' : '#22c55e',
    })),
  )
}

async function detectLoop() {
  if (!state.running) return
  const started = performance.now()
  if (aiToggle.checked && !state.busy && state.source) {
    state.busy = true
    try {
      const { width, height } = sourceSize(state.source)
      if (width && (overlay.width !== width || overlay.height !== height)) sizeOverlay()
      const predictions = await detectObjects(state.source)
      state.tracker.update(predictions)
      state.predictions = predictions
      drawOverlay()
      state.detectMs = performance.now() - started
      $('#fpsState').textContent = `${(1000 / Math.max(state.detectMs, 1)).toFixed(1)} frames/s`
      const counts = {}
      for (const item of predictions) counts[item.cls] = (counts[item.cls] || 0) + 1
      $('#objectsState').textContent =
        Object.entries(counts)
          .map(([name, count]) => `${count} ${name}`)
          .join(', ') || 'none'
      await evaluate(predictions, width, height)
    } catch (error) {
      if (!String(error.message).includes('Could not load')) console.warn(error)
    } finally {
      state.busy = false
    }
  } else if (!aiToggle.checked) {
    state.predictions = []
    drawOverlay()
  }
  const wait = Math.max(150, Number(settings.detectEveryMs) || 500)
  setTimeout(detectLoop, wait)
}

async function evaluate(predictions, width, height) {
  for (const hit of state.triple.update(findTripleRiding(predictions))) {
    await consider({
      type: 'TRIPLE_RIDING',
      confidence: hit.confidence,
      box: hit.box,
      reason: `${hit.riders.length} persons detected on one motorcycle`,
      detector: 'TFJS',
    })
  }
  for (const hit of state.tracker.wrongWay(state.camera?.allowedDirection || 'ANY', width, height)) {
    await consider({
      type: 'WRONG_SIDE_DRIVING',
      confidence: hit.confidence,
      box: hit.box,
      reason: `${hit.track.cls} #${hit.track.id} moving against the permitted direction`,
      detector: 'TFJS',
    })
  }
}

async function groqPass() {
  if (!state.running || !aiToggle.checked || !state.source || state.groqBusy) return
  const still = state.sourceKind === 'image' || state.sourceKind === 'sample'
  if (still && state.groqStillDone) return // a still image only needs one pass
  const interesting = still || state.predictions.some((item) => item.cls === 'motorcycle' || item.cls === 'person')
  if (!interesting) return
  state.groqBusy = true
  try {
    if (still) state.groqStillDone = true
    const frame = toJpeg(frameToCanvas(state.source, 1024), 0.8)
    const result = await analyseFrameWithGroq(frame, settings, `${state.camera.id} at ${state.camera.location || 'unknown'}`)
    for (const item of result.detections) {
      await consider({
        type: item.type,
        confidence: item.confidence,
        box: null,
        reason: item.reason || 'Reported by Groq vision',
        detector: 'GROQ_VISION',
        plateHint: item.plateText,
      })
    }
  } catch (error) {
    log(`Groq: ${error.message}`, 'error')
  } finally {
    state.groqBusy = false
  }
}

async function consider(candidate) {
  const rule = state.rules[candidate.type] || {}
  if (rule.enabled === false) return
  const threshold = Math.max(Number(rule.minConfidence ?? 0.6), Number(settings.minConfidence ?? 0.55))
  if (candidate.confidence < threshold) return
  const now = Date.now()
  const last = state.cooldown.get(candidate.type) || 0
  if (now - last < Number(settings.cooldownSec || 60) * 1000) return
  state.cooldown.set(candidate.type, now)
  await recordViolation(candidate)
}

// --------------------------------------------------------------- recording --
async function recordViolation({ type, confidence, box, reason, detector, plateHint = '' }) {
  if (!state.source || !state.camera) return
  const camera = state.camera
  const label = VIOLATION_LABELS[type] || type
  const banner = `EVIDENCE | ${camera.id} | ${camera.location || ''} | ${new Date().toLocaleString('en-IN')}`
  const boxes = box ? [{ box, label: `${label} ${Math.round(confidence * 100)}%`, colour: '#dc2626' }] : []
  const evidence = annotateEvidence(state.source, boxes, banner)
  const thumb = annotateEvidence(state.source, boxes, banner, 320, 0.6)

  // Number plate: Groq's reading first, otherwise OCR on the vehicle (or whole frame).
  let plate = { plate: '', source: '', registered: false }
  const hinted = normalisePlate(plateHint)
  if (hinted.length >= 6) {
    plate = { plate: hinted, source: 'AI_VISION', registered: state.plates.has(hinted) }
  } else {
    try {
      const crop = box ? cropToCanvas(state.source, box, 0.1) : frameToCanvas(state.source, 1600)
      plate = await readPlate(crop, settings, state.plates)
    } catch (error) {
      log(`Plate reading failed: ${error.message}`, 'error')
    }
  }

  const violationRef = doc(collection(db, 'violations'))
  const data = {
    cameraId: camera.id,
    cameraName: camera.name || camera.id,
    location: camera.location || '',
    violationType: type,
    violationLabel: label,
    confidence: Math.round(confidence * 1000) / 1000,
    detector,
    reason,
    box: box ? box.map((value) => Math.round(value)) : null,
    plateNumber: plate.plate || '',
    plateSource: plate.source || '',
    plateRegistered: Boolean(plate.registered),
    thumb,
    detectedAt: serverTimestamp(),
    status: detector === 'OFFICER_MANUAL' ? VIOLATION_STATUS.APPROVED : VIOLATION_STATUS.PENDING,
    reviewedBy: detector === 'OFFICER_MANUAL' ? profile.userId : '',
    challanId: null,
    challanNumber: null,
    source: 'CAMERA_STATION',
    createdBy: profile.userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }

  try {
    const batch = writeBatch(db)
    batch.set(violationRef, data)
    batch.set(doc(db, 'evidence', violationRef.id), { image: evidence, violationId: violationRef.id, createdAt: serverTimestamp() })
    batch.update(doc(db, 'cameras', camera.id), { violationCount: increment(1), lastDetectionAt: serverTimestamp() })
    await batch.commit()
  } catch (error) {
    log(`Could not save the violation: ${errorMessage(error)}`, 'error')
    return
  }

  state.recorded += 1
  $('#countState').textContent = String(state.recorded)
  log(`${label} recorded (${pct(confidence)})${plate.plate ? ` – plate ${plate.plate}` : ' – plate not read'}`, 'warn')
  showLastViolation(data, evidence)

  const rule = state.rules[type] || {}
  if (settings.autoChallan && rule.autoChallan !== false && plate.plate && plate.registered) {
    try {
      const challan = await issueChallan(violationRef.id, { actor: 'AI-AUTO' })
      log(`Challan ${challan.challanNumber} issued automatically (${fmtMoney(challan.fineAmount)})`, 'success')
      audit(profile, 'CHALLAN_AUTO_ISSUED', `${challan.challanNumber} for ${challan.plateNumber}`)
    } catch (error) {
      log(`Auto challan failed: ${error.message}`, 'error')
    }
  }
}

function showLastViolation(data, evidence) {
  $('#lastViolation').innerHTML = `
    <img class="evidence-img" src="${esc(evidence)}" alt="Evidence" />
    <div class="kv compact">
      <div><span>Type</span><b>${esc(data.violationLabel)}</b></div>
      <div><span>Confidence</span><b>${esc(pct(data.confidence))}</b></div>
      <div><span>Plate</span><b>${esc(data.plateNumber || 'not read')}${data.plateRegistered ? ' ✓ registered' : ''}</b></div>
      <div><span>Status</span><b>${esc(data.status === 'APPROVED' ? 'Approved (officer report)' : 'Waiting for review')}</b></div>
    </div>`
}

$('#manual').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-manual]')
  if (!button) return
  if (!state.running) return toast('Start the camera first', 'error')
  button.disabled = true
  try {
    await recordViolation({
      type: button.dataset.manual,
      confidence: 1,
      box: null,
      reason: `Reported by ${profile.userId} from the camera station`,
      detector: 'OFFICER_MANUAL',
    })
  } finally {
    button.disabled = false
  }
})

// --------------------------------------------------------------- heartbeat --
async function heartbeat() {
  if (!state.running || !state.camera || !state.source) return
  const canvas = frameToCanvas(state.source, 360)
  if (!canvas) return
  if (state.predictions.length) {
    drawBoxes(
      canvas.getContext('2d'),
      state.predictions.map((item) => ({ box: item.box, colour: item.cls === 'person' ? '#3b82f6' : '#22c55e' })),
      canvas.scale,
    )
  }
  try {
    await updateDoc(doc(db, 'cameras', state.camera.id), {
      status: 'ONLINE',
      lastSeen: serverTimestamp(),
      snapshot: toJpeg(canvas, 0.55),
      fps: state.detectMs ? Math.round((1000 / state.detectMs) * 10) / 10 : 0,
      updatedAt: serverTimestamp(),
    })
  } catch (error) {
    log(`Heartbeat failed: ${errorMessage(error)}`, 'error')
  }
}

await loadCameras().catch((error) => toast(errorMessage(error), 'error'))
