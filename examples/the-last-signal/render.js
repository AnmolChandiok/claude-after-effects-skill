// The Last Signal — one continuous camera move over a hand-drawn chart.
// Every frame is drawn with canvas and piped to ffmpeg.
//
//   node render.js                         full video -> out/the-last-signal.mp4
//   node render.js --width 3840            4K (3840x1646)
//   node render.js --still 3.2,17.5,27.6   PNG stills -> out/stills/
//   node render.js --captions              burn review captions (silent demo)
//   node render.js --audio vo.wav          mux a voiceover
//
// Real photos: drop assets/keeper.jpg and assets/lighthouse.jpg in and they
// replace the generated placeholder prints.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const FFMPEG = require('ffmpeg-static');

// ---------------------------------------------------------------- options
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const W = +opt('width', 1920);
const H = Math.round(W * 9 / 21 / 2) * 2;
const FPS = +opt('fps', 30);
const OUT = opt('out', 'out/the-last-signal.mp4');
const STILLS = opt('still', null);
const CAPTIONS = !!opt('captions', false);
const AUDIO = opt('audio', null);
const U = W / 1920;                     // all sizes are authored at 1920 wide
const DURATION = 44;

// ---------------------------------------------------------------- math
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * x * (x * (x * 6 - 15) + 10); };
const easeInOut = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const easeOut = x => 1 - Math.pow(1 - x, 3);
const easeIn = x => x * x;
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const rotPt = (x, y, r) => [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];

// ---------------------------------------------------------------- story
const LINES = [
  { t: 0.4, end: 4.6, text: 'In the winter of 1952, the light on Kestrel Point went dark.' },
  { t: 5.6, end: 9.8, text: 'Its keeper, Elias Marr, had kept it burning for thirty years.' },
  { t: 10.8, end: 15.0, text: 'On the night of the storm, he wrote one final entry.' },
  { t: 16.2, end: 20.8, text: '“Ship off the reef. Light failing. Going out.”' },
  { t: 21.8, end: 26.2, text: 'Three days later, the Harbour Gazette printed one headline.' },
  { t: 27.4, end: 29.6, text: '“All hands saved.”' },
  { t: 31.8, end: 34.6, text: 'Nobody ever found Elias.' },
  { t: 35.6, end: 39.8, text: 'But the light on Kestrel Point has never gone dark again.' },
];
const CUES = {
  circle: 3.0,            // "Kestrel Point"
  dark: 4.1,              // "went dark"
  keeperDrop: 5.9, caption: 6.6,   // "Elias Marr"
  logDrop: 10.9,
  entry: [['Ship off the reef.', [16.3, 16.6, 16.8, 17.0]],
          ['Light failing.', [18.0, 18.35]],
          ['Going out.', [19.4, 19.8]]],
  paperDrop: 22.1,
  stamp: 27.45,           // "All"
  lighthouseDrop: 35.9,
  relight: 38.2,          // "never gone dark"
  title: 40.8, fadeOut: 43.3,
};
// Real voiceover timings (from voice.js) override the hand-set ones above.
if (fs.existsSync('timings.json')) {
  const T = JSON.parse(fs.readFileSync('timings.json', 'utf8'));
  Object.assign(CUES, T.cues);
  T.entry.forEach((times, i) => { CUES.entry[i][1] = times; });
  LINES.length = 0; T.lines.forEach(l => LINES.push(l));
}

// Who is the hero, and how bright everything else is (1 = full, 0 = dimmed back).
const FOCUS = [
  [0.0, { map: .8, label: 1, light: 1 }],
  [5.4, { keeper: 1 }],
  [10.6, { log: 1 }],
  [16.0, { log: 1 }],
  [21.6, { paper: 1 }],
  [27.0, { paper: 1 }],
  [31.6, { keeper: 1 }],
  [35.4, { lighthouse: 1, map: .5, label: .55, light: 1 }],
  [40.4, { map: .6, label: .6, light: 1, keeper: .45, log: .45, paper: .45, lighthouse: .55 }],
];
const DEFAULT_FOCUS = { map: .3, label: .3, light: .5, keeper: .25, log: .25, paper: .25, lighthouse: .25 };
function focus(id, t) {
  const val = i => (FOCUS[i][1][id] ?? DEFAULT_FOCUS[id]);
  let v = val(0);
  for (let i = 1; i < FOCUS.length; i++) v = lerp(v, val(i), smooth(FOCUS[i][0] - .4, FOCUS[i][0] + .4, t));
  return v;
}
const DIM = f => 0.66 * (1 - f);

// ---------------------------------------------------------------- world geometry
const R = rng(7);
const ISLE = { cx: -1250, cy: -150, R: 1250 };
const HARM = Array.from({ length: 22 }, (_, i) => ({ k: i + 2, a: 0.2 / Math.pow(i + 2, 1.15) * (0.4 + R()), ph: R() * TAU }));
const TIP_A = 0.22;
function coastR(th, off = 0) {
  let r = 1; for (const h of HARM) r += h.a * Math.sin(h.k * th + h.ph);
  const d = angDiff(th, TIP_A);
  return ISLE.R * r + 820 * Math.exp(-((d / 0.11) ** 2)) * (1 - off / 900) + off;
}
const coastPts = off => Array.from({ length: 900 }, (_, i) => { const th = i / 900 * TAU; const r = coastR(th, off); return [ISLE.cx + r * Math.cos(th), ISLE.cy + r * Math.sin(th)]; });
const COAST = coastPts(0);
const CONTOURS = [60, 150, 290, 470].map(coastPts);
const TIP = [ISLE.cx + coastR(TIP_A) * Math.cos(TIP_A), ISLE.cy + coastR(TIP_A) * Math.sin(TIP_A)];
const LABEL = { x: TIP[0] + 95, y: TIP[1] - 70, size: 72, spacing: 0.2 };
const REEF = Array.from({ length: 26 }, () => { const a = R() * TAU, d = Math.sqrt(R()); return [TIP[0] + 340 + Math.cos(a) * d * 190, TIP[1] + 200 + Math.sin(a) * d * 110]; });
const CHART = { x: -3200, y: -1800, w: 6400, h: 3600 };

