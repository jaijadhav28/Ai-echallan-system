// Single place that loads the Firebase SDK (from Google's CDN, no build step)
// and re-exports the functions the pages use.
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'

let firebaseConfigModule
try {
  firebaseConfigModule = await import('./firebase-config.local.js')
} catch {
  firebaseConfigModule = await import('./firebase-config.js')
}
const { firebaseConfig } = firebaseConfigModule

export const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
export const db = getFirestore(app)

export { initializeApp, deleteApp, getAuth }

export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'

export {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  runTransaction,
  writeBatch,
  increment,
  getCountFromServer,
  getAggregateFromServer,
  sum,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
