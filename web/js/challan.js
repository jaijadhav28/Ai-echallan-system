// Challan lifecycle: issue (transaction), record payment, change status, and
// the owner notice (public lookup page + SMS / WhatsApp share text).
import {
  db,
  doc,
  getDoc,
  collection,
  runTransaction,
  writeBatch,
  serverTimestamp,
  increment,
} from './firebase.js'
import { CHALLAN_STATUS, VIOLATION_LABELS, VIOLATION_STATUS } from './constants.js'
import { getRules, getSettings, normalisePlate } from './db.js'
import { shrinkDataUrl } from './media.js'
import { fmtDateTime, ymd } from './ui.js'

/** Owners look up a notice with challan number + plate, so both are in the id. */
export function noticeId(challanNumber, plateNumber) {
  return `${challanNumber}_${normalisePlate(plateNumber)}`
}

export function noticeUrl(challanNumber, plateNumber) {
  const url = new URL('notice.html', location.href)
  url.search = new URLSearchParams({ c: challanNumber, p: normalisePlate(plateNumber) }).toString()
  return url.toString()
}

export async function issueChallan(violationId, { actor, fineAmount, ownerName, ownerPhone, plateNumber } = {}) {
  const settings = await getSettings()
  const rules = await getRules()

  // Read the evidence outside the transaction and keep a smaller copy for the owner notice.
  const evidenceSnap = await getDoc(doc(db, 'evidence', violationId)).catch(() => null)
  const evidence = evidenceSnap?.exists() ? evidenceSnap.data().image : ''
  const noticeImage = evidence ? await shrinkDataUrl(evidence, 640, 0.6).catch(() => '') : ''

  return runTransaction(db, async (tx) => {
    const violationRef = doc(db, 'violations', violationId)
    const violationSnap = await tx.get(violationRef)
    if (!violationSnap.exists()) throw new Error('Violation not found')
    const violation = violationSnap.data()
    if (violation.challanId) throw new Error(`Challan ${violation.challanNumber} was already issued for this violation`)

    const plate = normalisePlate(plateNumber || violation.plateNumber)
    if (!plate) throw new Error('A number plate is required before a challan can be issued.')

    const counterRef = doc(db, 'meta', 'counters')
    const counterSnap = await tx.get(counterRef)
    const vehicleRef = doc(db, 'vehicles', plate)
    const vehicleSnap = await tx.get(vehicleRef)
    const vehicle = vehicleSnap.exists() ? vehicleSnap.data() : {}

    const sequence = (counterSnap.exists() ? Number(counterSnap.data().challan || 0) : 0) + 1
    const challanNumber = `CH${ymd().replace(/-/g, '')}${String(sequence).padStart(5, '0')}`
    const rule = rules[violation.violationType] || {}
    const amount = Number(fineAmount ?? rule.fineAmount ?? 500)
    const dueDate = ymd(new Date(Date.now() + Number(settings.dueDays || 30) * 86400000))
    const resolvedName = ownerName || vehicle.ownerName || ''
    const resolvedPhone = ownerPhone || vehicle.ownerPhone || ''

    const challanRef = doc(collection(db, 'challans'))
    const challan = {
      challanNumber,
      violationId,
      violationType: violation.violationType,
      violationLabel: VIOLATION_LABELS[violation.violationType] || violation.violationType,
      section: rule.section || '',
      cameraId: violation.cameraId || '',
      cameraName: violation.cameraName || '',
      location: violation.location || '',
      plateNumber: plate,
      ownerName: resolvedName,
      ownerPhone: resolvedPhone,
      fineAmount: amount,
      amountPaid: 0,
      status: CHALLAN_STATUS.PENDING,
      confidence: violation.confidence ?? null,
      detector: violation.detector || '',
      thumb: violation.thumb || '',
      detectedAt: violation.detectedAt || serverTimestamp(),
      issuedAt: serverTimestamp(),
      issuedBy: actor || 'system',
      dueDate,
      notifyStatus: 'NOT_SENT',
      remarks: '',
      updatedAt: serverTimestamp(),
    }

    tx.set(counterRef, { challan: sequence }, { merge: true })
    tx.set(challanRef, challan)
    tx.update(violationRef, {
      status: VIOLATION_STATUS.CHALLANED,
      challanId: challanRef.id,
      challanNumber,
      plateNumber: plate,
      updatedAt: serverTimestamp(),
    })
    tx.set(
      vehicleRef,
      {
        plateNumber: plate,
        violationCount: increment(1),
        totalFine: increment(amount),
        lastViolationAt: violation.detectedAt || serverTimestamp(),
        lastViolationType: violation.violationType,
        updatedAt: serverTimestamp(),
        ...(vehicleSnap.exists()
          ? {}
          : {
              ownerName: resolvedName,
              ownerPhone: resolvedPhone,
              ownerAddress: '',
              vehicleType: 'Two Wheeler',
              makeModel: '',
              colour: '',
              source: 'AUTO_FROM_CHALLAN',
              totalPaid: 0,
              createdAt: serverTimestamp(),
            }),
      },
      { merge: true },
    )
    tx.set(doc(db, 'publicNotices', noticeId(challanNumber, plate)), {
      challanNumber,
      plateNumber: plate,
      violationLabel: challan.violationLabel,
      section: challan.section,
      location: challan.location,
      fineAmount: amount,
      status: CHALLAN_STATUS.PENDING,
      dueDate,
      detectedAt: challan.detectedAt,
      issuedAt: serverTimestamp(),
      officeName: settings.officeName,
      contactNumber: settings.contactNumber || '',
      paymentLink: settings.paymentLink || '',
      paymentInstructions: settings.paymentInstructions || '',
      evidence: noticeImage,
    })
    return { id: challanRef.id, ...challan }
  })
}

