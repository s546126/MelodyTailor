// Original two-bar phrases. Each text has a primary and a related scene.
// Pitches are MIDI notes in C major. Durations are in quarter-note beats.
export const themes = [
  ['暮色归途', 'Home at Dusk'],
  ['雪夜来信', 'Letters in Snow'],
  ['沿途有风', 'Open Roads'],
  ['潮汐之间', 'Between Tides'],
  ['午夜星河', 'Midnight Stars']
];

const keywords = [
  /归|故乡|回家|暮|家人|晚霞|黄昏|思念|home|family|dusk|sunset|miss you/i,
  /冬|雪|圣诞|新年|假日|信|snow|winter|christmas|xmas|holiday|letter/i,
  /风|公路|出发|旅|沿途|旅行|远方|自由|road|trip|travel|journey|wind/i,
  /海|潮|浪|沙滩|水|ocean|sea\b|coast|beach|tide|wave/i,
  /梦|星|许愿|月|夜|dream|star|wish|moon|night|sleep/i
];

// Keywords are local hints, never serialized into the song link.
export function suggestThemes(input) {
  const text = input.trim();
  return themes.flatMap(([zh,en],i) => text &&
    (keywords[i].test(text) || zh.includes(text) || en.toLowerCase().includes(text.toLowerCase())) ? [i] : []);
}

const rows = [
  [2, '车窗', 'Window', '一列晚车穿过山岗', 'A train slips past the hills', [48,55], [64,67,69,67,64,62,64,67], [1,.5,.5,2,1,.5,.5,2]],
  [4, '黄昏', 'Twilight', '晚霞在屋檐上停留', 'Sunset rests on the roof', [57,53], [69,72,76,74,72,69,67,69], [.5,.5,1,2,1,1,.5,1.5]],
  [1, '灯火', 'Porch light', '那盏灯还为我亮着', 'You left the light on for me', [53,55], [69,67,65,69,67,62,64,67], [1,1,1,1,1,.5,.5,2]],
  [3, '归来', 'Return', '推开门就是故乡', 'Home is a door left open', [55,48], [67,71,69,67,64,62,60], [1,.5,.5,2,1,1,2]],

  [4, '初雪', 'First snow', '第一场雪落在掌心', 'First snow in my hand', [53,48], [65,69,72,69,67,64,67], [1,1,.5,1.5,1,1,2]],
  [0, '信纸', 'Paper', '你的字迹绕过冬天', 'Your ink curls around winter', [52,57], [67,71,72,71,69,72,69,64], [.5,.5,1,2,1,1,1,1]],
  [2, '街角', 'Corner', '街角有人轻摇银铃', 'Bells drift around the corner', [50,55], [65,69,74,74,72,71,69,67], [1,.5,.5,2,.5,.5,1,2]],
  [0, '壁炉', 'Embers', '炉火读完这封信', 'Firelight reads the last line', [53,48], [69,65,67,69,67,64,60], [.5,.5,1,2,1,.5,2.5]],

  [3, '清晨', 'Daybreak', '天亮前我就要出发', 'I leave before the dawn', [48,53], [60,64,67,72,69,67,65,69], [.5,.5,1,2,1,1,.5,1.5]],
  [4, '远山', 'Ridges', '远山退到云的背后', 'Hills slip behind the clouds', [57,52], [69,72,76,72,71,67,64], [1,.5,.5,2,1,1,2]],
  [3, '公路', 'Highway', '白线一路跑向海边', 'White lines race to the sea', [53,55], [65,67,69,72,74,71,67], [1,.5,1,1.5,1,1,2]],
  [0, '口哨', 'Whistle', '风替我吹一声口哨', 'The wind whistles for me', [55,48], [67,71,74,71,72,67,72], [1,1,.5,1.5,1,1,2]],

  [4, '蓝湾', 'Blue bay', '海湾藏着半轮月亮', 'Half a moon hides in the bay', [57,50], [64,69,72,71,69,65,62], [1,1,.5,1.5,1,.5,2.5]],
  [2, '浪花', 'Foam', '浪花追着赤脚的人', 'Foam follows our bare feet', [50,55], [62,65,69,74,71,69,67,71], [1,.5,.5,2,1,1,1,1]],
  [0, '回声', 'Echo', '贝壳里有你的回声', 'Your echo fills a shell', [48,53], [72,76,74,72,69,65,69], [1,1,1,1,1,1,2]],
  [1, '潮落', 'Low tide', '退潮留下两行诗', 'The tide leaves us two lines', [55,48], [71,69,67,62,64,67,60], [1,.5,.5,2,.5,1,2.5]],

  [3, '星空', 'Starfield', '星星落进深蓝夜里', 'Stars sink into midnight blue', [48,52], [67,72,76,74,71,67,64,67], [1,.5,.5,2,1,.5,.5,2]],
  [2, '彗星', 'Comet', '流光在窗外转弯', 'A comet turns at my window', [57,53], [69,72,74,76,77,76,72], [.5,1,.5,2,1,1,2]],
  [1, '许愿', 'Wishes', '闭上眼睛许个愿', 'Close your eyes and wish', [53,55], [72,69,65,69,67,71,74], [1,.5,1,1.5,1,.5,2.5]],
  [0, '月光', 'Moonbeam', '让月光陪你入梦', 'Moonlight walks you to sleep', [55,48], [74,71,69,67,64,67,72], [1,1,.5,1.5,1,1,2]]
];

