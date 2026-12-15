import {render} from '../agents/melody-tailor/compose.mjs'
import {createPlayer} from './player.js'
import {drawWave, peaksFromWav} from './waveform.js'
import {
  activeClip, dispatch, downloadName, energyLabel, formatClock, guidance, noteBars,
  phraseAt, phraseProgress, playLabel, previewNote, statusLine, visibleCue, createSession,
} from './session.js'

window.__melodyReady = true
document.getElementById('boot').hidden = true

const playButton = document.getElementById('play')
const downloadButton = document.getElementById('download')
const clockElapsed = document.getElementById('elapsed')
const clockTotal = document.getElementById('total')
const status = document.getElementById('status')
const waveWrap = document.getElementById('wave-wrap')
const wave = document.getElementById('wave')
const scrub = document.getElementById('scrub')
const phrases = document.getElementById('phrases')
const caption = document.getElementById('caption')
const formError = document.getElementById('form-error')
const draft = document.getElementById('draft')
const count = document.getElementById('count')
const secondsInput = document.getElementById('seconds')
const takes = document.getElementById('takes')
const toasts = document.getElementById('toasts')
const previewNoteEl = document.getElementById('preview-note')
const steps = document.getElementById('steps')
const score = document.getElementById('preview')

let session = createSession()
const cache = new Map()
let staged = null
let peaks = []
let scrubbing = false
let toastTimer = 0
let phraseSignature = ''
let lastPhrase = -1
const queue = []
let draining = false

const player = createPlayer({
  onTime: paintTransport,
  onStarted: mode => send({type: 'audio-started', mode}),
  onBlocked: () => send({type: 'audio-blocked'}),
  onEnded: () => send({type: 'audio-ended'}),
  onFailed: () => send({type: 'audio-failed'}),
})

function send(action) {
  const result = dispatch(session, action)
  session = result.state
  queue.push(...result.effects)
  renderUI()
  if (!draining) drain()
}

function drain() {
  draining = true
  while (queue.length) apply(queue.shift())
  draining = false
}

function apply(effect) {
  if (effect.type === 'stop') player.stop()
  else if (effect.type === 'pause') player.pause()
  else if (effect.type === 'render') scheduleRender(effect)
  else if (effect.type === 'play') startPlayback(effect)
  else if (effect.type === 'download') saveClip(effect.clipId)
}

function scheduleRender(effect) {
  const {generation, take} = effect
  window.setTimeout(() => {
    let wav
    try {
      wav = render(take)
    } catch {
      send({type: 'render-failed', generation})
      return
    }
    staged = {take, wav}
    send({type: 'rendered', generation})
    const clip = session.clips.find(item => item.take === take)
    if (clip) {
      cache.set(clip.id, wav)
      showWave(clip, session.phase === 'playing' ? player.currentTime() : 0)
    }
    if (staged && staged.take === take) staged = null
  }, 16)
}

function wavFor(clip) {
  if (cache.has(clip.id)) return cache.get(clip.id)
  if (staged && staged.take === clip.take) return staged.wav
  const wav = render(clip.take)
  cache.set(clip.id, wav)
  return wav
}

function buckets() {
  return Math.max(48, Math.min(220, Math.round((wave.clientWidth || 320) / 5)))
}

function showWave(clip, seconds) {
  const wav = wavFor(clip)
  peaks = peaksFromWav(wav, buckets())
  const total = clip.seconds || 1
  drawWave(wave, peaks, seconds / total)
}

function startPlayback(effect) {
  const clip = session.clips.find(item => item.id === effect.clipId)
  if (!clip) {
    send({type: 'audio-failed'})
    return
  }
  let wav
  try {
    wav = wavFor(clip)
  } catch {
    send({type: 'audio-failed'})
    return
  }
  showWave(clip, effect.offset || 0)
  player.play(wav, effect.offset || 0)
}