// physical objects dropped onto the chart
const OBJ = {
  keeper: { x: -350, y: -760, rot: -0.06, w: 560, h: 720, drop: CUES.keeperDrop },
  log: { x: 1550, y: -950, rot: 0.035, w: 1400, h: 900, drop: CUES.logDrop },
  paper: { x: -1650, y: 950, rot: -0.045, w: 950, h: 1250, drop: CUES.paperDrop },
  lighthouse: { x: 1680, y: 990, rot: 0.05, w: 720, h: 600, drop: CUES.lighthouseDrop },
};
const local = (o, lx, ly) => { const [a, b] = rotPt(lx, ly, o.rot); return [o.x + a, o.y + b]; };

// ---------------------------------------------------------------- camera
// Each hold is where the camera "rests" on a hero. It never stops: during a hold
// it drifts slowly toward the next hold, and transitions are Hermite curves whose
// end velocities match that drift, so there is no dead stop anywhere.
let labelW = 700; // measured at startup
const HOLDS = () => {
  const entryC = local(OBJ.log, 350, 40), headC = local(OBJ.paper, 0, -345);
  return [
    { t0: 0.0, t1: 0.5, x: 1350, y: 520, z: 0.40, r: 0.03 },
    { t0: 2.6, t1: 5.2, x: (TIP[0] + LABEL.x + labelW) / 2 + 20, y: TIP[1] - 30, z: 1.5, r: 0.012 },
    { t0: 6.4, t1: 10.2, x: OBJ.keeper.x + 30, y: OBJ.keeper.y, z: 0.95, r: -0.015 },
    { t0: 11.4, t1: 15.5, x: OBJ.log.x, y: OBJ.log.y, z: 0.72, r: 0.01 },
    { t0: 16.3, t1: 21.0, x: entryC[0], y: entryC[1], z: 1.95, r: 0.03 },
    { t0: 22.7, t1: 26.6, x: OBJ.paper.x, y: OBJ.paper.y, z: 0.6, r: -0.02 },
    { t0: 27.2, t1: 31.1, x: headC[0], y: headC[1], z: 1.25, r: -0.03 },
    { t0: 32.4, t1: 35.0, x: OBJ.keeper.x + 120, y: OBJ.keeper.y + 40, z: 0.74, r: -0.01 },
    { t0: 36.3, t1: 40.0, x: OBJ.lighthouse.x, y: OBJ.lighthouse.y, z: 1.05, r: 0.02 },
    { t0: 41.8, t1: 44.5, x: -150, y: 0, z: 0.30, r: 0.0 },
  ];
};
let CAM;
function buildCamera() {
  const hs = HOLDS().map(h => ({ ...h, lz: Math.log(h.z) }));
  hs.forEach((h, i) => {
    const n = hs[i + 1];
    if (!n) { h.v = [0, 0, -0.02, 0]; return; }
    const dx = n.x - h.x, dy = n.y - h.y, d = Math.hypot(dx, dy) || 1;
    const sp = Math.min(30 / h.z, d * 0.04);       // ~30 screen px/s, never more than 4% of the trip
    h.v = [dx / d * sp, dy / d * sp, Math.sign(n.lz - h.lz) * 0.018, Math.sign(n.r - h.r) * 0.002];
  });
  hs.forEach(h => {
    const half = (h.t1 - h.t0) / 2, c = [h.x, h.y, h.lz, h.r];
    h.P = c.map((v, k) => v - h.v[k] * half);
    h.Q = c.map((v, k) => v + h.v[k] * half);
  });
  CAM = hs;
}
function camera(t) {
  const hs = CAM;
  if (t <= hs[0].t0) return vec(hs[0].P);
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (t <= h.t1) return vec(h.P.map((v, k) => lerp(v, h.Q[k], (t - h.t0) / (h.t1 - h.t0))));
    const n = hs[i + 1];
    if (n && t < n.t0) {
      const T = n.t0 - h.t1, s = (t - h.t1) / T;
      const h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s, h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
      const p = h.Q.map((v, k) => h00 * v + h10 * h.v[k] * T + h01 * n.P[k] + h11 * n.v[k] * T);
      // long trips pull back to travel, then dive in again
      const view = 1920 / Math.exp(Math.min(h.lz, n.lz));
      const rel = Math.hypot(n.x - h.x, n.y - h.y) / view;
      p[2] -= clamp(0.55 * (rel - 0.35), 0, 0.75) * Math.sin(Math.PI * s) ** 2;
      return vec(p);
    }
  }
  return vec(hs[hs.length - 1].Q);
}
const vec = p => ({ x: p[0], y: p[1], lz: p[2], r: p[3] });

// handheld + impacts
const IMPACTS = [[CUES.stamp, 12, 9], [CUES.keeperDrop + .45, 2.5, 12], [CUES.logDrop + .45, 3, 12], [CUES.paperDrop + .45, 3, 12], [CUES.lighthouseDrop + .45, 2.5, 12]];
function shake(t) {
  let x = 3.2 * Math.sin(t * 0.71 + 1) + 1.8 * Math.sin(t * 1.73 + 2.2) + 0.7 * Math.sin(t * 3.9 + .4);
  let y = 2.6 * Math.sin(t * 0.83 + 4) + 1.6 * Math.sin(t * 1.37 + .7) + 0.6 * Math.sin(t * 4.3 + 2);
  let r = 0.0016 * Math.sin(t * 0.53 + 3) + 0.0008 * Math.sin(t * 1.61);
  for (const [t0, a, k] of IMPACTS) if (t > t0) { const e = a * Math.exp(-(t - t0) * k); y += e * Math.sin((t - t0) * 55); x += e * 0.4 * Math.sin((t - t0) * 41); }
  return { x, y, r };
}

