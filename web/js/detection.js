// In-browser detection with TensorFlow.js + COCO-SSD (persons, motorcycles,
// cars, buses, trucks, bicycles). Two violations come from these boxes:
//   * TRIPLE_RIDING  - three or more people on one motorcycle, seen in several
//                      consecutive frames
//   * WRONG_SIDE     - a tracked vehicle that keeps moving against the
//                      camera's permitted direction
// Helmet and container checks need Groq vision (see groq.js) or an officer.
import { loadScript } from './ui.js'

const TFJS_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js'
const COCO_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'

const VEHICLE_CLASSES = new Set(['motorcycle', 'car', 'bus', 'truck', 'bicycle'])
const KEEP_CLASSES = new Set([...VEHICLE_CLASSES, 'person'])

let modelPromise = null

export function loadModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      await loadScript(TFJS_URL)
      await loadScript(COCO_URL)
      return window.cocoSsd.load({ base: 'lite_mobilenet_v2' })
    })().catch((error) => {
      modelPromise = null
      throw error
    })
  }
  return modelPromise
}

export async function detectObjects(source, minScore = 0.35) {
  const model = await loadModel()
  const predictions = await model.detect(source, 30, minScore)
  return predictions
    .filter((item) => KEEP_CLASSES.has(item.class))
    .map((item) => ({ cls: item.class, score: item.score, box: item.bbox }))
}

// ------------------------------------------------------------------ geometry --
export function center(box) {
  return { x: box[0] + box[2] / 2, y: box[1] + box[3] / 2 }
}

export function iou(a, b) {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[0] + a[2], b[0] + b[2])
  const y2 = Math.min(a[1] + a[3], b[1] + b[3])
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const union = a[2] * a[3] + b[2] * b[3] - inter
  return union > 0 ? inter / union : 0
}

export function unionBox(boxes) {
  const x1 = Math.min(...boxes.map((b) => b[0]))
  const y1 = Math.min(...boxes.map((b) => b[1]))
  const x2 = Math.max(...boxes.map((b) => b[0] + b[2]))
  const y2 = Math.max(...boxes.map((b) => b[1] + b[3]))
  return [x1, y1, x2 - x1, y2 - y1]
}

// ------------------------------------------------------------ triple riding --
/** Single-frame check: motorcycles with three or more riders on them. */
export function findTripleRiding(predictions) {
  const bikes = predictions.filter((item) => item.cls === 'motorcycle')
  const people = predictions.filter((item) => item.cls === 'person')
  const riders = new Map(bikes.map((bike) => [bike, []]))

  for (const person of people) {
    const personCenter = center(person.box)
    const personTop = person.box[1]
    const personBottom = person.box[1] + person.box[3]
    let best = null
    let bestDistance = Infinity
    for (const bike of bikes) {
      const [bx, by, bw, bh] = bike.box
      const withinX = personCenter.x >= bx - bw * 0.15 && personCenter.x <= bx + bw * 1.15
      const overlapsY = personBottom >= by && personTop <= by + bh
      if (!withinX || !overlapsY) continue
      const distance = Math.abs(personCenter.x - (bx + bw / 2))
      if (distance < bestDistance) {
        bestDistance = distance
        best = bike
      }
    }
    if (best) riders.get(best).push(person)
  }

  return bikes
    .filter((bike) => riders.get(bike).length >= 3)
    .map((bike) => {
      const onBike = riders.get(bike)
      const riderScore = onBike.reduce((total, item) => total + item.score, 0) / onBike.length
      return {
        bike,
        riders: onBike,
        box: unionBox([bike.box, ...onBike.map((item) => item.box)]),
        confidence: Math.min(0.95, (bike.score + riderScore) / 2 + 0.05),
      }
    })
}

/** Requires the same motorcycle to show 3+ riders in several frames in a row. */
export class TripleRidingFilter {
  constructor(framesNeeded = 3) {
    this.framesNeeded = framesNeeded
    this.streaks = new Map()
    this.reported = new Set()
  }