export const library = rows.map(([related, zh, en, cnLine, enLine, chords, pitches, beats], id) => ({
  id, theme: Math.floor(id / 4), related, name: [zh,en], lyrics: [cnLine,enLine], chords,
  notes: pitches.map((pitch,i) => [pitch, beats[i]])
}));

export const initial = {theme: 0, ids: [0,1,2,3], locks: [false,false,false,false], bpm: 96, key: 0};
export const keys = ['G','A♭','A','B♭','B','C','D♭','D','E♭','E','F','F♯'];

export function seam(a,b) {
  const jump = Math.abs(a.notes.at(-1)[0] - b.notes[0][0]);
  const words = a.theme === b.theme ? 30 :
    (a.related === b.theme || b.related === a.theme) ? 24 : 12;
  const roots = Math.abs(a.chords[1] - b.chords[0]);
  const harmony = [0,2,5,7].includes(roots) ? 20 : 14;
  return {jump, words, harmony, score: Math.max(0,50 - 5*Math.max(0,jump-2)) + words + harmony};
}

export function transitions(ids) {
  return ids.slice(1).map((id,i) => seam(library[ids[i]],library[id]));
}

export function rating(ids) {
  return Math.round(transitions(ids).reduce((sum,x) => sum + x.score, 0) / 3);
}

// Search paths of four unique, thematically linked phrases. Give later locked
// phrases a reserved place, and allow a little variation between close matches.
export function remix(state, random = Math.random) {
  const fixed = new Set(state.ids.filter((_, i) => state.locks[i]));
  if (fixed.size === 4) return state.ids;
  const pool = library.filter(p => !fixed.has(p.id) && (p.theme === state.theme || p.related === state.theme));
  let paths = [{ids: [], score: 0}];
  for (let i = 0; i < 4; i++) {
    const options = state.locks[i] ? [library[state.ids[i]]] : pool;
    const next = [];
    for (const path of paths) {
      for (const p of options) {
        if (path.ids.includes(p.id) || (!state.locks[i] && state.ids[i] === p.id)) continue;
        const fit = (i ? seam(library[path.ids[i-1]],p).score : 0)
          + (p.theme === state.theme ? 16 : 0) + (p.id % 4 === i ? 9 : 0)
          + (i === 3 && p.chords[1] === 48 ? 20 : 0) + random()*35;
        next.push({ids: [...path.ids,p.id], score: path.score + fit});
      }
    }
    paths = next;
  }
  return paths.reduce((a,b) => a.score > b.score ? a : b).ids;
}

export function encode({theme,bpm,key,locks,ids}) {
  return '#v1.' + [theme,bpm,key,locks.map(Number).join(''),...ids].join('.');
}

// The original take numbers refer to a different library. Let the classic
// player load and validate them, without translating them into studio IDs.
export function classicMixUrl(url) {
  if (!/^#mix=(winter|daybreak|ocean)\.[0-7]{4}$/.test(url.hash)) return null;
  return new URL('./classic/' + url.search + url.hash, url.href).href;
}

export function decode(fragment) {
  if (!/^#v1\.[0-4]\.\d{2,3}\.-?\d\.[01]{4}(?:\.\d{1,2}){4}$/.test(fragment)) return null;
  const [,theme,bpm,key,flags,...ids] = fragment.split('.');
  const result = {theme:+theme,bpm:+bpm,key:+key,locks:[...flags].map(s=>s==='1'),ids:ids.map(Number)};
  if (result.bpm < 72 || result.bpm > 132 || result.key < -5 || result.key > 6
    || new Set(result.ids).size !== 4 || result.ids.some(id => !library[id])) return null;
  return result;
}