// ---------------------------------------------------------------- generated textures / placeholder photos
function noiseTile(size, seed, fn) { const c = createCanvas(size, size), g = c.getContext('2d'); fn(g, rng(seed), size); return c; }
const PAPER_TILE = noiseTile(512, 3, (g, r, s) => {
  g.fillStyle = '#e6d8b8'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    const x = r() * s, y = r() * s, rad = 20 + r() * 110, dark = r() < .5;
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, dark ? 'rgba(150,115,70,0.05)' : 'rgba(255,248,230,0.07)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  g.lineWidth = 0.8;
  for (let i = 0; i < 400; i++) { const x = r() * s, y = r() * s, a = r() * TAU, l = 4 + r() * 18; g.strokeStyle = `rgba(110,85,50,${0.05 + r() * .08})`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
});
const WOOD_TILE = noiseTile(1024, 5, (g, r, s) => {
  g.fillStyle = '#2b1a10'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 260; i++) { const y = r() * s; g.strokeStyle = `rgba(${r() < .5 ? '15,8,4' : '70,44,26'},${0.15 + r() * .25})`; g.lineWidth = 1 + r() * 4; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= s; x += 32) g.lineTo(x, y + Math.sin(x / s * TAU * 2 + i) * 6); g.stroke(); }
});

function grade(g, w, h, seed, warm = [42, 30, 18]) {
  // sepia grain, scratches and a soft vignette for prints
  const img = g.getImageData(0, 0, w, h), d = img.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11, n = (r() - .5) * 26;
    d[i] = clamp(l * 1.0 + warm[0] * .5 + n, 0, 255); d[i + 1] = clamp(l * .9 + warm[1] * .4 + n, 0, 255); d[i + 2] = clamp(l * .72 + warm[2] * .3 + n, 0, 255);
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(255,245,225,0.10)'; g.lineWidth = 1.2;
  for (let i = 0; i < 9; i++) { const x = r() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (r() - .5) * 40, h); g.stroke(); }
  const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .3, w / 2, h / 2, Math.max(w, h) * .72);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(20,12,4,0.6)'); g.fillStyle = v; g.fillRect(0, 0, w, h);
}

