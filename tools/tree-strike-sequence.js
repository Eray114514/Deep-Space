// The ship against the forest, as contact sheets: how trees are struck, break
// and come down can only be judged frame by frame.
//   node tools/tree-strike-sequence.js [--scenes fast,slow,land,graze] [--out dir]
//     [--live dir] [--idle 600] [--width 1280] [--height 720] [--query a=b]
//   --live keeps the game open and answers 1.json, 2.json ... from that directory
//     until a file named quit: { "scenes": ["fast@side"], "out": "dir", "reload": true,
//       "eval": "js", "every": 0.2, "seconds": 4.8, "at": [1.2], "set": { "speed": 40 },
//       "close": ["snap", "uproot:1"] what is left of the first, second.. of a kind, from nearby,
//       "track": 25 a table of how the struck trees within so many metres of the camera moved }
// Each scene is seen by the chase camera and, with @side, from the ground beside
// the way. The game is stepped at a fixed 1/30 s, so a scene repeats exactly. The
// ship flies by itself, and the trees hold it up as they would under a pilot.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const DT = 1 / 30;
const width = Number(arg('width', 1280)), height = Number(arg('height', 720));
const FOREST = [0.642321, 0.336336, 0.688696], BEND = [0.12398, -0.681896, -0.720865];
// `hull`: metres of the hull's own origin over the ground; `speed` ahead; `land`: the game's own
// landing from there; `drop`: straight down from there to its feet in so many seconds; `lone`: past
// a tree that stands by itself
const SCENES = {
  fast: { dir: FOREST, length: 360, hull: 11, speed: 70, seconds: 4.8, side: { ahead: 150, aside: 19, high: 3, look: 34 } },
  slow: { dir: FOREST, length: 360, hull: 10, speed: 20, seconds: 7.2, side: { ahead: 62, aside: 19, high: 3, look: 20 } },
  crawl: { dir: FOREST, length: 360, hull: 9, speed: 7, seconds: 9.6, side: { ahead: 38, aside: 17, high: 3, look: 12 } },
  land: { dir: FOREST, length: 360, hull: 42, land: true, seconds: 14.4, side: { ahead: 0, aside: 40, high: 4, look: 0 } },
  drop: { dir: FOREST, length: 360, hull: 42, speed: 0, drop: 10, seconds: 14.4, side: { ahead: 10, aside: 34, high: 5, look: 10 } },
  graze: { dir: BEND, hull: 13, speed: 50, lone: true, seconds: 4.8, side: { ahead: 0, aside: 34, high: 3, look: 0 } },
  hover: { dir: FOREST, length: 360, hull: 34, speed: 0, seconds: 4.8, side: { ahead: 0, aside: 34, high: 24, look: 0 } },
};

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
const note = (text) => { if (errors.length < 12 && !errors.includes(text)) { errors.push(text); console.error('ERROR', text); } };
page.on('pageerror', (error) => note(String(error.stack || error).split('\n').slice(0, 4).join(' | ').slice(0, 600)));
page.on('console', (m) => { if (m.type() === 'error' || /validation error|invalid shader|parsing WGSL|error while parsing/i.test(m.text())) note(m.text().slice(0, 1200)); });

