// 10-second explainer: one continuous camera move over a corkboard world.
// Renders with @napi-rs/canvas, muxes narration.wav, writes explainer.mp4 (1920x1080, 30fps).
//   node explainer.js
const fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');
const { spawn } = require('child_process');
const FF = require('ffmpeg-static');
const CUES = JSON.parse(fs.readFileSync(__dirname + '/cues.json', 'utf8'));
const W = 1920, H = 1080, FPS = 30, DUR = 10;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = x => 1 - Math.pow(1 - x, 3);
const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x); };

// ---- world (corkboard), world units = px at zoom 1
const QUARRY = { x: -700, y: -250, label: 'NORTH QUARRY' };
const MILL = { x: 650, y: 300, label: 'OLD MILL' };
const PHOTO = { x: -520, y: 330, w: 520, h: 420, rot: -0.07, drop: CUES.photo_drop };
const NOTE = { x: 720, y: -260, w: 640, h: 380, rot: 0.04, drop: CUES.note_drop, text: 'Found it at dawn.' };

// ---- camera holds: camera rests on each; Hermite moves between with small drift speeds
const HOLDS = [
  { t0: 0.0, t1: 2.6, x: 0, y: 0, z: 0.55 },
  { t0: 3.4, t1: 5.9, x: -560, y: 120, z: 1.1 },
  { t0: 6.8, t1: 10, x: 720, y: -260, z: 1.45 },
];
const DRIFT = 18; // px/s on screen toward the next hold
HOLDS.forEach((h, i) => { const n = HOLDS[i + 1]; const dx = n ? n.x - h.x : 0, dy = n ? n.y - h.y : 0, d = Math.hypot(dx, dy) || 1;
  h.v = n ? [dx / d * DRIFT / h.z, dy / d * DRIFT / h.z, Math.sign(Math.log(n.z / h.z)) * 0.02] : [0, 0, 0.02]; });
function camera(t) {
  for (let i = 0; i < HOLDS.length; i++) {
    const h = HOLDS[i], n = HOLDS[i + 1], c = [h.x, h.y, Math.log(h.z)];
    const at = s => c.map((v, k) => v + h.v[k] * (s - (h.t0 + h.t1) / 2));
    if (t <= h.t1) return at(Math.max(t, h.t0));
    if (n && t < n.t0) {
      const T = n.t0 - h.t1, s = (t - h.t1) / T, p0 = at(h.t1), nc = [n.x, n.y, Math.log(n.z)], p1 = nc.map((v, k) => v - n.v[k] * (n.t1 - n.t0) / 2);
      const h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s, h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
      return p0.map((v, k) => h00 * v + h10 * h.v[k] * T + h01 * p1[k] + h11 * n.v[k] * T);
    }
  }
}
// hero focus: which element is bright (others dim)
function heroDim(id, t) {
  const seg = t < 3.1 ? 'map' : t < 6.3 ? 'photo' : 'note';
  return seg === id || (seg === 'map' && id === 'map') ? 0 : 0.55;
}
// ---- placeholder photo, drawn once
const photoImg = (() => { const c = createCanvas(960, 720), g = c.getContext('2d');
  let gr = g.createLinearGradient(0, 0, 0, 720); gr.addColorStop(0, '#f2c58a'); gr.addColorStop(0.55, '#c58a6a'); gr.addColorStop(1, '#3a3530'); g.fillStyle = gr; g.fillRect(0, 0, 960, 720);
  g.fillStyle = '#2a2622'; g.beginPath(); g.moveTo(0, 480); g.lineTo(220, 330); g.lineTo(420, 420); g.lineTo(640, 300); g.lineTo(960, 450); g.lineTo(960, 720); g.lineTo(0, 720); g.fill();
  g.fillStyle = 'rgba(255,240,200,.8)'; g.beginPath(); g.arc(720, 250, 55, 0, Math.PI * 2); g.fill(); return c; })();