function makeKeeperPhoto() {
  const w = 1000, h = 1040, c = createCanvas(w, h), g = c.getContext('2d');
  let gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#9a8a72'); gr.addColorStop(1, '#3a3026'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  gr = g.createRadialGradient(420, 380, 50, 420, 380, 520); gr.addColorStop(0, 'rgba(235,220,190,.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  // coat
  gr = g.createLinearGradient(0, 650, w, 1040); gr.addColorStop(0, '#3a2e24'); gr.addColorStop(1, '#120d09'); g.fillStyle = gr;
  g.beginPath(); g.moveTo(60, h); g.bezierCurveTo(90, 820, 250, 720, 400, 700); g.lineTo(600, 700); g.bezierCurveTo(760, 720, 920, 820, 950, h); g.closePath(); g.fill();
  // knit collar
  g.fillStyle = '#5a4a3a'; g.beginPath(); g.ellipse(500, 705, 150, 60, 0, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(30,20,12,.35)'; g.lineWidth = 6; for (let x = 370; x < 640; x += 18) { g.beginPath(); g.moveTo(x, 660); g.lineTo(x + 4, 755); g.stroke(); }
  // head
  gr = g.createLinearGradient(330, 0, 680, 0); gr.addColorStop(0, '#d9bc94'); gr.addColorStop(.55, '#a8865f'); gr.addColorStop(1, '#5e4532'); g.fillStyle = gr;
  g.beginPath(); g.ellipse(500, 450, 148, 190, 0, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(352, 470, 22, 44, 0, 0, TAU); g.fill();  // ear
  // beard
  gr = g.createLinearGradient(0, 470, 0, 690); gr.addColorStop(0, 'rgba(205,198,186,.0)'); gr.addColorStop(.3, '#c8c0b2'); gr.addColorStop(1, '#8c857a'); g.fillStyle = gr;
  g.beginPath(); g.moveTo(355, 470); g.bezierCurveTo(360, 640, 430, 700, 500, 705); g.bezierCurveTo(580, 700, 645, 640, 648, 470); g.bezierCurveTo(600, 560, 400, 560, 355, 470); g.fill();
  const r = rng(11); g.strokeStyle = 'rgba(90,80,70,.35)'; g.lineWidth = 2;
  for (let i = 0; i < 260; i++) { const x = 380 + r() * 250, y = 540 + r() * 150; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - .5) * 8, y + 14); g.stroke(); }
  // brows, eyes, nose
  g.fillStyle = 'rgba(40,28,18,.55)'; g.beginPath(); g.ellipse(445, 410, 34, 16, 0, 0, TAU); g.ellipse(560, 410, 34, 16, 0, 0, TAU); g.fill();
  g.fillStyle = 'rgba(25,16,10,.8)'; g.beginPath(); g.ellipse(447, 414, 10, 7, 0, 0, TAU); g.ellipse(558, 414, 10, 7, 0, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(70,50,35,.5)'; g.lineWidth = 7; g.beginPath(); g.moveTo(500, 420); g.quadraticCurveTo(522, 490, 492, 505); g.stroke();
  g.strokeStyle = 'rgba(200,190,175,.8)'; g.lineWidth = 16; g.lineCap = 'round'; g.beginPath(); g.moveTo(430, 535); g.quadraticCurveTo(500, 515, 570, 535); g.stroke();
  // flat cap
  gr = g.createLinearGradient(330, 250, 680, 330); gr.addColorStop(0, '#4a3b2e'); gr.addColorStop(1, '#16100b'); g.fillStyle = gr;
  g.beginPath(); g.moveTo(335, 360); g.bezierCurveTo(330, 230, 460, 210, 560, 225); g.bezierCurveTo(660, 240, 690, 300, 668, 362); g.closePath(); g.fill();
  g.fillStyle = '#120c08'; g.beginPath(); g.ellipse(520, 362, 175, 26, -0.03, 0, TAU); g.fill();
  grade(g, w, h, 21);
  return c;
}

const LANTERN = [0.655, 0.165];
function makeLighthousePhoto() {
  const w = 1600, h = 1160, c = createCanvas(w, h), g = c.getContext('2d');
  let gr = g.createLinearGradient(0, 0, 0, h * .64); gr.addColorStop(0, '#1d2638'); gr.addColorStop(.6, '#5d5b66'); gr.addColorStop(1, '#c98f60'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const r = rng(31);
  g.fillStyle = 'rgba(40,40,52,.35)'; for (let i = 0; i < 14; i++) { g.beginPath(); g.ellipse(r() * w, r() * h * .4, 200 + r() * 300, 30 + r() * 50, 0, 0, TAU); g.fill(); }
  gr = g.createLinearGradient(0, h * .62, 0, h); gr.addColorStop(0, '#3a3c44'); gr.addColorStop(1, '#0d1118'); g.fillStyle = gr; g.fillRect(0, h * .62, w, h * .38);
  g.strokeStyle = 'rgba(230,180,130,.25)'; g.lineWidth = 2; for (let i = 0; i < 70; i++) { const y = h * .63 + r() * h * .3, x = r() * w; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 30 + r() * 90, y); g.stroke(); }
  // headland
  g.fillStyle = '#15110e'; g.beginPath(); g.moveTo(w * .38, h * .68);
  for (let x = .38; x <= 1.0001; x += .02) g.lineTo(w * x, h * (.585 - Math.sin((x - .38) * 5) * .02 + (r() - .5) * .012 + Math.max(0, .45 - x) * .5));
  g.lineTo(w, h); g.lineTo(w * .3, h); g.closePath(); g.fill();
  // cottage
  g.fillStyle = '#2a241f'; g.fillRect(w * .73, h * .52, w * .12, h * .07); g.beginPath(); g.moveTo(w * .725, h * .52); g.lineTo(w * .79, h * .47); g.lineTo(w * .855, h * .52); g.fill();
  // tower
  const cx = w * LANTERN[0], top = h * .21, base = h * .585, bw = w * .036, tw = w * .023;
  gr = g.createLinearGradient(cx - bw, 0, cx + bw, 0); gr.addColorStop(0, '#f0e9dc'); gr.addColorStop(.6, '#bdb4a6'); gr.addColorStop(1, '#6f665c'); g.fillStyle = gr;
  g.beginPath(); g.moveTo(cx - tw, top); g.lineTo(cx + tw, top); g.lineTo(cx + bw, base); g.lineTo(cx - bw, base); g.closePath(); g.fill();
  g.fillStyle = 'rgba(120,40,30,.75)';
  for (const [a, b] of [[.32, .38], [.46, .52]]) { const y0 = lerp(top, base, a), y1 = lerp(top, base, b), w0 = lerp(tw, bw, a), w1 = lerp(tw, bw, b); g.beginPath(); g.moveTo(cx - w0, y0); g.lineTo(cx + w0, y0); g.lineTo(cx + w1, y1); g.lineTo(cx - w1, y1); g.fill(); }
  g.fillStyle = '#16120f'; g.fillRect(cx - tw * 1.35, top - 8, tw * 2.7, 14);
  g.fillStyle = '#3c3a36'; g.fillRect(cx - tw * .8, top - 60, tw * 1.6, 52);
  g.fillStyle = '#16120f'; g.beginPath(); g.moveTo(cx - tw, top - 60); g.quadraticCurveTo(cx, top - 110, cx + tw, top - 60); g.fill();
  grade(g, w, h, 41, [48, 34, 26]);
  return c;
}

// ---------------------------------------------------------------- drawing helpers
const FONT = {
  label: s => `${s}px "Didot"`,
  hand: s => `bold ${s}px "Bradley Hand"`,
  mast: s => `bold ${s}px "Bodoni 72"`,
  head: s => `800 ${s}px "Avenir Next Condensed"`,
  title: s => `${s}px "Didot"`,
  cap: s => `500 ${s}px "Avenir Next"`,
};
function spacedWidth(g, text, sp) { let w = 0; for (const ch of text) w += g.measureText(ch).width + sp; return w - sp; }
function drawSpaced(g, text, x, y, sp) { for (const ch of text) { g.fillText(ch, x, y); x += g.measureText(ch).width + sp; } }
function fitFont(g, fontFn, text, width) { g.font = fontFn(100); return 100 * width / g.measureText(text).width; }
function polyPath(g, pts) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); }
let S = 1; // current world->screen scale, for shadow sizes

function dropState(t, t0) {
  const p = (t - t0) / 0.75;
  if (p <= 0) return null;
  const lift = 1 - easeIn(clamp(p / 0.6));
  const after = t - t0 - 0.45;
  const settle = after > 0 ? Math.exp(-after * 8) * Math.sin(after * 30) * 0.012 : 0;
  return { s: 1 + 0.32 * lift + settle, a: clamp(p / 0.18), rot: 0.11 * lift, dy: -70 * lift, lift };
}
function withObject(g, o, t, draw, shape) {
  const st = dropState(t, o.drop); if (!st) return;
  g.save();
  g.translate(o.x, o.y + st.dy); g.rotate(o.rot + st.rot); g.scale(st.s, st.s);
  g.globalAlpha = st.a;
  g.shadowColor = `rgba(0,0,0,${0.5 - 0.15 * st.lift})`;
  g.shadowBlur = (14 + 90 * st.lift) * S; g.shadowOffsetX = (5 + 30 * st.lift) * S; g.shadowOffsetY = (10 + 60 * st.lift) * S;
  g.fillStyle = '#d8cfbd'; shape(g); g.fill();
  g.shadowColor = 'rgba(0,0,0,0)';
  draw(g);
  const dim = DIM(focus(o.id, t));
  if (dim > 0.002) { g.fillStyle = `rgba(12,8,5,${dim})`; shape(g); g.fill(); }
  g.restore();
}

