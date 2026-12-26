// Number plate reading (ANPR) in the browser.
//   * OCR.Space API when an OCR key is saved in Settings
//   * Tesseract.js (runs locally, no key) otherwise
// Only an exact match counts as a "registered" vehicle. There is no fuzzy
// digit matching, so a misread can never be pinned on a different owner.
import { loadScript } from './ui.js'
import { normalisePlate } from './db.js'

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js'
const OCR_SPACE_URL = 'https://api.ocr.space/parse/image'

const STATES =
  'AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TN|TR|TS|UK|UP|WB'
const PLATE_PATTERN = new RegExp(`(${STATES})([0-9O]{1,2})([A-Z]{0,3})([0-9O]{3,4})`)
const BH_PATTERN = /([0-9]{2})BH([0-9O]{4})([A-Z]{1,2})/

/** Pulls an Indian registration number out of raw OCR text. */
export function extractIndianPlate(text) {
  const cleaned = String(text || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\n ]/g, ' ')
  const compact = cleaned.replace(/[\s\n]+/g, '')
  const fix = (value) => value.replace(/O/g, '0')

  const bh = compact.match(BH_PATTERN)
  if (bh) return `${bh[1]}BH${fix(bh[2])}${bh[3]}`

  const match = compact.match(PLATE_PATTERN)
  if (match) return `${match[1]}${fix(match[2])}${match[3]}${fix(match[4])}`
  return ''
}

let tesseractWorker = null

async function tesseractRead(canvas) {
  await loadScript(TESSERACT_URL)
  if (!tesseractWorker) {
    tesseractWorker = await window.Tesseract.createWorker('eng')
    await tesseractWorker.setParameters({
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ',
    })
  }
  const { data } = await tesseractWorker.recognize(canvas)
  return data?.text || ''
}

async function ocrSpaceRead(canvas, apiKey) {
  const form = new FormData()
  form.append('apikey', apiKey)
  form.append('base64Image', canvas.toDataURL('image/jpeg', 0.85))
  form.append('OCREngine', '2')
  form.append('scale', 'true')
  form.append('detectOrientation', 'true')
  const response = await fetch(OCR_SPACE_URL, { method: 'POST', body: form })
  if (!response.ok) throw new Error(`OCR.Space HTTP ${response.status}`)
  const body = await response.json()
  if (body.IsErroredOnProcessing) throw new Error(String(body.ErrorMessage || 'OCR.Space error'))
  return (body.ParsedResults || []).map((item) => item.ParsedText || '').join('\n')
}

/**
 * @param {HTMLCanvasElement} canvas  crop of the vehicle (or the whole frame)
 * @param {object} settings           app settings (ocrEngine, ocrApiKey)
 * @param {Set<string>} registered    plates present in the Vehicles register
 */
export async function readPlate(canvas, settings, registered = new Set()) {
  const engine = settings.ocrEngine || 'auto'
  if (!canvas || engine === 'off') return { plate: '', source: 'OCR_OFF', registered: false, raw: '' }

  const useOcrSpace = engine === 'ocrspace' || (engine === 'auto' && settings.ocrApiKey)
  let raw = ''
  let source = useOcrSpace ? 'OCR_SPACE' : 'TESSERACT'
  try {
    raw = useOcrSpace ? await ocrSpaceRead(canvas, settings.ocrApiKey) : await tesseractRead(canvas)
  } catch (error) {
    if (!useOcrSpace) throw error
    // OCR.Space failed (quota, network, CORS): fall back to the local engine.
    console.warn('OCR.Space failed, falling back to Tesseract.js', error)
    source = 'TESSERACT'
    raw = await tesseractRead(canvas)
  }

  const plate = extractIndianPlate(raw)
  return {
    plate,
    source: plate ? source : 'NO_READ',
    registered: Boolean(plate && registered.has(normalisePlate(plate))),
    raw: raw.slice(0, 200),
  }
}
