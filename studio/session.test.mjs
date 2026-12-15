import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {request as httpRequest} from 'node:http'
import {render} from '../agents/melody-tailor/compose.mjs'
import {peaksFromWav} from './waveform.js'
import {createStudioServer, resolveStudioPath} from './serve.mjs'
import {
  CLIP_LIMIT, activeClip, briefFor, createSession, dispatch, downloadName, followUpText,
  formatClock, guidance, heldCount, noteBars, phraseAt, playLabel, previewNote, sameMix,
  statusLine, validateSeconds, visibleCue,
} from './session.js'

function commit(state, action) {
  const step = dispatch(state, action)
  const effect = step.effects.find(item => item.type === 'render')
  if (!effect) return step
  return dispatch(step.state, {type: 'rendered', generation: effect.generation})
}

function boot() {
  return commit(createSession(), {type: 'bootstrap'}).state
}

test('one click plans the winter cue and arms playback', () => {
  const started = dispatch(createSession(), {type: 'toggle-play'})
  assert.equal(started.state.phase, 'rendering')
  assert.equal(started.state.pending.take.seconds, 20)
  assert.deepEqual(started.state.pending.take.ids, [4, 5, 6, 7])
  const ready = dispatch(started.state, {type: 'rendered', generation: started.state.generation})
  assert.equal(ready.state.phase, 'playing')
  assert.equal(ready.effects.some(effect => effect.type === 'play'), true)
  assert.equal(ready.state.clips[0].title, 'First snow → Paper → Corner → Embers')
  assert.equal(downloadName(ready.state.clips[0]), 'MelodyTailor-take-1-20s.wav')
  assert.match(ready.state.clips[0].message, /Take 1/)
  assert.equal(JSON.stringify(ready.state.headTake).includes('winter'), false)
})

test('pressing play while the first mix renders still starts playback', () => {
  const started = dispatch(createSession(), {type: 'bootstrap'})
  assert.equal(started.state.pending.autoplay, false)
  const armed = dispatch(started.state, {type: 'toggle-play'})
  assert.equal(armed.state.playWhenReady, true)
  assert.equal(armed.state.toast, null)
  const again = dispatch(armed.state, {type: 'toggle-play'})
  assert.equal(again.state, armed.state)
  const ready = dispatch(again.state, {type: 'rendered', generation: again.state.generation})
  assert.equal(ready.effects.some(effect => effect.type === 'play'), true)
  assert.equal(playLabel(ready.state), 'Pause')
})

test('brighten keeps the first ten seconds of PCM and files a second take', () => {
  const state = boot()
  const edit = dispatch(state, {type: 'follow-up', kind: 'brighten'})
  assert.equal(edit.state.phase, 'rendering')
  assert.deepEqual(edit.state.pending.take.ids.slice(0, 2), state.headTake.ids.slice(0, 2))
  assert.notDeepEqual(edit.state.pending.take.ids.slice(2), state.headTake.ids.slice(2))
  assert.equal(heldCount(state.headTake, edit.state.pending.take), 2)
  const first = render(state.headTake)
  const second = render(edit.state.pending.take)
  const cut = 44 + 10 * 128000
  assert.equal(Buffer.from(first.subarray(0, cut)).equals(Buffer.from(second.subarray(0, cut))), true)
  assert.equal(Buffer.from(first.subarray(cut)).equals(Buffer.from(second.subarray(cut))), false)
  const done = dispatch(edit.state, {type: 'rendered', generation: edit.state.generation})
  assert.equal(done.state.clips.length, 2)
  assert.equal(done.state.guidedTailored, true)
  assert.match(done.state.clips[1].message, /First 10s unchanged/)
  assert.match(previewNote(dispatch(done.state, {type: 'select-clip', id: done.state.clips[0].id}).state), /Previewing take 1/)
  const peaks = peaksFromWav(first, 32)
  assert.equal(peaks.length, 32)
  assert.equal(peaks.every(peak => peak >= 0 && peak <= 1), true)
  assert.equal(peaks.some(peak => peak > 0.05), true)
})

