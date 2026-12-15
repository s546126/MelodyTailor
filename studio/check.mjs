// Smoke check used by `npm run build`. Confirms the studio plans, renders, and serves.
import {readFileSync} from 'node:fs'
import {render} from '../agents/melody-tailor/compose.mjs'
import {createSession, dispatch} from './session.js'
import {resolveStudioPath} from './serve.mjs'

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

const started = dispatch(createSession(), {type: 'bootstrap'})
const effect = started.effects.find(item => item.type === 'render')
if (!effect || effect.take.seconds !== 20) fail('default cue did not plan')
const wav = render(effect.take)
if (wav.length !== 2560044) fail('unexpected default wav length ' + wav.length)
const ready = dispatch(started.state, {type: 'rendered', generation: effect.generation})
const edit = dispatch(ready.state, {type: 'follow-up', kind: 'brighten'})
const revision = edit.effects.find(item => item.type === 'render')
if (!revision) fail('brighten did not arrange a revision')
const next = render(revision.take)
const cut = 44 + 10 * 128000
const same = Buffer.from(wav.subarray(0, cut)).equals(Buffer.from(next.subarray(0, cut)))
const changed = !Buffer.from(wav.subarray(cut)).equals(Buffer.from(next.subarray(cut)))
if (!same || !changed) fail('second-half edit did not keep the opening PCM')
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
for (const id of ['play', 'download', 'wave', 'phrases', 'status', 'form-error', 'draft', 'scrub', 'toasts']) {
  if (!html.includes(`id="${id}"`)) fail('missing #' + id)
}
if (!html.includes('name="viewport"')) fail('missing viewport')
if (!resolveStudioPath('/studio/index.html')?.file) fail('index is not servable')
if (resolveStudioPath('/../.git/config')) fail('path traversal was allowed')
if (!process.exitCode) console.log('MelodyTailor studio build ok')
