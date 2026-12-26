// Service worker: makes the app installable and quick to open on phones.
//
// - App files (HTML/CSS/JS/icons) are NETWORK-FIRST: you always get the latest
//   version when online; the saved copy is only used when the network fails.
// - Versioned libraries from CDNs (Firebase SDK, TensorFlow.js, Chart.js,
//   Tesseract) and the AI model files are CACHE-FIRST: downloaded once, then
//   loaded from the phone, which saves mobile data and start-up time.
// - Firestore, Firebase Auth, Groq and OCR requests are never touched.
//
// Bump VERSION when this file's caching rules change.
const VERSION = 'v1'
const APP_CACHE = `echallan-app-${VERSION}`
const LIB_CACHE = `echallan-lib-${VERSION}`

const APP_SHELL = [
  './',
  'index.html',
  'dashboard.html',
  'live.html',
  'camera.html',
  'cameras.html',
  'violations.html',
  'challans.html',
  'vehicles.html',
  'reports.html',
  'alerts.html',
  'rules.html',
  'users.html',
  'settings.html',
  'notice.html',
  'offline.html',
  'manifest.webmanifest',
  'css/style.css',
  'assets/favicon.svg',
  'assets/icons/icon-192.png',
  'assets/icons/apple-touch-icon.png',
  'js/anpr.js',
  'js/auth.js',
  'js/challan.js',
  'js/constants.js',
  'js/db.js',
  'js/detection.js',
  'js/firebase-config.js',
  'js/firebase.js',
  'js/groq.js',
  'js/layout.js',
  'js/media.js',
  'js/pwa.js',
  'js/ui.js',
  'js/pages/alerts.js',
  'js/pages/camera.js',
  'js/pages/cameras.js',
  'js/pages/challans.js',
  'js/pages/dashboard.js',
  'js/pages/live.js',
  'js/pages/login.js',
  'js/pages/notice.js',
  'js/pages/reports.js',
  'js/pages/rules.js',
  'js/pages/settings.js',
  'js/pages/users.js',
  'js/pages/vehicles.js',
  'js/pages/violations.js',
]

// Library files whose URL contains a fixed version, so they never change.
const LIBRARY_PREFIXES = [
  'https://www.gstatic.com/firebasejs/',
  'https://cdn.jsdelivr.net/npm/',
  'https://storage.googleapis.com/tfjs-models/',
  'https://tessdata.projectnaptha.com/',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      // Each file separately, so one missing file can't block installation.
      .then((cache) => Promise.all(APP_SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('echallan-') && ![APP_CACHE, LIB_CACHE].includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request, url))
  } else if (LIBRARY_PREFIXES.some((prefix) => request.url.startsWith(prefix))) {
    event.respondWith(cacheFirst(request))
  }
  // Everything else (Firestore, Auth, Groq, OCR, WhatsApp…) goes straight to the network.
})

async function networkFirst(request, url) {
  const cache = await caches.open(APP_CACHE)
  // Store pages without their ?query so camera.html?camera=CAM-01 reuses camera.html.
  const key = url.origin + url.pathname
  try {
    const response = await fetch(request)
    if (response.ok && response.type === 'basic') cache.put(key, response.clone())
    return response
  } catch (error) {
    const cached = (await cache.match(key)) || (await cache.match(request, { ignoreSearch: true }))
    if (cached) return cached
    if (request.mode === 'navigate') {
      const offline = await cache.match(url.origin + url.pathname.replace(/[^/]*$/, '') + 'offline.html')
      if (offline) return offline
    }
    throw error
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(LIB_CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  // 'opaque' = a plain <script> from another site; still safe to reuse.
  if (response.ok || response.type === 'opaque') cache.put(request, response.clone())
  return response
}