test('choosing the scene already on the desk replays it', () => {
  const state = boot()
  const again = dispatch(state, {type: 'choose-scene', scene: 'winter'})
  assert.equal(again.state.phase, 'playing')
  assert.equal(again.state.headTake, state.headTake)
  assert.equal(again.state.clips.length, 1)
  assert.equal(again.effects.some(effect => effect.type === 'play'), true)
  assert.equal(again.effects.some(effect => effect.type === 'render'), false)
  assert.equal(sameMix(state.headTake, {...state.headTake, ids: state.headTake.ids.slice()}), true)
})

test('latest scene click wins while a mix is in flight', () => {
  const state = boot()
  const ocean = dispatch(state, {type: 'choose-scene', scene: 'ocean'})
  assert.equal(ocean.state.scene, 'ocean')
  assert.equal(ocean.state.phase, 'rendering')
  const same = dispatch(ocean.state, {type: 'choose-scene', scene: 'ocean'})
  assert.equal(same.state.hold, null)
  assert.equal(same.state.generation, ocean.state.generation)
  assert.equal(same.state.playWhenReady, true)
  const night = dispatch(ocean.state, {type: 'choose-scene', scene: 'night'})
  assert.equal(night.state.hold.scene, 'night')
  assert.match(night.state.toast.text, /latest choice/)
  const home = dispatch(night.state, {type: 'choose-scene', scene: 'home'})
  assert.equal(home.state.hold.scene, 'home')
  assert.equal(home.state.toast.id, night.state.toast.id)
  const switched = dispatch(home.state, {type: 'rendered', generation: home.state.generation})
  assert.equal(switched.state.scene, 'home')
  assert.equal(switched.state.phase, 'rendering')
  assert.equal(switched.state.clips.length, 1)
  assert.equal(switched.state.headTake.scenes[0], 1)
  const done = dispatch(switched.state, {type: 'rendered', generation: switched.state.generation})
  assert.equal(done.state.headTake.scenes[0], 0)
  assert.equal(done.state.clips.length, 1)
  assert.equal(done.state.clips[0].version, 1)
  assert.equal(done.effects.some(effect => effect.type === 'play'), true)
})

test('invalid input keeps the current cue and explains the limit', () => {
  const state = boot()
  for (const value of ['9', '70', '15.5', '', '20s']) {
    const next = dispatch(state, {type: 'commit-seconds', value})
    assert.equal(next.state.headTake, state.headTake, value)
    assert.match(next.state.formError, /10 to 60/, value)
    assert.equal(next.state.errorField, 'seconds')
    assert.equal(next.effects.length, 0)
  }
  const typed = dispatch(state, {type: 'edit-draft', text: 'https://example.com/track'})
  const rejected = dispatch(typed.state, {type: 'submit-draft'})
  assert.equal(rejected.state.headTake, state.headTake)
  assert.match(rejected.state.formError, /original instrumental/)
  const empty = dispatch(state, {type: 'submit-draft'})
  assert.match(empty.state.formError, /20s warm winter video/)
  const long = dispatch(dispatch(state, {type: 'edit-draft', text: 'a'.repeat(601)}).state, {type: 'submit-draft'})
  assert.match(long.state.formError, /600/)
  assert.equal(long.state.headTake, state.headTake)
  const cleared = dispatch(long.state, {type: 'edit-draft', text: '20s night music'})
  assert.equal(cleared.state.formError, '')
})

test('a Chinese brief arranges a new cue without dropping the explanation', () => {
  const state = boot()
  const drafted = dispatch(state, {type: 'edit-draft', text: '圣诞旅行视频，三十秒，开头温暖，中间轻快，结尾淡出'})
  const step = dispatch(drafted.state, {type: 'submit-draft'})
  assert.equal(step.state.phase, 'rendering')
  assert.equal(step.state.pending.take.seconds, 30)
  assert.match(step.state.pending.message, /秒/)
  const done = dispatch(step.state, {type: 'rendered', generation: step.state.generation})
  assert.equal(done.state.clips.at(-1).version, 1)
  assert.equal(visibleCue(done.state).phrases.length, done.state.headTake.ids.length)
})

