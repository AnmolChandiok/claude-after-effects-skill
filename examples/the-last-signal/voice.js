// Builds the voiceover with macOS `say`, measures where the key words land,
// and writes timings.json (read by render.js) plus out/audio/vo.wav.
//
//   node voice.js [--voice Daniel] [--rate 158]

const fs = require('fs');
const { execFileSync } = require('child_process');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1]; };
const VOICE = opt('voice', 'Daniel');
const RATE = opt('rate', '158');
const SR = 48000;
const DIR = 'out/audio';
fs.mkdirSync(DIR, { recursive: true });

// Each line: where it starts, what is said, and the cue words we need to know the time of.
// A cue is the text *before* the word that triggers it.
const LINES = [
  { t: 0.5, say: 'In the winter of nineteen fifty-two, the light on Kestrel Point went dark.',
    cues: { circle: 'In the winter of nineteen fifty-two, the light on', dark: 'In the winter of nineteen fifty-two, the light on Kestrel Point went' } },
  { t: 5.7, say: 'Its keeper, Elias Marr, had kept it burning for thirty years.',
    cues: { caption: 'Its keeper,' } },
  { t: 10.9, say: 'On the night of the storm, he wrote one final entry.', cues: {} },
  { t: 16.3, say: 'Ship off the reef.', words: ['', 'Ship', 'Ship off', 'Ship off the'] },
  { t: 18.0, say: 'Light failing.', words: ['', 'Light'] },
  { t: 19.4, say: 'Going out.', words: ['', 'Going'] },
  { t: 21.9, say: 'Three days later, the Harbour Gazette printed one headline.', cues: {} },
  { t: 27.45, say: 'All hands saved.', cues: { stamp: '' } },
  { t: 31.9, say: 'Nobody ever found Elias.', cues: {} },
  { t: 35.7, say: 'But the light on Kestrel Point has never gone dark again.',
    cues: { relight: 'But the light on Kestrel Point has' } },
];

function synth(text, file) {
  execFileSync('say', ['-v', VOICE, '-r', RATE, '-o', file, '--file-format=WAVE', `--data-format=LEI16@${SR}`, text]);
  return readWav(file);
}
function readWav(file) {
  const b = fs.readFileSync(file);
  let p = 12, data = null, ch = 1, sr = SR;
  while (p < b.length) {
    const id = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); sr = b.readUInt32LE(p + 12); }
    if (id === 'data') { data = b.subarray(p + 8, p + 8 + len); break; }
    p += 8 + len + (len & 1);
  }
  if (sr !== SR) throw new Error('unexpected sample rate ' + sr);
  const n = data.length / 2 / ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2 * ch) / 32768;
  return out;
}
// first/last sample above the noise floor
function bounds(s, thr = 0.012) {
  let a = 0, b = s.length - 1;
  while (a < s.length && Math.abs(s[a]) < thr) a++;
  while (b > a && Math.abs(s[b]) < thr) b--;
  return [a, b];
}
// time the word after `prefix` starts, measured from the line's own speech start
function offsetOf(prefix, tag) {
  if (!prefix) return 0;
  const s = synth(prefix, `${DIR}/_prefix_${tag}.wav`), [a, b] = bounds(s);
  return (b - a) / SR + 0.05;
}

const timings = { voice: VOICE, rate: +RATE, lines: [], cues: {}, entry: [] };
const pieces = [];
LINES.forEach((L, i) => {
  const s = synth(L.say, `${DIR}/line${i}.wav`), [a, b] = bounds(s);
  const clip = s.subarray(Math.max(0, a - 480), Math.min(s.length, b + 2400)); // 10ms head, 50ms tail
  const dur = clip.length / SR;
  pieces.push({ t: L.t, clip });
  timings.lines.push({ t: L.t, end: +(L.t + dur).toFixed(3), text: L.say });
  for (const [k, pre] of Object.entries(L.cues || {})) timings.cues[k] = +(L.t + offsetOf(pre, `${i}_${k}`)).toFixed(3);
  if (L.words) {
    const ws = L.words.map((pre, j) => L.t + offsetOf(pre, `${i}_w${j}`));
    for (let j = 1; j < ws.length; j++) ws[j] = Math.max(ws[j], ws[j - 1] + 0.18); // prefix timing squashes the last word
    timings.entry.push(ws.map(v => +v.toFixed(3)));
  }
  console.log(`line ${i}: ${L.t.toFixed(2)} → ${(L.t + dur).toFixed(2)}  ${L.say}`);
});
// overlap check
for (let i = 1; i < pieces.length; i++) {
  const prevEnd = timings.lines[i - 1].end;
  if (prevEnd > pieces[i].t - 0.15) console.warn(`  ! line ${i - 1} runs into line ${i} (${prevEnd} vs ${pieces[i].t})`);
}
fs.writeFileSync('timings.json', JSON.stringify(timings, null, 2));
for (const f of fs.readdirSync(DIR)) if (f.startsWith('_prefix_')) fs.unlinkSync(`${DIR}/${f}`);

// lay the lines onto one 44s track
const DURATION = 44, vo = new Float32Array(DURATION * SR);
for (const p of pieces) { const o = Math.round(p.t * SR); for (let i = 0; i < p.clip.length && o + i < vo.length; i++) vo[o + i] += p.clip[i]; }
fs.writeFileSync(`${DIR}/vo.f32`, Buffer.from(vo.buffer));
console.log('cues', timings.cues, 'entry', timings.entry);