async function boot() {
  const query = `nohero=1&renderer=${arg('renderer', 'webgpu')}&time=0&freeze=1&quality=${arg('quality', 'ultra')}&fsr=native${arg('query', '') ? '&' + arg('query') : ''}`;
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 300000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  await page.evaluate(async (DT) => {
    NMS.setAdaptiveQualityLocked(true); NMS.setTimeFrozen(true);
    const I = NMS._internals, { Vector3: V, Matrix4: M, Clock } = NMS._THREE, own = Clock.prototype.getDelta;
    const grove = await import('/src/vegetation/grove.js'), { vegetationDisturbance } = await import('/src/vegetation/disturbance.js');
    const S = window.STRIKE = { fixed: false, eye: null, trees: vegetationDisturbance.trees };
    Clock.prototype.getDelta = function () { const d = own.call(this); return S.fixed ? DT : d; };
    const chase = I.shipView.applyChaseCamera;
    I.shipView.applyChaseCamera = function (camera, nav, options) {
      const r = chase.call(this, camera, nav, options);
      if (S.eye) {
        camera.position.copy(S.eye.at).sub(nav.pos); camera.up.copy(S.eye.up); camera.lookAt(S.eye.to.clone().sub(nav.pos));
        camera.fov = S.eye.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
      }
      return r;
    };
    const planet = () => I.universe.system.planets[0], ground = (p, d) => p.surfaceRadius(d);
    const forest = () => grove.forestFields.get(planet());
    // a point `ahead` and `aside` of the start, `high` over the ground there, in the frame of the planet
    S.point = (ahead, aside, high) => {
      const { start, forward, right, p } = S, d = start.clone().multiplyScalar(p.R).addScaledVector(forward, ahead).addScaledVector(right, aside).normalize();
      return d.multiplyScalar(ground(p, d) + high);
    };
    // The levellest way of some length through closed wood, near a place.
    S.find = (dir, length) => {
      const p = planet(), d = new V(...dir).normalize(), east = new V(-d.z, 0, d.x).normalize(), north = new V().crossVectors(d, east), q = new V();
      const high = (v) => p.height(v, p.fullMaxFreq), wood = (v, y) => p.woodlandCover?.(v, p.landT(y), p.landMoisture(v), p.fullMaxFreq) ?? 0;
      let best = null;
      for (let k = 0; k < 420; k++) {
        const m = 90 * Math.sqrt(k), a = k * 2.399963, x0 = Math.cos(a) * m, z0 = Math.sin(a) * m, at = (x, z) => q.copy(d).addScaledVector(east, x / p.R).addScaledVector(north, z / p.R).normalize();
        const y0 = high(at(x0, z0)); if (p.hasLiquid && y0 < p.seaLevel + 3 || wood(q, y0) < 0.7) continue;
        for (let h = 0; h < 8; h++) {
          const cx = Math.cos(h * Math.PI / 4), cz = Math.sin(h * Math.PI / 4), ys = [], n = 7; let cover = 0;
          for (let i = 0; i < n; i++) { const y = high(at(x0 + cx * length * i / (n - 1), z0 + cz * length * i / (n - 1))); ys.push(y); cover += wood(q, y) / n; }
          let rough = 0; for (let i = 1; i < n; i++) rough = Math.max(rough, Math.abs(ys[i] - ys[i - 1]) / (length / (n - 1)));
          const score = cover - rough * 4 - Math.abs(ys[n - 1] - ys[0]) / length * 3;
          if (!best || score > best.score) { const dirAt = at(x0, z0).clone().toArray(), end = at(x0 + cx * length, z0 + cz * length).clone().sub(new V(...dirAt)).normalize().toArray(); best = { score, cover, rough, dir: dirAt, forward: end }; }
        }
      }
      return best;
    };
    S.place = (scene, side) => {
      const p = S.p = planet();
      S.scene = scene; S.eye = null;
      S.start = new V(...scene.dir).normalize();
      S.forward = scene.forward ? new V(...scene.forward) : new V(-S.start.z, 0, S.start.x);
      S.forward.addScaledVector(S.start, -S.forward.dot(S.start)).normalize();
      S.right = S.forward.clone().cross(S.start);
      S.side = side;
      I.shipView.viewMode = 'chase'; I.shipView.viewBlend = 1; NMS.setTimeFrozen(true);
      const h = ground(p, S.start);
      const go = () => NMS.teleport(0, (h + scene.hull + 6.5) / p.R - 1, { dir: S.start.toArray(), horizon: true, pitch: 0, forward: S.forward.toArray() });
      go(); NMS.setLocalSunAltitude(0, scene.sun ?? 38); go();
      // no ship while the place builds up: it would stand among the trees
      I.shipView.viewMode = 'chase'; I.shipView.viewBlend = 1; NMS.shipVisible(false); NMS.setTimeFrozen(true);
      S.pose(0);
    };
    // the lone tree: everything is laid out about it, and the ship comes by where the fewest others stand
    S.aside = (scene) => {
      const f = forest(), p = planet(); if (!f) return null;
      const at = new V(...scene.dir).normalize(); at.multiplyScalar(ground(p, at));
      const kinds = f.speciesForField(p), up = at.clone().normalize(), east = new V(-up.z, 0, up.x).normalize(), north = up.clone().cross(east);
      const all = f.field.nearby(at, 320, 1, f.density).map((t) => {
        const sp = kinds[t.species], d = t.root.clone().sub(at);
        return { t, h: sp.height * t.height, crown: sp.width * t.width * 0.5, radius: sp.trunkRadius * t.width, name: sp.name, x: d.dot(east), y: d.dot(north) };
      });
      let best = null;
      for (const one of all) {
        if (!(one.h > 14 && one.h < 34) || Math.hypot(one.x, one.y) > 220) continue;
        const beside = 17.9 + one.crown * 0.5 + one.radius;
        for (let k = 0; k < 16; k++) {
          const c = Math.cos(k * Math.PI / 8), n = Math.sin(k * Math.PI / 8);
          let others = 0;
          for (const o of all) {
            const dx = o.x - one.x, dy = o.y - one.y, along = dx * c + dy * n, right = dx * n - dy * c;
            if (o !== one && along > -66 && along < 175 && Math.abs(right + beside) < 18.5 + o.crown) others += along < 90 ? 1 : 0.4;
          }
          const score = -others + 0.03 * one.h;
          if (!best || score > best.score) best = { score, others, one, forward: east.clone().multiplyScalar(c).addScaledVector(north, n).toArray() };
        }
      }
      if (!best) return null;
      const { t, h, crown, radius, name } = best.one;
      return { dir: t.root.clone().normalize().toArray(), forward: best.forward, others: best.others, height: h, crown, radius, name };
    };
    // The way of the hull over smoothed ground, with what the trees do to it, and the camera's place behind it.
    S.pose = (t) => {
      const { scene, p } = S, { nav } = I; if (!scene || t < 0) return;
      let f = S.flight; if (!f || t <= 0) f = S.flight = { t: 0, run: -(scene.back || 0), aside: scene.offset || 0, v: scene.speed, u: 0, speeds: [] };
      const dt = t - f.t; f.t = t;
      if (dt > 0 && scene.speed) {
        const hit = S.trees?.report, up = S.point(f.run, f.aside, 0).normalize(), ahead = S.forward.clone().addScaledVector(up, -S.forward.dot(up)).normalize(), right = ahead.clone().cross(up);
        f.v += Math.min(35, 3 * (scene.speed - f.v)) * dt; f.u *= Math.exp(-1.1 * dt); f.aside -= (f.aside - (scene.offset || 0)) * 0.25 * dt;
        if (hit) {
          const push = new V(...hit.push), shift = new V(...hit.shift);
          f.v = f.v * (1 - hit.slow) + push.dot(ahead); f.u += push.dot(right); f.run += shift.dot(ahead); f.aside += shift.dot(right);
        }
        f.speeds.push(+f.v.toFixed(1)); f.run += f.v * dt; f.aside += f.u * dt;
      }
      const spot = S.point(f.run, f.aside, 0), up = spot.clone().normalize();
      let level = 0; for (const a of [-40, -20, 0, 20, 40]) level += S.point(f.run + a, scene.offset || 0, 0).length() / 5;
      const high = scene.drop ? 3.2 + (scene.hull - 3.2) * Math.max(0, 1 - t / scene.drop) ** 1.7 : scene.hull;
      const hull = up.clone().multiplyScalar(level + high), fwd = S.forward.clone().addScaledVector(up, -S.forward.dot(up)).normalize();
      const q = (v) => p.localOffsetToWorld(v, new V()).normalize(), a = q(fwd), u = q(up), r = a.clone().cross(u).normalize();
      nav.quat.setFromRotationMatrix(new M().makeBasis(r, u, a.clone().negate()));
      p.localPositionToWorld(hull, nav.pos); nav.pos.addScaledVector(u, 6.5).addScaledVector(a, -30);
      nav.vel.copy(a).multiplyScalar(f.v);
    };
    S.watch = () => {
      const { side, p } = S; if (!side) { S.eye = null; return; }
      // from where no trunk stands right before the camera
      const f = forest(), near = f ? f.field.nearby(S.point(side.ahead, side.aside, 0), 45, 1, f.density) : [], to = S.point(side.ahead - side.look, 0, side.up ?? 9);
      let best = null;
      for (let i = 0; i < 60; i++) {
        const m = 1.5 * Math.sqrt(i), at = S.point(side.ahead + Math.cos(i * 2.4) * m, side.aside + Math.sin(i * 2.4) * m, side.high), up = at.clone().normalize(), view = to.clone().sub(at);
        view.addScaledVector(up, -view.dot(up)).normalize();
        let clear = 9;
        for (const t of near) {
          const d = t.root.clone().sub(at), ahead = d.dot(view); if (ahead < -3 || ahead > 20) continue;
          clear = Math.min(clear, d.addScaledVector(up, -d.dot(up)).addScaledVector(view, -ahead).length() + Math.max(0, ahead) * 0.12);
        }
        if (!best || clear - m * 0.25 > best.score) best = { score: clear - m * 0.25, at };
      }
      S.seat = best.at;
      S.eye = { at: p.localPositionToWorld(best.at.clone(), new V()), to: p.localPositionToWorld(to, new V()), up: p.localOffsetToWorld(best.at.clone().normalize(), new V()).normalize(), fov: side.fov ?? 62 };
    };
    // how the struck trees near the side camera moved: when, which, kind, metres off, thickness, height, lean,
    // how far its foot has gone, how fast its middle goes, pinned, landed, lag of the limbs
    S.track = (t, reach) => {
      const c = S.side ? S.seat : S.point(S.flight.run, 0, 5);
      for (const s of S.trees?.rows || []) {
        if (!s?.kind) continue;
        const d = s.tree.root.distanceTo(c), g = s.b || s.a; if (d > reach) continue;
        const lean = Math.acos(Math.min(1, g.s[0] * s.up[0] + g.s[1] * s.up[1] + g.s[2] * s.up[2])) * 57.3;
        S.moved.push([+t.toFixed(2), s.row, s.kind, +d.toFixed(1), +s.tree.radius.toFixed(2), Math.round(s.tree.height), Math.round(lean), +Math.hypot(...g.p0).toFixed(1), +Math.hypot(...g.v1).toFixed(1), g.pinned ? 1 : 0, g.landed ? 1 : 0, +Math.hypot(...g.lag).toFixed(1)]);
      }
    };
    // what is left of a struck tree of some kind, the nth from the way, from close by
    S.look = (which) => {
      const [what, nth = 0] = which.split(':');
      const kind = { bend: 1, uproot: 2, snap: 3, top: 3 }[what], { p } = S, mid = S.point(S.scene.speed * 1.5, 0, 0);
      const list = (S.trees?.rows || []).filter((s) => s?.kind === kind && s.tree.radius > (kind === 1 ? 0.02 : 0.14)).sort((a, b) => a.tree.root.distanceTo(mid) - b.tree.root.distanceTo(mid));
      if (!list[nth]) return null;
      const s = list[nth], g = what === 'top' ? s.b : s.a, up = new V(...s.up), root = s.tree.root.clone(), dir = new V(...(s.b || s.a).s), aside = dir.clone().cross(up).normalize();
      const to = what === 'top' ? root.clone().add(new V(...g.p0)) : root.clone().addScaledVector(up, kind === 3 ? s.broke * 0.8 : 1.4);
      const far = kind === 3 && what !== 'top' ? 3.5 + s.broke * 0.7 : 6.5, at = to.clone().addScaledVector(aside, far * 0.72).addScaledVector(dir, -far * 0.62);
      const d = at.clone().normalize(), low = ground(p, d) + 1.5; if (at.length() < low) at.setLength(low);
      S.fixed = false; NMS.shipVisible(false); I.nav.vel.set(0, 0, 0);
      S.eye = { at: p.localPositionToWorld(at, new V()), to: p.localPositionToWorld(to, new V()), up: p.localOffsetToWorld(up, new V()).normalize(), fov: 58 };
      return { name: s.tree.species, radius: s.tree.radius, height: s.tree.height, broke: s.broke };
    };
    // nothing left over from the scene before
    S.forget = () => { const { trees } = S, id = trees?.world; if (!trees) return; trees.saved.clear(); trees.world = null; trees.clear(); trees.setWorld(id, trees.planet); };
    S.run = async ({ frames, every, at = [], w = 480, h = 270, track = 0 }) => {
      S.moved = [];
      const canvas = I.renderer.domElement, small = new OffscreenCanvas(w, h), sc = small.getContext('2d');
      const raf0 = window.requestAnimationFrame, raf = raf0.bind(window), shots = [], big = {}, notes = [], costs = [];
      let n = 0, mark = NMS.frame(), end; const done = new Promise((r) => { end = r; });
      const own = S.trees?.sweep; if (own) S.trees.sweep = function (...a) { const t0 = performance.now(), r = own.apply(this, a); costs.push(performance.now() - t0); return r; };
      S.fixed = true; S.watch(); S.forget(); NMS.shipVisible(true); NMS.setBuildBudget(12);
      const after = () => {
        if (n > 0 && (n - 1) % every === 0) {
          sc.drawImage(canvas, 0, 0, w, h); shots.push(small.convertToBlob({ type: 'image/jpeg', quality: 0.86 }));
          const kinds = [0, 0, 0, 0]; for (const s of S.trees?.rows || []) if (s) kinds[s.kind]++;
          notes.push(`${((n - 1) * DT).toFixed(2)} s  swaying ${kinds[0]} bent ${kinds[1]} uprooted ${kinds[2]} broken ${kinds[3]}  ${NMS.stats().state}`);
        }
        if (track && n % 5 === 1) S.track((n - 1) * DT, track);
        if (n > 0 && at.includes(n - 1)) { const o = new OffscreenCanvas(canvas.width, canvas.height); o.getContext('2d').drawImage(canvas, 0, 0); big[n - 1] = o.convertToBlob({ type: 'image/jpeg', quality: 0.93 }); }
        if (n === 0 && S.scene.land) NMS.tryLand();
        if (!S.scene.land) S.pose(n * DT);
        if (++n > frames) end();
      };
      window.requestAnimationFrame = (cb) => raf((t) => { cb(t); if (NMS.frame() !== mark && n <= frames) { mark = NMS.frame(); after(); } });
      await done; window.requestAnimationFrame = raf0; S.fixed = false; S.eye = null; NMS.setBuildBudget(0); NMS.shipVisible(false); if (own) delete S.trees.sweep;
      const text = async (blob) => { const b = new Uint8Array(await (await blob).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
      S.shots = await Promise.all(shots.map(text)); S.big = {}; for (const k of Object.keys(big)) S.big[k] = await text(big[k]);
      costs.sort((a, b) => a - b);
      return { notes, speeds: S.flight?.speeds.filter((_, i) => i % 6 === 0).join(' '), count: S.shots.length, big: Object.keys(big), ms: costs.length ? { median: +costs[costs.length >> 1].toFixed(3), p95: +costs[Math.floor(costs.length * 0.95)].toFixed(3), worst: +costs.at(-1).toFixed(3) } : null };
    };
  }, DT);
  await page.waitForTimeout(800);
}

const settle = async (seconds = 60) => {
  await page.evaluate(() => NMS.setBuildBudget(45));
  await page.waitForTimeout(600);
  await page.waitForFunction(() => NMS.idle(), null, { timeout: seconds * 1000 }).catch(() => console.log('still building'));
  await page.evaluate(() => NMS.setBuildBudget(0));
  await page.waitForTimeout(600);
};

const found = {};
async function shoot(label, out, { every = null, seconds = null, at = [], set = {}, close = [], track = 0 } = {}) {
  const t0 = Date.now(), [name, view] = label.split('@'), scene = { speed: 0, ...SCENES[name], ...set };
  await mkdir(out, { recursive: true });
  if (!scene.lone) {
    const way = found[scene.length] ??= await page.evaluate(([d, l]) => STRIKE.find(d, l), [scene.dir, scene.length]);
    if (!way) throw new Error('no wood there');
    if (!way.said) { way.said = true; console.log('way', JSON.stringify(way)); }
    Object.assign(scene, { dir: way.dir, forward: way.forward });
  }
  if (scene.lone) {
    await page.evaluate((s) => STRIKE.place(s, null), scene); await settle();
    const tree = await page.evaluate((s) => STRIKE.aside(s), scene); console.log('lone tree', JSON.stringify(tree));
    if (!tree) throw new Error('no tree stands alone there');
    // the wing tip goes through the outer part of the crown
    Object.assign(scene, { dir: tree.dir, forward: tree.forward, back: 62, offset: -(17.9 + tree.crown * 0.5 + tree.radius), hull: tree.height * 0.62 });
  }
  await page.evaluate(([s, side]) => STRIKE.place(s, side), [scene, view === 'side' ? { ...scene.side, ...set.side } : null]);
  await settle();
  const length = seconds ?? scene.seconds, step = Math.max(1, Math.round((every ?? length / 24) / DT));
  const run = await page.evaluate((o) => STRIKE.run(o), { frames: Math.round(length / DT), every: step, at: at.map((s) => Math.round(s / DT)), track });
  const COLS = 4, w = 480, h = 270, tiles = [];
  for (let i = 0; i < Math.min(run.count, 24); i++) {
    const shot = await page.evaluate((k) => STRIKE.shots[k], i);
    const text = `<svg width="${w}" height="18"><rect width="${w}" height="18" fill="black" opacity=".55"/><text x="5" y="13" font-size="11.5" font-family="Consolas" fill="white">${run.notes[i]}</text></svg>`;
    tiles.push({ input: await sharp(Buffer.from(shot, 'base64')).composite([{ input: Buffer.from(text), left: 0, top: 0 }]).toBuffer(), left: (i % COLS) * (w + 2), top: Math.floor(i / COLS) * (h + 2) });
  }
  const file = `${out}/${name}${view ? '-' + view : ''}`;
  await sharp({ create: { width: COLS * (w + 2) - 2, height: Math.ceil(tiles.length / COLS) * (h + 2) - 2, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(`${file}.jpg`);
  for (const k of run.big) await writeFile(`${file}-at${(k * DT).toFixed(2)}.jpg`, Buffer.from(await page.evaluate((i) => STRIKE.big[i], k), 'base64'));
  if (track) {
    const by = new Map();
    for (const m of await page.evaluate(() => STRIKE.moved)) { const k = `row ${m[1]} kind ${m[2]} off ${m[3]} m radius ${m[4]} height ${m[5]}`; by.set(k, [...(by.get(k) || []), [m[0], ...m.slice(6)].join(' ')]); }
    await writeFile(`${file}.txt`, 'time lean foot speed pinned landed lag\n' + [...by].map(([k, l]) => k + '\n  ' + l.join('\n  ')).join('\n'));
  }
  for (const what of close) {
    const tree = await page.evaluate((w) => STRIKE.look(w), what); if (!tree) continue;
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${file}-${what.replace(':', '')}.jpg`, type: 'jpeg', quality: 90 });
    console.log('close', what, JSON.stringify(tree));
  }
  await page.evaluate(() => { STRIKE.eye = null; });
  console.log('ok', label, `${((Date.now() - t0) / 1000).toFixed(0)}s`, run.notes.at(-1), 'sweep ms', JSON.stringify(run.ms), run.speeds ? 'm/s every 0.2 s: ' + run.speeds : '');
}

await boot();
const out = arg('out', 'test-results/tree-strikes');
const run = async (list, dir, options) => {
  for (const name of list) { try { await shoot(name, dir, options); } catch (e) { console.log('FAILED', name, String(e.stack || e).slice(0, 700)); } }
  for (const e of errors.splice(0)) console.log('page error:', e);
};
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
    } catch (e) { console.log('FAILED', String(e.stack || e).slice(0, 700)); }
    console.log('=== done', n); n++; idle = Date.now();
  }
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
server.close();
process.exit(errors.length ? 1 : 0);