// ---------------------------------------------------------------- the world
function drawChart(g, t) {
  g.fillStyle = g.createPattern(WOOD_TILE, 'repeat'); g.fillRect(-9000, -6000, 18000, 12000);
  const C = CHART;
  g.save();
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 60 * S; g.shadowOffsetY = 20 * S;
  g.fillStyle = '#eadcba'; g.fillRect(C.x, C.y, C.w, C.h); g.restore();
  g.save(); g.globalAlpha = .9; g.fillStyle = g.createPattern(PAPER_TILE, 'repeat'); g.fillRect(C.x, C.y, C.w, C.h); g.restore();
  // sea tint
  g.fillStyle = 'rgba(190,175,140,.10)'; g.fillRect(C.x, C.y, C.w, C.h);
  // grid
  g.strokeStyle = 'rgba(110,80,50,.16)'; g.lineWidth = 3;
  for (let x = C.x + 400; x < C.x + C.w; x += 400) { g.beginPath(); g.moveTo(x, C.y); g.lineTo(x, C.y + C.h); g.stroke(); }
  for (let y = C.y + 400; y < C.y + C.h; y += 400) { g.beginPath(); g.moveTo(C.x, y); g.lineTo(C.x + C.w, y); g.stroke(); }
  // depth contours
  CONTOURS.forEach((pts, i) => { g.strokeStyle = `rgba(70,105,120,${0.42 - i * 0.08})`; g.lineWidth = 4; g.setLineDash(i === 3 ? [18, 14] : []); polyPath(g, pts); g.stroke(); });
  g.setLineDash([]);
  // land
  polyPath(g, COAST); g.fillStyle = '#d4bd8e'; g.fill();
  g.save(); polyPath(g, COAST); g.clip(); g.strokeStyle = 'rgba(120,90,50,.22)'; g.lineWidth = 3;
  for (let k = -6000; k < 6000; k += 34) { g.beginPath(); g.moveTo(k, -3000); g.lineTo(k + 3000, 3000); g.stroke(); }
  g.restore();
  polyPath(g, COAST); g.strokeStyle = '#5a3f24'; g.lineWidth = 6; g.stroke();
  // reef
  g.strokeStyle = 'rgba(60,70,80,.7)'; g.lineWidth = 5;
  for (const [x, y] of REEF) { g.beginPath(); g.moveTo(x - 12, y); g.lineTo(x + 12, y); g.moveTo(x, y - 12); g.lineTo(x, y + 12); g.stroke(); }
  // frame
  g.strokeStyle = 'rgba(70,50,30,.75)'; g.lineWidth = 8; g.strokeRect(C.x + 90, C.y + 90, C.w - 180, C.h - 180);
  g.lineWidth = 3; g.strokeRect(C.x + 115, C.y + 115, C.w - 230, C.h - 230);
  // aged edges
  const e = g.createRadialGradient(0, 0, 1800, 0, 0, 4300); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(90,55,20,.35)');
  g.fillStyle = e; g.fillRect(C.x, C.y, C.w, C.h);
  // dim the whole chart back when it isn't the hero
  const dim = DIM(focus('map', t));
  g.fillStyle = `rgba(12,8,5,${dim})`; g.fillRect(-9000, -6000, 18000, 12000);
}

function lightLevel(t) {
  const off = t < CUES.dark ? 1 : t < CUES.dark + .5 ? (Math.sin((t - CUES.dark) * 40) > 0 ? .7 : .15) * (1 - (t - CUES.dark) / .5) : 0;
  const on = smooth(CUES.relight, CUES.relight + .7, t) * (0.92 + 0.08 * Math.sin(t * 9));
  return Math.max(off, on);
}