function saveClip(clipId) {
  const clip = session.clips.find(item => item.id === clipId)
  if (!clip) return
  let wav
  try {
    wav = wavFor(clip)
  } catch {
    return
  }
  const url = URL.createObjectURL(new Blob([wav], {type: 'audio/wav'}))
  const link = document.createElement('a')
  link.href = url
  link.download = downloadName(clip)
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function paintClock(seconds, total) {
  clockElapsed.textContent = formatClock(seconds)
  clockTotal.textContent = formatClock(total)
  const ratio = total ? Math.min(1, Math.max(0, seconds / total)) : 0
  if (!scrubbing) scrub.value = String(Math.round(ratio * 1000))
  scrub.setAttribute('aria-valuemax', String(total))
  scrub.setAttribute('aria-valuenow', seconds.toFixed(1))
  scrub.setAttribute('aria-valuetext', `${formatClock(seconds)} of ${formatClock(total)}`)
}

function paintTransport(seconds) {
  if (scrubbing) return
  const cue = visibleCue(session)
  const total = cue?.take.seconds ?? session.seconds
  paintClock(seconds, total)
  if (peaks.length && !scrubbing) drawWave(wave, peaks, total ? seconds / total : 0)
  if (!cue) return
  const index = phraseAt(seconds, cue.take)
  markPhrase(index, seconds, cue)
  if (index !== lastPhrase && session.phase === 'playing') {
    lastPhrase = index
    send({type: 'tick', seconds})
    const card = phrases.querySelector(`[data-index="${index}"]`)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    card?.scrollIntoView({inline: 'nearest', block: 'nearest', behavior: reduce ? 'auto' : 'smooth'})
  }
}

function markPhrase(index, seconds, cue) {
  const progress = phraseProgress(seconds, cue.take)
  const show = session.phase === 'playing' || session.phase === 'paused'
  phrases.querySelectorAll('.phrase').forEach((card, cardIndex) => {
    const here = show && cardIndex === index
    card.classList.toggle('is-now', here)
    const now = card.querySelector('.now')
    if (now) now.hidden = !here || session.phase !== 'playing'
    const fill = card.querySelector('.meter span')
    if (!fill) return
    const scale = here ? progress.local : (show && cardIndex < index ? 1 : 0)
    fill.style.transform = `scaleX(${scale})`
  })
}

function renderPhrases(cue) {
  const signature = cue
    ? `${cue.mixing}:${cue.message}:${cue.phrases.map(phrase => `${phrase.id}.${phrase.energy}.${phrase.held ? 1 : 0}`).join('|')}`
    : ''
  waveWrap.classList.toggle('is-mixing', Boolean(cue?.mixing))
  if (signature === phraseSignature) return
  phraseSignature = signature
  lastPhrase = -1
  phrases.replaceChildren()
  if (!cue) {
    const empty = document.createElement('p')
    empty.className = 'empty-phrases'
    empty.textContent = 'Four phrases line up here as soon as the mix is planned.'
    phrases.append(empty)
    return
  }
  cue.phrases.forEach((phrase, index) => {
    const card = document.createElement('article')
    card.className = `phrase${phrase.held ? ' is-held' : ''}`
    card.dataset.index = String(index)
    card.setAttribute('aria-label', `Phrase ${index + 1} of ${cue.phrases.length}, ${phrase.name}, ${energyLabel(phrase.energy)}${phrase.held ? ', kept' : ''}`)

    const top = document.createElement('div')
    top.className = 'phrase-top'
    const idx = document.createElement('span')
    idx.className = 'idx'
    idx.textContent = String(index + 1)
    const badge = document.createElement('span')
    badge.className = 'badge'
    badge.textContent = 'Kept'
    badge.hidden = !phrase.held
    const now = document.createElement('span')
    now.className = 'now'
    now.textContent = 'Now'
    now.hidden = true
    const energy = document.createElement('span')
    energy.className = `energy energy-${energyLabel(phrase.energy).toLowerCase()}`
    energy.textContent = energyLabel(phrase.energy)
    top.append(idx, badge, now, energy)

    const title = document.createElement('h3')
    title.textContent = phrase.name
    const zh = document.createElement('p')
    zh.className = 'zh'
    zh.lang = 'zh-Hans'
    zh.textContent = phrase.nameZh
    const lyric = document.createElement('p')
    lyric.className = 'lyric'
    lyric.textContent = phrase.lyric

    const melody = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    melody.setAttribute('viewBox', '0 0 100 36')
    melody.setAttribute('class', 'melody')
    melody.setAttribute('aria-hidden', 'true')
    for (const bar of noteBars(phrase.notes)) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      const width = Math.max(1.5, bar.width * 100 - 1.1)
      rect.setAttribute('x', (bar.x * 100).toFixed(2))
      rect.setAttribute('y', ((1 - bar.height) * 32).toFixed(2))
      rect.setAttribute('width', width.toFixed(2))
      rect.setAttribute('height', Math.max(3, bar.height * 32).toFixed(2))
      rect.setAttribute('rx', '1.2')
      melody.append(rect)
    }

    const meter = document.createElement('div')
    meter.className = 'meter'
    meter.setAttribute('aria-hidden', 'true')
    meter.append(document.createElement('span'))
    card.append(top, title, zh, lyric, melody, meter)
    phrases.append(card)
  })
}

