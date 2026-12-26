// Firestore helpers shared by several pages.
import {
  db,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  addDoc,
  collection,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from './firebase.js'
import { DEFAULT_SETTINGS, VIOLATIONS } from './constants.js'
import { toMillis } from './ui.js'

// --------------------------------------------------------------- settings --
let settingsCache = null

export async function getSettings(force = false) {
  if (settingsCache && !force) return settingsCache
  const snap = await getDoc(doc(db, 'settings', 'app'))
  settingsCache = { ...DEFAULT_SETTINGS, ...(snap.exists() ? snap.data() : {}) }
  return settingsCache
}

export async function saveSettings(changes) {
  await setDoc(doc(db, 'settings', 'app'), { ...changes, updatedAt: serverTimestamp() }, { merge: true })
  settingsCache = null
  return getSettings(true)
}

// ------------------------------------------------------------------ rules --
export function defaultRule(violation) {
  return {
    code: violation.code,
    label: violation.label,
    section: violation.section,
    description: violation.description,
    severity: violation.severity,
    fineAmount: violation.fine,
    minConfidence: 0.6,
    autoChallan: true,
    enabled: true,
  }
}

export async function getRules() {
  const map = {}
  for (const violation of VIOLATIONS) map[violation.code] = defaultRule(violation)
  const snap = await getDocs(collection(db, 'violationRules'))
  snap.forEach((item) => {
    map[item.id] = { ...(map[item.id] || {}), ...item.data(), code: item.id }
  })
  return map
}

export async function resetRules() {
  const batch = writeBatch(db)
  for (const violation of VIOLATIONS) {
    batch.set(doc(db, 'violationRules', violation.code), { ...defaultRule(violation), updatedAt: serverTimestamp() })
  }
  await batch.commit()
}

/** First-run defaults: violation rules and the settings document. */
export async function seedDefaults() {
  const batch = writeBatch(db)
  for (const violation of VIOLATIONS) {
    batch.set(doc(db, 'violationRules', violation.code), { ...defaultRule(violation), updatedAt: serverTimestamp() })
  }
  batch.set(doc(db, 'settings', 'app'), { ...DEFAULT_SETTINGS, updatedAt: serverTimestamp() }, { merge: true })
  await batch.commit()
}

// ------------------------------------------------------------------ audit --
export async function audit(profile, action, detail = '') {
  try {
    await addDoc(collection(db, 'audit'), {
      action,
      detail,
      actor: profile?.userId || '',
      actorName: profile?.name || '',
      at: serverTimestamp(),
    })
  } catch (error) {
    console.warn('Audit log write failed', error)
  }
}

// ---------------------------------------------------------------- plates --
export function normalisePlate(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

export async function registeredPlates() {
  const snap = await getDocs(collection(db, 'vehicles'))
  return new Set(snap.docs.map((item) => item.id))
}

// ---------------------------------------------------------------- cameras --
export function cameraState(camera, settings = DEFAULT_SETTINGS) {
  if (camera.enabled === false) return 'DISABLED'
  const freshWindow = Math.max(30000, Number(settings.snapshotIntervalSec || 5) * 4000)
  const fresh = Date.now() - toMillis(camera.lastSeen) < freshWindow
  if (camera.status === 'ONLINE' && fresh) return 'ONLINE'
  if (camera.status === 'STOPPED') return 'STOPPED'
  if (!camera.lastSeen) return 'NEVER'
  return 'OFFLINE'
}

export const CAMERA_STATE_LABELS = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  STOPPED: 'Stopped',
  DISABLED: 'Disabled',
  NEVER: 'Not started yet',
}

/**
 * A camera that says ONLINE but has stopped sending heartbeats is marked
 * OFFLINE and a maintenance alert is raised. Any signed-in page runs this, so
 * no server is needed. The alert id is deterministic, so two browsers doing
 * the check at the same time create one alert, not two.
 */
export async function checkCameraHealth(settings = DEFAULT_SETTINGS) {
  const staleAfter = Math.max(60000, Number(settings.snapshotIntervalSec || 5) * 6000)
  const snap = await getDocs(collection(db, 'cameras'))
  for (const item of snap.docs) {
    const camera = item.data()
    if (camera.enabled === false || camera.status !== 'ONLINE') continue
    const last = toMillis(camera.lastSeen)
    if (!last || Date.now() - last < staleAfter) continue
    await updateDoc(item.ref, { status: 'OFFLINE', updatedAt: serverTimestamp() })
    await setDoc(
      doc(db, 'alerts', `offline_${item.id}_${last}`),
      {
        type: 'CAMERA_OFFLINE',
        cameraId: item.id,
        cameraName: camera.name || item.id,
        location: camera.location || '',
        severity: 'warning',
        status: 'OPEN',
        message: `${camera.name || item.id} stopped sending frames. Check the camera device, its battery and its internet connection.`,
        lastSeen: camera.lastSeen,
        createdAt: serverTimestamp(),
      },
      { merge: true },
    )
  }
}

export async function resolveCameraAlerts(cameraId, profile) {
  const snap = await getDocs(query(collection(db, 'alerts'), where('cameraId', '==', cameraId)))
  const open = snap.docs.filter((item) => item.data().status !== 'RESOLVED')
  if (!open.length) return
  const batch = writeBatch(db)
  for (const item of open) {
    batch.update(item.ref, {
      status: 'RESOLVED',
      resolution: 'Camera station started again.',
      resolvedBy: profile?.userId || '',
      resolvedAt: serverTimestamp(),
    })
  }
  await batch.commit()
}

// -------------------------------------------------------------- demo data --
const DEMO_CAMERAS = [
  {
    id: 'CAM-01',
    name: 'Camera 1',
    location: 'Main Road Junction - South Approach',
    description: 'Demo camera. Open the Camera Station on any phone or laptop and pick this camera.',
    allowedDirection: 'ANY',
  },
  {
    id: 'CAM-02',
    name: 'Camera 2',
    location: 'Ring Road - Service Lane',
    description: 'One-way service lane: traffic must move left to right.',
    allowedDirection: 'LEFT_TO_RIGHT',
  },
  {
    id: 'CAM-03',
    name: 'Camera 3',
    location: 'Market Street - Bus Stand Entry',
    description: 'High two-wheeler density: helmet and triple riding checks.',
    allowedDirection: 'ANY',
  },
]

// Obviously fictional owners. Add real phone numbers yourself to test SMS.
const DEMO_VEHICLES = [
  { plate: 'MH12AB1234', ownerName: 'Demo Owner One', vehicleType: 'Two Wheeler', makeModel: 'Honda Activa', colour: 'Grey' },
  { plate: 'MH14CD5678', ownerName: 'Demo Owner Two', vehicleType: 'Two Wheeler', makeModel: 'TVS Jupiter', colour: 'Blue' },
  { plate: 'KA01EF9012', ownerName: 'Demo Owner Three', vehicleType: 'Car', makeModel: 'Maruti Swift', colour: 'White' },
]

export function newCameraDoc(fields) {
  return {
    name: fields.name || fields.id,
    location: fields.location || '',
    description: fields.description || '',
    allowedDirection: fields.allowedDirection || 'ANY',
    enabled: fields.enabled !== false,
    detectionEnabled: fields.detectionEnabled !== false,
    status: 'NEVER',
    lastSeen: null,
    snapshot: '',
    fps: 0,
    violationCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }
}

export async function seedDemoData() {
  let cameras = 0
  let vehicles = 0
  for (const camera of DEMO_CAMERAS) {
    const ref = doc(db, 'cameras', camera.id)
    if ((await getDoc(ref)).exists()) continue
    await setDoc(ref, newCameraDoc(camera))
    cameras += 1
  }
  for (const vehicle of DEMO_VEHICLES) {
    const ref = doc(db, 'vehicles', vehicle.plate)
    if ((await getDoc(ref)).exists()) continue
    await setDoc(ref, {
      plateNumber: vehicle.plate,
      ownerName: vehicle.ownerName,
      ownerPhone: '',
      ownerAddress: '',
      vehicleType: vehicle.vehicleType,
      makeModel: vehicle.makeModel,
      colour: vehicle.colour,
      source: 'DEMO',
      violationCount: 0,
      totalFine: 0,
      totalPaid: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    vehicles += 1
  }
  return { cameras, vehicles }
}