function drawLabel(g, t) {
  const f = focus('label', t), lum = lerp(.35, 1, f);
  g.save();
  g.font = FONT.label(LABEL.size); g.textBaseline = 'alphabetic';
  g.fillStyle = `rgba(${Math.round(48 * lum + 10)},${Math.round(32 * lum + 8)},${Math.round(18 * lum + 5)},1)`;
  g.globalAlpha = lerp(.45, 1, f);
  drawSpaced(g, 'KESTREL POINT', LABEL.x, LABEL.y, LABEL.size * LABEL.spacing);
  g.restore();
  // chart light symbol + glow
  const L = lightLevel(t), [x, y] = TIP;
  g.save();
  g.fillStyle = `rgba(150,45,40,${lerp(.35, .85, f)})`;
  g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 55, y - 90, x + 18, y - 110); g.quadraticCurveTo(x - 10, y - 70, x, y); g.fill();
  g.fillStyle = '#2a1a10'; g.beginPath(); g.arc(x, y, 9, 0, TAU); g.fill();
  if (L > 0.01) {
    g.globalCompositeOperation = 'lighter';
    const gr = g.createRadialGradient(x, y, 0, x, y, 260); gr.addColorStop(0, `rgba(255,214,140,${.75 * L * lerp(.5, 1, f)})`); gr.addColorStop(.25, `rgba(255,170,80,${.3 * L})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - 260, y - 260, 520, 520);
  }
  g.restore();
  // hand-drawn ink circle on "Kestrel Point"
  const p = easeInOut(clamp((t - CUES.circle) / 0.65));
  if (p > 0) {
    const cx = LABEL.x + labelW / 2, cy = LABEL.y - LABEL.size * .36, rx = labelW / 2 + 70, ry = LABEL.size * 1.05;
    const th0 = -2.2, span = TAU * 1.09 * p;
    g.save(); g.strokeStyle = `rgba(168,36,26,${lerp(.35, .92, f)})`; g.lineWidth = 8; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    for (let a = 0; a <= span; a += 0.03) { const th = th0 + a, k = 1 + a / TAU * 0.06 + 0.02 * Math.sin(th * 3 + 1); const px = cx + Math.cos(th) * rx * k, py = cy + Math.sin(th) * ry * k - a * 3; a === 0 ? g.moveTo(px, py) : g.lineTo(px, py); }
    g.stroke(); g.restore();
  }
}

// keeper print
let KEEPER_IMG, LIGHT_IMG;
function drawKeeper(g, t) {
  const o = OBJ.keeper, w = o.w, h = o.h;
  withObject(g, o, t, g => {
    let gr = g.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); gr.addColorStop(0, '#f4efe4'); gr.addColorStop(1, '#ddd4c2'); g.fillStyle = gr; g.fillRect(-w / 2, -h / 2, w, h);
    const iw = w - 60, ih = iw * 1.04, ix = -iw / 2, iy = -h / 2 + 30;
    g.drawImage(KEEPER_IMG, ix, iy, iw, ih);
    // "Elias Marr" handwritten as it is said
    const p = clamp((t - CUES.caption) / 0.8);
    if (p > 0) {
      g.save(); g.font = FONT.hand(64); const tw = g.measureText('Elias Marr').width;
      g.beginPath(); g.rect(-tw / 2 - 10, iy + ih + 10, (tw + 20) * easeOut(p), 140); g.clip();
      g.fillStyle = '#1f2a48'; g.textAlign = 'left'; g.fillText('Elias Marr', -tw / 2, h / 2 - 42); g.restore();
    }
  }, g => { g.beginPath(); g.rect(-w / 2, -h / 2, w, h); });
}

function drawLighthouse(g, t) {
  const o = OBJ.lighthouse, w = o.w, h = o.h;
  withObject(g, o, t, g => {
    g.fillStyle = '#efe9dd'; g.fillRect(-w / 2, -h / 2, w, h);
    const iw = w - 56, ih = iw * 1160 / 1600, ix = -iw / 2, iy = -h / 2 + 28;
    g.drawImage(LIGHT_IMG, ix, iy, iw, ih);
    const L = smooth(CUES.relight - .1, CUES.relight + .6, t) * (0.9 + 0.1 * Math.sin(t * 7));
    if (L > 0.01) {
      g.save(); g.beginPath(); g.rect(ix, iy, iw, ih); g.clip(); g.globalCompositeOperation = 'lighter';
      const lx = ix + iw * LANTERN[0], ly = iy + ih * LANTERN[1], sw = Math.sin((t - CUES.relight) * 0.7) * 0.18;
      for (const dir of [-1, 1]) {
        const a = sw + (dir < 0 ? Math.PI : 0), len = iw * 1.1, spread = 0.09;
        const gr = g.createLinearGradient(lx, ly, lx + Math.cos(a) * len, ly + Math.sin(a) * len);
        gr.addColorStop(0, `rgba(255,220,150,${.55 * L})`); gr.addColorStop(1, 'rgba(255,200,120,0)');
        g.fillStyle = gr; g.beginPath(); g.moveTo(lx, ly);
        g.lineTo(lx + Math.cos(a - spread) * len, ly + Math.sin(a - spread) * len); g.lineTo(lx + Math.cos(a + spread) * len, ly + Math.sin(a + spread) * len); g.fill();
      }
      const gr = g.createRadialGradient(lx, ly, 0, lx, ly, 140); gr.addColorStop(0, `rgba(255,240,200,${L})`); gr.addColorStop(.2, `rgba(255,190,100,${.5 * L})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(lx - 140, ly - 140, 280, 280);
      g.restore();
    }
  }, g => { g.beginPath(); g.rect(-w / 2, -h / 2, w, h); });
}

// logbook: soft grey lines read as handwriting, only the final entry is real text
const LOG_ROWS = (() => { const r = rng(91), rows = []; for (let side = 0; side < 2; side++) for (let i = 0; i < 12; i++) { const words = []; let x = 0; const end = 520 * (0.55 + r() * .42); while (x < end) { const l = 22 + r() * 70; words.push([x, Math.min(end, x + l)]); x += l + 14; } rows.push({ side, i, words }); } return rows; })();
const ROW = i => -330 + i * 64;
function drawLog(g, t) {
  const o = OBJ.log, w = o.w, h = o.h;
  withObject(g, o, t, g => {
    g.fillStyle = '#4a2c1c'; g.beginPath(); g.roundRect(-w / 2 - 20, -h / 2 - 20, w + 40, h + 40, 18); g.fill();
    for (const side of [-1, 1]) {
      const gr = g.createLinearGradient(0, 0, side * w / 2, 0); gr.addColorStop(0, '#c9bb9c'); gr.addColorStop(.08, '#ece2cc'); gr.addColorStop(1, '#e8dcc2');
      g.fillStyle = gr; g.fillRect(side < 0 ? -w / 2 + 6 : 4, -h / 2 + 6, w / 2 - 10, h - 12);
    }
    g.strokeStyle = 'rgba(80,110,150,.22)'; g.lineWidth = 2;
    for (let i = 0; i < 12; i++) { const y = ROW(i) + 10; g.beginPath(); g.moveTo(-w / 2 + 50, y); g.lineTo(-30, y); g.moveTo(30, y); g.lineTo(w / 2 - 50, y); g.stroke(); }
    g.strokeStyle = 'rgba(90,75,60,.22)'; g.lineWidth = 7; g.lineCap = 'round';
    for (const row of LOG_ROWS) {
      if (row.side === 1 && row.i >= 3) continue; // right page: only the last entry below
      const x0 = row.side === 0 ? -w / 2 + 70 : 60;
      for (const [a, b] of row.words) { const y = ROW(row.i); g.beginPath(); g.moveTo(x0 + a, y); for (let x = a + 6; x <= b; x += 6) g.lineTo(x0 + x, y + Math.sin(x * 0.21 + row.i) * 2.2 - 3 * Math.max(0, Math.sin(x * 0.09 + a))); g.stroke(); }
    }
    // the final entry, inked word by word on the spoken word
    g.font = FONT.hand(58); g.fillStyle = '#1b2547';
    CUES.entry.forEach(([line, times], li) => {
      const words = line.split(' '); let x = 70; const y = ROW(4 + li * 1.5) + 4;
      words.forEach((wd, wi) => {
        const ww = g.measureText(wd).width, p = clamp((t - times[wi]) / 0.28);
        if (p > 0) { g.save(); g.beginPath(); g.rect(x - 6, y - 70, (ww + 14) * easeOut(p), 100); g.clip(); g.fillText(wd, x, y); g.restore(); }
        x += ww + g.measureText(' ').width;
      });
    });
    const sg = g.createLinearGradient(-40, 0, 40, 0); sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(.5, 'rgba(40,25,10,.35)'); sg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sg; g.fillRect(-40, -h / 2, 80, h);
  }, g => { g.beginPath(); g.roundRect(-w / 2 - 20, -h / 2 - 20, w + 40, h + 40, 18); });
}

