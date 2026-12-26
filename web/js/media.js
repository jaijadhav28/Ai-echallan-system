// Frame capture helpers: draw a video/image to a canvas, crop, annotate and
// compress to JPEG data URLs small enough to store in Firestore.

export function sourceSize(source) {
  if (!source) return { width: 0, height: 0 }
  if (source instanceof HTMLVideoElement) return { width: source.videoWidth, height: source.videoHeight }
  if (source instanceof HTMLImageElement) return { width: source.naturalWidth, height: source.naturalHeight }
  return { width: source.width, height: source.height }
}

export function frameToCanvas(source, maxWidth = 960) {
  const { width, height } = sourceSize(source)
  if (!width || !height) return null
  const scale = Math.min(1, maxWidth / width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
  canvas.scale = scale
  return canvas
}

export function cropToCanvas(source, box, padding = 0.08, minWidth = 640) {
  const { width, height } = sourceSize(source)
  if (!width || !height) return null
  let [x, y, w, h] = box || [0, 0, width, height]
  x = Math.max(0, x - w * padding)
  y = Math.max(0, y - h * padding)
  w = Math.min(width - x, w * (1 + padding * 2))
  h = Math.min(height - y, h * (1 + padding * 2))
  if (w < 4 || h < 4) return null
  const scale = w < minWidth ? Math.min(3, minWidth / w) : 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  canvas.getContext('2d').drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height)
  return canvas
}

export function toJpeg(canvas, quality = 0.7) {
  return canvas ? canvas.toDataURL('image/jpeg', quality) : ''
}

export function drawBoxes(ctx, boxes, scale = 1) {
  const lineWidth = Math.max(2, Math.round(ctx.canvas.width / 400))
  const fontSize = Math.max(12, Math.round(ctx.canvas.width / 55))
  ctx.lineWidth = lineWidth
  ctx.font = `600 ${fontSize}px system-ui, sans-serif`
  for (const item of boxes) {
    if (!item.box) continue
    const [x, y, w, h] = item.box.map((value) => value * scale)
    const colour = item.colour || '#22c55e'
    ctx.strokeStyle = colour
    ctx.strokeRect(x, y, w, h)
    if (item.label) {
      const textWidth = ctx.measureText(item.label).width + 10
      const top = Math.max(0, y - fontSize - 6)
      ctx.fillStyle = colour
      ctx.fillRect(x, top, textWidth, fontSize + 6)
      ctx.fillStyle = '#fff'
      ctx.fillText(item.label, x + 5, top + fontSize)
    }
  }
}

/** Evidence image: the frame, the violation boxes and a banner with time/place. */
export function annotateEvidence(source, boxes, banner, maxWidth = 960, quality = 0.72) {
  const canvas = frameToCanvas(source, maxWidth)
  if (!canvas) return ''
  const ctx = canvas.getContext('2d')
  drawBoxes(ctx, boxes, canvas.scale)
  const barHeight = Math.max(22, Math.round(canvas.height / 22))
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'
  ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight)
  ctx.fillStyle = '#f8fafc'
  ctx.font = `500 ${Math.round(barHeight * 0.55)}px system-ui, sans-serif`
  ctx.fillText(banner.slice(0, 120), 8, canvas.height - barHeight * 0.3)
  return toJpeg(canvas, quality)
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not load the image'))
    image.src = src
  })
}

export async function shrinkDataUrl(dataUrl, maxWidth = 640, quality = 0.6) {
  if (!dataUrl) return ''
  const image = await loadImage(dataUrl)
  return toJpeg(frameToCanvas(image, maxWidth), quality)
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Could not read the file'))
    reader.readAsDataURL(file)
  })
}
