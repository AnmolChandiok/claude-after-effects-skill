// 6-second title card rendered with @napi-rs/canvas + ffmpeg (1920x1080, 30fps).
// node title_card.js  ->  title_card.mp4
const { createCanvas } = require('@napi-rs/canvas');
const { spawn } = require('child_process');
const W = 1920, H = 1080, FPS = 30, DUR = 6;
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const c = createCanvas(W, H), g = c.getContext('2d');
function frame(t) {
  const zoom = 1 + 0.08 * ease(clamp(t / DUR));                // slow push-in
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#101820'; g.fillRect(0, 0, W, H);
  g.translate(W / 2, H / 2); g.scale(zoom, zoom); g.translate(-W / 2, -H / 2);
  // red underline draws on at 1.2s
  const p = ease(clamp((t - 1.2) / 0.8));
  g.strokeStyle = '#e4572e'; g.lineWidth = 10; g.lineCap = 'round';
  g.beginPath(); g.moveTo(560, 640); g.lineTo(560 + 800 * p, 640); g.stroke();
  // title slides up + fades in at 0.4s
  const a = ease(clamp((t - 0.4) / 0.9));
  g.globalAlpha = a; g.fillStyle = '#f5f0e6'; g.font = 'bold 140px "Avenir Next"'; g.textAlign = 'center';
  g.fillText('HARBOUR LIGHTS', W / 2, 600 + 40 * (1 - a));
  // subtitle at 2.4s
  const b = ease(clamp((t - 2.4) / 0.7));
  g.globalAlpha = b; g.font = '48px "Georgia"'; g.fillStyle = '#9fb4c7'; g.fillText('A short film about the coast', W / 2, 740);
  g.globalAlpha = 1;
}
const ff = spawn(require('ffmpeg-static'), ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', FPS, '-i', '-', '-pix_fmt', 'yuv420p', 'title_card.mp4']);
(async () => { for (let f = 0; f < DUR * FPS; f++) { frame(f / FPS); if (!ff.stdin.write(c.data())) await new Promise(r => ff.stdin.once('drain', r)); } ff.stdin.end(); })();
