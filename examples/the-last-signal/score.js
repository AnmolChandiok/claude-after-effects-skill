// Synthesizes the score and sound effects in code and mixes them under the
// voiceover from voice.js. Output: out/audio/mix.wav (48 kHz stereo, 44 s).
//
//   node score.js

const fs = require('fs');
const SR = 48000, DUR = 44, N = SR * DUR, TAU = Math.PI * 2;
const T = JSON.parse(fs.readFileSync('timings.json', 'utf8'));
const C = T.cues;
const DROPS = [5.9, 10.9, 22.1, 35.9].map(t => t + 0.45); // must match render.js drop cues (+ landing)
const TITLE = 40.8;

const L = new Float32Array(N), R = new Float32Array(N);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const hz = m => 440 * Math.pow(2, (m - 69) / 12);
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---- pad: chord per story section, slow cross-fades, detuned soft harmonics
const D2 = 38;
const CHORDS = [ // [start, midi notes]
  [0, [D2, D2 + 7, D2 + 15, D2 + 19]],          // D minor
  [10.6, [D2 - 4, D2 + 3, D2 + 12, D2 + 15]],   // Bb major
  [16.0, [D2 - 5, D2 + 2, D2 + 10, D2 + 14]],   // A (sus feel), tension under the entry
  [21.6, [D2 - 7, D2, D2 + 10, D2 + 15]],       // G minor
  [27.4, [D2 - 4, D2 + 3, D2 + 10, D2 + 15]],   // Bb, release on "saved"
  [31.6, [D2, D2 + 7, D2 + 12, D2 + 15]],       // D minor, sparse
  [35.4, [D2 + 3, D2 + 10, D2 + 15, D2 + 19]],  // F major
  [C.relight, [D2, D2 + 7, D2 + 16, D2 + 19]],  // D major: the light comes back
];
const phase = {};
for (let i = 0; i < N; i++) {
  const t = i / SR;
  let l = 0, r = 0;
  CHORDS.forEach(([t0, notes], ci) => {
    const t1 = CHORDS[ci + 1] ? CHORDS[ci + 1][0] : 99;
    const env = smooth(t0 - 0.8, t0 + 1.2, t) * (1 - smooth(t1 - 0.8, t1 + 1.2, t));
    if (env <= 0) return;
    notes.forEach((m, ni) => {
      for (const det of [-0.06, 0.06]) {
        const key = ci + ':' + ni + ':' + det, f = hz(m + det);
        phase[key] = (phase[key] || ni * 1.3) + TAU * f / SR;
        const p = phase[key];
        const s = Math.sin(p) + 0.35 * Math.sin(2 * p) + 0.15 * Math.sin(3 * p) + 0.06 * Math.sin(4 * p);
        const lfo = 0.75 + 0.25 * Math.sin(t * (0.3 + ni * 0.07) + ni);
        const v = s * env * lfo * (ni === 0 ? 0.05 : 0.032);
        if (det < 0) l += v; else r += v;
      }
    });
  });
  const intro = smooth(0, 2.5, t), outro = 1 - smooth(42.4, 44, t);
  L[i] += l * intro * outro; R[i] += r * intro * outro;
}

// ---- sea: low-passed noise in slow swells
{ let a = 0, b = 0; for (let i = 0; i < N; i++) { const t = i / SR; a += 0.02 * ((rnd() * 2 - 1) - a); b += 0.02 * ((rnd() * 2 - 1) - b);
  const sw = 0.5 + 0.5 * Math.sin(t * 0.55) * Math.sin(t * 0.21 + 1);
  const g = 0.10 * (0.35 + 0.65 * sw) * smooth(0, 2, t) * (1 - smooth(42, 44, t)) * (t > 31.6 && t < 35.4 ? 0.6 : 1);
  L[i] += a * g; R[i] += b * g; } }

// ---- effects
function add(t0, len, fn, gl = 1, gr = 1) { const s = Math.round(t0 * SR); for (let k = 0; k < len * SR && s + k < N; k++) { if (s + k < 0) continue; const v = fn(k / SR); L[s + k] += v * gl; R[s + k] += v * gr; } }
// paper drops: soft thud + rustle
for (const t of DROPS) { let lp = 0; add(t, 0.5, x => { lp += 0.15 * ((rnd() * 2 - 1) - lp); return lp * 0.9 * Math.exp(-x * 14) + Math.sin(TAU * 70 * x) * 0.22 * Math.exp(-x * 18); }); }
// pen scratches: the ink circle, the name on the print, each logbook word
function scratch(t, len, amp) { let hp = 0, prev = 0; add(t, len, x => { const n = rnd() * 2 - 1; hp = 0.85 * (hp + n - prev); prev = n;
  return hp * amp * smooth(0, 0.04, x) * (1 - smooth(len - 0.08, len, x)) * (0.6 + 0.4 * Math.sin(x * 70)); }, 0.8, 1); }
