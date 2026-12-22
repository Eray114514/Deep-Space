// Landings, take-offs and recalls as contact sheets and curves, for judging
// whether the ship moves like something heavy.
//   node tools/landing-sequence.js [--scenes meadow100,launch] [--out dir]
//     [--live dir] [--idle 600] [--width 1280] [--height 720] [--query a=b]
//   --live keeps the game open and answers 1.json, 2.json ... from that directory
//     until a file named quit: { "scenes": ["desert100"], "out": "dir",
//     "reload": true, "eval": "js", "every": 0.25, "until": 16 }
// The game is stepped at a fixed 1/32 s, so the same scene repeats exactly.
// Writes <out>/<scene>-N.jpg, <scene>-curve.png and <scene>.json.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { measurePasses } from './webgpu-world/pass-timings.js';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const DT = 1 / 32;
const width = Number(arg('width', 1280)), height = Number(arg('height', 720));
const MEADOW = [0.12398, -0.681896, -0.720865], FOREST = [0.642321, 0.336336, 0.688696];
const DESERT = [0.294541, 0.504677, -0.811509], COAST = [-0.222016, 0.367213, 0.903252];
// `do`: what is started; `over`: what the place has to be; `speed`: metres per second ahead
const SCENES = {
  meadow100: { dir: MEADOW, over: 'open', metres: 100, sun: 34 },
  meadow20: { dir: MEADOW, over: 'open', metres: 20, sun: 34 },
  meadow60: { dir: MEADOW, over: 'open', metres: 90, speed: 60, sun: 34 },
  desert100: { dir: DESERT, over: 'bare', metres: 100, sun: 30 },
  desertlow: { dir: DESERT, over: 'bare', metres: 60, sun: 12 },
  forest100: { dir: FOREST, over: 'wood', metres: 100, sun: 38 },
  sea100: { dir: COAST, over: 'water', metres: 100, sun: 34 },
  moon100: { body: 'moon', dir: [0.3, 0.45, -0.84], over: 'open', metres: 100, sun: 28 },
  night100: { dir: MEADOW, over: 'open', metres: 80, sun: -20 },
  snow100: { dir: [0.21, 0.955, 0.2], over: 'open', metres: 90, sun: 20 },
  slope100: { dir: MEADOW, over: 'slope', metres: 80, sun: 34 },
  cockpit100: { dir: MEADOW, over: 'open', metres: 100, sun: 34, view: 'cockpit' },
  launch: { dir: MEADOW, over: 'open', metres: 25, sun: 34, do: 'launch', until: 8 },
  launchdesert: { dir: DESERT, over: 'bare', metres: 25, sun: 30, do: 'launch', until: 8 },
  recall: { dir: MEADOW, over: 'open', sun: 34, do: 'recall', until: 16 },
  recalldesert: { dir: DESERT, over: 'bare', sun: 30, do: 'recall', until: 16 },
};

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
const note = (text) => { if (errors.length < 12 && !errors.includes(text)) { errors.push(text); console.error('ERROR', text); } };
page.on('pageerror', (error) => note(String(error.stack || error).split('\n').slice(0, 4).join(' | ').slice(0, 600)));
page.on('console', (m) => { if (m.text().startsWith('site ')) console.log(m.text()); if (m.type() === 'error' || /validation error|invalid shader|parsing WGSL|error while parsing/i.test(m.text())) note(m.text().slice(0, 900)); });
await page.addInitScript(() => {
  window.NMS_NOLOCK = true;
  const ask = globalThis.GPUAdapter?.prototype.requestDevice;
  if (ask) GPUAdapter.prototype.requestDevice = function (d = {}) { return ask.call(this, this.features.has('timestamp-query') ? { ...d, requiredFeatures: [...new Set([...(d.requiredFeatures || []), 'timestamp-query'])] } : d); };
});

