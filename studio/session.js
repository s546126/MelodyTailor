// Pure studio state. The browser page and the node tests share this reducer.
import {library} from '../minis/lab/melody-tailor/music.js'
import {plan} from '../agents/melody-tailor/compose.mjs'

export const SCENE_ORDER = ['winter', 'travel', 'home', 'ocean', 'night']

export const SCENES = [
  {id: 'home', theme: 0, label: 'Home', hint: 'Dusk on the porch', brief: seconds => `${seconds}s warm home at dusk`},
  {id: 'winter', theme: 1, label: 'Winter', hint: 'Snow, letters, embers', brief: seconds => `${seconds}s warm winter video`},
  {id: 'travel', theme: 2, label: 'Travel', hint: 'Open road at daybreak', brief: seconds => `${seconds}s open road travel score`},
  {id: 'ocean', theme: 3, label: 'Ocean', hint: 'Tide and a quiet bay', brief: seconds => `${seconds}s gentle ocean tide`},
  {id: 'night', theme: 4, label: 'Night', hint: 'Stars and a soft landing', brief: seconds => `${seconds}s quiet midnight stars`},
]

export const DURATIONS = [10, 20, 30, 45, 60]
export const CLIP_LIMIT = 4

export const FOLLOW_UPS = [
  {kind: 'brighten', label: 'Brighten the second half', detail: 'Keep the opening and lift the back half'},
  {kind: 'soften', label: 'Soften the second half', detail: 'Return the back half to a warmer color'},
  {kind: 'ending', label: 'Change the ending', detail: 'Keep every phrase before the last'},
]

const sceneById = id => SCENES.find(scene => scene.id === id)

export function briefFor(scene, seconds) {
  return (sceneById(scene) ?? sceneById('winter')).brief(seconds)
}

export function validateSeconds(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 60) {
    return {ok: true, seconds: value}
  }
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) {
    return {ok: false, message: 'Give one total length in whole seconds, from 10 to 60.'}
  }
  const seconds = Number(text)
  if (seconds < 10 || seconds > 60) {
    return {ok: false, message: 'Give one total length in whole seconds, from 10 to 60.'}
  }
  return {ok: true, seconds}
}

export function followUpText(kind, take) {
  const short = (take?.ids.length ?? 4) <= 2
  if (kind === 'brighten') {
    return short
      ? 'Keep the first phrase and make the second half brighter'
      : 'Keep the opening and make the second half brighter'
  }
  if (kind === 'soften') {
    return short
      ? 'Keep the first phrase and make the second half warmer'
      : 'Keep the opening and make the second half warmer'
  }
  if (kind === 'ending') return 'Keep the opening and change the ending'
  return ''
}

export function sameMix(a, b) {
  if (!a || !b || a.seconds !== b.seconds || a.fadeSeconds !== b.fadeSeconds) return false
  if (a.ids.length !== b.ids.length) return false
  return a.ids.every((id, index) => id === b.ids[index] && a.energy[index] === b.energy[index])
}

export function heldCount(previous, take) {
  if (!previous || previous.seconds !== take.seconds || previous.ids.length !== take.ids.length) return 0
  let count = 0
  for (; count < take.ids.length; count++) {
    if (previous.ids[count] !== take.ids[count] || previous.energy[count] !== take.energy[count]) break
  }
  return count === take.ids.length ? 0 : count
}

export function phraseAt(seconds, take) {
  if (!take?.ids?.length || !take.seconds) return 0
  const size = take.seconds / take.ids.length
  const index = Math.floor(Math.max(0, seconds) / size)
  return Math.min(take.ids.length - 1, index)
}

export function phraseProgress(seconds, take) {
  const index = phraseAt(seconds, take)
  const size = take.seconds / take.ids.length
  const local = size ? (seconds - index * size) / size : 0
  return {index, local: Math.min(1, Math.max(0, local))}
}

export function formatClock(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const rounded = Math.floor(safe + 1e-6)
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
}

export function energyLabel(energy) {
  if (energy < 0) return 'Soft'
  if (energy > 0) return 'Bright'
  return 'Steady'
}

