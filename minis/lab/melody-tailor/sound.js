// Offline stereo rendering keeps playback and WAV export sample-identical.
const RATE = 32000
const TAIL = 0.4

// Each partial has a frequency ratio, a level and a decay time in seconds.
// The two slightly detuned strings give the lead a gentle beating tone.
const voices = {
  lead: [[1, .72, 1.12], [1.0026, .28, 1.25], [2.002, .32, .44],
    [3.01, .15, .24], [4.018, .075, .15], [5.05, .04, .038]],
  keys: [[1, .8, .83], [1.004, .2, .92], [2, .2, .48], [3, .08, .18]],
  bass: [[1, 1, .72], [2, .3, .44], [3, .085, .28]],
}

function sample(name, pitch, seconds) {
  const data = new Float32Array(Math.ceil(seconds * RATE))
  const freq = 440 * 2 ** ((pitch - 69) / 12)
  for (const [ratio, level, decay] of voices[name]) {
    // Recurrence for an exponentially decaying sine, with no trig per frame.
    const radius = Math.exp(-1 / (RATE * decay))
    const step = 2 * Math.PI * freq * ratio / RATE
    const a = 2 * radius * Math.cos(step)
    const b = radius * radius
    let previous = 0, current = level * radius * Math.sin(step)
    for (let i = 1; i < data.length; ++i) {
      data[i] += current
      const next = a * current - b * previous
      previous = current
      current = next
    }
  }
  const attack = (name === 'lead' ? .006 : .014) * RATE
  for (let i = 0; i < Math.min(attack, data.length); ++i) data[i] *= i / attack
  return data
}

function drums() {
  const kick = new Float32Array(RATE * .27)
  const brush = new Float32Array(RATE * .16)
  const tick = new Float32Array(RATE * .06)
  let seed = 71, last = 0, phase = 0
  for (let i = 0; i < kick.length; ++i) {
    const t = i / RATE
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = seed / 2147483648 - 1
    kick[i] = Math.sin(phase) * Math.exp(-t * 22)
    phase += 2 * Math.PI * (54 + 70 * Math.exp(-t * 43)) / RATE
    if (i < brush.length) {
      brush[i] = (.36 * Math.sin(2 * Math.PI * 186 * t) + noise + last)
        * Math.min(1, 480 * t) * Math.exp(-t * 34)
    }
    if (i < tick.length) tick[i] = (noise - last) * Math.exp(-t * 100)
    last = noise
  }
  return {kick, brush, tick}
}

function encode(dry, delay, cue) {
  const bytes = new Uint8Array(44 + dry.length * 4)
  const view = new DataView(bytes.buffer)
  const tag = (at, text) => {
    for (let i = 0; i < text.length; ++i) bytes[at + i] = text.charCodeAt(i)
  }
  tag(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // linear PCM
  view.setUint16(22, 2, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, bytes.length - 44, true)

  // Two short, damped room reflections and a tempo-synced echo.
  const left = new Float32Array(dry.length)
  const right = new Float32Array(dry.length)
  const l = Math.round(.043 * RATE), r = Math.round(.057 * RATE)
  let peak = .001, dampL = 0, dampR = 0
  for (let i = 0; i < dry.length; ++i) {
    if (i >= l) dampL = .45 * dampL + .55 * left[i - l]
    if (i >= r) dampR = .45 * dampR + .55 * right[i - r]
    const echo = i >= delay ? dry[i - delay] : 0
    left[i] = dry[i] + .155 * dampL + .09 * echo
    right[i] = dry[i] + .145 * dampR + .065 * echo
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }
  // Fixed headroom for commissioned cues: editing the ending must never
  // renormalize a locked intro. The four-phrase studio keeps its original mix.
  const gain = cue ? 14500 : 29000 / peak
  const fade = (cue?.fadeSeconds ?? TAIL) * RATE
  const pcm = cue ? x => Math.round(31500 * Math.tanh(x / 31500)) : Math.round
  for (let i = 0; i < dry.length; ++i) {
    const level = gain * Math.min(1, (dry.length - i - 1) / fade)
    view.setInt16(44 + i * 4, pcm(left[i] * level), true)
    view.setInt16(46 + i * 4, pcm(right[i] * level), true)
  }
  return bytes
}

/** Eight-beat phrases. Optional cue mix has a fixed duration and a per-phrase energy curve. */
export function renderWav(phrases, bpm, transpose, cue) {
  const beat = 60 / bpm
  const frame = beats => Math.round(beats * beat * RATE)
  const dry = new Float32Array(frame(8 * phrases.length) + (cue ? 0 : TAIL * RATE))
  const cache = new Map()
  const {kick, brush, tick} = drums()

  function hit(data, at, level) {
    const first = frame(at)
    const n = Math.min(data.length, dry.length - first)
    for (let i = 0; i < n; ++i) dry[first + i] += level * data[i]
  }

  function note(name, pitch, at, beats, level) {
    const key = name + pitch
    const release = RATE * (name === 'bass' ? .09 : .25)
    const gate = frame(beats)
    const end = gate + release
    let wave = cache.get(key)
    if (!wave || wave.length < end) {
      wave = sample(name, pitch + transpose, Math.max(2, end / RATE))
      cache.set(key, wave)
    }
    const first = frame(at)
    const n = Math.min(end, dry.length - first)
    for (let i = 0; i < n; ++i) {
      const env = i < gate ? 1 : (end - i) / release
      dry[first + i] += level * wave[i] * env
    }
  }

  phrases.forEach(({notes, chords}, index) => {
    const energy = cue?.energy[index] ?? 0
    const pulse = energy < 0 ? .32 : energy > 0 ? 1.32 : 1
    let at = 8 * index
    for (const [pitch, length] of notes) {
      note('lead', pitch, at, length * .97, at % 1 === 0 ? .75 : .65)
      at += length
    }
    chords.forEach((root, bar) => {
      const start = 8 * index + bar * 4
      const third = root + ([50, 52, 57].includes(root) ? 3 : 4)
      const close = index === phrases.length - 1 && bar === 1
      note('bass', root - 12, start, close ? 3.8 : 2, .43)
      note('keys', third, start + .025, 2.9, .19)
      note('keys', root + 7, start + .54, 2.3, .17)
      note('keys', root + 12, start + 1.54, 1.9, .14)
      hit(kick, start, .23 * pulse)
      if (!close) {
        note('bass', root - 5, start + 2.54, 1.2, .22)
        note('keys', bar ? third : root + 7, start + 3, .86, .14)
        hit(kick, start + 2, .16 * pulse)
        for (const offset of [1, 3]) hit(brush, start + offset, .073 * pulse)
        for (const offset of [.54, 1.54, 2.54, 3.54]) hit(tick, start + offset, .036 * pulse)
        if (energy > 0) {
          // Bright off-beat notes and a syncopated pickup under the melody.
          for (const [offset, pitch] of [[.5, third+12], [1.5, root+19], [2.5, root+12], [3.5, third+12]]) {
            note('keys', pitch, start + offset, .32, .16)
          }
          hit(kick, start + 3.5, .11)
          if (energy > 1) {
            for (const offset of [.25, 1.75, 2.25, 3.75]) hit(tick, start + offset, .043)
            note('keys', root + 24, start + 1, .48, .18)
            note('keys', root + 19, start + 2, .48, .15)
          }
        }
      }
    })
  })
  return encode(dry, frame(.75), cue)
}
