// The hosted agent and the offline listening bench use the same composer.
import {library, seam, suggestThemes} from '../../minis/lab/melody-tailor/music.js'
import {renderWav} from '../../minis/lab/melody-tailor/sound.js'

const bright = /欢快|明快|活泼|轻快|动感|兴奋|节奏感|热闹|upbeat|brighter|bright|livelier|lively|bouncy|energetic|punchier|happier|cheerful/i
const soft = /温暖|温柔|温馨|舒缓|安静|轻柔|平静|柔和|warm|soft|cozy|gentle|calm|quiet|mellow|peaceful/i
const back = /后半|下半|second half|latter half|last half|back half/i
const firstTwo = /前两[句段]|前[2二][句段]|first (?:two|2) (?:phrases?|sections?)/i
const middle = /中间|中段|middle|midway/i
const ending = /结尾|最后一段|尾声|ending|outro|final phrase|last phrase/i
const keep = /保留|保持|不变|锁住|留着|别改|不改|keep|preserve|same intro|lock (?:the )?first/i
const revise = /再来|换一|改成|改得|重编|再做|remix|revise|another (?:take|version)|make it |change (?:the )?/i
const fade = /淡出|渐弱|渐隐|fade/i
const cueWord = /配乐|短片|视频|曲子|旋律|音乐|伴奏|片头|soundtrack|film|video|score|music|instrumental|melody|cue\b|intro\b|jingle/i

function duration(text) {
  const normalized = text.replace(/半分钟/g, '30秒').replace(/一分(?:钟)?(?!\d)/g, '60秒')
    .replace(/([一二三四五六])?十([一二三四五六七八九])?(?=\s*秒)/g, (_, tens, ones) =>
      String('零一二三四五六'.indexOf(tens || '一') * 10 + '零一二三四五六七八九'.indexOf(ones || '零')))
  const matches = [...normalized.matchAll(/(-?\d+(?:\.\d+)?)\s*[- ]?\s*(秒|s(?:ec(?:ond)?s?)?\b|分钟|min(?:ute)?s?\b)/ig)]
  if (!matches.length) return /\b(?:a|one)[ -]minute\b/i.test(text) ? 60 : null
  if (matches.length !== 1) return NaN
  const [, n, unit] = matches[0]
  return Number(n) * (/^(分钟|m)/i.test(unit) ? 60 : 1)
}