scratch(C.circle, 0.65, 0.05);
scratch(C.caption, 0.8, 0.04);
T.entry.flat().forEach(t => scratch(t, 0.25, 0.04));
// the light dies: low thunk
add(C.dark, 1.2, x => Math.sin(TAU * (55 - 15 * x) * x) * 0.25 * Math.exp(-x * 4));
// headline stamp: boom + slap
{ let lp = 0; add(C.stamp, 2.5, x => { lp += 0.3 * ((rnd() * 2 - 1) - lp);
  return Math.sin(TAU * (48 + 60 * Math.exp(-x * 20)) * x) * 0.6 * Math.exp(-x * 2.6) + lp * 0.7 * Math.exp(-x * 30); }); }
// relight: shimmer of high notes
[86, 81, 90, 93].forEach((m, k) => add(C.relight + k * 0.18, 4, x => Math.sin(TAU * hz(m) * x) * 0.05 * smooth(0, 0.02, x) * Math.exp(-x * 1.1), k % 2 ? 0.6 : 1, k % 2 ? 1 : 0.6));
// riser into the title, then a low resolve
{ let lp = 0; add(TITLE - 2.2, 2.3, x => { lp += 0.05 * ((rnd() * 2 - 1) - lp); return lp * 0.5 * Math.pow(x / 2.3, 2.5); }); }
add(TITLE, 3.6, x => (Math.sin(TAU * hz(26) * x) + 0.5 * Math.sin(TAU * hz(38) * x)) * 0.35 * smooth(0, 0.03, x) * Math.exp(-x * 1.0));

// ---- reverb on the music bus (Schroeder: 4 combs + 2 all-pass per side)
function reverb(x, combs, mix) {
  const out = new Float32Array(x.length);
  for (const [d, fb] of combs) { const buf = new Float32Array(d); let j = 0, lp = 0;
    for (let i = 0; i < x.length; i++) { const y = buf[j]; lp = y * 0.7 + lp * 0.3; buf[j] = x[i] + lp * fb; out[i] += y / combs.length; j = (j + 1) % d; } }
  for (const d of [556, 225]) { const buf = new Float32Array(d); let j = 0;
    for (let i = 0; i < x.length; i++) { const b = buf[j], y = -out[i] + b; buf[j] = out[i] + b * 0.5; out[i] = y; j = (j + 1) % d; } }
  for (let i = 0; i < x.length; i++) x[i] = x[i] * (1 - mix) + out[i] * mix * 1.6;
}
reverb(L, [[1557, .84], [1617, .84], [1491, .84], [1422, .84]], 0.35);
reverb(R, [[1580, .84], [1640, .84], [1514, .84], [1445, .84]], 0.35);

// ---- voice, with the music ducked under it
const vo = new Float32Array(fs.readFileSync('out/audio/vo.f32').buffer.slice(0));
let env = 0;
const out = Buffer.alloc(N * 4);
let peak = 0;
const mixL = new Float32Array(N), mixR = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const a = Math.abs(vo[i] || 0); env = a > env ? env + (a - env) * 0.01 : env * 0.99995;
  const duck = 1 - clamp(env * 4, 0, 0.45);
  const v = (vo[i] || 0) * 0.95;
  mixL[i] = L[i] * duck + v; mixR[i] = R[i] * duck + v;
  peak = Math.max(peak, Math.abs(mixL[i]), Math.abs(mixR[i]));
}
const g = 0.89 / peak; // -1 dBFS
for (let i = 0; i < N; i++) { out.writeInt16LE(Math.round(clamp(mixL[i] * g, -1, 1) * 32767), i * 4); out.writeInt16LE(Math.round(clamp(mixR[i] * g, -1, 1) * 32767), i * 4 + 2); }
const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + out.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
h.write('data', 36); h.writeUInt32LE(out.length, 40);
fs.writeFileSync('out/audio/mix.wav', Buffer.concat([h, out]));
// stems for editing (After Effects export): music+fx ducked, and voice alone, same gain as the mix
function writeWav(file, l, r) {
  const o = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) { o.writeInt16LE(Math.round(clamp(l[i] * g, -1, 1) * 32767), i * 4); o.writeInt16LE(Math.round(clamp(r[i] * g, -1, 1) * 32767), i * 4 + 2); }
  fs.writeFileSync(file, Buffer.concat([h, o]));
}
const sL = new Float32Array(N), sR = new Float32Array(N), vS = new Float32Array(N);
for (let i = 0; i < N; i++) { sL[i] = mixL[i] - (vo[i] || 0) * 0.95; sR[i] = mixR[i] - (vo[i] || 0) * 0.95; vS[i] = (vo[i] || 0) * 0.95; }
writeWav('out/audio/score.wav', sL, sR); writeWav('out/audio/vo.wav', vS, vS);
console.log('wrote out/audio/mix.wav, gain', g.toFixed(2));
