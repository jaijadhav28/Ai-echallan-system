// Domain constants shared by every page.

export const APP_NAME = 'AI E-Challan'

export const VIOLATIONS = [
  {
    code: 'NO_HELMET',
    label: 'No Helmet',
    section: 'MVA Sec. 129 / 194D',
    fine: 1000,
    severity: 'high',
    description: 'Rider or pillion travelling without a protective helmet.',
  },
  {
    code: 'TRIPLE_RIDING',
    label: 'Triple Riding',
    section: 'MVA Sec. 128 / 194C',
    fine: 1000,
    severity: 'high',
    description: 'More than two persons riding on a two-wheeler.',
  },
  {
    code: 'WRONG_SIDE_DRIVING',
    label: 'Wrong Side Driving',
    section: 'MVA Sec. 184',
    fine: 2000,
    severity: 'critical',
    description: 'Vehicle moving against the permitted direction of the lane.',
  },
  {
    code: 'PROHIBITED_CONTAINER',
    label: 'Explosive / Prohibited Container',
    section: 'MVA Sec. 190(2)',
    fine: 5000,
    severity: 'critical',
    description:
      'Vehicle carrying a cylinder, drum or container of explosive / inflammable goods without authorisation.',
  },
  {
    code: 'SIGNAL_VIOLATION',
    label: 'Traffic Signal Violation',
    section: 'MVA Sec. 184',
    fine: 5000,
    severity: 'critical',
    description: 'Vehicle moving through a red traffic signal (reported by an officer).',
  },
]

export const VIOLATION_CODES = VIOLATIONS.map((item) => item.code)
export const VIOLATION_LABELS = Object.fromEntries(VIOLATIONS.map((item) => [item.code, item.label]))

export const VIOLATION_STATUS = {
  PENDING: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CHALLANED: 'CHALLAN_ISSUED',
}

export const CHALLAN_STATUS = {
  PENDING: 'PENDING',
  PAID: 'PAID',
  CANCELLED: 'CANCELLED',
  DISPUTED: 'DISPUTED',
}

export const DIRECTIONS = [
  { value: 'ANY', label: 'Any direction (wrong-side check off)' },
  { value: 'LEFT_TO_RIGHT', label: 'Traffic must move left → right' },
  { value: 'RIGHT_TO_LEFT', label: 'Traffic must move right → left' },
  { value: 'TOP_TO_BOTTOM', label: 'Traffic must move top → bottom (towards camera)' },
  { value: 'BOTTOM_TO_TOP', label: 'Traffic must move bottom → top (away from camera)' },
]

export const DETECTOR_LABELS = {
  TFJS: 'In-browser AI (TensorFlow.js)',
  GROQ_VISION: 'Groq vision AI',
  OFFICER_MANUAL: 'Reported by officer',
  UPLOAD_ANALYSIS: 'Uploaded image analysis',
}

export const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Cash at counter' },
  { value: 'UPI', label: 'UPI' },
  { value: 'CARD', label: 'Card' },
  { value: 'ONLINE_LINK', label: 'Online payment link' },
]

export const ROLE_LABELS = { admin: 'Administrator', officer: 'Traffic Officer' }

export const DEFAULT_SETTINGS = {
  officeName: 'Regional Transport Office',
  rtoCode: 'MH-01',
  state: 'Maharashtra',
  contactNumber: '',
  // Challans are only issued automatically when the plate matches a registered
  // vehicle exactly. Off by default so an officer reviews every detection.
  autoChallan: false,
  dueDays: 30,
  detectEveryMs: 500,
  cooldownSec: 60,
  minConfidence: 0.55,
  snapshotIntervalSec: 5,
  groqIntervalSec: 15,
  paymentLink: '',
  paymentInstructions: 'Pay the fine at your nearest RTO counter, or use the payment link if one is shown.',
  groqApiKey: '',
  // Groq retires models often. These were checked against the live model list
  // on 2026-12-04; js/groq.js maps retired names to these automatically.
  groqModel: 'qwen/qwen3.8-27b', // accepts images
  groqTextModel: 'openai/gpt-oss-120b',
  ocrEngine: 'auto',
  ocrApiKey: '',
}