test('ten-second cues tailor the second phrase and a failed mix restores the previous take', () => {
  let state = commit(boot(), {type: 'commit-seconds', value: 10}).state
  assert.equal(state.headTake.ids.length, 2)
  assert.match(followUpText('brighten', state.headTake), /first phrase/)
  const edit = dispatch(state, {type: 'follow-up', kind: 'brighten'})
  assert.equal(edit.state.pending.take.ids[0], state.headTake.ids[0])
  assert.equal(sameMix(edit.state.pending.take, state.headTake), false)
  state = dispatch(edit.state, {type: 'rendered', generation: edit.state.generation}).state
  const ocean = dispatch(state, {type: 'choose-scene', scene: 'ocean'})
  const failed = dispatch(ocean.state, {type: 'render-failed', generation: ocean.state.generation})
  assert.equal(failed.state.headTake, state.headTake)
  assert.equal(failed.state.phase, 'ready')
  assert.equal(failed.state.toast.tone, 'error')
  assert.match(failed.state.toast.text, /previous take/)
})

test('only four takes stay, and a fresh scene clears the list', () => {
  let state = boot()
  for (const kind of ['brighten', 'ending', 'soften', 'brighten', 'ending']) {
    const step = dispatch(state, {type: 'follow-up', kind})
    assert.equal(step.state.phase, 'rendering', kind)
    state = dispatch(step.state, {type: 'rendered', generation: step.state.generation}).state
  }
  assert.equal(state.clips.length, CLIP_LIMIT)
  assert.deepEqual(state.clips.map(clip => clip.version), [3, 4, 5, 6])
  const fresh = commit(state, {type: 'choose-scene', scene: 'ocean'})
  assert.equal(fresh.state.clips.length, 1)
  assert.match(fresh.state.toast.text, /fresh ocean cue/)
  assert.equal(activeClip(fresh.state).version, 1)
})

test('playback blocks, failures, scrubbing, and download guards stay explicit', () => {
  let state = boot()
  assert.equal(dispatch(createSession(), {type: 'download'}).state.toast.text.includes('Mix a cue'), true)
  assert.match(dispatch(createSession(), {type: 'follow-up', kind: 'brighten'}).state.toast.text, /Play a cue/)
  assert.equal(dispatch(createSession(), {type: 'choose-scene', scene: 'jazz'}).state.toast.text.includes('Winter'), true)
  const playing = dispatch(state, {type: 'toggle-play'})
  assert.equal(playing.effects[0].type, 'play')
  const blocked = dispatch(playing.state, {type: 'audio-blocked'})
  assert.equal(playLabel(blocked.state), 'Tap to play')
  assert.match(statusLine(blocked.state), /held the sound/)
  const failed = dispatch(playing.state, {type: 'audio-failed'})
  assert.equal(failed.state.playback, 'unavailable')
  const rescued = dispatch(failed.state, {type: 'toggle-play'})
  assert.equal(rescued.effects[0].type, 'download')
  assert.equal(rescued.state.guidedSaved, true)
  const sought = dispatch(state, {type: 'seek', ratio: 0.5})
  assert.equal(sought.state.phase, 'paused')
  assert.equal(sought.state.playhead, 10)
  assert.equal(sought.effects.length, 0)
  const jumped = dispatch({...sought.state, phase: 'playing'}, {type: 'seek', ratio: 0.25})
  assert.equal(jumped.effects[0].offset, 5)
  const ended = dispatch(playing.state, {type: 'audio-ended'})
  assert.equal(ended.state.phase, 'paused')
  assert.equal(ended.state.playhead, 20)
  const heard = dispatch(state, {type: 'audio-started', mode: 'web'}).state
  assert.equal(guidance(heard)[1].current, true)
  const saved = dispatch(heard, {type: 'download'})
  assert.equal(guidance(saved.state)[2].done, true)
  const dismissed = dispatch(blocked.state, {type: 'dismiss-toast', id: blocked.state.toast.id})
  assert.equal(dismissed.state.toast, null)
})