const PAPER_EDGE = (() => { const r = rng(55), o = OBJ.paper, pts = [], w = o.w / 2, h = o.h / 2, j = () => (r() - .5) * 10;
  for (let x = -w; x < w; x += 22) pts.push([x, -h + j()]); for (let y = -h; y < h; y += 22) pts.push([w + j(), y]);
  for (let x = w; x > -w; x -= 22) pts.push([x, h + j()]); for (let y = h; y > -h; y -= 22) pts.push([-w + j(), y]); return pts; })();
const PAPER_COLS = (() => { const r = rng(77), cols = []; for (let c = 0; c < 3; c++) { const rows = []; for (let i = 0; i < 26; i++) rows.push(i % 9 === 8 ? 0 : 0.6 + r() * .4); cols.push(rows); } return cols; })();
let HEAD_SIZES;
function drawPaper(g, t) {
  const o = OBJ.paper, w = o.w, h = o.h;
  withObject(g, o, t, g => {
    const gr = g.createLinearGradient(0, -h / 2, 0, h / 2); gr.addColorStop(0, '#ebe1c8'); gr.addColorStop(1, '#d9caa6'); g.fillStyle = gr; polyPath(g, PAPER_EDGE); g.fill();
    g.fillStyle = '#1d1712'; g.textAlign = 'center';
    g.font = FONT.mast(HEAD_SIZES.mast); g.fillText('The Harbour Gazette', 0, -h / 2 + 125);
    g.fillRect(-w / 2 + 45, -h / 2 + 152, w - 90, 6); g.fillRect(-w / 2 + 45, -h / 2 + 164, w - 90, 2);
    // headline stamps down on the spoken word
    const p = (t - CUES.stamp) / 0.13;
    if (p > 0) {
      const s = p < 1 ? lerp(1.9, 1, easeIn(p)) : 1 + Math.exp(-(t - CUES.stamp - .13) * 18) * 0.03 * Math.sin((t - CUES.stamp) * 50);
      g.save(); g.translate(0, -300); g.scale(s, s); g.globalAlpha = clamp(p * 1.6);
      g.font = FONT.head(HEAD_SIZES.head);
      g.fillText('ALL HANDS', 0, -30); g.fillText('SAVED.', 0, HEAD_SIZES.head * .86 - 30);
      g.restore();
    }
    // body: a photo block and soft grey column lines, nothing to read
    const top = -h / 2 + 470, colW = (w - 90 - 60) / 3;
    g.fillStyle = 'rgba(60,50,40,.28)'; g.fillRect(-w / 2 + 45, top, colW * 2 + 30, 300);
    g.fillStyle = 'rgba(70,60,50,.26)';
    PAPER_COLS.forEach((rows, c) => rows.forEach((f, i) => {
      const y = top + (c < 2 ? 330 : 0) + i * 26; if (y > h / 2 - 50 || !f) return;
      g.fillRect(-w / 2 + 45 + c * (colW + 30), y, colW * f, 10);
    }));
    g.textAlign = 'left';
  }, g => polyPath(g, PAPER_EDGE));
}

// ---------------------------------------------------------------- frame
function renderScene(g, t) {
  const cam = camera(t), sh = shake(t);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#0c0805'; g.fillRect(0, 0, W, H);
  S = U * Math.exp(cam.lz);
  g.translate(W / 2 + sh.x * U, H / 2 + sh.y * U); g.rotate(cam.r + sh.r); g.scale(S, S); g.translate(-cam.x, -cam.y);
  drawChart(g, t);
  drawLabel(g, t);
  drawKeeper(g, t); drawLog(g, t); drawPaper(g, t); drawLighthouse(g, t);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // title
  const tp = smooth(CUES.title, CUES.title + 1.2, t);
  if (tp > 0) {
    const vg = g.createLinearGradient(0, H * .25, 0, H * .75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(.5, `rgba(8,5,3,${.55 * tp})`); vg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    g.font = FONT.title(Math.round(112 * U)); g.fillStyle = `rgba(242,232,213,${tp})`;
    const sp = (0.22 + 0.06 * tp) * 112 * U, tw = spacedWidth(g, 'THE LAST SIGNAL', sp);
    drawSpaced(g, 'THE LAST SIGNAL', W / 2 - tw / 2, H / 2 + 38 * U, sp);
  }
}

function cameraSpeed(t) {
  const a = camera(t - .25 / FPS), b = camera(t + .25 / FPS), s = U * Math.exp(a.lz);
  return Math.hypot(b.x - a.x, b.y - a.y) * s + Math.abs(b.lz - a.lz) * W / 2 + Math.abs(b.r - a.r) * W / 2;
}

// post: motion blur accumulation, glow, grain, vignette, fades
const acc = createCanvas(W, H), A = acc.getContext('2d');
const sub = createCanvas(W, H), Sg = sub.getContext('2d');
const small = createCanvas(Math.round(W / 6), Math.round(H / 6)), Sm = small.getContext('2d');
const tiny = createCanvas(Math.round(W / 24), Math.round(H / 24)), Tn = tiny.getContext('2d');
const GRAIN = Array.from({ length: 6 }, (_, k) => { const c = createCanvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data, r = rng(100 + k);
  for (let i = 0; i < d.length; i += 4) { const v = 128 + (r() + r() - 1) * 70; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } g.putImageData(img, 0, 0); return c; });
const VIGNETTE = (() => { const c = createCanvas(W, H), g = c.getContext('2d'), gr = g.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, W * .62);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.62)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); return c; })();

