// Authentication: Firebase Auth (email + password) plus a Firestore profile
// (users/{uid}) that holds the role. Officers log in with their User ID; the
// public userIndex/{USERID} document maps it to the login email.
import {
  auth,
  db,
  initializeApp,
  deleteApp,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  doc,
  getDoc,
  writeBatch,
  serverTimestamp,
} from './firebase.js'
import { firebaseConfig } from './firebase-config.js'
import { seedDefaults } from './db.js'

const USER_ID_PATTERN = /^[A-Z0-9_-]{3,30}$/

export function normaliseUserId(value) {
  return String(value || '').trim().toUpperCase()
}

export function validateNewAccount({ userId, name, email, password }) {
  if (!USER_ID_PATTERN.test(normaliseUserId(userId))) {
    return 'User ID must be 3–30 letters, numbers, _ or -'
  }
  if (!String(name || '').trim()) return 'Enter the full name'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || '').trim())) return 'Enter a valid email address'
  if (String(password || '').length < 8) return 'Password must be at least 8 characters'
  return ''
}

export function authMessage(error) {
  const code = error?.code || ''
  const messages = {
    'auth/invalid-credential': 'Invalid User ID / email or password.',
    'auth/wrong-password': 'Invalid User ID / email or password.',
    'auth/user-not-found': 'Invalid User ID / email or password.',
    'auth/invalid-email': 'That email address is not valid.',
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/weak-password': 'Password is too weak (use at least 8 characters).',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'Cannot reach Firebase. Check the internet connection.',
    'auth/operation-not-allowed':
      'Email/Password sign-in is not enabled. Firebase console → Authentication → Sign-in method → enable Email/Password.',
    'auth/requires-recent-login': 'Please log out and log in again, then retry.',
    'permission-denied':
      'Firestore refused the request. Publish firestore.rules in the Firebase console (Firestore → Rules).',
  }
  return messages[code] || error?.message || 'Something went wrong.'
}

// ---------------------------------------------------------------- session --
let authReady = null

export function waitForAuth() {
  if (!authReady) {
    authReady = new Promise((resolve) => {
      const stop = onAuthStateChanged(auth, (user) => {
        stop()
        resolve(user)
      })
    })
  }
  return authReady
}

export async function loadProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

export async function getSession() {
  const user = await waitForAuth()
  if (!user) return null
  const profile = await loadProfile(user.uid).catch(() => null)
  return { user, profile }
}

const never = () => new Promise(() => {})

/** Guard for staff pages: redirects to the login page when not allowed. */
export async function requireStaff({ adminOnly = false } = {}) {
  const session = await getSession()
  if (!session) {
    location.replace('index.html')
    return never()
  }
  const { profile } = session
  if (!profile || profile.active !== true) {
    await signOut(auth)
    location.replace(`index.html?msg=${profile ? 'inactive' : 'noprofile'}`)
    return never()
  }
  if (adminOnly && profile.role !== 'admin') {
    location.replace('dashboard.html')
    return never()
  }
  return session
}

export async function resolveEmail(idOrEmail) {
  const value = String(idOrEmail || '').trim()
  if (value.includes('@')) return value
  const snap = await getDoc(doc(db, 'userIndex', normaliseUserId(value)))
  if (!snap.exists()) throw new Error('No account found for this User ID.')
  return snap.data().email
}

export async function login(idOrEmail, password) {
  const email = await resolveEmail(idOrEmail)
  let credential
  try {
    credential = await signInWithEmailAndPassword(auth, email, password)
  } catch (error) {
    throw new Error(authMessage(error))
  }
  const profile = await loadProfile(credential.user.uid)
  if (!profile) {
    await signOut(auth)
    throw new Error('This login has no E-Challan profile. Ask the administrator to add you.')
  }
  if (profile.active !== true) {
    await signOut(auth)
    throw new Error(
      profile.approved === false
        ? 'Your account request is waiting for administrator approval.'
        : 'This account has been deactivated. Contact the administrator.',
    )
  }
  return profile
}

export function logout() {
  return signOut(auth)
}

export async function sendReset(idOrEmail) {
  const email = await resolveEmail(idOrEmail)
  try {
    await sendPasswordResetEmail(auth, email)
  } catch (error) {
    throw new Error(authMessage(error))
  }
  return email
}