export function noteBars(notes) {
  const min = 58
  const max = 81
  const total = notes.reduce((sum, note) => sum + note[1], 0) || 1
  let at = 0
  return notes.map(([pitch, beats]) => {
    const bar = {
      x: at / total,
      width: beats / total,
      height: Math.min(1, Math.max(0.12, (pitch - min) / (max - min))),
    }
    at += beats
    return bar
  })
}

export function downloadName(clip) {
  return `MelodyTailor-take-${clip.version}-${clip.seconds}s.wav`
}

export function createSession() {
  return {
    scene: 'winter',
    seconds: 20,
    draft: '',
    clips: [],
    activeId: null,
    headId: null,
    headTake: null,
    phase: 'idle',
    playhead: 0,
    formError: '',
    errorField: '',
    toast: null,
    toastSeq: 0,
    generation: 0,
    nextId: 1,
    hold: null,
    pending: null,
    playWhenReady: false,
    playback: 'ready',
    guidedHeard: false,
    guidedTailored: false,
    guidedSaved: false,
    replacedTakes: false,
  }
}

export function activeClip(state) {
  return state.clips.find(clip => clip.id === state.activeId) ?? null
}

export function headClip(state) {
  return state.clips.find(clip => clip.id === state.headId) ?? null
}

export function previewNote(state) {
  const head = headClip(state)
  const active = activeClip(state)
  if (!head || !active || head.id === active.id || state.pending) return ''
  return `Previewing take ${active.version}. New edits build on take ${head.version}.`
}

function phrasesFor(take, held) {
  return take.ids.map((id, index) => {
    const phrase = library[id]
    return {
      id,
      name: phrase.name[1],
      nameZh: phrase.name[0],
      lyric: phrase.lyrics[1],
      notes: phrase.notes.map(pair => [pair[0], pair[1]]),
      energy: take.energy[index],
      held: index < held,
    }
  })
}

export function visibleCue(state) {
  if (state.pending?.take) {
    const take = state.pending.take
    const held = take.version === 1 ? 0 : heldCount(state.headTake, take)
    return {
      mixing: true,
      take,
      message: state.pending.message,
      phrases: phrasesFor(take, held),
      heldSeconds: held ? held * take.seconds / take.ids.length : 0,
    }
  }
  const clip = activeClip(state)
  if (!clip) return null
  return {
    mixing: false,
    take: clip.take,
    message: clip.message,
    phrases: clip.phrases,
    heldSeconds: clip.heldSeconds,
    clip,
  }
}

export function playLabel(state) {
  if (state.playback === 'blocked' && state.phase !== 'playing') return 'Tap to play'
  if (state.phase === 'playing') return 'Pause'
  if (state.phase === 'rendering' && !state.activeId) return 'Mixing your cue…'
  if (state.phase === 'paused' && state.playhead > 0.05 && state.playhead < (activeClip(state)?.seconds ?? state.seconds) - 0.05) {
    return 'Resume'
  }
  const label = (sceneById(state.scene) ?? sceneById('winter')).label.toLowerCase()
  return `Play the ${label} cue`
}

export function statusLine(state) {
  const label = (sceneById(state.scene) ?? sceneById('winter')).label.toLowerCase()
  if (state.phase === 'rendering') return `Mixing the ${label} cue.`
  if (state.playback === 'blocked' && state.phase !== 'playing') {
    return 'This browser held the sound until a tap. Press play to hear the cue.'
  }
  if (state.playback === 'unavailable') return 'This browser could not play the mix. Download the WAV to listen.'
  if (state.phase === 'playing') return `Playing the ${label} cue.`
  if (state.phase === 'paused' && state.guidedHeard) return `Paused the ${label} cue.`
  if (state.activeId) return `${(sceneById(state.scene) ?? sceneById('winter')).label} cue is ready. Press play.`
  return 'Press play to hear a 20-second winter cue.'
}

