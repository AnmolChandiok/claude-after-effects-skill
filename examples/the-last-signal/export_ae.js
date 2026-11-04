// Exports The Last Signal as an editable After Effects scene (scene.json + assets),
// using the exact data render.js draws. Then build it with the ae-editable-project skill:
//
//   node export_ae.js --width 3840
//   node skills/ae-editable-project/scripts/make_jsx.js ae/scene.json ae/build.jsx
//   skills/ae-editable-project/scripts/run_in_ae.sh ae/build.jsx "$PWD/ae/The Last Signal.aep"

const fs = require('fs');
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');
const R = require('./render.js');

const OUTDIR = 'ae', ASSETS = path.join(OUTDIR, 'assets');
const K = 2;                     // object precomps are authored at 2x world resolution
const DEG = 180 / Math.PI;
const r3 = v => Math.round(v * 1000) / 1000;
const pt = p => [r3(p[0]), r3(p[1])];
const lerp = (a, b, t) => a + (b - a) * t;

(async () => {
  await R.setup();
  const { W, H, U, DURATION, CUES, OBJ } = R;
  fs.mkdirSync(ASSETS, { recursive: true });

  // ------------------------------------------------------------ raster assets
  const savePng = async (canvas, name) => { fs.writeFileSync(path.join(ASSETS, name), await canvas.encode('png')); return 'assets/' + name; };
  const saveJpg = async (canvas, name) => { fs.writeFileSync(path.join(ASSETS, name), await canvas.encode('jpeg', 92)); return 'assets/' + name; };
  const tiled = (tile, w, h) => { const c = createCanvas(w, h), g = c.getContext('2d'); for (let y = 0; y < h; y += tile.height) for (let x = 0; x < w; x += tile.width) g.drawImage(tile, x, y); return c; };
  const assets = [
    { id: 'keeper', name: 'Keeper photo.png', path: await savePng(R.KEEPER_IMG, 'keeper.png') },
    { id: 'lighthouse', name: 'Lighthouse photo.png', path: await savePng(R.LIGHT_IMG, 'lighthouse.png') },
    { id: 'paper', name: 'Chart paper texture.jpg', path: await saveJpg(tiled(R.PAPER_TILE, 3200, 1800), 'paper.jpg') },
    { id: 'wood', name: 'Desk wood.jpg', path: await saveJpg(tiled(R.WOOD_TILE, 4096, 4096), 'wood.jpg') },
  ];
  for (const [id, f, n] of [['vo', 'vo.wav', 'Voiceover.wav'], ['score', 'score.wav', 'Score + FX.wav']]) {
    fs.copyFileSync(path.join('out/audio', f), path.join(ASSETS, f)); assets.push({ id, name: n, path: 'assets/' + f });
  }

  // ------------------------------------------------------------ keyframe helpers
  // Focus (hero / dim) changes happen over 0.8s around each segment start.
  function focusKeys(id, fn) {
    const keys = []; let prev = fn(R.focus(id, 0));
    keys.push([0, prev, 'hold']);
    for (const [t0] of R.FOCUS.slice(1)) {
      const a = fn(R.focus(id, t0 - 0.4)), b = fn(R.focus(id, t0 + 0.4));
      if (Math.abs(a - b) < 0.5) continue;
      keys.push([r3(t0 - 0.4), r3(a), 50], [r3(t0 + 0.4), r3(b), 50]);
    }
    return keys.length > 1 ? { k: keys } : keys[0][1];
  }
  const dimKeys = id => focusKeys(id, f => R.DIM(f) * 100);

  // ------------------------------------------------------------ camera: keys at every hold start/end,
  // speeds taken from the same curve the renderer uses (influence 1/3 = the renderer's Hermite curve)
  const camAt = t => { const c = R.camera(t); return { x: c.x, y: c.y, s: U * Math.exp(c.lz) * 100, r: c.r * DEG }; };
  const deriv = (t, f) => { const h = 1e-3; const a = camAt(t - h), b = camAt(t + h); return f(a, b) / (2 * h); };
  const holdTimes = R.CAM.flatMap(h => [h.t0, h.t1]);
  const easeAt = (t, f) => { const v = deriv(t, f); return { i: [r3(v), 33.333], o: [r3(v), 33.333] }; };
  const anchorKeys = holdTimes.map(t => { const c = camAt(t); return [r3(t), [r3(c.x), r3(c.y)], easeAt(t, (a, b) => Math.hypot(b.x - a.x, b.y - a.y))]; });
  const rotKeys = holdTimes.map(t => [r3(t), r3(camAt(t).r), easeAt(t, (a, b) => b.r - a.r)]);
  const scaleTimes = [...holdTimes];
  R.CAM.forEach((h, i) => { const n = R.CAM[i + 1]; if (n) for (const q of [0.25, 0.5, 0.75]) scaleTimes.push(h.t1 + (n.t0 - h.t1) * q); });
  scaleTimes.sort((a, b) => a - b);
  const scaleKeys = scaleTimes.map(t => { const s = camAt(t).s; const ds = deriv(t, (a, b) => b.s - a.s); return [r3(t), [r3(s), r3(s)], { i: [[r3(ds), r3(ds)], 33.333], o: [[r3(ds), r3(ds)], 33.333] }]; });

  const impacts = JSON.stringify(R.IMPACTS.map(([t, a, k]) => [r3(t), a, k]));
  const shakeExpr = `// Handheld drift + impact jolts. Tweak with the sliders on this layer.
var a = effect("Handheld amount")("Slider"), k = effect("Impact strength")("Slider") / 100, u = ${U}, t = time;
var x = 3.2*Math.sin(t*0.71+1) + 1.8*Math.sin(t*1.73+2.2) + 0.7*Math.sin(t*3.9+0.4);
var y = 2.6*Math.sin(t*0.83+4) + 1.6*Math.sin(t*1.37+0.7) + 0.6*Math.sin(t*4.3+2);
x *= a; y *= a;
var hits = ${impacts}; // [time, strength px, decay]
for (var i = 0; i < hits.length; i++) if (t > hits[i][0]) { var d = t - hits[i][0], e = k * hits[i][1] * Math.exp(-d * hits[i][2]); y += e * Math.sin(d * 55); x += e * 0.4 * Math.sin(d * 41); }
value + [x * u, y * u];`;
  const rollExpr = `value + effect("Handheld amount")("Slider") * (0.0016*Math.sin(time*0.53+3) + 0.0008*Math.sin(time*1.61)) * ${DEG};`;

  // ------------------------------------------------------------ drop-onto-the-world animation
  // Mirrors dropState(): falls 0.45s with gravity ease, lands, settles.
  function dropTransform(o) {
    const t0 = o.drop, land = r3(t0 + 0.45), fallV = 2 / 0.45; // d/dt of (1 - x^2) at landing, per unit of lift
    const settle = [[0.052, 0.0079], [0.157, -0.0034], [0.262, 0.0015], [0.45, 0]];
    const sc = v => [r3(v * 100 / K), r3(v * 100 / K)];
    return {
      position: { k: [[r3(t0), pt([o.x, o.y - 70]), { o: [0, 66] }], [land, pt([o.x, o.y]), { i: [r3(70 * fallV), 33.333], o: [0, 33.333] }]] },
      scale: { k: [[r3(t0), sc(1.32), { o: [[0, 0], 66] }], [land, sc(1), { i: [[r3(32 * fallV / K), r3(32 * fallV / K)], 33.333], o: [[0, 0], 33.333] }],
        ...settle.map(([dt, v]) => [r3(land + dt), sc(1 + v), 50])] },
      rotation: { k: [[r3(t0), r3((o.rot + 0.11) * DEG), { o: [0, 66] }], [land, r3(o.rot * DEG), { i: [r3(0.11 * DEG * fallV), 33.333], o: [0, 33.333] }]] },
      opacity: { k: [[r3(t0), 0, 'linear'], [r3(t0 + 0.135), 100, 'linear']] },
    };
  }
  // contact shadow that lifts with the object (inside each object precomp)
  function shadowLayer(o, cw, ch, maskShape) {
    const t0 = o.drop, land = r3(t0 + 0.45);
    const at = L => ({ off: [(5 + 30 * L) * K, (10 + 60 * L) * K], blur: (14 + 90 * L) * K * 0.9, op: (0.5 - 0.15 * L) * 100 });
    const hi = at(1), lo = at(0), pad = 400;
    const c = [cw * K / 2, ch * K / 2];
    return {
      id: 'shadow', type: 'solid', name: 'Shadow', color: [0, 0, 0], width: cw * K + pad * 2, height: ch * K + pad * 2,
      masks: [{ name: 'Object shape', shape: offsetShape(maskShape, pad, pad) }],
      transform: {
        position: { k: [[r3(t0), pt([c[0] + hi.off[0], c[1] + hi.off[1]]), { o: [0, 66] }], [land, pt([c[0] + lo.off[0], c[1] + lo.off[1]]), 33.333]] },
        opacity: { k: [[r3(t0), r3(hi.op), { o: [0, 66] }], [land, r3(lo.op), 33.333]] },
      },
      effects: [{ match: 'ADBE Gaussian Blur 2', name: 'Softness', props: { 'Blurriness': { k: [[r3(t0), r3(hi.blur), { o: [0, 66] }], [land, r3(lo.blur), 33.333]] }, 'Repeat Edge Pixels': 0 } }],
      comment: 'Contact shadow. Keys follow the drop: high and soft while falling, tight on landing.',
    };
  }
  const offsetShape = (s, dx, dy) => s.type === 'rect' ? { ...s, x: s.x + dx, y: s.y + dy } : { ...s, points: s.points.map(p => [r3(p[0] + dx), r3(p[1] + dy)]) };
  const dimLayer = id => ({ id: 'dim', type: 'solid', name: 'Dim (hero focus)', color: [0.047, 0.031, 0.02], preserveTransparency: true, transform: { opacity: dimKeys(id) }, comment: 'Darkens this object when it is not the hero. 0% = hero.' });

  // object precomp coordinates: local (0,0) = object centre; comp pixels = (local + size/2) * K
  const L2 = (cw, ch) => (x, y) => [r3((x + cw / 2) * K), r3((y + ch / 2) * K)];

  // ------------------------------------------------------------ CHART precomp (world -> +3200,+1800)
  const C = R.CHART, cx = x => r3(x - C.x), cy = y => r3(y - C.y), cp = p => [cx(p[0]), cy(p[1])];
  const gridPaths = [];
  for (let x = C.x + 400; x < C.x + C.w; x += 400) gridPaths.push({ type: 'path', closed: false, points: [cp([x, C.y]), cp([x, C.y + C.h])] });
  for (let y = C.y + 400; y < C.y + C.h; y += 400) gridPaths.push({ type: 'path', closed: false, points: [cp([C.x, y]), cp([C.x + C.w, y])] });
  const coast = R.COAST.filter((_, i) => i % 2 === 0).map(cp);
  const minX = Math.min(...R.COAST.map(p => p[0])), maxX = Math.max(...R.COAST.map(p => p[0]));
  const hatch = [];
  for (let k = -6000; k < 6000; k += 34) {
    const x0 = k, x1 = k + 3000; if (x1 < minX - 3000 || x0 > maxX) continue;
    if (x1 < minX || x0 > maxX + 0) { /* still may cross land diagonally */ }
    hatch.push({ type: 'path', closed: false, points: [cp([x0, -3000]), cp([x1, 3000])] });
  }
  const reef = R.REEF.flatMap(([x, y]) => [{ type: 'path', closed: false, points: [cp([x - 12, y]), cp([x + 12, y])] }, { type: 'path', closed: false, points: [cp([x, y - 12]), cp([x, y + 12])] }]);
  const chartComp = {
    id: 'chart', name: 'Chart (world)', width: C.w, height: C.h, duration: DURATION, fps: R.FPS, layers: [
      { id: 'base', type: 'solid', name: 'Paper base', color: '#eadcba' },
      { id: 'tex', type: 'image', asset: 'paper', name: 'Paper texture', width: C.w, height: C.h, transform: { position: [C.w / 2, C.h / 2], opacity: 90 } },
      { id: 'tint', type: 'solid', name: 'Paper tint', color: [190, 175, 140], transform: { opacity: 10 } },
      { id: 'grid', type: 'shape', name: 'Grid', groups: [{ name: 'Grid lines', paths: gridPaths, stroke: { color: [110, 80, 50], width: 3, opacity: 16 } }] },
      { id: 'contours', type: 'shape', name: 'Depth contours', groups: R.CONTOURS.map((pts, i) => ({ name: `Contour ${i + 1}`, paths: [{ type: 'path', points: pts.filter((_, j) => j % 2 === 0).map(cp) }], stroke: { color: [70, 105, 120], width: 4, opacity: r3((0.42 - i * 0.08) * 100), dash: i === 3 ? [18, 14] : undefined } })) },
      { id: 'land', type: 'shape', name: 'Land', groups: [{ name: 'Island', paths: [{ type: 'path', points: coast }], fill: { color: '#d4bd8e' } }] },
      { id: 'hatch', type: 'shape', name: 'Land hatching', matte: { layer: 'landMatte', type: 'alpha' }, groups: [{ name: 'Hatch', paths: hatch, stroke: { color: [120, 90, 50], width: 3, opacity: 22 } }] },
      { id: 'landMatte', type: 'shape', name: 'Land matte (for hatching)', enabled: false, groups: [{ name: 'Island', paths: [{ type: 'path', points: coast }], fill: { color: '#ffffff' } }] },
      { id: 'coast', type: 'shape', name: 'Coastline', groups: [{ name: 'Coast', paths: [{ type: 'path', points: coast }], stroke: { color: '#5a3f24', width: 6, join: 'round' } }] },
      { id: 'reef', type: 'shape', name: 'Reef', groups: [{ name: 'Reef crosses', paths: reef, stroke: { color: [60, 70, 80], width: 5, opacity: 70 } }] },
      { id: 'frame', type: 'shape', name: 'Chart frame', groups: [
        { name: 'Outer rule', paths: [{ type: 'rect', x: 90, y: 90, w: C.w - 180, h: C.h - 180 }], stroke: { color: [70, 50, 30], width: 8, opacity: 75 } },
        { name: 'Inner rule', paths: [{ type: 'rect', x: 115, y: 115, w: C.w - 230, h: C.h - 230 }], stroke: { color: [70, 50, 30], width: 3, opacity: 75 } }] },
      { id: 'aged', type: 'solid', name: 'Aged edges', color: [90, 55, 20], masks: [{ shape: { type: 'ellipse', cx: C.w / 2, cy: C.h / 2, rx: 3100, ry: 3100 }, inverted: true, feather: 2400 }], transform: { opacity: 35 } },
    ],
  };

  // ------------------------------------------------------------ KEEPER PRINT
  const kp = OBJ.keeper, kL = L2(kp.w, kp.h), kiw = kp.w - 60, kih = kiw * 1.04, kiy = -kp.h / 2 + 30;
  const keeperComp = {
    id: 'keeperPrint', name: 'Keeper print', width: kp.w * K, height: kp.h * K, duration: DURATION, fps: R.FPS, layers: [
      shadowLayer(kp, kp.w, kp.h, { type: 'rect', x: 0, y: 0, w: kp.w * K, h: kp.h * K }),
      { id: 'border', type: 'solid', name: 'Print border', color: '#f4efe4', effects: [{ match: 'ADBE Ramp', name: 'Paper tone', props: { 'Start of Ramp': [0, 0], 'Start Color': '#f4efe4', 'End of Ramp': [kp.w * K, kp.h * K], 'End Color': '#ddd4c2' } }] },
      { id: 'photo', type: 'image', asset: 'keeper', name: 'PHOTO — replace me', width: kiw * K, height: kih * K, transform: { position: kL(0, kiy + kih / 2) }, comment: 'Swap in the real photo: select the asset in the Project panel, Alt/Option-drag the new file onto it.' },
      { id: 'caption', type: 'text', name: 'Caption', text: 'Elias Marr', font: 'BradleyHandITCTT-Bold', size: 64 * K, color: '#1f2a48', justify: 'center', transform: { position: kL(0, kp.h / 2 - 42) }, reveal: { times: [CUES.caption, CUES.caption + 0.4], dur: 0.4 } },
      dimLayer('keeper'),
    ],
  };

  // ------------------------------------------------------------ LIGHTHOUSE PRINT (+ nested photo with beam)
  const lh = OBJ.lighthouse, lL = L2(lh.w, lh.h), liw = lh.w - 56, lih = liw * 1160 / 1600, liy = -lh.h / 2 + 28;
  const PW = liw * K, PH = lih * K, lx = PW * R.LANTERN[0], ly = PH * R.LANTERN[1], len = PW * 1.1;
  const relightOn = (peak) => ({ k: [[r3(CUES.relight - 0.1), 0], [r3(CUES.relight + 0.6), peak, 50]], expr: `time > ${r3(CUES.relight)} ? value * (0.9 + 0.1 * Math.sin(time * 7)) : value;` });
  const beam = (dir) => {
    const sp = 0.09, a1 = -sp, a2 = sp; // pointing right before rotation
    return {
      id: 'beam' + dir, type: 'solid', name: dir < 0 ? 'Beam left' : 'Beam right', color: '#ffdc96', width: len * 2, height: len * 2, blend: 'add',
      masks: [{ shape: { type: 'path', points: [[len, len], [len + Math.cos(a1) * len * dir, len + Math.sin(a1) * len], [len + Math.cos(a2) * len * dir, len + Math.sin(a2) * len]].map(pt) }, feather: 30 }],
      effects: [{ match: 'ADBE Ramp', name: 'Falloff', props: { 'Start of Ramp': [len, len], 'Start Color': '#ffdc96', 'End of Ramp': [len + len * dir, len], 'End Color': '#000000' } }],
      transform: { anchor: [len, len], position: pt([lx, ly]), opacity: relightOn(55) },
      expr: { 'ADBE Rotate Z': `value + Math.sin((time - ${r3(CUES.relight)}) * 0.7) * 0.18 * ${r3(DEG)};` },
    };
  };
  const lightPhotoComp = {
    id: 'lightPhoto', name: 'Lighthouse photo (with beam)', width: PW, height: PH, duration: DURATION, fps: R.FPS, layers: [
      { id: 'photo', type: 'image', asset: 'lighthouse', name: 'PHOTO — replace me', width: PW, height: PH, transform: { position: [PW / 2, PH / 2] } },
      beam(-1), beam(1),
      { id: 'lantern', type: 'solid', name: 'Lantern glow', color: '#ffe6b4', width: 600, height: 600, blend: 'add', masks: [{ shape: { type: 'ellipse', cx: 300, cy: 300, rx: 150, ry: 150 }, feather: 220 }], transform: { position: pt([lx, ly]), opacity: relightOn(100) } },
    ],
  };
  const lighthouseComp = {
    id: 'lighthousePrint', name: 'Lighthouse print', width: lh.w * K, height: lh.h * K, duration: DURATION, fps: R.FPS, layers: [
      shadowLayer(lh, lh.w, lh.h, { type: 'rect', x: 0, y: 0, w: lh.w * K, h: lh.h * K }),
      { id: 'border', type: 'solid', name: 'Print border', color: '#efe9dd' },
      { id: 'photo', type: 'precomp', comp: 'lightPhoto', name: 'Lighthouse photo (with beam)', transform: { position: lL(0, liy + lih / 2) } },
      dimLayer('lighthouse'),
    ],
  };

  // ------------------------------------------------------------ LOGBOOK
  const lg = OBJ.log, LW = lg.w + 40, LH = lg.h + 40, gL = L2(LW, LH);
  const rules = [], scribbles = [];
  for (let i = 0; i < 12; i++) { const y = R.ROW(i) + 10; rules.push({ type: 'path', closed: false, points: [gL(-lg.w / 2 + 50, y), gL(-30, y)] }, { type: 'path', closed: false, points: [gL(30, y), gL(lg.w / 2 - 50, y)] }); }
  for (const row of R.LOG_ROWS) {
    if (row.side === 1 && row.i >= 3) continue;
    const x0 = row.side === 0 ? -lg.w / 2 + 70 : 60, y = R.ROW(row.i);
    for (const [a, b] of row.words) { const pts = [gL(x0 + a, y)]; for (let x = a + 6; x <= b; x += 6) pts.push(gL(x0 + x, y + Math.sin(x * 0.21 + row.i) * 2.2 - 3 * Math.max(0, Math.sin(x * 0.09 + a)))); scribbles.push({ type: 'path', closed: false, points: pts }); }
  }
  const logComp = {
    id: 'logbook', name: 'Logbook', width: LW * K, height: LH * K, duration: DURATION, fps: R.FPS, layers: [
      shadowLayer(lg, LW, LH, { type: 'rect', x: 0, y: 0, w: LW * K, h: LH * K }),
      { id: 'cover', type: 'shape', name: 'Cover', groups: [{ name: 'Leather', paths: [{ type: 'rect', x: 0, y: 0, w: LW * K, h: LH * K, r: 18 * K }], fill: { color: '#4a2c1c' } }] },
      { id: 'pages', type: 'shape', name: 'Pages', groups: [
        { name: 'Left page', paths: [{ type: 'rect', x: gL(-lg.w / 2 + 6, 0)[0], y: gL(0, -lg.h / 2 + 6)[1], w: (lg.w / 2 - 10) * K, h: (lg.h - 12) * K }], fill: { color: '#ebe1ca' } },
        { name: 'Right page', paths: [{ type: 'rect', x: gL(4, 0)[0], y: gL(0, -lg.h / 2 + 6)[1], w: (lg.w / 2 - 10) * K, h: (lg.h - 12) * K }], fill: { color: '#ebe1ca' } }] },
      { id: 'rules', type: 'shape', name: 'Ruled lines', groups: [{ name: 'Rules', paths: rules, stroke: { color: [80, 110, 150], width: 2 * K, opacity: 22 } }] },
      { id: 'scribbles', type: 'shape', name: 'Old entries (unreadable on purpose)', groups: [{ name: 'Lines', paths: scribbles, stroke: { color: [90, 75, 60], width: 7 * K, opacity: 22, cap: 'round', join: 'round' } }] },
      ...CUES.entry.map(([line, times], li) => ({ id: 'entry' + li, type: 'text', name: `Entry line ${li + 1}`, text: line, font: 'BradleyHandITCTT-Bold', size: 58 * K, color: '#1b2547', justify: 'left', transform: { position: gL(70, R.ROW(4 + li * 1.5) + 4) }, reveal: { times, dur: 0.28 } })),
      { id: 'spine', type: 'solid', name: 'Spine shadow', color: [40, 25, 10], width: 80 * K, height: lg.h * K, masks: [{ shape: { type: 'rect', x: 20 * K, y: 0, w: 40 * K, h: lg.h * K }, feather: [40 * K, 0] }], transform: { position: gL(0, 0), opacity: 35 } },
      dimLayer('log'),
    ],
  };

  // ------------------------------------------------------------ GAZETTE
  const pp = OBJ.paper, gz = L2(pp.w, pp.h), edge = R.PAPER_EDGE.map(p => gz(p[0], p[1]));
  const hs = R.HEAD_SIZES, colW = (pp.w - 90 - 60) / 3, top = -pp.h / 2 + 470, colLines = [];
  R.PAPER_COLS.forEach((rows, c) => rows.forEach((f, i) => { const y = top + (c < 2 ? 330 : 0) + i * 26; if (y > pp.h / 2 - 50 || !f) return; const [x, yy] = gz(-pp.w / 2 + 45 + c * (colW + 30), y); colLines.push({ type: 'rect', x, y: yy, w: colW * f * K, h: 10 * K }); }));
  const st = CUES.stamp, s100 = 100;
  const gazetteComp = {
    id: 'gazette', name: 'Harbour Gazette clipping', width: pp.w * K, height: pp.h * K, duration: DURATION, fps: R.FPS, layers: [
      shadowLayer(pp, pp.w, pp.h, { type: 'path', points: edge }),
      { id: 'paper', type: 'shape', name: 'Newsprint (torn edge)', groups: [{ name: 'Paper', paths: [{ type: 'path', points: edge }], fill: { color: '#e4d8bc' } }] },
      { id: 'mast', type: 'text', name: 'Masthead', text: 'The Harbour Gazette', font: 'BodoniSvtyTwoITCTT-Bold', size: r3(hs.mast * K), color: '#1d1712', justify: 'center', transform: { position: gz(0, -pp.h / 2 + 125) } },
      { id: 'rulesG', type: 'shape', name: 'Masthead rules', groups: [{ name: 'Rules', paths: [{ type: 'rect', x: gz(-pp.w / 2 + 45, 0)[0], y: gz(0, -pp.h / 2 + 152)[1], w: (pp.w - 90) * K, h: 6 * K }, { type: 'rect', x: gz(-pp.w / 2 + 45, 0)[0], y: gz(0, -pp.h / 2 + 164)[1], w: (pp.w - 90) * K, h: 2 * K }], fill: { color: '#1d1712' } }] },
      { id: 'photoBlock', type: 'shape', name: 'Photo block', groups: [{ name: 'Block', paths: [{ type: 'rect', x: gz(-pp.w / 2 + 45, 0)[0], y: gz(0, top)[1], w: (colW * 2 + 30) * K, h: 300 * K }], fill: { color: [60, 50, 40], opacity: 28 } }] },
      { id: 'columns', type: 'shape', name: 'Column text (soft grey lines)', groups: [{ name: 'Lines', paths: colLines, fill: { color: [70, 60, 50], opacity: 26 } }] },
      { id: 'headline', type: 'text', name: 'HEADLINE (stamps on "All")', text: 'ALL HANDS\rSAVED.', font: 'AvenirNextCondensed-Heavy', size: r3(hs.head * K), leading: r3(hs.head * 0.86 * K), color: '#1d1712', justify: 'center',
        transform: { anchor: [0, 30 * K], position: gz(0, -300),
          scale: { k: [[r3(st), [190 * s100 / 100, 190], { o: [[0, 0], 75] }], [r3(st + 0.13), [100, 100], { i: [[-1500, -1500], 20], o: [[0, 0], 33] }], [r3(st + 0.19), [102.5, 102.5], 50], [r3(st + 0.26), [99.3, 99.3], 50], [r3(st + 0.36), [100, 100], 50]] },
          opacity: { k: [[r3(st), 0, 'linear'], [r3(st + 0.08), 100, 'linear']] } } },
      dimLayer('paper'),
    ],
  };

  // ------------------------------------------------------------ KESTREL POINT label, light, ink circle (world layers)
  const T = R.TIP, lw = R.labelW, lab = R.LABEL;
  const q2c = (p0, q, p1) => [[(q[0] - p0[0]) * 2 / 3, (q[1] - p0[1]) * 2 / 3], [(q[0] - p1[0]) * 2 / 3, (q[1] - p1[1]) * 2 / 3]];
  const v0 = T, v1 = [T[0] + 18, T[1] - 110], qa = [T[0] + 55, T[1] - 90], qb = [T[0] - 10, T[1] - 70];
  const [o0, i1] = q2c(v0, qa, v1), [o1, i0] = q2c(v1, qb, v0);
  const flare = { type: 'path', points: [pt(v0), pt(v1)], outTangents: [pt(o0), pt(o1)], inTangents: [pt(i0), pt(i1)] };
  const circ = []; { const ccx = lab.x + lw / 2, ccy = lab.y - lab.size * 0.36, rx = lw / 2 + 70, ry = lab.size * 1.05;
    for (let a = 0; a <= Math.PI * 2 * 1.09; a += 0.05) { const th = -2.2 + a, k = 1 + a / (Math.PI * 2) * 0.06 + 0.02 * Math.sin(th * 3 + 1); circ.push(pt([ccx + Math.cos(th) * rx * k, ccy + Math.sin(th) * ry * k - a * 3])); } }
  const lightOp = { k: [[0, 100, 'hold']] };
  for (let t = CUES.dark; t < CUES.dark + 0.5; t += 1 / R.FPS) lightOp.k.push([r3(t), r3(R.lightLevel(t) * 100), 'hold']);
  lightOp.k.push([r3(CUES.dark + 0.5), 0, 'hold'], [r3(CUES.relight), 0], [r3(CUES.relight + 0.7), 100, 50]);
  lightOp.k.forEach(k => { k[1] = r3(k[1] * 0.55); });
  lightOp.expr = `time > ${r3(CUES.relight)} ? value * (0.92 + 0.08 * Math.sin(time * 9)) : value;`;

  // ------------------------------------------------------------ MAIN comp
  const objLayer = (id, comp, o, name) => ({ id, type: 'precomp', comp, name, parent: 'cam', collapse: true, motionBlur: true, transform: dropTransform(o), comment: 'Drop-in: position/scale/rotation/opacity keys. Edit the contents inside the precomp.' });
  const tp0 = CUES.title, tp1 = CUES.title + 1.2;
  const r0 = (H * 0.35 + W * 0.62) / 2;
  const main = {
    id: 'main', name: 'The Last Signal — MAIN', main: true, width: W, height: H, duration: DURATION, fps: R.FPS, bg: '#0c0805', motionBlur: { shutter: 180 },
    markers: R.LINES.map(l => ({ t: l.t, dur: r3(l.end - l.t), text: l.text })),
    layers: [
      { id: 'desk', type: 'image', asset: 'wood', name: 'Desk', parent: 'cam', width: 18000, height: 18000, transform: { position: [0, 0] }, motionBlur: true },
      { id: 'chartShadow', type: 'solid', name: 'Chart shadow', color: [0, 0, 0], width: C.w, height: C.h, parent: 'cam', transform: { position: [0, 20], opacity: 60 }, effects: [{ match: 'ADBE Gaussian Blur 2', props: { 'Blurriness': 60 } }] },
      { id: 'chart', type: 'precomp', comp: 'chart', name: 'Chart (world)', parent: 'cam', collapse: true, motionBlur: true, transform: { position: [0, 0] } },
      { id: 'mapDim', type: 'solid', name: 'Map dim (hero focus)', color: [0.047, 0.031, 0.02], transform: { opacity: dimKeys('map') }, comment: 'Dims the chart when an object is the hero.' },
      { id: 'labelText', type: 'text', name: 'KESTREL POINT', text: 'KESTREL POINT', font: 'Didot', size: lab.size, tracking: lab.spacing * 1000, color: [58, 40, 23], justify: 'left', parent: 'cam', motionBlur: true, transform: { position: pt([lab.x, lab.y]), opacity: focusKeys('label', f => lerp(45, 100, f)) } },
      { id: 'flare', type: 'shape', name: 'Chart light symbol', parent: 'cam', motionBlur: true, transform: { opacity: focusKeys('label', f => lerp(41, 100, f)) }, groups: [
        { name: 'Flare', paths: [flare], fill: { color: [150, 45, 40], opacity: 85 } },
        { name: 'Dot', paths: [{ type: 'ellipse', cx: T[0], cy: T[1], rx: 9, ry: 9 }], fill: { color: '#2a1a10' } }] },
      { id: 'lightGlow', type: 'solid', name: 'Lighthouse glow (goes dark / relights)', color: '#ffd68c', width: 700, height: 700, blend: 'add', parent: 'cam', motionBlur: true, masks: [{ shape: { type: 'ellipse', cx: 350, cy: 350, rx: 150, ry: 150 }, feather: 260 }], transform: { position: pt(T), opacity: lightOp } },
      { id: 'circle', type: 'shape', name: 'Ink circle (draws on "Kestrel Point")', parent: 'cam', motionBlur: true, transform: { opacity: focusKeys('label', f => lerp(38, 100, f)) },
        groups: [{ name: 'Circle', paths: [{ type: 'path', closed: false, points: circ }], stroke: { color: [168, 36, 26], width: 8, cap: 'round', join: 'round' }, trim: { start: 0, end: { k: [[r3(CUES.circle), 0, { o: [0, 60] }], [r3(CUES.circle + 0.65), 100, { i: [0, 60] }]] } } }] },
      objLayer('keeper', 'keeperPrint', OBJ.keeper, 'Keeper print'),
      objLayer('log', 'logbook', OBJ.log, 'Logbook'),
      objLayer('paper', 'gazette', OBJ.paper, 'Harbour Gazette clipping'),
      objLayer('lighthouse', 'lighthousePrint', OBJ.lighthouse, 'Lighthouse print'),
      { id: 'titleBand', type: 'solid', name: 'Title band', color: [8, 5, 3], masks: [{ shape: { type: 'rect', x: -50, y: H * 0.37, w: W + 100, h: H * 0.26 }, feather: [0, H * 0.22] }], transform: { opacity: { k: [[r3(tp0), 0], [r3(tp1), 55]] } } },
      { id: 'title', type: 'text', name: 'TITLE', text: 'THE LAST SIGNAL', font: 'Didot', size: r3(112 * U), color: '#f2e8d5', justify: 'center', tracking: { k: [[r3(tp0), 220], [r3(tp1), 280]] }, transform: { position: [W / 2, r3(H / 2 + 38 * U)], opacity: { k: [[r3(tp0), 0], [r3(tp1), 100]] } } },
      { id: 'glow', type: 'adjustment', name: 'LOOK — Soft glow', effects: [{ match: 'ADBE Glo2', props: { 'Glow Threshold': 215, 'Glow Radius': r3(30 * U), 'Glow Intensity': 0.2 } }] },
      { id: 'grain', type: 'adjustment', name: 'LOOK — Film grain', effects: [{ match: 'ADBE Noise', props: { 'Amount of Noise': 7, 'Noise Type': 0 } }] },
      { id: 'vignette', type: 'solid', name: 'LOOK — Vignette', color: [0, 0, 0], masks: [{ shape: { type: 'ellipse', cx: W / 2, cy: H / 2, rx: r0, ry: r0 }, inverted: true, feather: r3(W * 0.62 - H * 0.35) }], transform: { opacity: 62 } },
      { id: 'fade', type: 'solid', name: 'Fade in / out', color: [0, 0, 0], transform: { opacity: { k: [[0, 100], [0.9, 0], [r3(CUES.fadeOut), 0], [DURATION, 100]] } } },
      { id: 'vo', type: 'audio', asset: 'vo', name: 'Voiceover', level: 2.7 },
      { id: 'music', type: 'audio', asset: 'score', name: 'Score + FX', level: 2.7 },
      { id: 'cam', type: 'null', name: 'CAMERA (move me)', label: 2,
        effects: [{ match: 'ADBE Slider Control', name: 'Handheld amount', props: { 'Slider': 1 } }, { match: 'ADBE Slider Control', name: 'Impact strength', props: { 'Slider': 100 } }],
        transform: { anchor: { k: anchorKeys }, position: [W / 2, H / 2], scale: { k: scaleKeys }, rotation: { k: rotKeys } },
        expr: { 'ADBE Position': shakeExpr, 'ADBE Rotate Z': rollExpr },
        comment: 'The whole camera. Anchor Point = where the camera looks (world coords). Scale = zoom. Rotation = roll. Every world layer is parented here.' },
    ],
  };

  const scene = {
    project: { output: 'The Last Signal.aep', stills: [3.9, 7.5, 13, 17.3, 27.55, 38.4, 42.5], stillsDir: 'check' },
    assets,
    comps: [chartComp, keeperComp, lightPhotoComp, lighthouseComp, logComp, gazetteComp, main],
  };
  fs.writeFileSync(path.join(OUTDIR, 'scene.json'), JSON.stringify(scene, null, 1));
  console.log('wrote', path.join(OUTDIR, 'scene.json'), scene.comps.map(c => `${c.name}: ${c.layers.length}`).join(', '));
})().catch(e => { console.error(e); process.exit(1); });