// Interpret a small, explicit brief. Unrecognized jobs ask for detail rather
// than uploading a stock clip. The raw brief never becomes part of the plan.
export function plan(input, previous = null) {
  const text = input.trim().normalize('NFKC')
  const zh = /[\u3400-\u9fff]/.test(text)
  const ask = (cn, en) => ({message: zh ? cn : en})
  if (text.length > 600 || /https?:\/\/|spotify|apple music|youtube|翻唱|原唱|导入|人声|vocals?\b|cover song/i.test(text))
    return ask('我只用原创乐句做器乐配乐。请用一句话说时长和氛围。', 'I work with original instrumental phrases. Send a short duration and mood, without a song or link.')
  const seconds = duration(text)
  if (seconds !== null && (!Number.isInteger(seconds) || seconds < 10 || seconds > 60))
    return ask('请给一个总时长，10 到 60 秒之间的整数。', 'Give one total length in whole seconds, from 10 to 60.')
  const themes = suggestThemes(text.replace(/\b(?:window|windows|wind[ -]down|letterbox)\b/gi, ''))
  const edit = back.test(text) || keep.test(text) || firstTwo.test(text) || revise.test(text) ||
    (!!previous && seconds === null && !/新曲|重新开始|new (song|track|cue)/i.test(text))
  const needsTake = keep.test(text) || (back.test(text) && seconds === null) ||
    (!cueWord.test(text) && seconds === null && revise.test(text))
  if ((needsTake || firstTwo.test(text)) && !previous)
    return ask('这段对话中还没有配乐。先试试「30 秒圣诞旅行配乐，温暖开场」。', 'Start a cue in this conversation first. Try “30s Christmas road trip, warm intro”.')
  if (!text || (!cueWord.test(text) && !themes.length && !soft.test(text) && !bright.test(text)
      && !fade.test(text) && !revise.test(text) && !back.test(text) && !firstTwo.test(text) && seconds === null))
    return ask('想给什么画面配乐？试试「30 秒圣诞旅行，开头温暖，中间轻快，最后淡出」。', 'What scene should I score? Try “30s Christmas road trip, warm intro, upbeat middle, fade out”.')
  const base = edit ? previous : null
  const length = seconds ?? base?.seconds ?? 20
  if (base && length !== base.seconds && (keep.test(text) || firstTwo.test(text) || back.test(text)))
    return ask('要保留原录音，请沿用原时长。也可以指定新时长重新编曲。', 'A locked passage needs the original length. Keep that length or request a fresh arrangement.')
  const same = base && length === base.seconds
  // Use an even number of whole two-bar phrases so a half edit falls on a downbeat.
  const count = 2 * Math.round(length / 10)
  if (same && firstTwo.test(text) && count <= 2)
    return ask('这首只有两句。可以保留第一句，改第二句。', 'This cue only has two phrases. Try keeping just the first phrase.')
  const locked = !same ? 0 : back.test(text) || /前半|first half/i.test(text) ? count / 2 : firstTwo.test(text) ? 2
    : ending.test(text) && !middle.test(text) && !fade.test(text) ? count - 1
    : keep.test(text) ? 1 : 0
  const scenes = themes.length ? themes : base?.scenes ?? [0]
  const energy = same ? [...base.energy] : Array(count).fill(0)
  const arc = middle.test(text) || (soft.test(text) && bright.test(text))
  for (let i = locked; i < count; i++) {
    if (bright.test(text) || soft.test(text)) {
      const lift = same && energy[i] > 0 ? 2 : 1
      energy[i] = arc && !locked && i < Math.max(1, Math.floor(count/3))
        ? (soft.test(text) ? -1 : 0) : bright.test(text) ? lift : -1
    }
  }
  const fadeSeconds = /不淡出|no fade/i.test(text) ? .4 : fade.test(text) ? 2 : base?.fadeSeconds ?? .4
  const ids = choosePhrases(count, scenes, energy, locked, same ? base.ids : [])
  const take = {seconds: length, scenes, energy, fadeSeconds, ids, version: (base?.version ?? 0) + 1}
  const names = ids.map(id => library[id].name[zh ? 0 : 1]).join(' → ')
  const held = locked * length / count
  const follow = version => version === 1
    ? (zh ? '可回复「保留开头，把后半段改得更欢快」。' : 'Try “Keep the opening and make the second half brighter.”')
    : (zh ? '可继续修改，或保存这一版的 WAV。' : 'Ask for another edit or save this WAV.')
  const prefix = !held ? '' : zh ? '前 ' + held + ' 秒保持原样。' : 'First ' + held + 's unchanged. '
  const message = zh
    ? '第 ' + take.version + ' 版 · ' + length + ' 秒。' + prefix + names + '。\n' + follow(take.version)
    : 'Take ' + take.version + ' · ' + length + 's. ' + prefix + names + '.\n' + follow(take.version)
  return {take, message}
}

function choosePhrases(count, scenes, energy, locked, original) {
  // Keep the best few paths through the score. Reward matching scene,
  // smooth transitions, higher pitches for bright sections and a tonic cadence.
  let paths = [{ids: original.slice(0,locked), score: 0}]
  for (let i = locked; i < count; i++) {
    const next = []
    const scene = scenes[Math.floor(i * scenes.length / count)]
    for (const {ids,score} of paths) {
      for (const p of library) {
        if (p.id === original[i] || ids.slice(-3).includes(p.id)) continue
        if (i === count - 1 && p.chords[1] !== 48) continue
        const color = p.notes.reduce((sum,[pitch,beats]) => sum + (pitch-68)*beats,0) / 8
        const fit = (i ? seam(library[ids.at(-1)],p).score : 0)
          + (p.theme === scene ? 34 : p.related === scene ? 21 : 0)
          + (p.id % 4 === 0 && i === 0 ? 9 : 0)
          + color * energy[i] * 3 - (ids.includes(p.id) ? 32 : 0)
        next.push({ids:[...ids,p.id], score:score+fit})
      }
    }
    paths = next.sort((a,b) => b.score-a.score).slice(0,24)
  }
  return paths[0].ids
}

export function render(take) {
  const bpm = 480 * take.ids.length / take.seconds
  return renderWav(take.ids.map(id => library[id]), bpm, 0, take)
}