async function boot() {
  const query = `nohero=1&renderer=${arg('renderer', 'webgpu')}&time=0&freeze=1&quality=${arg('quality', 'ultra')}&fsr=native${arg('query', '') ? '&' + arg('query') : ''}`;
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 300000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  await page.evaluate((DT) => {
    NMS.setAdaptiveQualityLocked(true); NMS.setTimeFrozen(true);
    const I = NMS._internals, V = NMS._THREE.Vector3, clock = NMS._THREE.Clock.prototype, own = clock.getDelta;
    const planets = () => I.universe.system.planets;
    const S = window.SEQ = { fixed: false };
    clock.getDelta = function () { const d = own.call(this); return S.held ? 0 : S.fixed ? DT : d; };
    S.find = (p, dir, kind) => {
      let d = new V(...dir).normalize(), east = new V(-d.z, 0, d.x).normalize(), north = new V().crossVectors(d, east);
      if (!kind) return d;
      let best = null;
      // The right sort of country in the sun first, then a level place in it.
      const field = p.weather || p.weatherField, hours = NMS.time().hours ?? NMS.time();
      if (kind !== 'water' && kind !== 'slope') {
        for (let k = 0; k < 500; k++) {
          const m = (kind === 'wood' ? 7000 : 24000) * Math.sqrt(k), a = k * 2.399963, q = d.clone().addScaledVector(east, Math.cos(a) * m / p.R).addScaledVector(north, Math.sin(a) * m / p.R).normalize(), y = p.height(q, p.fullMaxFreq);
          if (p.hasLiquid && y < p.seaLevel + 4) continue;
          const moist = p.landMoisture?.(q) ?? -1, wood = p.woodlandCover?.(q, p.landT(y), moist, p.fullMaxFreq) ?? 0, cover = field?.sample?.(q, hours).coverage ?? 0;
          const off = kind === 'bare' ? Math.max(0, moist + 0.75) * 3 + wood : kind === 'wood' ? Math.abs(wood - 0.8) * 2 : Math.abs(moist - 0.1) + wood * 2;
          const score = off + Math.max(0, cover - 0.25) * 2.4 + k * 0.0012;
          if (!best || score < best.score) best = { score, q, moist, wood, cover };
        }
        if (best) { console.log('site', kind, JSON.stringify([best.moist, best.wood, best.cover].map((v) => +v.toFixed(2)))); d = best.q; east = new V(-d.z, 0, d.x).normalize(); north = new V().crossVectors(d, east); best = null; }
      }
      for (let k = 0; k < 900; k++) {
        const m = (kind === 'water' ? 160 : 70) * Math.sqrt(k), a = k * 2.399963;
        const q = d.clone().addScaledVector(east, Math.cos(a) * m / p.R).addScaledVector(north, Math.sin(a) * m / p.R).normalize(), y = p.height(q, p.fullMaxFreq);
        const deep = p.hasLiquid ? p.seaLevel - y : -99;
        if (kind === 'water') { if (deep > 25) return q; continue; }
        if (deep > -5) continue;
        const e = new V(-q.z, 0, q.x).normalize(), n = new V().crossVectors(q, e), at = (x, z) => p.height(q.clone().addScaledVector(e, x / p.R).addScaledVector(n, z / p.R).normalize(), p.fullMaxFreq);
        const wide = kind === 'slope' ? 14 : 45, tilt = Math.max(Math.hypot(at(14, 0) - at(-14, 0), at(0, 14) - at(0, -14)) / 28, Math.hypot(at(wide, 0) - at(-wide, 0), at(0, wide) - at(0, -wide)) / (2 * wide)), wood = p.woodlandCover?.(q, p.landT(y), p.landMoisture(q), p.fullMaxFreq) ?? 0;
        const score = kind === 'wood' ? Math.abs(wood - 0.8) * 2 + tilt : kind === 'slope' ? Math.abs(tilt - 0.17) * 9 + wood * 2 : wood * 3 + tilt * 9 + k * 0.001;
        if (!best || score < best.score) best = { score, q };
      }
      return best.q;
    };
    S.place = (s) => {
      const list = planets(), i = s.body === 'moon' ? list.findIndex((p) => p.isMoon) : s.body || 0, p = list[i];
      // the weather belongs to the hour, and the hour to the place
      if (s.sun != null) { NMS.teleport(i, 1.01, { dir: s.dir, horizon: true }); NMS.setLocalSunAltitude(i, s.sun); }
      const d = S.find(p, s.dir, s.over), top = Math.max(p.height(d, p.fullMaxFreq), p.hasLiquid ? p.seaLevel : -1e9);
      S.planet = p; S.scene = s;
      const forward = s.forward || new V(-d.z, 0, d.x).normalize().toArray();
      I.shipView.viewMode = s.view || 'chase'; NMS.shipVisible(true);
      if (s.do === 'recall') {
        if (!NMS.landAt(i, d.toArray(), forward)) throw new Error('nowhere to stand');
        if (s.sun != null) NMS.setSunAltitude(i, s.sun);
        NMS.landAt(i, d.toArray(), forward);
      } else {
        const go = () => NMS.teleport(i, (top + s.metres) / p.R, { dir: d.toArray(), horizon: true, pitch: s.pitch ?? 0, forward });
        go(); if (s.sun != null) { NMS.setLocalSunAltitude(i, s.sun); go(); }
      }
      I.shipView.viewMode = s.view || 'chase'; I.shipView.viewBlend = 1; NMS.shipVisible(true); NMS.setTimeFrozen(true);
    };
    const probe = new V(), up = new V(), f = new V();
    S.measure = () => {
      const { ship, nav, camera, shipView } = I, p = S.planet, pos = ship.landingPose ? ship.landingPose.posUniv : probe.copy(nav.pos).add(ship.group.position);
      const l = p.worldPositionToLocal(pos, new V()), r = l.length(); up.copy(l).divideScalar(r);
      const ground = Math.max(p.surfaceRadius(up), p.hasLiquid ? p.seaRadius : 0), q = p.frameOrientation.clone().invert().multiply(ship.landingPose ? ship.landingPose.quat : ship.group.quaternion);
      const right = f.set(1, 0, 0).applyQuaternion(q).dot(up), nose = f.set(0, 0, -1).applyQuaternion(q).dot(up);
      const c = p.worldPositionToLocal(probe.copy(nav.pos).add(camera.position), new V()), cr = c.length();
      const cg = p.surfaceRadius(up.copy(c).divideScalar(cr));
      // lowest corner of the hull and of the shoes over the ground under it
      let gap = 1e9;
      for (const [x, y, z] of [[0, -1.66, -17.7], [0, -1.33, 12.2], [7, -0.9, 18.1], [-7, -0.9, 18.1], [11.9, 0.3, 10.1], [-11.9, 0.3, 10.1]]) { f.set(x, y, z).applyQuaternion(q).add(l); const R = f.length(); gap = Math.min(gap, R - p.surfaceRadius(f.divideScalar(R))); }
      return { state: NMS.stats().state, h: r - ground, x: l.x, y: l.y, z: l.z, pitch: Math.asin(nose) * 57.2958, roll: Math.asin(right) * 57.2958,
        strut: (ship.gearOffsets || [0, 0, 0]).slice(), gear: ship.gearT || 0, power: ship.enginePower, cam: c.distanceTo(l), camH: cr - cg, cx: c.x, cy: c.y, cz: c.z, fov: camera.fov, gap, view: shipView.viewMode, ramp: ship.rampT || 0 };
    };
    // The player hears the ship and turns to it.
    S.gaze = (m) => {
      const w = I.walkCtl, up = new V(m.cx, m.cy, m.cz).normalize(), r = new V(), f = new V(), d = new V(m.x - m.cx, m.y - m.cy, m.z - m.cz).normalize();
      w.frame(up, r, f);
      const off = Math.atan2(d.dot(r), d.dot(f)) - w.yaw;
      w.yaw += Math.atan2(Math.sin(off), Math.cos(off)) * 0.09; w.pitch += (Math.min(0.9, Math.asin(d.dot(up)) * 0.85) - w.pitch) * 0.09;
      return m;
    };
    // Steps the game, keeping every `every`-th picture.
    S.run = async ({ frames, every, first = 0, start = null, w = 480, h = 270, at = null, keys = {}, fine = null }) => {
      const canvas = I.renderer.domElement, small = new OffscreenCanvas(w, h), sc = small.getContext('2d');
      const raf0 = window.requestAnimationFrame, raf = raf0.bind(window), log = [], shots = [], big = {}, slow = [], big2 = new OffscreenCanvas(480, 270), bc = big2.getContext('2d');
      let n = 0, mark = NMS.frame(), end; const done = new Promise((r) => { end = r; });
      S.fixed = true;
      const after = () => {
        if (n === 0) start?.();
        else {
          log.push(S.measure()); if (S.scene.do === 'recall') S.gaze(log.at(-1));
          if (n > first && (n - 1 - first) % every === 0) { sc.drawImage(canvas, 0, 0, w, h); shots.push(small.convertToBlob({ type: 'image/jpeg', quality: 0.86 })); }
          if (fine && n > fine[0] && n <= fine[1] && (n - 1 - fine[0]) % fine[2] === 0) { bc.drawImage(canvas, 0, 0, 480, 270); slow.push(big2.convertToBlob({ type: 'image/jpeg', quality: 0.9 })); }
          if (at?.includes(n)) { const o = new OffscreenCanvas(canvas.width, canvas.height); o.getContext('2d').drawImage(canvas, 0, 0); big[n] = o.convertToBlob({ type: 'image/jpeg', quality: 0.92 }); }
          if (keys[n]) window.dispatchEvent(new KeyboardEvent('keydown', { code: keys[n], key: keys[n], bubbles: true }));
        }
        if (++n > frames) end();
      };
      window.requestAnimationFrame = (cb) => raf((t) => { cb(t); if (NMS.frame() !== mark && n <= frames) { mark = NMS.frame(); after(); } });
      await done; window.requestAnimationFrame = raf0; S.fixed = false;
      const text = async (blob) => { const b = new Uint8Array(await (await blob).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
      S.shots = await Promise.all(shots.map(text)); S.fine = await Promise.all(slow.map(text)); S.big = {}; for (const k of Object.keys(big)) S.big[k] = await text(big[k]);
      return log;
    };
  }, DT);
  await page.waitForTimeout(800);
}

const settle = async (seconds = 45) => {
  await page.evaluate(() => NMS.setBuildBudget(45));
  await page.waitForTimeout(500);
  await page.waitForFunction(() => NMS.idle(), null, { timeout: seconds * 1000 }).catch(() => console.log('still building'));
  await page.evaluate(() => NMS.setBuildBudget(0));
  await page.waitForTimeout(500);
};

function curves(log, name) {
  const W = 1400, H = 420, n = log.length, T = n * DT, sx = (i) => 40 + i / n * (W - 60), out = [];
  const v = log.map((s, i) => { const a = log[Math.max(0, i - 1)], b = log[Math.min(n - 1, i + 1)], k = Math.max(1, Math.min(n - 1, i + 1) - Math.max(0, i - 1)); return { sink: -(b.h - a.h) / (k * DT), speed: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (k * DT), cam: Math.hypot(b.cx - a.cx, b.cy - a.cy, b.cz - a.cz) / (k * DT) }; });
  const line = (get, lo, hi, color, w = 1.8) => { out.push(`<polyline fill="none" stroke="${color}" stroke-width="${w}" points="${log.map((s, i) => `${sx(i).toFixed(1)},${(H - 24 - (Math.min(hi, Math.max(lo, get(s, i))) - lo) / (hi - lo) * (H - 60)).toFixed(1)}`).join(' ')}"/>`); };
  out.push(`<rect width="${W}" height="${H}" fill="#111"/>`);
  for (let s = 0; s <= T; s++) out.push(`<line x1="${sx(s / DT)}" x2="${sx(s / DT)}" y1="32" y2="${H - 24}" stroke="#292929"/><text x="${sx(s / DT)}" y="${H - 8}" fill="#888" font-size="12">${s}</text>`);
  const top = Math.max(...log.map((s) => s.h)), fast = Math.max(30, ...v.map((s) => s.speed));
  line((s) => s.h, 0, top, '#4af', 2.4); line((s, i) => v[i].sink, -5, 25, '#6f6'); line((s, i) => v[i].speed, 0, fast, '#fa4'); line((s, i) => v[i].cam, 0, fast, '#a63', 1);
  line((s) => s.pitch, -10, 20, '#f6f'); line((s) => s.roll, -10, 20, '#a7f', 1.2); line((s) => s.strut[1], -0.6, 0.6, '#fff'); line((s) => s.strut[0], -0.6, 0.6, '#999'); line((s) => s.gear, 0, 4, '#5dd', 1.2);
  for (let i = 1; i < n; i++) if (log[i].state !== log[i - 1].state) out.push(`<line x1="${sx(i)}" x2="${sx(i)}" y1="32" y2="${H - 24}" stroke="#d44"/><text x="${sx(i) + 3}" y="46" fill="#d66" font-size="12">${log[i].state}</text>`);
  const key = [['height 0..' + top.toFixed(0), '#4af'], ['sink -5..25', '#6f6'], ['speed 0..' + fast.toFixed(0), '#fa4'], ['camera speed', '#a63'], ['pitch -10..20', '#f6f'], ['roll', '#a7f'], ['main strut ±.6', '#fff'], ['nose strut', '#999'], ['gear', '#5dd']];
  out.push(`<text x="42" y="22" font-size="14" fill="#fff">${name}  ${key.map(([t, c]) => `<tspan fill="${c}">${t}  </tspan>`).join('')}</text>`);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Consolas">${out.join('')}</svg>`);
}

/** Labelled frames in a grid: the first is frame `first`, then every `step`. */
async function sheets(shots, tile, first, step, log, file) {
  const COLS = Math.max(2, Math.floor(1930 / tile)), PER = COLS * COLS, w = tile, h = Math.round(tile * 9 / 16);
  for (let part = 0; part * PER < shots.length; part++) {
    const tiles = await Promise.all(shots.slice(part * PER, (part + 1) * PER).map(async (s, i) => {
      const k = part * PER + i, m = log[Math.min(log.length - 1, first + k * step)];
      const label = `<svg width="${w}" height="20"><rect width="${w}" height="20" fill="black" opacity=".55"/><text x="5" y="14" font-size="12" font-family="Consolas" fill="white">${((first + k * step) * DT).toFixed(2)}s ${m.state} h${m.h.toFixed(1)} p${m.pitch.toFixed(1)} r${m.roll.toFixed(1)} s${m.strut[1].toFixed(2)} cam${m.cam.toFixed(0)}/${m.camH.toFixed(1)}</text></svg>`;
      return { input: await sharp(Buffer.from(s, 'base64')).resize(w, h).composite([{ input: Buffer.from(label), left: 0, top: 0 }]).toBuffer(), left: (i % COLS) * (w + 2), top: Math.floor(i / COLS) * (h + 2) };
    }));
    await sharp({ create: { width: COLS * (w + 2) - 2, height: Math.ceil(tiles.length / COLS) * (h + 2) - 2, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(`${file}-${part + 1}.jpg`);
  }
}

// `fine`: [from, until, every] seconds of a second, closer sheet
// `from`: seconds before the first picture; `tile`: its width on the sheet
async function shoot(name, out, { every = 0.25, from = 0, tile = 384, tag = '', fine = null, until = null, at = null, keys = {}, set = {} } = {}) {
  const t0 = Date.now(), scene = { ...SCENES[name.replace(/@.*/, '')], ...set };
  await mkdir(out, { recursive: true });
  await page.evaluate((s) => SEQ.place(s), scene);
  await settle();
  if (scene.do === 'launch') {
    await page.evaluate(() => SEQ.run({ frames: 32 * 14, every: 1e9, start: () => NMS.tryLand() }));
    await page.waitForFunction(() => NMS.stats().state === 'landed', null, { timeout: 20000 });
  }
  const frames = Math.round((until ?? scene.until ?? 17) / DT), step = Math.max(1, Math.round(every / DT));
  const first = Math.round(from / DT);
  const slow = fine && [Math.round(fine[0] / DT), Math.round(fine[1] / DT), Math.max(1, Math.round((fine[2] ?? 0.1) / DT))];
  const log = await page.evaluate(({ frames, step, first, w, scene, at, keys, slow }) => SEQ.run({
    fine: slow, frames, every: step, first, w, h: Math.round(w * 9 / 16), at, keys,
    start: () => {
      const { nav } = NMS._internals;
      if (scene.speed) nav.vel.set(0, 0, -scene.speed).applyQuaternion(nav.quat);
      if (scene.do === 'launch') NMS.launch(); else if (scene.do === 'recall') NMS.recallShip(); else NMS.tryLand();
    },
  }), { frames, step, first, slow, w: Math.max(480, tile), scene, at: at?.map((s) => Math.round(s / DT)), keys: Object.fromEntries(Object.entries(keys).map(([s, k]) => [Math.round(s / DT), k])) });
  const shots = [];
  for (let i = 0, n = await page.evaluate(() => SEQ.shots.length); i < n; i += 24) shots.push(...await page.evaluate(([a, b]) => SEQ.shots.slice(a, b), [i, i + 24]));
  name += tag;
  await sheets(shots, tile, first, step, log, `${out}/${name}`);
  if (fine) await sheets(await page.evaluate(() => SEQ.fine), 480, slow[0], slow[2], log, `${out}/${name}-fine`);
  for (const [k, s] of Object.entries(await page.evaluate(() => SEQ.big))) await writeFile(`${out}/${name}-at${(k * DT).toFixed(1)}.jpg`, Buffer.from(s, 'base64'));
  await sharp(curves(log, name)).png().toFile(`${out}/${name}-curve.png`);
  await writeFile(`${out}/${name}.json`, JSON.stringify({ dt: DT, log }));
  // what must never happen
  let jump = 0, jumpAt = 0; const camV = (i) => Math.hypot(log[i].cx - log[i - 1].cx, log[i].cy - log[i - 1].cy, log[i].cz - log[i - 1].cz) / DT;
  for (let i = 2; i < log.length; i++) { const d = Math.abs(camV(i) - camV(i - 1)); if (d > jump) { jump = d; jumpAt = i; } }
  const moved = log.filter((s) => s.state === 'landing' || s.state === 'takeoff' || scene.do === 'recall');
  console.log('ok', name, `${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify({ states: log.reduce((a, s, i) => (i && s.state === log[i - 1].state ? a : [...a, `${s.state}@${(i * DT).toFixed(1)}`]), []).join(' '),
    hullGap: +Math.min(...moved.map((s) => s.gap)).toFixed(2), camLow: +Math.min(...log.map((s) => s.camH)).toFixed(2), cameraJerk: `${jump.toFixed(1)} m/s @${(jumpAt * DT).toFixed(1)}`, view: log.at(-1).view }));
}

// GPU time of what the jets raise: one moment of a landing held still, drawn
// with it and without it in turn.
async function cost(name, seconds, { width: w = 2560, height: h = 1440, rounds = 4 } = {}) {
  await page.evaluate((s) => SEQ.place(s), SCENES[name]); await settle();
  await page.evaluate(({ frames, scene }) => SEQ.run({ frames, every: 1e9, start: () => { const { nav } = NMS._internals; if (scene.speed) nav.vel.set(0, 0, -scene.speed).applyQuaternion(nav.quat); NMS.tryLand(); } }).then(() => { SEQ.held = true; }), { frames: Math.round(seconds / DT), scene: SCENES[name] });
  await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(2500);
  const sums = { on: {}, off: {} };
  for (let r = 0; r < rounds; r++) for (const which of r % 2 ? ['off', 'on'] : ['on', 'off']) {
    const got = await page.evaluate((on) => { const { scene } = NMS._internals; SEQ.dust ??= ['landing-wash', 'landing-bits', 'lift-jets'].map((n) => scene.getObjectByName(n)).filter(Boolean); for (const m of SEQ.dust) if (on) scene.add(m); else scene.remove(m); return SEQ.dust.map((m) => m.name + (m.visible ? '' : ' (not drawn)')).join(', '); }, which === 'on');
    if (!r) console.log(which, got);
    await page.waitForTimeout(400);
    for (const [k, v] of Object.entries(await page.evaluate(measurePasses, 2200))) (sums[which][k] ??= []).push(v.medianMs);
  }
  const mid = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  console.log('cost', name, seconds + 's', w + 'x' + h, Object.keys(sums.on).map((k) => [k, mid(sums.on[k]), mid(sums.off[k] || [0])]).filter(([k, a, b]) => k === 'frame' || Math.abs(a - b) > 0.05).map(([k, a, b]) => `${k} ${b.toFixed(2)} -> ${a.toFixed(2)} ms`).join('; '));
  await page.evaluate(() => { SEQ.held = false; for (const m of SEQ.dust) NMS._internals.scene.add(m); SEQ.dust = null; });
  await page.setViewportSize({ width, height }); await page.waitForTimeout(800);
}

await boot();
const out = arg('out', 'test-results/landing');
const run = async (list, dir, options) => { for (const name of list) { try { await shoot(name, dir, options); } catch (e) { console.log('FAILED', name, String(e.stack || e).slice(0, 700)); } } for (const e of errors.splice(0)) console.log('page error', e); };
if (arg('scenes', '')) await run(arg('scenes').split(','), out);
if (arg('live', '')) {
  const dir = arg('live'); await mkdir(dir, { recursive: true });
  console.log('live');
  for (let n = 1, idle = Date.now(); !existsSync(dir + '/quit') && Date.now() - idle < Number(arg('idle', 600)) * 1000;) {
    if (!existsSync(`${dir}/${n}.json`)) { await page.waitForTimeout(300); continue; }
    await page.waitForTimeout(150);
    try {
      const job = JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8'));
      if (job.reload) await boot();
      if (job.eval) console.log('eval', JSON.stringify(await page.evaluate(job.eval)));
      await run(job.scenes || [], job.out || out, job);
      for (const [name, at] of Object.entries(job.cost || {})) await cost(name, at, job);
    } catch (e) { console.log('FAILED', String(e.stack || e).slice(0, 700)); }
    console.log('=== done', n); n++; idle = Date.now();
  }
}
await browser.close();
server.close();
process.exit(errors.length ? 1 : 0);
