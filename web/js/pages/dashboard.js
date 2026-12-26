import { initPage } from '../layout.js'
import {
  db,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  Timestamp,
  getCountFromServer,
  getAggregateFromServer,
  sum,
} from '../firebase.js'
import { VIOLATIONS } from '../constants.js'
import { cameraState } from '../db.js'
import { $, esc, errorMessage, fmtMoney, makeChart, pill, pct, timeAgo, toDate, ymd, CHART_COLORS, emptyState } from '../ui.js'

const { main, settings, isAdmin } = await initPage({ key: 'dashboard', title: 'Dashboard' })

main.innerHTML = '<div class="card">Loading dashboard…</div>'

try {
  const since = new Date()
  since.setHours(0, 0, 0, 0)
  since.setDate(since.getDate() - 6)

  const violationsRef = collection(db, 'violations')
  const challansRef = collection(db, 'challans')
  const [cameraSnap, weekSnap, pendingReview, pendingChallans, totalChallans, collected] = await Promise.all([
    getDocs(collection(db, 'cameras')),
    getDocs(query(violationsRef, where('detectedAt', '>=', Timestamp.fromDate(since)), orderBy('detectedAt', 'desc'), limit(1000))),
    getCountFromServer(query(violationsRef, where('status', '==', 'PENDING_REVIEW'))),
    getCountFromServer(query(challansRef, where('status', '==', 'PENDING'))),
    getCountFromServer(challansRef),
    // amountPaid is 0 until a payment is recorded and a paid challan can't change,
    // so summing it over every challan equals "collected". No status filter means
    // no composite index is needed in Firestore.
    getAggregateFromServer(challansRef, { total: sum('amountPaid') }),
  ])

  const cameras = cameraSnap.docs.map((item) => ({ id: item.id, ...item.data() }))
  const online = cameras.filter((camera) => cameraState(camera, settings) === 'ONLINE').length
  const week = weekSnap.docs.map((item) => ({ id: item.id, ...item.data() }))
  const today = ymd()
  const todayCount = week.filter((item) => ymd(toDate(item.detectedAt)) === today).length

  main.innerHTML = `
    ${cameras.length === 0 ? `<div class="info-box">Welcome! Start with <b>Settings → Demo data</b>${isAdmin ? '' : ' (administrator)'} or add cameras on the <a href="cameras.html">Cameras</a> page, then open the <a href="camera.html">Camera Station</a> on a phone or laptop.</div>` : ''}
    <div class="grid grid-4">
      ${stat('Cameras online', `${online}/${cameras.length}`, 'Live Monitoring', 'live.html')}
      ${stat("Today's violations", todayCount, `${week.length} in the last 7 days`, 'violations.html')}
      ${stat('Pending review', pendingReview.data().count, 'Detections waiting for an officer', 'violations.html')}
      ${stat('Unpaid challans', pendingChallans.data().count, `${totalChallans.data().count} challans issued in total`, 'challans.html')}
    </div>
    <div class="grid grid-2">
      <section class="card"><h3 class="card-title">Violations – last 7 days</h3><div class="chart-box"><canvas id="dailyChart"></canvas></div></section>
      <section class="card"><h3 class="card-title">By violation type (7 days)</h3><div class="chart-box"><canvas id="typeChart"></canvas></div></section>
    </div>
    <div class="grid grid-2">
      <section class="card">
        <div class="card-head"><h3 class="card-title">Recent violations</h3><a href="violations.html">View all →</a></div>
        <div class="feed">${
          week.length
            ? week
                .slice(0, 6)
                .map(
                  (v) => `<a class="feed-item" href="violations.html?id=${encodeURIComponent(v.id)}">
                    ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" />` : '<div class="thumb-empty"></div>'}
                    <div><strong>${esc(v.violationLabel)}</strong> ${pill(v.status)}
                    <div class="small muted">${esc(v.cameraId)} · ${esc(v.plateNumber || 'plate not read')} · ${esc(pct(v.confidence))} · ${esc(timeAgo(v.detectedAt))}</div></div></a>`,
                )
                .join('')
            : emptyState('No violations in the last 7 days.')
        }</div>
      </section>
      <section class="card">
        <h3 class="card-title">System</h3>
        <div class="kv">
          <div><span>Fines collected</span><b>${esc(fmtMoney(collected.data().total || 0))}</b></div>
          <div><span>Database</span><b>Firebase Firestore</b></div>
          <div><span>Detection</span><b>TensorFlow.js in the browser</b></div>
          <div><span>Groq vision</span><b>${settings.groqApiKey ? 'Configured' : 'Not configured'}</b></div>
          <div><span>Plate reading</span><b>${settings.ocrEngine === 'off' ? 'Off' : settings.ocrApiKey ? 'OCR.Space' : 'Tesseract.js (local)'}</b></div>
          <div><span>Auto challan</span><b>${settings.autoChallan ? 'On (registered plates only)' : 'Off – officer review'}</b></div>
        </div>
        <div class="cam-list">${cameras
          .map((camera) => `<div class="row-between small"><span>${esc(camera.id)} · ${esc(camera.location || '')}</span>${pill(cameraState(camera, settings))}</div>`)
          .join('')}</div>
      </section>
    </div>`

  const days = []
  for (let i = 6; i >= 0; i -= 1) days.push(ymd(new Date(Date.now() - i * 86400000)))
  const perDay = Object.fromEntries(days.map((day) => [day, 0]))
  const perType = Object.fromEntries(VIOLATIONS.map((v) => [v.label, 0]))
  for (const v of week) {
    const day = ymd(toDate(v.detectedAt))
    if (day in perDay) perDay[day] += 1
    if (v.violationLabel in perType) perType[v.violationLabel] += 1
  }

  makeChart($('#dailyChart'), {
    type: 'bar',
    data: { labels: days.map((day) => day.slice(5)), datasets: [{ label: 'Violations', data: Object.values(perDay), backgroundColor: CHART_COLORS[0] }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }).catch(() => {})
  makeChart($('#typeChart'), {
    type: 'doughnut',
    data: { labels: Object.keys(perType), datasets: [{ data: Object.values(perType), backgroundColor: CHART_COLORS }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' } } },
  }).catch(() => {})
} catch (error) {
  main.innerHTML = `<div class="error-box">Could not load the dashboard: ${esc(errorMessage(error))}</div>`
}

function stat(label, value, hint, href) {
  return `<a class="card stat" href="${href}"><span class="stat-label">${esc(label)}</span>
    <span class="stat-value">${esc(value)}</span><span class="stat-hint">${esc(hint)}</span></a>`
}