export async function recordPayment(challan, { method, reference, actor }) {
  if (challan.status !== CHALLAN_STATUS.PENDING) throw new Error('Only PENDING challans can be paid')
  const amount = Number(challan.fineAmount || 0)
  const batch = writeBatch(db)
  batch.set(doc(collection(db, 'payments')), {
    challanId: challan.id,
    challanNumber: challan.challanNumber,
    plateNumber: challan.plateNumber,
    amount,
    method,
    reference: reference || '',
    recordedBy: actor,
    at: serverTimestamp(),
  })
  batch.update(doc(db, 'challans', challan.id), {
    status: CHALLAN_STATUS.PAID,
    amountPaid: amount,
    paidAt: serverTimestamp(),
    payment: { method, reference: reference || '', recordedBy: actor },
    updatedAt: serverTimestamp(),
  })
  if (challan.plateNumber) {
    batch.set(doc(db, 'vehicles', challan.plateNumber), { totalPaid: increment(amount) }, { merge: true })
    batch.set(
      doc(db, 'publicNotices', noticeId(challan.challanNumber, challan.plateNumber)),
      { status: CHALLAN_STATUS.PAID },
      { merge: true },
    )
  }
  await batch.commit()
}

export async function setChallanStatus(challan, status, remarks, actor) {
  if (challan.status === CHALLAN_STATUS.PAID) throw new Error('A paid challan cannot be changed')
  if (![CHALLAN_STATUS.PENDING, CHALLAN_STATUS.CANCELLED, CHALLAN_STATUS.DISPUTED].includes(status)) {
    throw new Error('Use "Record payment" to mark a challan as paid')
  }
  const batch = writeBatch(db)
  batch.update(doc(db, 'challans', challan.id), {
    status,
    remarks: remarks || '',
    updatedBy: actor,
    updatedAt: serverTimestamp(),
  })
  if (challan.plateNumber) {
    batch.set(
      doc(db, 'publicNotices', noticeId(challan.challanNumber, challan.plateNumber)),
      { status },
      { merge: true },
    )
  }
  await batch.commit()
}

export function challanMessage(challan, settings) {
  return [
    `RTO E-CHALLAN ${challan.challanNumber}`,
    `Vehicle: ${challan.plateNumber}`,
    `Violation: ${challan.violationLabel}${challan.section ? ` (${challan.section})` : ''}`,
    `Location: ${challan.location || challan.cameraId || '-'}`,
    `Date/Time: ${fmtDateTime(challan.detectedAt)}`,
    `Fine: Rs.${Math.round(Number(challan.fineAmount || 0))}`,
    `Pay before ${challan.dueDate}.`,
    `View notice: ${noticeUrl(challan.challanNumber, challan.plateNumber)}`,
    `- ${settings.officeName}`,
  ].join('\n')
}

function indianNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  return digits.length > 10 ? digits.slice(-10) : digits
}

export function smsLink(phone, text) {
  return `sms:${indianNumber(phone)}?&body=${encodeURIComponent(text)}`
}

export function whatsappLink(phone, text) {
  const digits = indianNumber(phone)
  return `https://wa.me/${digits ? `91${digits}` : ''}?text=${encodeURIComponent(text)}`
}
