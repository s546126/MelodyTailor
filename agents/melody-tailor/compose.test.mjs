import test from 'node:test'
import assert from 'node:assert/strict'
import {plan, render} from './compose.mjs'
import {library} from '../../minis/lab/melody-tailor/music.js'

test('English and Chinese briefs select both themes and a timed build', () => {
  const a = plan('30-second Christmas road trip video. Warm opening, lively middle, fade out.')
  const b = plan('圣诞旅行视频，三十秒，开头温暖，中间轻快，结尾淡出')
  assert.deepEqual(a.take,b.take)
  assert.deepEqual(a.take.scenes,[1,2])
  assert.deepEqual(a.take.energy,[-1,-1,1,1,1,1])
  assert.equal(a.take.fadeSeconds,2)
  assert.ok(!JSON.stringify(a.take).includes('Christmas'))
})

test('revising the back half preserves the first half down to the PCM bytes', () => {
  const a = plan('30s warm Christmas road trip, fade out')
  const b = plan('保留开头，把后半段改得更欢快',a.take)
  assert.deepEqual(a.take.ids.slice(0,3),b.take.ids.slice(0,3))
  assert.deepEqual(b.take.energy,[-1,-1,-1,1,1,1])
  assert.equal(b.take.fadeSeconds,2)
  const first = Buffer.from(render(a.take)), second = Buffer.from(render(b.take))
  const cut = 44 + 15 * 128000
  assert.ok(first.subarray(0,cut).equals(second.subarray(0,cut)))
  assert.ok(!first.subarray(cut).equals(second.subarray(cut)))
})

test('every supported length has an even structure and cadence, including repeated edits', () => {
  for (let n=10; n<=60; n++) {
    const a = plan(n + 's winter soundtrack').take
    const b = plan('keep the intro and make the second half brighter',a).take
    const c = plan('keep the opening and change the ending',b).take
    for (const x of [a,b,c]) {
      assert.equal(x.seconds,n)
      assert.equal(x.ids.length % 2,0)
      assert.equal(library[x.ids.at(-1)].chords[1],48)
      x.ids.forEach((id,i) => assert.ok(!x.ids.slice(Math.max(0,i-3),i).includes(id)))
    }
    assert.deepEqual(c.ids.slice(0,-1),b.ids.slice(0,-1))
    assert.notEqual(c.ids.at(-1),b.ids.at(-1))
  }
})

test('stereo recording has exact frame count, audible headroom and fade', () => {
  for(const seconds of [10,15,23,30,45,60]) {
    const take=plan(seconds+'s upbeat beach music, fade out').take
    const wav=Buffer.from(render(take))
    assert.equal(wav.toString('ascii', 8,12), 'WAVE')
    assert.equal(wav.readUInt32LE(24),32000)
    assert.equal(wav.readUInt16LE(22),2)
    assert.equal(wav.length,44+seconds*128000)
    const data = new Int16Array(wav.buffer,wav.byteOffset+44,(wav.length-44)/2)
    const rms = x => Math.sqrt(x.reduce((a,v)=>a+v*v,0)/x.length)
    assert.ok(rms(data)>1500)
    assert.ok(rms(data.slice(-6400))<250)
    assert.ok(data.every(x=>Math.abs(x)<32000))
  }
})

test('clarify bad lengths, missing context and unsupported song imports', () => {
  for(const msg of ['','What is the weather?', '9s music','70秒', '2 minutes of piano',
    '30.5s track','https://example.com/track','Spotify remix','保留前半段','a'.repeat(601)]) {
    assert.equal(plan(msg).take,undefined,msg)
  }
  assert.equal(plan('keep intro, 40s',plan('20s winter').take).take,undefined)
})

test('20-second ACP cue keeps two phrases, studio still includes its original release tail', async () => {
  const {renderWav} = await import('../../minis/lab/melody-tailor/sound.js')
  const a = plan('20s warm winter video').take
  const b = plan('保留前两句，后两句更欢快',a).take
  const c = plan('Keep the first two phrases and make the rest brighter',a).take
  assert.deepEqual(b,c)
  assert.deepEqual(a.ids.slice(0,2),b.ids.slice(0,2))
  assert.deepEqual(a.energy.slice(0,2),b.energy.slice(0,2))
  assert.equal(b.seconds,a.seconds)
  assert.equal(b.ids.length,4)
  assert.notDeepEqual(a.ids.slice(2),b.ids.slice(2))
  assert.equal(render(a).length,2560044)
  const studio = renderWav(a.ids.map(id=>library[id]),96,0)
  assert.equal(studio.length,2611244)
  assert.equal(plan('保留前两句，后两句更欢快',plan('10s gentle winter').take).take,undefined)
})

test('an edit cannot shorten a locked cue or change the middle before a half edit', () => {
  const a = plan('30s winter video').take
  const b = plan('Keep the first two phrases, brighten the second half',a).take
  assert.deepEqual(a.ids.slice(0,3),b.ids.slice(0,3))
  assert.equal(plan('first two phrases unchanged, 20s',a).take,undefined)
})
