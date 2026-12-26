import { initPage } from '../layout.js'
import { db, doc, setDoc, serverTimestamp } from '../firebase.js'
import { getRules, resetRules, audit } from '../db.js'
import { $, esc, errorMessage, fmtMoney, confirmDialog, setBusy, toast } from '../ui.js'

const { main, isAdmin, profile } = await initPage({ key: 'rules', title: 'Violation Rules' })

main.innerHTML = `
  <div class="row-between">
    <p class="muted">Fine amounts and detection thresholds for each violation.${isAdmin ? '' : ' Only an administrator can change them.'}</p>
    ${isAdmin ? '<button class="btn btn-ghost" id="resetBtn">Reset to defaults</button>' : ''}
  </div>
  <section class="card"><div class="table-wrap" id="table">Loading…</div></section>`

async function load() {
  try {
    const rules = Object.values(await getRules())
    const disabled = isAdmin ? '' : 'disabled'
    $('#table').innerHTML = `
      <table class="table">
        <thead><tr><th>Violation</th><th>Section</th><th>Fine (₹)</th><th>Min. confidence</th><th>Auto challan</th><th>Enabled</th>${isAdmin ? '<th></th>' : ''}</tr></thead>
        <tbody>${rules
          .map(
            (r) => `<tr data-code="${esc(r.code)}">
              <td><strong>${esc(r.label)}</strong><div class="small muted">${esc(r.description || '')}</div></td>
              <td class="small">${esc(r.section)}</td>
              <td>${isAdmin ? `<input type="number" min="0" step="100" name="fineAmount" value="${esc(r.fineAmount)}" class="input-sm" />` : esc(fmtMoney(r.fineAmount))}</td>
              <td><input type="number" min="0.1" max="1" step="0.05" name="minConfidence" value="${esc(r.minConfidence)}" class="input-sm" ${disabled} /></td>
              <td><input type="checkbox" name="autoChallan" ${r.autoChallan !== false ? 'checked' : ''} ${disabled} /></td>
              <td><input type="checkbox" name="enabled" ${r.enabled !== false ? 'checked' : ''} ${disabled} /></td>
              ${isAdmin ? '<td><button class="btn btn-sm btn-primary" data-save>Save</button></td>' : ''}
            </tr>`,
          )
          .join('')}</tbody>
      </table>
      <p class="small muted">Auto challan per rule only matters when "Auto challan" is switched on in Settings, and only for plates that exactly match the Vehicles register.</p>`
  } catch (error) {
    $('#table').innerHTML = `<div class="error-box">${esc(errorMessage(error))}</div>`
  }
}

$('#table').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-save]')
  if (!button) return
  const row = button.closest('tr')
  const code = row.dataset.code
  const fineAmount = Number(row.querySelector('[name=fineAmount]').value)
  const minConfidence = Number(row.querySelector('[name=minConfidence]').value)
  if (!(fineAmount >= 0) || !(minConfidence > 0 && minConfidence <= 1)) return toast('Check the fine and confidence values', 'error')
  setBusy(button, true, 'Saving…')
  try {
    await setDoc(
      doc(db, 'violationRules', code),
      {
        fineAmount,
        minConfidence,
        autoChallan: row.querySelector('[name=autoChallan]').checked,
        enabled: row.querySelector('[name=enabled]').checked,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    )
    audit(profile, 'RULE_UPDATED', `${code}: fine ${fineAmount}, min ${minConfidence}`)
    toast('Rule saved', 'success')
  } catch (error) {
    toast(errorMessage(error), 'error')
  } finally {
    setBusy(button, false)
  }
})

$('#resetBtn')?.addEventListener('click', async () => {
  if (!(await confirmDialog('Reset every rule to its default fine and threshold?', { confirmLabel: 'Reset' }))) return
  try {
    await resetRules()
    audit(profile, 'RULES_RESET', 'All rules reset to defaults')
    toast('Rules reset', 'success')
    load()
  } catch (error) {
    toast(errorMessage(error), 'error')
  }
})

load()
