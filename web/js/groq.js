// Optional Groq AI (vision model for helmet / container checks, text model for
// report summaries). The key is saved in Settings by an administrator and used
// directly from the browser, so every signed-in user can see it: use a key you
// are happy to share with your team, and rotate it after demos.
import { VIOLATIONS, VIOLATION_CODES, DEFAULT_SETTINGS } from './constants.js'

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions'

// Models Groq has switched off. Settings saved before the switch may still name
// them, so they are swapped for the current defaults instead of failing.
const RETIRED_MODELS = new Set([
  'llama-3.3-70b-versatile',
  'llama-3.1-70b-versatile',
  'llama-3.1-8b-instant',
  'llama3-70b-8192',
  'llama3-8b-8192',
  'mixtral-8x7b-32768',
  'gemma2-9b-it',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'llama-3.2-11b-vision-preview',
  'llama-3.2-90b-vision-preview',
])

const DEFAULT_MODEL = { vision: DEFAULT_SETTINGS.groqModel, text: DEFAULT_SETTINGS.groqTextModel }

// If Groq says a model doesn't exist, remember the fallback for this page load
// so a camera station doesn't repeat the failing request every few seconds.
const fallbackFor = {}

/** The model to use for a job ('vision' or 'text'), given what Settings holds. */
export function resolveModel(saved, job) {
  const name = String(saved || '').trim()
  if (!name || RETIRED_MODELS.has(name)) return DEFAULT_MODEL[job]
  return fallbackFor[name] || name
}

// gpt-oss models "think" before answering and those thinking tokens count
// towards max_tokens; keep the thinking short and leave it out of the reply.
function modelOptions(model) {
  return model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {}
}

// Some models wrap their answer in <think>…</think> or ```json fences.
function cleanReply(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim()
}

const GUIDE = VIOLATIONS.filter((item) => item.code !== 'SIGNAL_VIOLATION')
  .map((item) => `- ${item.code}: ${item.description}`)
  .join('\n')

const SYSTEM_PROMPT =
  'You are an automated traffic enforcement vision analyst for an Indian RTO. ' +
  'You examine a single CCTV frame and report only violations you can actually see. ' +
  'Be conservative: if the image is unclear, return an empty list.\n\n' +
  `Violations you may report:\n${GUIDE}\n\n` +
  'Reply with STRICT JSON only, shaped as: {"violations": [{"type": "NO_HELMET", ' +
  '"confidence": 0.0-1.0, "vehicle_type": "two wheeler", "reason": "short reason", ' +
  '"plate_text": "readable plate or empty"}], "scene": "one line description"}'

function extractJson(text) {
  const raw = String(text || '')
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end === -1) return {}
  try {
    return JSON.parse(raw.slice(start, end + 1))
  } catch {
    return {}
  }
}

async function postGroq(apiKey, payload) {
  try {
    return await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, ...modelOptions(payload.model) }),
    })
  } catch (error) {
    throw new Error(`Could not reach Groq from this browser (${error.message}).`)
  }
}

/** Calls Groq with the model for `job`; retries once with the default model if Groq has retired it. */
async function callGroq(apiKey, job, savedModel, payload) {
  const model = resolveModel(savedModel, job)
  let response = await postGroq(apiKey, { ...payload, model })
  let detail = response.ok ? '' : await response.text().catch(() => '')

  const fallback = DEFAULT_MODEL[job]
  if (!response.ok && detail.includes('model_not_found') && model !== fallback) {
    fallbackFor[model] = fallback
    response = await postGroq(apiKey, { ...payload, model: fallback })
    detail = response.ok ? '' : await response.text().catch(() => '')
  }
  if (!response.ok) {
    const hint = detail.includes('model_not_found')
      ? ' Groq has retired this model: put a current model name in Settings → AI & OCR (see console.groq.com/docs/models).'
      : ''
    throw new Error(`Groq HTTP ${response.status}: ${detail.slice(0, 200)}${hint}`)
  }
  const body = await response.json()
  return cleanReply(body?.choices?.[0]?.message?.content)
}

export async function analyseFrameWithGroq(dataUrl, settings, context = '') {
  if (!settings.groqApiKey) throw new Error('Groq API key is not set (Settings → AI & OCR).')
  const content = await callGroq(settings.groqApiKey, 'vision', settings.groqModel, {
    temperature: 0.1,
    max_tokens: 700,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Analyse this traffic camera frame and report violations as strict JSON. Context: ${context}` },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  })
  const parsed = extractJson(content)
  const detections = []
  for (const item of parsed.violations || []) {
    const type = String(item.type || '').toUpperCase().replace(/\s+/g, '_')
    if (!VIOLATION_CODES.includes(type) || type === 'SIGNAL_VIOLATION') continue
    const confidence = Math.min(1, Math.max(0, Number(item.confidence) || 0))
    detections.push({
      type,
      confidence,
      reason: String(item.reason || '').slice(0, 240),
      vehicleType: String(item.vehicle_type || '').slice(0, 60),
      plateText: String(item.plate_text || '').slice(0, 20).toUpperCase(),
    })
  }
  return { detections, scene: String(parsed.scene || '').slice(0, 240) }
}

export async function summariseWithGroq(statsText, settings) {
  if (!settings.groqApiKey) throw new Error('Groq API key is not set (Settings → AI & OCR).')
  return callGroq(settings.groqApiKey, 'text', settings.groqTextModel, {
    temperature: 0.3,
    max_tokens: 1500,
    messages: [
      {
        role: 'system',
        content:
          'You are a traffic enforcement analyst. Write a concise, factual briefing for RTO officers ' +
          'using only the statistics provided. Use short paragraphs and plain language. Do not invent numbers.',
      },
      { role: 'user', content: `Write a short enforcement briefing from these statistics:\n${statsText}` },
    ],
  })
}

// A small grey test picture, drawn in the browser, for checking the vision model.
function testImage() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#777'
  ctx.fillRect(0, 0, 64, 64)
  return canvas.toDataURL('image/jpeg', 0.8)
}

/** Checks both models. Returns a one-line summary such as "Text: OK (model) · Vision: OK (model)". */
export async function testGroq(settings) {
  if (!settings.groqApiKey) throw new Error('Enter the Groq API key first.')
  const parts = []
  const textModel = resolveModel(settings.groqTextModel, 'text')
  const text = await callGroq(settings.groqApiKey, 'text', settings.groqTextModel, {
    max_tokens: 300,
    messages: [{ role: 'user', content: 'Reply with OK' }],
  })
  parts.push(`Text: ${text.slice(0, 20) || '(empty)'} (${resolveModel(textModel, 'text')})`)

  const visionModel = resolveModel(settings.groqModel, 'vision')
  try {
    await callGroq(settings.groqApiKey, 'vision', settings.groqModel, {
      max_tokens: 50,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What colour is this picture? One word.' },
            { type: 'image_url', image_url: { url: testImage() } },
          ],
        },
      ],
    })
    parts.push(`Vision: OK (${resolveModel(visionModel, 'vision')})`)
  } catch (error) {
    throw new Error(`${parts[0]} - but the vision model failed: ${error.message}`)
  }
  return parts.join(' · ')
}
