import { initPage } from '../layout.js'
import { db, collection, query, where, orderBy, limit, getDocs, Timestamp } from '../firebase.js'
import { VIOLATIONS, DETECTOR_LABELS } from '../constants.js'
import { summariseWithGroq } from '../groq.js'
import {
  $,
  esc,
  errorMessage,
  fmtDateTime,
  fmtMoney,
  humanize,
  makeChart,
  pct,
  setBusy,
  toDate,
  ymd,
  downloadCsv,
  CHART_COLORS,
} from '../ui.js'

const { main, settings } = await initPage({ key: 'reports', title: 'Reports' })

const weekAgo = ymd(new Date(Date.now() - 6 * 86400000))
main.innerHTML = `
  <section class="card">
    <div class="filters">
      <label>From <input type="date" id="from" value="${weekAgo}" /></label>
      <label>To <input type="date" id="to" value="${ymd()}" /></label>
      <button class="btn btn-primary" id="runBtn">Show report</button>
      <span class="spacer"></span>
      <button class="btn btn-ghost" id="csvV">⬇ Violations CSV</button>
      <button class="btn btn-ghost" id="csvC">⬇ Challans CSV</button>
    </div>
  </section>
  <div id="report">Loading…</div>`

let data = { violations: [], challans: [] }
let charts = []

function range() {
  const from = new Date(`${$('#from').value}T00:00:00`)
  const to = new Date(`${$('#to').value}T23:59:59`)
  return { from, to }
}

async function run() {
  const button = $('#runBtn')
  setBusy(button, true, 'Loading…')
  try {
    const { from, to } = range()
    const between = (field) => [where(field, '>=', Timestamp.fromDate(from)), where(field, '<=', Timestamp.fromDate(to)), orderBy(field, 'desc'), limit(3000)]
    const [vSnap, cSnap] = await Promise.all([
      getDocs(query(collection(db, 'violations'), ...between('detectedAt'))),
      getDocs(query(collection(db, 'challans'), ...between('issuedAt'))),
    ])
    data = {
      violations: vSnap.docs.map((item) => ({ id: item.id, ...item.data() })),
      challans: cSnap.docs.map((item) => ({ id: item.id, ...item.data() })),
    }
    render()
  } catch (error) {
    $('#report').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  } finally {
    setBusy(button, false)
  }
}

function summarise() {
  const { violations, challans } = data
  const paid = challans.filter((c) => c.status === 'PAID')
  const pending = challans.filter((c) => c.status === 'PENDING')
  const total = challans.reduce((t, c) => t + Number(c.fineAmount || 0), 0)
  const collected = paid.reduce((t, c) => t + Number(c.amountPaid || 0), 0)
  const byType = VIOLATIONS.map((v) => ({
    label: v.label,
    violations: violations.filter((x) => x.violationType === v.code).length,
    challans: challans.filter((x) => x.violationType === v.code).length,
    amount: challans.filter((x) => x.violationType === v.code).reduce((t, c) => t + Number(c.fineAmount || 0), 0),
  }))
  const byCamera = {}
  for (const v of violations) byCamera[v.cameraId || '—'] = (byCamera[v.cameraId || '—'] || 0) + 1
  const byDetector = {}
  for (const v of violations) byDetector[v.detector || '—'] = (byDetector[v.detector || '—'] || 0) + 1
  const byStatus = {}
  for (const v of violations) byStatus[v.status] = (byStatus[v.status] || 0) + 1
  return { violations, challans, paid, pending, total, collected, byType, byCamera, byDetector, byStatus }
}