function drop(g, o, t, draw) {
  const p = (t - o.drop) / 0.6; if (p <= 0) return;
  const lift = 1 - clamp(p / 0.75) ** 2;
  g.save(); g.translate(o.x, o.y - 50 * lift); g.rotate(o.rot + 0.1 * lift); g.scale(1 + 0.3 * lift, 1 + 0.3 * lift); g.globalAlpha = clamp(p / 0.2);
  g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 20 + 60 * lift; g.shadowOffsetY = 12 + 40 * lift;
  g.fillStyle = '#f4efe6'; g.fillRect(-o.w / 2, -o.h / 2, o.w, o.h); g.shadowColor = 'transparent';
  draw(g); g.restore();
}
const c = createCanvas(W, H), g = c.getContext('2d');
function frame(t) {
  const [cx, cy, lz] = camera(t), z = Math.exp(lz);
  const sx = 3 * Math.sin(t * 0.8) + 1.5 * Math.sin(t * 2.1), sy = 2.5 * Math.sin(t * 0.9 + 1);
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#1a120c'; g.fillRect(0, 0, W, H);
  g.translate(W / 2 + sx, H / 2 + sy); g.scale(z, z); g.translate(-cx, -cy);
  // board
  g.fillStyle = '#b98b58'; g.fillRect(-2000, -1200, 4000, 2400);
  g.fillStyle = 'rgba(80,50,25,.25)'; for (let x = -1950; x < 2000; x += 60) for (let y = -1150; y < 1200; y += 60) { g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
  // red string draws on between the two places
  const sp = easeOut(clamp((t - CUES.string_draw) / 0.9));
  g.strokeStyle = '#c0281e'; g.lineWidth = 6; g.beginPath(); g.moveTo(QUARRY.x, QUARRY.y); g.lineTo(lerp(QUARRY.x, MILL.x, sp), lerp(QUARRY.y, MILL.y, sp)); g.stroke();
  for (const P of [QUARRY, MILL]) {
    g.fillStyle = '#c0281e'; g.beginPath(); g.arc(P.x, P.y, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2b1d12'; g.font = 'bold 64px "Futura"'; g.textAlign = 'center'; g.fillText(P.label, P.x, P.y - 40);
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = `rgba(10,6,3,${heroDim('map', t)})`; g.fillRect(0, 0, W, H);
  g.translate(W / 2 + sx, H / 2 + sy); g.scale(z, z); g.translate(-cx, -cy);
  drop(g, PHOTO, t, g => { g.drawImage(photoImg, -PHOTO.w / 2 + 24, -PHOTO.h / 2 + 24, PHOTO.w - 48, PHOTO.h - 90);
    g.fillStyle = `rgba(10,6,3,${heroDim('photo', t)})`; g.fillRect(-PHOTO.w / 2, -PHOTO.h / 2, PHOTO.w, PHOTO.h); });
  drop(g, NOTE, t, g => {
    g.font = 'bold 78px "Bradley Hand"'; g.fillStyle = '#1b2547'; g.textAlign = 'left';
    const words = NOTE.text.split(' '); let x = -NOTE.w / 2 + 50;
    words.forEach((w, i) => { const ww = g.measureText(w).width, p = clamp((t - CUES.note_words[i]) / 0.3);
      if (p > 0) { g.save(); g.beginPath(); g.rect(x - 4, -80, (ww + 8) * easeOut(p), 140); g.clip(); g.fillText(w, x, 20); g.restore(); }
      x += ww + g.measureText(' ').width; });
    g.fillStyle = `rgba(10,6,3,${heroDim('note', t)})`; g.fillRect(-NOTE.w / 2, -NOTE.h / 2, NOTE.w, NOTE.h); });
  // vignette + fade
  g.setTransform(1, 0, 0, 1, 0, 0);
  const v = g.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.65); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.55)'); g.fillStyle = v; g.fillRect(0, 0, W, H);
  const f = smooth(0, 0.6, t) * (1 - smooth(9.4, 10, t)); if (f < 1) { g.fillStyle = `rgba(0,0,0,${1 - f})`; g.fillRect(0, 0, W, H); }
}
if (require.main === module) {
  const ff = spawn(FF, ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', FPS, '-i', '-', '-i', __dirname + '/narration.wav', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', 'explainer.mp4'], { stdio: ['pipe', 'ignore', 'inherit'] });
  (async () => { for (let f = 0; f < DUR * FPS; f++) { frame(f / FPS); if (!ff.stdin.write(c.data())) await new Promise(r => ff.stdin.once('drain', r)); } ff.stdin.end(); })();
}
module.exports = { frame, camera, CUES, HOLDS, QUARRY, MILL, PHOTO, NOTE, W, H, FPS, DUR, canvas: c };