test('clock, phrase position, and note bars are stable', () => {
  assert.equal(formatClock(0), '0:00')
  assert.equal(formatClock(9.2), '0:09')
  assert.equal(formatClock(60), '1:00')
  assert.equal(validateSeconds(20).ok, true)
  assert.equal(validateSeconds('60').seconds, 60)
  assert.equal(validateSeconds(9).ok, false)
  const take = boot().headTake
  assert.equal(phraseAt(0, take), 0)
  assert.equal(phraseAt(5, take), 1)
  assert.equal(phraseAt(19.9, take), 3)
  assert.equal(phraseAt(20, take), 3)
  const bars = noteBars(visibleCue(boot()).phrases[0].notes)
  const width = bars.reduce((sum, bar) => sum + bar.width, 0)
  assert.ok(Math.abs(width - 1) < 1e-9)
  assert.equal(bars.every(bar => bar.height > 0 && bar.height <= 1), true)
  assert.equal(briefFor('ocean', 30), '30s gentle ocean tide')
  assert.equal(followUpText('ending', take), 'Keep the opening and change the ending')
  assert.deepEqual(peaksFromWav(new Uint8Array(8), 4), [])
  assert.match(statusLine(createSession()), /Press play/)
})

test('stale renders and a second bootstrap do not replace the cue', () => {
  const started = dispatch(createSession(), {type: 'bootstrap'})
  const ignored = dispatch(started.state, {type: 'rendered', generation: 0})
  assert.equal(ignored.state, started.state)
  const again = dispatch(started.state, {type: 'bootstrap'})
  assert.equal(again.effects.length, 0)
  const ready = dispatch(started.state, {type: 'rendered', generation: started.state.generation})
  const late = dispatch(ready.state, {type: 'render-failed', generation: started.state.generation})
  assert.equal(late.state.headTake, ready.state.headTake)
})

test('studio files stay free of secrets and remote calls', () => {
  for (const name of ['session.js', 'main.js', 'player.js', 'index.html', 'styles.css']) {
    const text = readFileSync(new URL('./' + name, import.meta.url), 'utf8')
      .replaceAll('http://www.w3.org/2000/svg', '')
    assert.equal(text.includes('API_KEY'), false, name)
    assert.equal(text.includes('AGENTVERSE'), false, name)
    assert.equal(/sk-[A-Za-z0-9]{8,}|BEGIN [A-Z ]*PRIVATE KEY/.test(text), false, name)
    assert.equal(/https?:\/\//.test(text), false, name)
  }
})

function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({hostname: '127.0.0.1', port, path}, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({
        status: res.statusCode,
        location: res.headers.location,
        type: res.headers['content-type'],
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('the preview server refuses everything outside the studio', async () => {
  assert.deepEqual(resolveStudioPath('/'), {redirect: '/studio/index.html'})
  assert.deepEqual(resolveStudioPath('/studio/main.js'), {file: 'studio/main.js'})
  assert.equal(resolveStudioPath('/studio/../.env'), null)
  assert.equal(resolveStudioPath('/%2e%2e/agents/melody-tailor/agent.py'), null)
  assert.equal(resolveStudioPath('/agents/melody-tailor/agent.py'), null)
  assert.equal(resolveStudioPath('/agents/melody-tailor/%2e%2e/%2e%2e/package.json'), null)
  const server = createStudioServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = server.address().port
    const home = await get(port, '/')
    assert.equal(home.status, 302)
    assert.equal(home.location, '/studio/index.html')
    const page = await get(port, '/studio/index.html')
    assert.equal(page.status, 200)
    assert.match(page.type, /text\/html/)
    assert.match(page.body, /Play the winter cue/)
    assert.match(page.body, /name="viewport"/)
    const script = await get(port, '/studio/main.js')
    assert.equal(script.status, 200)
    const hidden = await get(port, '/agents/melody-tailor/agent.py')
    assert.equal(hidden.status, 404)
    const engine = await get(port, '/agents/melody-tailor/compose.mjs')
    assert.equal(engine.status, 200)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
