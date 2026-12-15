// Playback chain: resume AudioContext in the gesture, then Web Audio,
// then an <audio> element, then a visible failure the page can turn into a download.

export function createPlayer(handlers = {}) {
  let ctx = null
  let node = null
  let html = null
  let url = null
  let token = 0
  let mode = 'idle'
  let startedAt = 0
  let offsetBase = 0
  let pausedAt = 0
  let raf = 0

  function unlock() {
    const Factory = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Factory) return false
    if (!ctx) ctx = new Factory()
    const pending = ctx.resume()
    if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    return ctx.state === 'running' || ctx.state === 'suspended'
  }

  function cancelLoop() {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  function currentTime() {
    if (mode === 'html' && html && !html.paused && !html.ended) return html.currentTime || 0
    if (mode === 'web' && ctx && node) return offsetBase + Math.max(0, ctx.currentTime - startedAt)
    return pausedAt
  }

  function loop() {
    handlers.onTime?.(currentTime())
    raf = requestAnimationFrame(loop)
  }

  function cleanup(nextToken) {
    token = nextToken
    if (node) {
      node.onended = null
      try { node.stop() } catch { /* already stopped */ }
      try { node.disconnect() } catch { /* already disconnected */ }
      node = null
    }
    if (html) {
      html.onended = null
      html.onerror = null
      html.pause()
    }
    if (url) {
      URL.revokeObjectURL(url)
      url = null
    }
    cancelLoop()
    mode = 'idle'
  }

  function ensureHtml() {
    if (!html) {
      html = new Audio()
      html.preload = 'auto'
      html.playsInline = true
      html.setAttribute('playsinline', '')
    }
    return html
  }

  async function playElement(wav, from, my) {
    try {
      const element = ensureHtml()
      const blob = new Blob([wav], {type: 'audio/wav'})
      url = URL.createObjectURL(blob)
      element.src = url
      await new Promise((resolve, reject) => {
        const ready = () => { element.removeEventListener('error', fail); resolve() }
        const fail = () => { element.removeEventListener('canplay', ready); reject(new Error('audio-element')) }
        element.addEventListener('canplay', ready, {once: true})
        element.addEventListener('error', fail, {once: true})
        element.load()
      })
      if (token !== my) return
      const duration = Number.isFinite(element.duration) ? element.duration : from
      element.currentTime = Math.min(Math.max(0, from), Math.max(0, duration - 0.05))
      await element.play()
      if (token !== my) {
        element.pause()
        return
      }
      mode = 'html'
      pausedAt = element.currentTime
      element.onended = () => {
        if (token !== my) return
        pausedAt = Number.isFinite(element.duration) ? element.duration : pausedAt
        mode = 'idle'
        cancelLoop()
        handlers.onEnded?.()
      }
      handlers.onStarted?.('fallback')
      raf = requestAnimationFrame(loop)
    } catch (error) {
      if (token !== my) return
      if (error?.name === 'NotAllowedError') handlers.onBlocked?.()
      else handlers.onFailed?.()
    }
  }

  async function play(wav, from = 0) {
    if (!wav || !wav.length) {
      handlers.onFailed?.()
      return
    }
    unlock()
    const my = token + 1
    cleanup(my)
    const startAt = Math.max(0, Number(from) || 0)
    if (!ctx) {
      await playElement(wav, startAt, my)
      return
    }
    try {
      if (ctx.state !== 'running') await ctx.resume()
      if (token !== my) return
      if (ctx.state !== 'running') {
        handlers.onBlocked?.()
        return
      }
      const copy = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength)
      const buffer = await ctx.decodeAudioData(copy.slice(0))
      if (token !== my) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      const offset = Math.min(startAt, Math.max(0, buffer.duration - 0.03))
      offsetBase = offset
      startedAt = ctx.currentTime
      pausedAt = offset
      node = source
      mode = 'web'
      source.onended = () => {
        if (token !== my || node !== source) return
        pausedAt = buffer.duration
        node = null
        mode = 'idle'
        cancelLoop()
        handlers.onEnded?.()
      }
      source.start(0, offset)
      handlers.onStarted?.('web')
      raf = requestAnimationFrame(loop)
    } catch (error) {
      if (token !== my) return
      if (error?.name === 'NotAllowedError') {
        handlers.onBlocked?.()
        return
      }
      await playElement(wav, startAt, my)
    }
  }

  function pause() {
    pausedAt = currentTime()
    cleanup(token + 1)
  }

  function stop() {
    pausedAt = 0
    cleanup(token + 1)
  }

  return {unlock, play, pause, stop, currentTime}
}