export async function changePassword(currentPassword, newPassword) {
  const user = auth.currentUser
  if (!user) throw new Error('Not signed in')
  if (String(newPassword).length < 8) throw new Error('New password must be at least 8 characters')
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword))
    await updatePassword(user, newPassword)
  } catch (error) {
    throw new Error(authMessage(error))
  }
}

// ---------------------------------------------------------------- accounts --
export async function isSetupDone() {
  const snap = await getDoc(doc(db, 'meta', 'setup'))
  return snap.exists()
}

function profileDocument({ uid, userId, name, email, phone, role, designation, station, active, createdBy }) {
  return {
    uid,
    userId,
    name: String(name || '').trim(),
    email: String(email || '').trim(),
    phone: String(phone || '').trim(),
    role,
    designation: designation || (role === 'admin' ? 'RTO Administrator' : 'Traffic Officer'),
    station: station || '',
    active,
    approved: active,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }
}

async function ensureIdFree(userId) {
  const snap = await getDoc(doc(db, 'userIndex', userId))
  if (snap.exists()) throw new Error(`User ID ${userId} is already taken.`)
}

/** Creates the very first administrator. Allowed only once (see firestore.rules). */
export async function createFirstAdmin(fields) {
  const problem = validateNewAccount(fields)
  if (problem) throw new Error(problem)
  if (await isSetupDone()) throw new Error('Setup is already complete. Log in instead.')
  const userId = normaliseUserId(fields.userId)

  let credential
  try {
    credential = await createUserWithEmailAndPassword(auth, fields.email.trim(), fields.password)
  } catch (error) {
    throw new Error(authMessage(error))
  }
  const uid = credential.user.uid
  try {
    const batch = writeBatch(db)
    batch.set(
      doc(db, 'users', uid),
      profileDocument({ ...fields, uid, userId, role: 'admin', active: true, createdBy: 'setup' }),
    )
    batch.set(doc(db, 'userIndex', userId), { email: fields.email.trim(), uid })
    batch.set(doc(db, 'meta', 'setup'), { adminUid: uid, createdAt: serverTimestamp() })
    await batch.commit()
    await seedDefaults()
  } catch (error) {
    throw new Error(
      `The login was created but Firestore refused the profile (${error.code || error.message}). ` +
        'Publish firestore.rules in the Firebase console, then delete this user under Authentication → Users and try again.',
    )
  }
}

/** Officer self-registration: the account stays inactive until an admin approves it. */
export async function requestAccount(fields) {
  const problem = validateNewAccount(fields)
  if (problem) throw new Error(problem)
  const userId = normaliseUserId(fields.userId)
  await ensureIdFree(userId)

  let credential
  try {
    credential = await createUserWithEmailAndPassword(auth, fields.email.trim(), fields.password)
  } catch (error) {
    throw new Error(authMessage(error))
  }
  const uid = credential.user.uid
  try {
    const batch = writeBatch(db)
    batch.set(
      doc(db, 'users', uid),
      profileDocument({ ...fields, uid, userId, role: 'officer', active: false, createdBy: 'self-request' }),
    )
    batch.set(doc(db, 'userIndex', userId), { email: fields.email.trim(), uid })
    await batch.commit()
  } finally {
    await signOut(auth)
  }
}

/**
 * Admin creates a user. A second Firebase app instance is used so the admin's
 * own session is not replaced by the new account's session.
 */
export async function createUserAsAdmin(fields, adminProfile) {
  const problem = validateNewAccount(fields)
  if (problem) throw new Error(problem)
  const userId = normaliseUserId(fields.userId)
  await ensureIdFree(userId)

  const secondary = initializeApp(firebaseConfig, `secondary-${Date.now()}`)
  let uid
  try {
    const secondaryAuth = getAuth(secondary)
    const credential = await createUserWithEmailAndPassword(secondaryAuth, fields.email.trim(), fields.password)
    uid = credential.user.uid
    await signOut(secondaryAuth)
  } catch (error) {
    throw new Error(authMessage(error))
  } finally {
    await deleteApp(secondary).catch(() => {})
  }

  const batch = writeBatch(db)
  batch.set(
    doc(db, 'users', uid),
    profileDocument({
      ...fields,
      uid,
      userId,
      role: fields.role === 'admin' ? 'admin' : 'officer',
      active: true,
      createdBy: adminProfile?.userId || 'admin',
    }),
  )
  batch.set(doc(db, 'userIndex', userId), { email: fields.email.trim(), uid })
  await batch.commit()
  return uid
}