  update(candidates) {
    const seen = new Set()
    const confirmed = []
    for (const candidate of candidates) {
      const key = candidate.bike.trackId ?? `${Math.round(candidate.bike.box[0] / 50)}:${Math.round(candidate.bike.box[1] / 50)}`
      seen.add(key)
      const streak = (this.streaks.get(key) || 0) + 1
      this.streaks.set(key, streak)
      if (streak >= this.framesNeeded && !this.reported.has(key)) {
        this.reported.add(key)
        confirmed.push(candidate)
      }
    }
    for (const key of [...this.streaks.keys()]) if (!seen.has(key)) this.streaks.delete(key)
    return confirmed
  }
}

// --------------------------------------------------------------- tracking --
const DIRECTION_VECTORS = {
  LEFT_TO_RIGHT: [1, 0],
  RIGHT_TO_LEFT: [-1, 0],
  TOP_TO_BOTTOM: [0, 1],
  BOTTOM_TO_TOP: [0, -1],
}

/** Minimal centroid tracker for vehicles across consecutive frames. */
export class VehicleTracker {
  constructor() {
    this.tracks = []
    this.nextId = 1
  }

  reset() {
    this.tracks = []
  }

  update(predictions, timestamp = performance.now()) {
    const vehicles = predictions.filter((item) => VEHICLE_CLASSES.has(item.cls))
    for (const track of this.tracks) track.matched = false

    for (const vehicle of vehicles) {
      const point = center(vehicle.box)
      let best = null
      let bestScore = 0
      for (const track of this.tracks) {
        if (track.matched || track.cls !== vehicle.cls) continue
        const overlap = iou(track.box, vehicle.box)
        const last = track.history[track.history.length - 1]
        const distance = Math.hypot(point.x - last.x, point.y - last.y)
        const reach = Math.max(track.box[2], track.box[3]) * 0.75
        const score = overlap > 0.1 ? 1 + overlap : distance < reach ? 1 - distance / reach : 0
        if (score > bestScore) {
          best = track
          bestScore = score
        }
      }
      if (best) {
        best.box = vehicle.box
        best.score = vehicle.score
        best.history.push({ ...point, t: timestamp })
        if (best.history.length > 40) best.history.shift()
        best.matched = true
        best.missed = 0
        vehicle.trackId = best.id
      } else {
        const track = {
          id: this.nextId++,
          cls: vehicle.cls,
          box: vehicle.box,
          score: vehicle.score,
          history: [{ ...point, t: timestamp }],
          matched: true,
          missed: 0,
          reported: false,
        }
        this.tracks.push(track)
        vehicle.trackId = track.id
      }
    }

    for (const track of this.tracks) if (!track.matched) track.missed += 1
    this.tracks = this.tracks.filter((track) => track.missed <= 5)
    return vehicles
  }

  /** Tracks that clearly move against the permitted direction (reported once each). */
  wrongWay(direction, frameWidth, frameHeight) {
    const vector = DIRECTION_VECTORS[direction]
    if (!vector) return []
    const span = vector[0] !== 0 ? frameWidth : frameHeight
    const found = []
    for (const track of this.tracks) {
      if (track.reported || track.history.length < 6) continue
      const first = track.history[0]
      const last = track.history[track.history.length - 1]
      const along = (last.x - first.x) * vector[0] + (last.y - first.y) * vector[1]
      if (along > -0.12 * span) continue

      let againstSteps = 0
      for (let i = 1; i < track.history.length; i += 1) {
        const step =
          (track.history[i].x - track.history[i - 1].x) * vector[0] +
          (track.history[i].y - track.history[i - 1].y) * vector[1]
        if (step < 0) againstSteps += 1
      }
      const consistency = againstSteps / (track.history.length - 1)
      if (consistency < 0.6) continue

      track.reported = true
      found.push({
        track,
        box: track.box,
        confidence: Math.min(0.95, 0.5 + consistency * 0.3 + Math.min(Math.abs(along) / span, 0.5) * 0.3),
      })
    }
    return found
  }
}