function render() {
  charts.forEach((chart) => chart.destroy())
  charts = []
  const s = summarise()
  const rate = s.total ? s.collected / s.total : 0
  $('#report').innerHTML = `
    <div class="grid grid-4">
      ${card('Violations', s.violations.length, `${s.byStatus.PENDING_REVIEW || 0} pending review`)}
      ${card('Challans issued', s.challans.length, `${s.paid.length} paid · ${s.pending.length} unpaid`)}
      ${card('Fine value', fmtMoney(s.total), 'all challans in range')}
      ${card('Collected', fmtMoney(s.collected), `${pct(rate)} collection rate`)}
    </div>
    <div class="grid grid-2">
      <section class="card"><h3 class="card-title">Daily trend</h3><div class="chart-box"><canvas id="dailyChart"></canvas></div></section>
      <section class="card"><h3 class="card-title">Violations by camera</h3><div class="chart-box"><canvas id="cameraChart"></canvas></div></section>
    </div>
    <div class="grid grid-2">
      <section class="card"><h3 class="card-title">By violation type</h3>
        <table class="table"><thead><tr><th>Type</th><th>Violations</th><th>Challans</th><th>Fine value</th></tr></thead>
        <tbody>${s.byType.map((t) => `<tr><td>${esc(t.label)}</td><td>${t.violations}</td><td>${t.challans}</td><td>${esc(fmtMoney(t.amount))}</td></tr>`).join('')}</tbody></table>
        <h4>Detected by</h4>
        <div class="kv compact">${Object.entries(s.byDetector).map(([k, v]) => `<div><span>${esc(DETECTOR_LABELS[k] || k)}</span><b>${v}</b></div>`).join('') || '<p class="muted">No data</p>'}</div>
      </section>
      <section class="card"><div class="card-head"><h3 class="card-title">AI briefing</h3>
        <button class="btn btn-sm btn-primary" id="aiBtn">Write summary</button></div>
        <div id="aiText" class="prewrap muted">Press "Write summary" for a ${settings.groqApiKey ? 'Groq AI' : 'local'} briefing of this period.</div>
      </section>
    </div>`

  const { from, to } = range()
  const days = []
  for (let d = new Date(from); d <= to && days.length < 92; d = new Date(d.getTime() + 86400000)) days.push(ymd(d))
  const perDay = (rows, field) => days.map((day) => rows.filter((r) => ymd(toDate(r[field])) === day).length)
  makeChart($('#dailyChart'), {
    type: 'line',
    data: {
      labels: days.map((d) => d.slice(5)),
      datasets: [
        { label: 'Violations', data: perDay(s.violations, 'detectedAt'), borderColor: CHART_COLORS[0], backgroundColor: CHART_COLORS[0], tension: 0.3 },
        { label: 'Challans', data: perDay(s.challans, 'issuedAt'), borderColor: CHART_COLORS[1], backgroundColor: CHART_COLORS[1], tension: 0.3 },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }).then((chart) => charts.push(chart)).catch(() => {})
  makeChart($('#cameraChart'), {
    type: 'bar',
    data: { labels: Object.keys(s.byCamera), datasets: [{ label: 'Violations', data: Object.values(s.byCamera), backgroundColor: CHART_COLORS[2] }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }).then((chart) => charts.push(chart)).catch(() => {})

  $('#aiBtn').addEventListener('click', () => briefing(s, rate))
}

async function briefing(s, rate) {
  const lines = [
    `Reporting period: ${$('#from').value} to ${$('#to').value}`,
    `Violations detected: ${s.violations.length} (pending review ${s.byStatus.PENDING_REVIEW || 0}, rejected ${s.byStatus.REJECTED || 0})`,
    `Challans issued: ${s.challans.length} (paid ${s.paid.length}, unpaid ${s.pending.length})`,
    `Total fine value: Rs.${s.total}, collected Rs.${s.collected} (${pct(rate)})`,
    `Violations by type: ${s.byType.map((t) => `${t.label} ${t.violations}`).join(', ')}`,
    `By camera: ${Object.entries(s.byCamera).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
    `By detector: ${Object.entries(s.byDetector).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
  ]
  const box = $('#aiText')
  const button = $('#aiBtn')
  if (!settings.groqApiKey) {
    box.textContent = `Enforcement briefing (local summary)\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nAction points: clear pending reviews, follow up unpaid challans past their due date, and check cameras with no recent activity.\nAdd a Groq API key in Settings for an AI-written briefing.`
    return
  }
  setBusy(button, true, 'Writing…')
  try {
    box.textContent = await summariseWithGroq(lines.join('\n'), settings)
  } catch (error) {
    box.textContent = `Groq failed: ${error.message}`
  } finally {
    setBusy(button, false)
  }
}

function card(label, value, hint) {
  return `<div class="card stat"><span class="stat-label">${esc(label)}</span><span class="stat-value">${esc(value)}</span><span class="stat-hint">${esc(hint)}</span></div>`
}

$('#runBtn').addEventListener('click', run)
$('#csvV').addEventListener('click', () =>
  downloadCsv(
    `violations_${$('#from').value}_${$('#to').value}.csv`,
    ['Detected', 'Camera', 'Location', 'Violation', 'Confidence', 'Detector', 'Plate', 'Status', 'Challan'],
    data.violations.map((v) => [fmtDateTime(v.detectedAt), v.cameraId, v.location, v.violationLabel, v.confidence, v.detector, v.plateNumber, humanize(v.status), v.challanNumber || '']),
  ),
)
$('#csvC').addEventListener('click', () =>
  downloadCsv(
    `challans_${$('#from').value}_${$('#to').value}.csv`,
    ['Challan', 'Issued', 'Plate', 'Owner', 'Violation', 'Fine', 'Paid', 'Status', 'Due date', 'Payment method'],
    data.challans.map((c) => [c.challanNumber, fmtDateTime(c.issuedAt), c.plateNumber, c.ownerName, c.violationLabel, c.fineAmount, c.amountPaid, humanize(c.status), c.dueDate, c.payment?.method || '']),
  ),
)

run()