function renderTakes() {
  const signature = `${session.clips.map(clip => clip.id).join('.')}:${session.activeId}:${session.headId}`
  if (takes.dataset.sig === signature) return
  const focus = document.activeElement?.dataset?.focus
  takes.dataset.sig = signature
  takes.replaceChildren()
  if (!session.clips.length) {
    const empty = document.createElement('li')
    empty.className = 'empty'
    empty.textContent = 'Takes land here. The latest four stay available to replay and download.'
    takes.append(empty)
    return
  }
  for (const clip of session.clips) {
    const item = document.createElement('li')
    item.className = 'take-row'
    const hear = document.createElement('button')
    hear.type = 'button'
    hear.className = 'take'
    hear.dataset.focus = `hear-${clip.id}`
    if (clip.id === session.activeId) hear.setAttribute('aria-current', 'true')
    const kept = clip.heldSeconds ? `, first ${clip.heldSeconds}s kept` : ''
    hear.textContent = `Take ${clip.version} · ${clip.seconds}s${kept}`
    hear.addEventListener('click', () => {
      player.unlock()
      send({type: 'select-clip', id: clip.id})
    })
    const save = document.createElement('button')
    save.type = 'button'
    save.className = 'take-save'
    save.dataset.focus = `save-${clip.id}`
    save.textContent = 'WAV'
    save.setAttribute('aria-label', `Download take ${clip.version}`)
    save.addEventListener('click', () => send({type: 'download', clipId: clip.id}))
    item.append(hear, save)
    takes.append(item)
  }
  if (focus) takes.querySelector(`[data-focus="${focus}"]`)?.focus()
}

function renderToast() {
  const toast = session.toast
  if (!toast) {
    if (toasts.dataset.id) {
      toasts.dataset.id = ''
      toasts.replaceChildren()
    }
    return
  }
  if (toasts.dataset.id === String(toast.id)) return
  toasts.dataset.id = String(toast.id)
  const item = document.createElement('div')
  item.className = `toast${toast.tone === 'error' ? ' error' : ''}`
  item.setAttribute('role', toast.tone === 'error' ? 'alert' : 'status')
  const text = document.createElement('p')
  text.textContent = toast.text
  const close = document.createElement('button')
  close.type = 'button'
  close.setAttribute('aria-label', 'Dismiss message')
  close.textContent = 'Close'
  const id = toast.id
  close.addEventListener('click', () => send({type: 'dismiss-toast', id}))
  item.append(text, close)
  toasts.replaceChildren(item)
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => send({type: 'dismiss-toast', id}), 5600)
}

function renderUI() {
  const cue = visibleCue(session)
  const line = statusLine(session)
  playButton.textContent = playLabel(session)
  playButton.setAttribute('aria-pressed', session.phase === 'playing' ? 'true' : 'false')
  playButton.classList.toggle('is-busy', session.phase === 'rendering')
  score.setAttribute('aria-busy', session.phase === 'rendering' ? 'true' : 'false')
  if (status.textContent !== line) status.textContent = line
  const active = activeClip(session)
  downloadButton.textContent = active ? `Download take ${active.version}` : 'Download WAV'
  if (document.activeElement !== draft) draft.value = session.draft
  count.textContent = `${session.draft.length} / 600`
  count.classList.toggle('is-over', session.draft.length > 600)
  if (document.activeElement !== secondsInput && session.errorField !== 'seconds') {
    secondsInput.value = String(session.seconds)
  }
  secondsInput.setAttribute('aria-invalid', session.errorField === 'seconds' ? 'true' : 'false')
  draft.setAttribute('aria-invalid', session.errorField === 'draft' ? 'true' : 'false')
  formError.hidden = !session.formError
  formError.textContent = session.formError
  for (const button of document.querySelectorAll('[data-scene]')) {
    button.setAttribute('aria-pressed', button.dataset.scene === session.scene ? 'true' : 'false')
  }
  for (const button of document.querySelectorAll('[data-seconds]')) {
    button.setAttribute('aria-pressed', Number(button.dataset.seconds) === session.seconds ? 'true' : 'false')
  }
  const tailor = guidance(session).find(step => step.id === 'tailor')
  for (const button of document.querySelectorAll('[data-follow]')) {
    button.classList.toggle('is-next', Boolean(tailor?.current && button.dataset.follow === 'brighten'))
  }
  for (const step of guidance(session)) {
    const item = steps.querySelector(`[data-step="${step.id}"]`)
    item.classList.toggle('is-current', step.current)
    item.classList.toggle('is-done', step.done)
  }
  const note = previewNote(session)
  previewNoteEl.hidden = !note
  previewNoteEl.textContent = note
  caption.textContent = cue?.message || 'A 20-second winter cue is ready to preview.'
  renderPhrases(cue)
  renderTakes()
  renderToast()
  const shown = session.phase === 'playing' ? player.currentTime() : session.playhead
  const total = cue?.take.seconds ?? session.seconds
  paintClock(shown, total)
  if (cue && (session.phase === 'playing' || session.phase === 'paused')) markPhrase(phraseAt(shown, cue.take), shown, cue)
  for (const id of [...cache.keys()]) {
    if (!session.clips.some(clip => clip.id === id)) cache.delete(id)
  }
}