export function guidance(state) {
  return [
    {id: 'hear', label: 'Play', detail: 'Hear the cue', done: state.guidedHeard, current: !state.guidedHeard},
    {
      id: 'tailor',
      label: 'Tailor',
      detail: 'Lift the second half',
      done: state.guidedTailored,
      current: state.guidedHeard && !state.guidedTailored,
    },
    {
      id: 'save',
      label: 'Save',
      detail: 'Download a WAV',
      done: state.guidedSaved,
      current: state.guidedHeard && state.guidedTailored && !state.guidedSaved,
    },
  ]
}

function withToast(state, text, tone = 'info') {
  const toastSeq = state.toastSeq + 1
  return {...state, toastSeq, toast: {id: toastSeq, text, tone}}
}

function arrange(text, previous) {
  try {
    return plan(String(text ?? ''), previous ?? null)
  } catch {
    return {message: 'That brief could not be arranged. Try a scene chip or “20s warm winter video”.'}
  }
}

function finishQuiet(state, extra = {}) {
  let phase = state.phase
  if (phase === 'rendering' || (phase !== 'playing' && phase !== 'paused')) {
    phase = state.activeId ? 'ready' : 'idle'
  }
  return {...state, ...extra, phase: extra.phase ?? phase, pending: null, hold: null, playWhenReady: false}
}

function startArrange(state, job) {
  const previous = job.fresh ? null : state.headTake
  const result = arrange(job.text, previous)
  if (!result.take) {
    const interrupted = state.phase === 'rendering'
    return {
      state: finishQuiet(state, {
        formError: result.message,
        errorField: job.field || 'draft',
      }),
      effects: interrupted ? [{type: 'stop'}] : [],
    }
  }
  if (state.headTake && sameMix(result.take, state.headTake)) {
    if (job.kind === 'follow-up') {
      return {
        state: withToast(finishQuiet(state), 'That color already matches this cue. Try the other direction, or change the ending.'),
        effects: state.phase === 'rendering' ? [{type: 'stop'}] : [],
      }
    }
    if (!state.activeId) {
      return {
        state: finishQuiet(state, {formError: 'The cue is ready, but the mix has not landed yet.', errorField: ''}),
        effects: [],
      }
    }
    return {
      state: finishQuiet(state, {phase: 'playing', playhead: 0, scene: job.scene ?? state.scene, seconds: job.seconds ?? state.seconds}),
      effects: [{type: 'play', clipId: state.activeId, offset: 0}],
    }
  }
  const generation = state.generation + 1
  return {
    state: {
      ...state,
      generation,
      phase: 'rendering',
      hold: null,
      scene: job.scene ?? state.scene,
      seconds: result.take.seconds,
      formError: '',
      errorField: '',
      playhead: 0,
      pending: {
        generation,
        take: result.take,
        message: result.message,
        text: job.text,
        fresh: Boolean(job.fresh),
        autoplay: Boolean(job.autoplay),
        replacedTakes: result.take.version === 1 && state.clips.length > 1,
      },
    },
    effects: [{type: 'stop'}, {type: 'render', generation, take: result.take, message: result.message}],
  }
}

function queueOrStart(state, job) {
  const clean = {...state, formError: '', errorField: ''}
  if (clean.phase === 'rendering') {
    if (clean.pending && clean.pending.text === job.text && Boolean(clean.pending.fresh) === Boolean(job.fresh)) {
      return {state: {...clean, playWhenReady: clean.playWhenReady || job.autoplay}, effects: []}
    }
    const next = {...clean, hold: job}
    return {state: clean.hold ? next : withToast(next, 'Using your latest choice.'), effects: []}
  }
  return startArrange(clean, job)
}