function renderFrame(t, frameIndex) {
  const speed = cameraSpeed(t);
  const n = speed < 2.5 ? 1 : Math.min(8, Math.ceil(speed / 2.5));
  for (let k = 0; k < n; k++) {
    const st = n === 1 ? t : t + (k / (n - 1) - .5) * 0.5 / FPS;
    renderScene(Sg, st);
    A.globalAlpha = 1 / (k + 1); A.drawImage(sub, 0, 0);
  }
  A.globalAlpha = 1;
  // soft glow / halation
  Sm.drawImage(acc, 0, 0, small.width, small.height); Tn.drawImage(small, 0, 0, tiny.width, tiny.height);
  A.globalCompositeOperation = 'screen';
  A.globalAlpha = .16; A.drawImage(small, 0, 0, W, H);
  A.globalAlpha = .14; A.drawImage(tiny, 0, 0, W, H);
  A.globalCompositeOperation = 'overlay'; A.globalAlpha = .16; A.drawImage(GRAIN[frameIndex % GRAIN.length], 0, 0);
  A.globalCompositeOperation = 'source-over'; A.globalAlpha = 1; A.drawImage(VIGNETTE, 0, 0);
  const fade = smooth(0, .9, t) * (1 - smooth(CUES.fadeOut, DURATION - .05, t));
  if (fade < 1) { A.fillStyle = `rgba(0,0,0,${1 - fade})`; A.fillRect(0, 0, W, H); }
  if (CAPTIONS) {
    const line = LINES.find(l => t >= l.t && t <= l.end + .3);
    if (line) {
      A.font = FONT.cap(Math.round(26 * U)); const tw = A.measureText(line.text).width;
      A.fillStyle = 'rgba(0,0,0,.6)'; A.fillRect(W / 2 - tw / 2 - 16 * U, H - 70 * U, tw + 32 * U, 46 * U);
      A.fillStyle = '#fff'; A.textAlign = 'center'; A.fillText(line.text, W / 2, H - 38 * U); A.textAlign = 'left';
    }
  }
  return acc;
}

// ---------------------------------------------------------------- main
async function tryLoad(p) { try { return fs.existsSync(p) ? await loadImage(p) : null; } catch { return null; } }
async function setup() {
  KEEPER_IMG = (await tryLoad('assets/keeper.jpg')) || makeKeeperPhoto();
  LIGHT_IMG = (await tryLoad('assets/lighthouse.jpg')) || makeLighthousePhoto();
  const m = createCanvas(10, 10).getContext('2d');
  m.font = FONT.label(LABEL.size); labelW = spacedWidth(m, 'KESTREL POINT', LABEL.size * LABEL.spacing);
  HEAD_SIZES = { mast: Math.min(96, fitFont(m, FONT.mast, 'The Harbour Gazette', OBJ.paper.w - 120)), head: fitFont(m, FONT.head, 'ALL HANDS', OBJ.paper.w - 110) };
  Object.entries(OBJ).forEach(([id, o]) => o.id = id);
  buildCamera();
}
async function main() {
  await setup();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  if (STILLS) {
    fs.mkdirSync('out/stills', { recursive: true });
    for (const s of String(STILLS).split(',')) {
      const t = +s; const c = renderFrame(t, Math.round(t * FPS));
      fs.writeFileSync(`out/stills/t${t.toFixed(2)}.png`, await c.encode('png'));
      console.log('still', t);
    }
    return;
  }

  const frames = Math.round(DURATION * FPS);
  const ffArgs = ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-'];
  if (AUDIO) ffArgs.push('-i', AUDIO, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '256k', '-shortest');
  ffArgs.push('-c:v', 'libx264', '-preset', 'slow', '-crf', String(opt('crf', 16)), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT);
  const ff = spawn(FFMPEG, ffArgs, { stdio: ['pipe', 'ignore', 'inherit'] });
  const started = Date.now();
  for (let f = 0; f < frames; f++) {
    const c = renderFrame(f / FPS, f);
    if (!ff.stdin.write(c.data())) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 60 === 0) console.log(`frame ${f}/${frames}  ${((Date.now() - started) / 1000).toFixed(0)}s`);
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  console.log('done ->', OUT, `${((Date.now() - started) / 1000).toFixed(0)}s`);
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
// Everything the After Effects exporter (export_ae.js) needs, so it reads the same data this renderer draws.
module.exports = {
  setup, W, H, U, FPS, DURATION, LINES, CUES, FOCUS, focus, DIM, camera, shake, IMPACTS, lightLevel, dropState,
  OBJ, TIP, LABEL, REEF, COAST, CONTOURS, CHART, LOG_ROWS, ROW, PAPER_EDGE, PAPER_COLS, LANTERN, FONT,
  PAPER_TILE, WOOD_TILE, get labelW() { return labelW; }, get HEAD_SIZES() { return HEAD_SIZES; },
  get KEEPER_IMG() { return KEEPER_IMG; }, get LIGHT_IMG() { return LIGHT_IMG; }, get CAM() { return CAM; },
};