function armPlayback() {
  player.unlock()
  if (session.phase === 'playing') send({type: 'tick', seconds: player.currentTime()})
}

playButton.addEventListener('click', () => {
  armPlayback()
  send({type: 'toggle-play'})
})

downloadButton.addEventListener('click', () => send({type: 'download'}))

for (const button of document.querySelectorAll('[data-scene]')) {
  button.addEventListener('click', () => {
    player.unlock()
    send({type: 'choose-scene', scene: button.dataset.scene})
  })
}

for (const button of document.querySelectorAll('[data-seconds]')) {
  button.addEventListener('click', () => {
    player.unlock()
    send({type: 'commit-seconds', value: Number(button.dataset.seconds)})
  })
}

for (const button of document.querySelectorAll('[data-follow]')) {
  button.addEventListener('click', () => {
    player.unlock()
    send({type: 'follow-up', kind: button.dataset.follow})
  })
}

draft.addEventListener('input', () => send({type: 'edit-draft', text: draft.value}))
document.getElementById('compose').addEventListener('click', () => {
  player.unlock()
  send({type: 'edit-draft', text: draft.value})
  send({type: 'submit-draft'})
})
draft.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    player.unlock()
    send({type: 'edit-draft', text: draft.value})
    send({type: 'submit-draft'})
  }
})

secondsInput.addEventListener('change', () => send({type: 'commit-seconds', value: secondsInput.value}))
secondsInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault()
    send({type: 'commit-seconds', value: secondsInput.value})
  }
})

scrub.addEventListener('pointerdown', () => { scrubbing = true })
scrub.addEventListener('pointerup', () => { scrubbing = false })
scrub.addEventListener('pointercancel', () => { scrubbing = false })
scrub.addEventListener('input', () => {
  const cue = visibleCue(session)
  if (!cue) return
  const seconds = Number(scrub.value) / 1000 * cue.take.seconds
  paintClock(seconds, cue.take.seconds)
  if (peaks.length) drawWave(wave, peaks, seconds / cue.take.seconds)
})
scrub.addEventListener('change', () => {
  scrubbing = false
  if (!activeClip(session)) return
  player.unlock()
  send({type: 'seek', ratio: Number(scrub.value) / 1000})
})

document.addEventListener('pointerdown', () => player.unlock(), {capture: true})

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && session.toast) {
    send({type: 'dismiss-toast', id: session.toast.id})
    return
  }
  if (event.code !== 'Space' || event.repeat) return
  const tag = document.activeElement?.tagName
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'BUTTON' || tag === 'A') return
  event.preventDefault()
  armPlayback()
  send({type: 'toggle-play'})
})

if ('ResizeObserver' in window) {
  new ResizeObserver(() => {
    const clip = activeClip(session)
    const cue = visibleCue(session)
    const seconds = session.phase === 'playing' ? player.currentTime() : session.playhead
    if (clip && cache.has(clip.id)) showWave(clip, seconds)
    else drawWave(wave, peaks, cue?.take.seconds ? seconds / cue.take.seconds : 0)
  }).observe(waveWrap)
}

send({type: 'bootstrap'})
drawWave(wave, [], 0)
