// Peak data for the preview. Drawing stays in the browser; the numbers are tested in node.

export function peaksFromWav(wav, buckets) {
  const count = buckets | 0
  if (!wav || wav.length < 44 || count < 1) return []
  const frames = Math.floor((wav.length - 44) / 4)
  if (!frames) return Array(count).fill(0)
  const view = new DataView(wav.buffer, wav.byteOffset + 44, frames * 4)
  const peaks = []
  for (let bucket = 0; bucket < count; bucket++) {
    const start = Math.floor(bucket * frames / count)
    const end = Math.max(start + 1, Math.floor((bucket + 1) * frames / count))
    let max = 0
    for (let frame = start; frame < end; frame++) {
      const sample = Math.abs(view.getInt16(frame * 4, true))
      if (sample > max) max = sample
    }
    peaks.push(max / 32768)
  }
  return peaks
}

export function drawWave(canvas, peaks, progress) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1)
  const width = canvas.clientWidth || 1
  const height = canvas.clientHeight || 1
  const nextWidth = Math.max(1, Math.floor(width * dpr))
  const nextHeight = Math.max(1, Math.floor(height * dpr))
  if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
    canvas.width = nextWidth
    canvas.height = nextHeight
  }
  const pen = canvas.getContext('2d')
  pen.setTransform(dpr, 0, 0, dpr, 0, 0)
  pen.clearRect(0, 0, width, height)
  const mid = height / 2
  if (!peaks.length) {
    pen.globalAlpha = 0.45
    pen.strokeStyle = '#1f4d40'
    pen.beginPath()
    pen.moveTo(8, mid)
    pen.lineTo(width - 8, mid)
    pen.stroke()
    pen.globalAlpha = 1
    return
  }
  const played = Math.min(1, Math.max(0, progress || 0)) * width
  const gap = 2
  const barWidth = (width - gap * (peaks.length - 1)) / peaks.length
  for (let index = 0; index < peaks.length; index++) {
    const x = index * (barWidth + gap)
    const bar = Math.max(2, peaks[index] * (height - 10))
    pen.fillStyle = x + barWidth < played ? '#c4511f' : '#1f4d40'
    pen.globalAlpha = x < played ? 0.95 : 0.5
    const y = mid - bar / 2
    const radius = Math.min(2, barWidth / 2, bar / 2)
    pen.beginPath()
    pen.moveTo(x + radius, y)
    pen.arcTo(x + barWidth, y, x + barWidth, y + bar, radius)
    pen.arcTo(x + barWidth, y + bar, x, y + bar, radius)
    pen.arcTo(x, y + bar, x, y, radius)
    pen.arcTo(x, y, x + barWidth, y, radius)
    pen.closePath()
    pen.fill()
  }
  pen.globalAlpha = 1
  pen.fillStyle = '#c4511f'
  pen.fillRect(Math.min(width - 2, Math.max(0, played)), 8, 2, height - 16)
}