function commitRender(state) {
  const pending = state.pending
  const take = pending.take
  const held = take.version === 1 ? 0 : heldCount(state.headTake, take)
  const phrases = phrasesFor(take, held)
  const clip = {
    id: state.nextId,
    version: take.version,
    seconds: take.seconds,
    message: pending.message,
    title: phrases.map(phrase => phrase.name).join(' → '),
    heldSeconds: held ? held * take.seconds / take.ids.length : 0,
    phrases,
    take,
  }
  const clips = (take.version === 1 ? [] : state.clips).concat(clip).slice(-CLIP_LIMIT)
  const autoplay = Boolean(pending.autoplay || state.playWhenReady)
  const scene = SCENES.find(item => take.scenes.length === 1 && item.theme === take.scenes[0])
  let next = {
    ...state,
    clips,
    activeId: clip.id,
    headId: clip.id,
    headTake: take,
    nextId: state.nextId + 1,
    pending: null,
    hold: null,
    playWhenReady: false,
    phase: autoplay ? 'playing' : 'ready',
    playhead: 0,
    seconds: take.seconds,
    scene: scene?.id ?? state.scene,
    guidedTailored: state.guidedTailored || held > 0,
    replacedTakes: pending.replacedTakes,
    formError: '',
    errorField: '',
  }
  if (pending.replacedTakes) {
    const label = (sceneById(next.scene) ?? sceneById('winter')).label.toLowerCase()
    next = withToast(next, `Started a fresh ${label} cue. Earlier takes were cleared from this preview.`)
  }
  return {
    state: next,
    effects: autoplay ? [{type: 'play', clipId: clip.id, offset: 0}] : [],
  }
}

export function dispatch(state, action) {
  switch (action?.type) {
    case 'bootstrap':
      if (state.generation || state.phase === 'rendering') return {state, effects: []}
      return startArrange(state, {
        text: briefFor(state.scene, state.seconds),
        fresh: true,
        autoplay: false,
        scene: state.scene,
        seconds: state.seconds,
        kind: 'bootstrap',
        field: '',
      })
    case 'choose-scene': {
      if (!SCENE_ORDER.includes(action.scene)) {
        return {state: withToast(state, 'Choose Winter, Travel, Home, Ocean, or Night.'), effects: []}
      }
      const seconds = validateSeconds(state.seconds)
      return queueOrStart(state, {
        text: briefFor(action.scene, seconds.ok ? seconds.seconds : 20),
        fresh: true,
        autoplay: true,
        scene: action.scene,
        seconds: seconds.ok ? seconds.seconds : 20,
        kind: 'scene',
        field: '',
      })
    }
    case 'commit-seconds': {
      const check = validateSeconds(action.value)
      if (!check.ok) return {state: {...state, formError: check.message, errorField: 'seconds'}, effects: []}
      return queueOrStart(state, {
        text: briefFor(state.scene, check.seconds),
        fresh: true,
        autoplay: true,
        scene: state.scene,
        seconds: check.seconds,
        kind: 'seconds',
        field: 'seconds',
      })
    }
    case 'edit-draft':
      return {
        state: {
          ...state,
          draft: String(action.text ?? '').slice(0, 800),
          formError: state.errorField === 'draft' ? '' : state.formError,
          errorField: state.errorField === 'draft' ? '' : state.errorField,
        },
        effects: [],
      }
    case 'submit-draft': {
      const text = state.draft.trim()
      if (!text) {
        return {
          state: {
            ...state,
            formError: 'Describe a scene, or choose a scene chip. Try “20s warm winter video”.',
            errorField: 'draft',
          },
          effects: [],
        }
      }
      if (text.length > 600) {
        return {state: {...state, formError: 'Please use up to 600 characters.', errorField: 'draft'}, effects: []}
      }
      return queueOrStart(state, {text, fresh: false, autoplay: true, kind: 'draft', field: 'draft'})
    }
    case 'follow-up': {
      if (!FOLLOW_UPS.some(item => item.kind === action.kind)) {
        return {state, effects: []}
      }
      if (!state.headTake) {
        return {state: withToast(state, 'Play a cue first, then tailor the second half.'), effects: []}
      }
      return queueOrStart(state, {
        text: followUpText(action.kind, state.headTake),
        fresh: false,
        autoplay: true,
        kind: 'follow-up',
        field: 'edits',
      })
    }
    case 'rendered': {
      if (action.generation !== state.generation || !state.pending) return {state, effects: []}
      if (state.hold) {
        const job = state.hold
        return startArrange({...state, hold: null, pending: null}, job)
      }
      return commitRender(state)
    }
    case 'render-failed': {
      if (action.generation !== state.generation) return {state, effects: []}
      if (state.hold) {
        const job = state.hold
        return startArrange({...state, hold: null, pending: null}, job)
      }
      return {
        state: withToast(finishQuiet(state), 'Could not mix that cue. The previous take is unchanged.', 'error'),
        effects: [{type: 'stop'}],
      }
    }
    case 'toggle-play': {
      if (state.phase === 'rendering') {
        if (state.playWhenReady) return {state, effects: []}
        const armed = {...state, playWhenReady: true}
        if (!state.activeId) return {state: armed, effects: []}
        return {state: withToast(armed, 'Still mixing. Playback starts when the cue is ready.'), effects: []}
      }
      if (!state.activeId) {
        return startArrange(state, {
          text: briefFor(state.scene, state.seconds),
          fresh: true,
          autoplay: true,
          scene: state.scene,
          seconds: state.seconds,
          kind: 'play',
          field: '',
        })
      }
      if (state.playback === 'unavailable') {
        return {
          state: withToast({...state, guidedSaved: true}, 'Playback is unavailable in this browser. Downloading the WAV instead.'),
          effects: [{type: 'download', clipId: state.activeId}],
        }
      }
      if (state.phase === 'playing') return {state: {...state, phase: 'paused'}, effects: [{type: 'pause'}]}
      const duration = activeClip(state)?.seconds ?? state.seconds
      const restart = state.playhead <= 0.05 || state.playhead >= duration - 0.05
      return {
        state: {...state, phase: 'playing', playhead: restart ? 0 : state.playhead},
        effects: [{type: 'play', clipId: state.activeId, offset: restart ? 0 : state.playhead}],
      }
    }
    case 'audio-started':
      return {state: {...state, phase: 'playing', playback: action.mode === 'fallback' ? 'fallback' : 'ready', guidedHeard: true}, effects: []}
    case 'audio-blocked':
      return {
        state: withToast({...state, phase: 'paused', playback: 'blocked'}, 'This browser held the sound until a tap. Press play to hear the cue.'),
        effects: [],
      }
    case 'audio-ended':
      if (state.phase !== 'playing') return {state, effects: []}
      return {state: {...state, phase: 'paused', playhead: activeClip(state)?.seconds ?? state.playhead}, effects: []}
    case 'audio-failed':
      return {
        state: withToast({...state, playback: 'unavailable', phase: 'paused'}, 'Playback failed in this browser. Download the WAV and open it in any player.', 'error'),
        effects: [],
      }
    case 'tick': {
      if (state.phase !== 'playing') return {state, effects: []}
      const limit = activeClip(state)?.seconds ?? state.seconds
      const playhead = Math.min(limit, Math.max(0, Number(action.seconds) || 0))
      return {state: {...state, playhead}, effects: []}
    }
    case 'seek': {
      const clip = activeClip(state)
      if (!clip || state.phase === 'rendering') {
        return {state: clip ? state : withToast(state, 'Mix a cue before scrubbing.'), effects: []}
      }
      const ratio = Math.min(1, Math.max(0, Number(action.ratio) || 0))
      const playhead = ratio * clip.seconds
      if (state.phase === 'playing') {
        return {state: {...state, playhead}, effects: [{type: 'play', clipId: clip.id, offset: playhead}]}
      }
      return {state: {...state, phase: 'paused', playhead}, effects: []}
    }
    case 'select-clip': {
      const clip = state.clips.find(item => item.id === action.id)
      if (!clip) return {state, effects: []}
      if (state.phase === 'rendering') return {state: withToast(state, 'The next cue is still mixing.'), effects: []}
      return {state: {...state, activeId: clip.id, phase: 'playing', playhead: 0}, effects: [{type: 'play', clipId: clip.id, offset: 0}]}
    }
    case 'download': {
      const clipId = action.clipId ?? state.activeId
      if (!clipId || !state.clips.some(clip => clip.id === clipId)) {
        return {state: withToast(state, 'Mix a cue before downloading.'), effects: []}
      }
      return {state: {...state, guidedSaved: true}, effects: [{type: 'download', clipId}]}
    }
    case 'dismiss-toast':
      if (!state.toast || (action.id && action.id !== state.toast.id)) return {state, effects: []}
      return {state: {...state, toast: null}, effects: []}
    default:
      return {state, effects: []}
  }
}
