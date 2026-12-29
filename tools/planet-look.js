// Fixed views of a whole planet, from other worlds to the ground, for judging
// how it looks. Every view sets its own state, so any subset repeats exactly.
//   node tools/planet-look.js --set far,moon,bodies,sky,cloud,air,land,ground,dusk
//     [--only name,name] [--out dir] [--sun 38] [--body 0] [--star system-id]
//     [--quality ultra] [--width 1600] [--height 900] [--query a=b&c=d] [--gpu]
//     [--wait 14] [--live dir] [--idle 600]
//   --wait is the longest, in seconds, that a view may take to settle.
//   --gpu also prints the GPU time of the heaviest passes in each view.
//   --live keeps the game open afterwards and answers 1.json, 2.json ... as they
//     turn up in that directory, until a file named quit or --idle seconds without one:
//     { "views": ["land-alps-3km", ["name", "js"]], "out": "dir", "reload": true,
//       "eval": "js", "sun": 20, "edits": [["shader text", "in its place"]] }
//     `reload` takes the surface shaders from disk again without a new start;
//     `profile` prints where the main thread spent its time during the job, and
//     `memory` what the page holds afterwards, on the graphics card and in its own
//     memory, by who holds it.
//     `routes`: { "name": { "body": 0, "keys": [{ "at": 0, "dir": [..], "alt": 9e6, "pitch": -1.4 }, ...], "frames": 900 } }
//     flies them frame by frame and reports where the picture jumps (look-route.js).
// Prints the console and shader errors it met and exits 1 when there were any.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { flyRoute, installRoute } from './look-route.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1];
};
const sets = String(arg('set', 'far')).split(',');
const only = arg('only', '') ? String(arg('only')).split(',') : null;
const out = String(arg('out', 'test-results/planet-look/shots'));
let sun = Number(arg('sun', 38));
const body = Number(arg('body', 0)), gpu = !!arg('gpu', false);
const wait = Number(arg('wait', 14)) * 1000;
const width = Number(arg('width', 1600)), height = Number(arg('height', 900));
await mkdir(out, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
const note = (text) => { if (errors.length < 12 && !errors.includes(text)) { errors.push(text); console.error('ERROR', text); } };
page.on('pageerror', (error) => note(String(error).split('\n')[0].slice(0, 300)));
page.on('console', (m) => {
  if (/validation error|invalid shader|parsing WGSL|compilation failure|error while parsing/i.test(m.text())) note(m.text().slice(0, 600));
});
await page.addInitScript(() => {
  // What is on the graphics card: every buffer and texture that was made and not yet let go of.
  const held = new Map(), gone = new FinalizationRegistry((id) => held.delete(id)); let count = 0;
  const BYTES = [[/^bc[147]|^eac-r11|^etc2-rgb8(un|a1)/, 0.5], [/^bc|^astc|^e/, 1], [/^r8|^stencil8/, 1], [/^(r16|rg8|depth16)/, 2], [/^(rgba16|rg32|depth32float-)/, 8], [/^rgba32/, 16]];
  const bytes = (d) => {
    const [w, h = 1, layers = 1] = Symbol.iterator in d.size ? [...d.size] : [d.size.width, d.size.height, d.size.depthOrArrayLayers], solid = d.dimension === '3d'; let sum = 0;
    for (let m = 0; m < (d.mipLevelCount || 1); m++) sum += Math.max(1, w >> m) * Math.max(1, h >> m) * (solid ? Math.max(1, layers >> m) : layers);
    return sum * (d.sampleCount || 1) * (/^bc[23567]/.test(d.format) ? 1 : BYTES.find(([like]) => like.test(d.format))?.[1] ?? 4);
  };
  const keep = (made, size, what) => { const id = ++count; held.set(id, [size, what]); gone.register(made, id); made.inventory = id; return made; };
  const { createBuffer, createTexture } = GPUDevice.prototype;
  GPUDevice.prototype.createBuffer = function (d) { return keep(createBuffer.call(this, d), d.size, 'buffer ' + (d.label || 'of ' + (d.size / 1048576).toFixed(1) + ' MB')); };
  GPUDevice.prototype.createTexture = function (d) { const [w, h = 1, n = 1] = Symbol.iterator in d.size ? [...d.size] : [d.size.width, d.size.height, d.size.depthOrArrayLayers]; return keep(createTexture.call(this, d), bytes(d), `texture ${d.label || ''} ${w}x${h}${n > 1 ? 'x' + n : ''} ${d.format}`); };
  for (const type of [GPUBuffer, GPUTexture]) { const { destroy } = type.prototype; type.prototype.destroy = function () { held.delete(this.inventory); return destroy.call(this); }; }
  window.onTheCard = () => { const sums = new Map(); let all = 0; for (const [size, what] of held.values()) { const s = sums.get(what) ?? [0, 0]; s[0] += size; s[1]++; sums.set(what, s); all += size; } return { all, count: held.size, list: [...sums].map(([k, v]) => [k, ...v]).sort((a, b) => b[1] - a[1]).slice(0, 70) }; };
});
if (process.argv.includes('--uploads')) await page.addInitScript(() => {
  // What is sent to the card, second by second: by queue writes, by buffers mapped when made, by pictures; and what is made and let go.
  const rows = window.uploads = [], start = performance.now(), row = () => { const i = Math.floor((performance.now() - start) / 1000); return rows[i] ??= { write: 0, mapped: 0, picture: 0, made: 0, gone: 0, pipelines: 0, frame: 0 }; };
  let frame = 0; const sent = (kind, n) => { const r = row(); r[kind] += n; frame += n; r.frame = Math.max(r.frame, frame); }, tick = () => { frame = 0; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  const wrap = (type, name, before) => { const f = type.prototype[name]; type.prototype[name] = function (...a) { before.call(this, ...a); return f.apply(this, a); }; };
  wrap(GPUQueue, 'writeBuffer', (b, o, data, from = 0, size) => sent('write', size != null ? size * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength - from * (data.BYTES_PER_ELEMENT ?? 1)));
  wrap(GPUQueue, 'writeTexture', (t, data, l, size) => { const [w, h = 1, n = 1] = Symbol.iterator in size ? [...size] : [size.width, size.height, size.depthOrArrayLayers]; sent('write', (l.bytesPerRow ?? data.byteLength) * h * n); });
  wrap(GPUQueue, 'copyExternalImageToTexture', (from, to, size) => { const [w, h = 1] = Symbol.iterator in size ? [...size] : [size.width, size.height]; sent('picture', 4 * w * h); });
  wrap(GPUDevice, 'createBuffer', (d) => { if (d.mappedAtCreation) sent('mapped', d.size); });
  for (const name of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createComputePipelineAsync']) wrap(GPUDevice, name, () => { row().pipelines++; });
  window.uploadTable = () => rows.map((r, i) => r && [i, ...['write', 'mapped', 'picture', 'frame'].map((k) => (r[k] / 1048576).toFixed(1)), r.pipelines].join(' ')).filter(Boolean).join('\n');
});
if (gpu) await page.addInitScript(() => {
  // Times every pass of some frames on the GPU: the quickest of them, for others may be at work on it too.
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (options = {}) {
    if (!this.features.has('timestamp-query')) return request.call(this, options);
    const device = await request.call(this, { ...options, requiredFeatures: [...new Set([...(options.requiredFeatures || []), 'timestamp-query'])] });
    const COUNT = 2048, set = device.createQuerySet({ type: 'timestamp', count: COUNT }); let labels = null;
    for (const name of ['beginRenderPass', 'beginComputePass']) {
      const begin = GPUCommandEncoder.prototype[name];
      GPUCommandEncoder.prototype[name] = function (o = {}) {
        if (labels && !o.timestampWrites && 2 * labels.length + 2 <= COUNT) { const i = 2 * labels.length; labels.push(o.label || name); o = { ...o, timestampWrites: { querySet: set, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 } }; }
        return begin.call(this, o);
      };
    }
    window.gpuPassTimes = async (frames = 24) => {
      const resolved = device.createBuffer({ size: 8 * COUNT, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), all = [];
      for (let f = 0; f < frames; f++) {
        await new Promise((r) => requestAnimationFrame(r)); labels = [];
        await new Promise((r) => requestAnimationFrame(r)); const mine = labels; labels = null; if (!mine.length) continue;
        const read = device.createBuffer({ size: 16 * mine.length, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), e = device.createCommandEncoder();
        e.resolveQuerySet(set, 0, 2 * mine.length, resolved, 0); e.copyBufferToBuffer(resolved, 0, read, 0, read.size); device.queue.submit([e.finish()]);
        await read.mapAsync(GPUMapMode.READ); const t = new BigUint64Array(read.getMappedRange()), by = {};
        mine.forEach((label, i) => { const ms = Number(t[2 * i + 1] - t[2 * i]) / 1e6; if (ms >= 0 && ms < 1000) { by[label] = (by[label] || 0) + ms; } }); all.push({ by }); read.destroy();
      }
      // each pass by itself: what else runs on the card holds up now this one, now that
      resolved.destroy(); const calm = {}, names = new Set(all.flatMap(({ by }) => Object.keys(by)));
      for (const k of names) { const v = all.map(({ by }) => by[k] || 0).sort((a, b) => a - b); calm[k] = v[v.length >> 2]; }
      return { ms: +Object.values(calm).reduce((x, v) => x + v, 0).toFixed(2), ...Object.fromEntries(Object.entries(calm).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => [k, +v.toFixed(2)])) };
    };
    return device;
  };
});
const patience = Number(process.env.TEST_PATIENCE) || 1;
const query = `nohero=1&renderer=webgpu&time=0&freeze=1&quality=${arg('quality', 'ultra')}&fsr=native${arg('query', '') ? '&' + arg('query') : ''}`;
await page.goto(`http://127.0.0.1:${port}/?${query}`);
await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 300000 * patience });
await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
await page.waitForTimeout(1500);

if (arg('star', '')) {
  await page.evaluate((id) => NMS.warpToStar(id), String(arg('star')));
  await page.waitForFunction((id) => NMS.system().id === id && NMS.stats().state === 'space' && NMS.idle(), String(arg('star')), { timeout: 90000 })
    .catch(() => console.log('warp wait ran out', String(arg('star'))));
}

const bodies = await page.evaluate(async () => {
  const loaded = performance.getEntriesByType('resource').map((e) => e.name).find((u) => /\/src\/vegetation\/disturbance\.js/.test(u)) || '/src/vegetation/disturbance.js';
  const pressed = (await import(loaded)).vegetationDisturbance;
  NMS.setAdaptiveQualityLocked(true); NMS.setTimeFrozen(true); NMS.shipVisible(false);
  const V = NMS._THREE.Vector3;
  const planets = () => NMS._internals.universe.system.planets;
  const L = window.LOOK = { V, planets };
  L.top = (p, d) => p.isGasGiant ? 0 : Math.max(p.height(d, p.fullMaxFreq), p.hasLiquid ? p.seaLevel : -1e9);
  L.local = (p, world) => (p.worldOffsetToLocal ? p.worldOffsetToLocal(world, new V())
    : world.clone().applyQuaternion(p.frameOrientation.clone().invert())).normalize();
  const eye = (pos, look) => { NMS.setPosition(pos.x, pos.y, pos.z, look.x, look.y, look.z); NMS.shipVisible(false); };
  // from `radii` away, the sun `phase` degrees off the line of sight (0 = full)
  L.orbit = (i, radii, phase = 35, lift = .18) => {
    const p = planets()[i], s = p.sunDirWorld.clone().normalize();
    const side = new V(0, 1, 0).cross(s).normalize(), a = phase * Math.PI / 180;
    const d = s.multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)); d.y += lift; d.normalize();
    eye(p.posUniv.clone().addScaledVector(d, p.R * radii), p.posUniv);
  };
  // from `metres` above body i, with body j `elevation` degrees up the sky
  L.from = (i, j, metres, elevation = 25) => {
    const p = planets()[i], q = planets()[j], to = q.posUniv.clone().sub(p.posUniv).normalize();
    const side = new V(0, 1, 0).cross(to).normalize(), a = (90 - elevation) * Math.PI / 180;
    const up = to.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)).normalize();
    eye(p.posUniv.clone().addScaledVector(up, p.R + L.top(p, L.local(p, up)) + metres), q.posUniv);
  };
  // over a body-local direction: metres above the ground, heading, pitch in
  // radians, solar altitude in degrees; `sunAt` turns the view that many
  // degrees away from the sun instead of using `forward`
  // `open` moves to a level spot nearby without trees; `seek` turns to the
  // boldest skyline
  L.over = (i, { dir, forward = null, metres, pitch = 0, sun = null, sunAt = null, above = 'ground', open = false, seek = false }) => {
    const p = planets()[i], d = new V(...dir).normalize(), east = new V(-d.z, 0, d.x).normalize(), north = new V().crossVectors(d, east);
    const off = (a, m) => d.clone().addScaledVector(east, Math.cos(a) * m / p.R).addScaledVector(north, Math.sin(a) * m / p.R).normalize(), h = (q) => p.height(q, p.fullMaxFreq);
    if (open) {
      let best = null;
      for (let k = 0; k < 400; k++) {
        const q = off(k * 2.399963, 90 * Math.sqrt(k)), y = h(q); if (p.hasLiquid && y < p.seaLevel + 4) continue;
        const e = new V(-q.z, 0, q.x).normalize(), n = new V().crossVectors(q, e), at = (x, z) => h(q.clone().addScaledVector(e, x / p.R).addScaledVector(n, z / p.R).normalize());
        const tilt = Math.hypot(at(8, 0) - at(-8, 0), at(0, 8) - at(0, -8)) / 16, wood = p.woodlandCover?.(q, p.landT(y), p.landMoisture(q), p.fullMaxFreq) ?? 0, score = wood * 3 + tilt * 2 + k * .001;
        if (!best || score < best.score) best = { score, q };
      }
      if (best) { d.copy(best.q); east.set(-d.z, 0, d.x).normalize(); north.crossVectors(d, east); }
    }
    const base = above === 'sea' ? 0 : L.top(p, d);
    if (seek) {
      let best = -9;
      for (let k = 0; k < 36; k++) {
        const a = k * Math.PI / 18; let rise = -9;
        for (const m of [900, 1800, 3500, 6000, 9000, 14000]) rise = Math.max(rise, (h(off(a, m)) - base - metres) / m);
        if (rise > best) { best = rise; forward = off(a, 5000).sub(d).normalize().toArray(); }
      }
    }
    const go = (f) => NMS.teleport(i, (base + metres) / p.R, { dir: d.toArray(), horizon: true, pitch, ...(f ? { forward: f } : {}) });
    go(forward);
    if (sun != null) NMS.setLocalSunAltitude(i, sun);
    if (sunAt != null) {
      const s = p.sunDirLocal.clone().addScaledVector(d, -p.sunDirLocal.dot(d)).normalize().applyAxisAngle(d, sunAt * Math.PI / 180);
      forward = s.toArray();
    }
    go(forward);
    NMS.setTimeFrozen(true); NMS.shipVisible(false);
  };
  // The game sets whoever it lands beside the ship, which has pressed flat what grows there and thrown
  // the trees over. For a picture of the ground it waits in orbit, as it does after a jump.
  const alone = (i, dir, forward) => {
    pressed.addScar = () => null;
    try { if (!NMS.landAt(i, dir, forward)) return false; } finally { delete pressed.addScar; }
    const { ship } = NMS._internals;
    Object.assign(ship, { orbitalStandby: true, hoverMode: null, landingPose: null, parkedLocal: null, parkedLocalQuat: null, parkedPosUniv: null, parkAmt: 0 });
    return true;
  };
  // on foot at a body-local direction; `pitch` in radians, `sun` and `sunAt` as above; `ship` to have it parked near
  L.walk = (i, { dir, forward = null, pitch = 0, sun = null, sunAt = null, seek = false, ship = false }) => {
    const land = ship ? NMS.landAt : alone;
    const p = planets()[i], d = new V(...dir).normalize(), east = new V(-d.z, 0, d.x).normalize(), north = new V().crossVectors(d, east);
    if (seek) {
      const off = (a, m) => d.clone().addScaledVector(east, Math.cos(a) * m / p.R).addScaledVector(north, Math.sin(a) * m / p.R).normalize(), at = p.height(d, p.fullMaxFreq); let best = -9;
      for (let k = 0; k < 36; k++) {
        const a = k * Math.PI / 18; let rise = -9;
        for (const m of [900, 1800, 3500, 6000, 9000, 14000]) rise = Math.max(rise, (p.height(off(a, m), p.fullMaxFreq) - at) / m);
        if (rise > best) { best = rise; forward = off(a, 5000).sub(d).normalize().toArray(); }
      }
    }
    if (!land(i, d.toArray(), forward)) throw new Error('nowhere to stand');
    if (sun != null) NMS.setSunAltitude(i, sun);
    if (sunAt != null) forward = p.sunDirLocal.clone().addScaledVector(d, -p.sunDirLocal.dot(d)).normalize().applyAxisAngle(d, sunAt * Math.PI / 180).toArray();
    land(i, d.toArray(), forward);
    NMS._internals.walkCtl.pitch = pitch; NMS._internals.walkCtl.updateQuat?.();
    NMS.setTimeFrozen(true); NMS.shipVisible(false);
  };
  // a sunlit place on body i whose cloud cover, over water or not, fits best
  L.cloudSite = (i, cover, { water = null, spread = 2, storm = null } = {}) => {
    const p = planets()[i], field = p.weather || p.weatherField, hours = NMS.time().hours ?? NMS.time();
    if (!field?.sample) return null;
    let best = null;
    for (let k = 0; k < 2600; k++) {
      const y = 1 - 2 * (k + .5) / 2600, r = Math.sqrt(1 - y * y), a = k * 2.399963, d = new V(Math.cos(a) * r, y, Math.sin(a) * r);
      if (d.dot(p.sunDirLocal) < .55 || Math.abs(y) > .8) continue;
      const wet = p.hasLiquid && p.height(d, 8) < p.seaLevel;
      if (water != null && wet !== water) continue;
      const e = new V(-d.z, 0, d.x).normalize(), n = new V().crossVectors(d, e), at = [];
      for (let j = 0; j < 6; j++) {
        const q = d.clone().addScaledVector(e, Math.cos(j) * spread * 9000 / p.R).addScaledVector(n, Math.sin(j * 1.7) * spread * 9000 / p.R).normalize();
        at.push(field.sample(q, hours));
      }
      const mean = at.reduce((s, w) => s + w.coverage, 0) / 6, off = Math.max(...at.map((w) => Math.abs(w.coverage - mean)));
      const conv = at.reduce((s, w) => s + w.convective, 0) / 6;
      const score = -Math.abs(mean - cover) - off * .4 + (storm == null ? 0 : storm ? conv : -conv) * .5;
      if (!best || score > best.score) best = { score, dir: d.toArray(), cover: mean, convective: conv, base: at[0].cloudBaseMeters };
    }
    return best;
  };
  return planets().map((p, i) => ({ i, id: p.bodyId, type: p.type, moon: !!p.isMoon, giant: !!p.isGasGiant,
    R: Math.round(p.R), away: +(p.posUniv.distanceTo(planets()[0].posUniv) / planets()[0].R).toFixed(1) }));
});
console.log('bodies', bodies.map((b) => `${b.i}:${b.id}:${b.type}${b.moon ? ':moon' : ''}`).join(' '));
const moon = (bodies.find((b) => b.moon && b.id.startsWith(bodies[body]?.id)) || bodies.find((b) => b.moon))?.i;

// Places on the home planet
const SITES = {
  meadow: { dir: [0.12398, -0.681896, -0.720865], seek: true },
  forest: { dir: [0.642321, 0.336336, 0.688696], seek: true },
  river: { dir: [0.123912, 0.646946, 0.752401], forward: [-0.4285, 0.7188, -0.5475] },
  bend: { dir: [0.772027, -0.12915, 0.62233], forward: [0.632, 0.0519, -0.7732] },
  cliff: { dir: [0.112009, 0.664845, 0.738536], seek: true },
  coast: { dir: [-0.222016, 0.367213, 0.903252], seek: true },
  beach: { dir: [-0.221916, 0.367178, 0.90329], seek: true },
  heath: { dir: [-0.163464, -0.440999, 0.882496], seek: true },
  desert: { dir: [0.294541, 0.504677, -0.811509], seek: true, forward: [0, 0, -1] },
  alps: { dir: [0.84572, 0.41277, 0.33821], forward: [0, 0, -1] },
  fjord: { dir: [0.60599, 0.49706, 0.62105], forward: [0, 0, -1] },
  hills: { dir: [0.91438, -0.1014, -0.39196], forward: [0, 0, -1] },
  plain: { dir: [0.19523, -0.53483, -0.82209], forward: [0, 0, -1] },
  shore: { dir: [0.95011, 0.08182, 0.30099], forward: [0, 0, -1] },
};
const over = (site, metres, pitch, more = {}) => `LOOK.over(${body}, ${JSON.stringify({ ...(typeof site === 'string' ? SITES[site] : site), metres, pitch, sun, ...more })})`;
const walk = (site, pitch, more = {}) => `LOOK.walk(${body}, ${JSON.stringify({ ...SITES[site], pitch, sun, ...more })})`;
const VIEWS = {
  far: () => [2.2, 4, 8, 14, 30, 90].map((k) => [`far-${k}R`, `LOOK.orbit(${body},${k})`])
    .concat([['far-half-4R', `LOOK.orbit(${body},4,88)`], ['far-crescent-4R', `LOOK.orbit(${body},4,128)`], ['far-limb-1.25R', `LOOK.orbit(${body},1.25,60)`]]),
  moon: () => [['moon-ground-home', `LOOK.from(${moon},${body},2,22)`], ['moon-2km-home', `LOOK.from(${moon},${body},2000,22)`],
    ['moon-9km-home', `LOOK.from(${moon},${body},9000,20)`], ['moon-60km-home', `LOOK.from(${moon},${body},60000,18)`],
    ['moon-1R-home', `LOOK.from(${moon},${body},LOOK.planets()[${moon}].R,10)`], ['moon-6R', `LOOK.orbit(${moon},6,50)`],
    ['moon-3R', `LOOK.orbit(${moon},3,50)`], ['moon-crescent-4R', `LOOK.orbit(${moon},4,128)`]],
  sky: () => [['sky-day-neighbour', `LOOK.from(${body},${moon},2,30)`], ['sky-2km-neighbour', `LOOK.from(${body},${moon},2000,20)`],
    ['sky-orbit-neighbour', `LOOK.from(${body},${moon},600000,20)`]],
  bodies: () => bodies.map((b) => [`body-${b.i}-${b.type}${b.moon ? '-moon' : ''}`, `LOOK.orbit(${b.i},2.6,48)`]),
  air: () => [['air-meadow-30km', over('meadow', 30000, -.5)], ['air-meadow-18km', over('meadow', 18000, -.32)],
    ['air-meadow-8km', over('meadow', 8000, -.16)], ['air-meadow-3km', over('meadow', 3000, -.1)],
    ['air-river-500m', over('river', 500, -.12)], ['air-river-60m', over('river', 60, -.1)], ['air-bend-60m', over('bend', 60, -.18)], ['air-coast-500m', over('coast', 500, -.1)], ['air-beach-500m', over('beach', 500, -.16)], ['air-forest-3km', over('forest', 3000, -.22)], ['air-forest-400m', over('forest', 400, -.16)]],
  land: () => ['alps', 'fjord', 'hills', 'plain', 'shore', 'desert'].flatMap((s) => [[60000, -.75], [12000, -.3], [3000, -.14], [400, -.06], [1.8, .04]]
    .map(([m, pitch]) => [`land-${s}-${m >= 1000 ? m / 1000 + 'km' : m + 'm'}`, m < 10 ? walk(s, pitch, { seek: true }) : over(s, m, pitch, { seek: true })])),
  ground: () => [['ground-meadow', walk('meadow', .02)], ['ground-meadow-down', walk('meadow', -.85)], ['ground-forest', walk('forest', .03)],
    ['ground-forest-up', walk('forest', .5)], ['ground-river', walk('river', -.04)], ['ground-bend', walk('bend', -.04)], ['ground-cliff', walk('cliff', .1)], ['ground-coast', walk('coast', 0)], ['ground-beach', walk('beach', 0)], ['ground-heath', walk('heath', .02)], ['ground-desert', walk('desert', .0)]],
  dusk: () => [[38, 0], [12, 0], [4, 0], [0, 0], [-4, 0], [-10, 0], [2, 180], [-3, 180]].map(([s, away]) =>
    [`dusk-${s}${away ? '-antisolar' : ''}`, over('meadow', 60, .12, { sun: s, sunAt: away })]),
  light: () => [['light-forest-noon', walk('forest', .03, { sun: 60 })], ['light-forest-low', walk('forest', .03, { sun: 9 })],
    ['light-forest-backlit', walk('forest', .06, { sun: 16, sunAt: 12 })], ['light-forest-night', walk('forest', .05, { sun: -20 })],
    ['light-meadow-low', walk('meadow', 0, { sun: 9, sunAt: 60 })], ['light-meadow-night', walk('meadow', .05, { sun: -20 })]],
};
// Cloud views hang over places the weather of the moment picks out
VIEWS.cloud = async () => {
  const sites = await page.evaluate((i) => ({ sea: LOOK.cloudSite(i, .92), deck: LOOK.cloudSite(i, .8, { storm: false }),
    fair: LOOK.cloudSite(i, .38, { storm: true }), towers: LOOK.cloudSite(i, .62, { storm: true }) }), body);
  console.log('cloud sites', JSON.stringify(sites, (k, v) => typeof v === 'number' ? +v.toFixed(3) : v));
  if (!sites.sea) return [];
  const at = (key, metres, pitch, more = {}) => over({ dir: sites[key].dir }, metres, pitch, { sun: null, above: 'sea', ...more });
  return [['cloud-400km', at('towers', 400000, -.5)], ['cloud-120km', at('towers', 120000, -.4)], ['cloud-40km', at('towers', 40000, -.3)],
    ['cloud-16km', at('towers', 16000, -.2)], ['cloud-sea-9km', at('sea', 9000, -.1)], ['cloud-sea-6km', at('sea', 6000, -.04)],
    ['cloud-inside', at('sea', 2600, .02)], ['cloud-fair-below', at('fair', 500, .3)], ['cloud-towers-below', at('towers', 700, .22)],
    ['cloud-towers-level', at('towers', 4200, .02)], ['cloud-sea-low-sun', at('sea', 7500, -.06, { sun: 6, sunAt: 25 })]];
};

// Longest first: time spent in each function itself, then with all it calls.
function report({ nodes, samples, timeDeltas }, lines) {
  const by = new Map(nodes.map((n) => [n.id, n])), self = new Map(), total = new Map(), up = new Map();
  for (const n of nodes) for (const c of n.children || []) up.set(c, n.id);
  const name = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.replace(/^.*?\/src\//, '').replace(/[?].*/, '')}:${n.callFrame.lineNumber + 1}`;
  samples.forEach((id, i) => {
    const dt = timeDeltas[i] / 1000, met = new Set(); self.set(name(by.get(id)), (self.get(name(by.get(id))) || 0) + dt);
    for (let k = id; k != null; k = up.get(k)) { const f = name(by.get(k)); if (!met.has(f)) { met.add(f); total.set(f, (total.get(f) || 0) + dt); } }
  });
  const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, lines).map(([f, t]) => `${t.toFixed(0).padStart(7)} ${f}`).join('\n');
  console.log('self ms\n' + top(self) + '\nwith callees ms\n' + top(total));
}
const seen = {};
// What every process of the browser was busy with (trace: [categories] or true), events of a millisecond and up.
async function watchProcesses(categories) {
  const cdp = await page.context().newCDPSession(page), events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (e.ph !== 'X' || e.dur >= 1000) events.push(e); });
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { excludedCategories: ['*'],
    includedCategories: Array.isArray(categories) ? categories : ['__metadata', 'toplevel', 'gpu', 'gpu.dawn', 'disabled-by-default-gpu.dawn', 'disabled-by-default-gpu.service', 'blink.user_timing'] } });
  return async (path) => {
    const over = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok)); await cdp.send('Tracing.end'); await over; await cdp.detach();
    writeFileSync(path, JSON.stringify(events)); console.log('trace', path, events.length, 'events');
  };
}
async function shoot(name, js, out, wait) {
    const t = Date.now();
    await page.evaluate(js);
    await page.evaluate(() => { NMS.setBuildBudget(45); });
    await page.waitForTimeout(400);
    // The programs of a world are made when it is first come near: minutes, when the machine is busy.
    await page.waitForFunction(() => NMS.surfaceWarmupState?.().ready ?? true, null, { timeout: 420000 }).catch(() => console.log('plants still compiling'));
    await page.waitForFunction(() => NMS.idle(), null, { timeout: wait }).catch(() => {});
    await page.evaluate(() => { NMS.setBuildBudget(0); });
    await page.waitForTimeout(1600);
    // The iris opens by frames, not by the clock: with a busy card two seconds are not enough.
    await page.evaluate(() => new Promise((done) => {
      let last = null, still = 0, frames = 0;
      const step = () => {
        const stops = NMS.renderLookState?.().meter?.sceneStops ?? 0;
        still = last !== null && Math.abs(stops - last) < 0.004 ? still + 1 : 0; last = stops;
        if (still >= 8 || ++frames > 240) done(); else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }));
    await page.screenshot({ path: `${out}/${name}.png`, timeout: 180000 });
    seen[name] = await page.evaluate(() => { const s = NMS.stats(), m = NMS.renderLookState?.().meter; return { alt: Math.round(s.alt || 0), ...(m ? { scene: m.meteredScene, bright: m.meteredBright, stops: m.sceneStops, hold: +(NMS._pipeline?.post?.window?.hold ?? 0).toFixed(2) } : {}), ...(NMS.idle() ? {} : { waiting: { terrain: s.terrainPending, water: s.waterPending, shore: s.nearWater?.pending } }) }; });
    if (gpu) seen[name].gpu = await page.evaluate(() => window.gpuPassTimes?.() ?? null);
    console.log('ok', name, JSON.stringify(seen[name]), ((Date.now() - t) / 1000).toFixed(1) + 's');
}
for (const set of sets) {
  if (!VIEWS[set]) { if (set === 'none') continue; console.error('no such set', set); process.exit(2); }
  for (const [name, js] of await VIEWS[set]()) if (!only || only.some((part) => name.includes(part))) await shoot(name, js, out, wait);
}
if (arg('live', '')) {
  const dir = String(arg('live')); await mkdir(dir, { recursive: true });
  // modules whose shader text may be taken again: they import one another fresh
  const fresh = /\/(materials\/[\w-]+|ground-pages-wgsl|ground-cover-wgsl|standard-wgsl|landform-wgsl|palette|understorey-light|stand-tone|woodland-view|own-air-shader|surface-atmosphere-wgsl)\.js$/;
  await page.route((u) => u.searchParams.has('live'), async (route) => {
    const url = new URL(route.request().url()), n = url.searchParams.get('live'); url.search = '';
    const res = await route.fetch({ url: url.href }), at = url.pathname;
    const body = (await res.text()).replace(/(from\s*')(\.[^']+)(')/g, (m, a, path, b) => fresh.test(new URL(path, 'http://x' + at).pathname) ? a + path + '?live=' + n + b : m);
    await route.fulfill({ response: res, body });
  });
  await page.evaluate(() => {
    const texts = async (n) => {
      const out = {};
      for (const m of ['materials/terrain-wgsl', 'materials/ocean-wgsl', 'materials/rock-wgsl', 'materials/scatter-wgsl', 'materials/farflora-wgsl', 'materials/surface-atmosphere-wgsl', 'materials/cloud-field-wgsl', 'materials/atmosphere-shell-wgsl']) {
        const mod = await import('/src/webgpu/world/' + m + '.js' + (n ? '?live=' + n : ''));
        for (const [k, v] of Object.entries(mod)) if (typeof v === 'string' && v.length > 200) out[m + k] = v;
      }
      return out;
    };
    const drawn = () => { const all = new Set(); NMS._internals.scene.traverse((o) => { for (const m of [o.material, o.customDepthMaterial].flat()) if (m?.userData?.wgslWorld?.code) all.add(m.userData.wgslWorld); });
      for (const p of LOOK.planets()) for (const m of [p.terrainMaterial, p.liquidMat]) if (m?.userData?.wgslWorld?.code) all.add(m.userData.wgslWorld); return [...all]; };
    LOOK.reload = async (n) => {
      const old = LOOK.texts ?? await texts(0), now = LOOK.texts = await texts(n); let count = 0;
      const pairs = Object.keys(now).filter((k) => old[k] && old[k] !== now[k]).sort((a, b) => old[b].length - old[a].length);
      for (const d of drawn()) {
        let code = d.whole ?? d.code; const was = code;
        for (const k of pairs) if (code.includes(old[k])) code = code.split(old[k]).join(now[k]);
        d.whole = code; if (code !== was || d.code !== code) { d.code = code; d.version = (d.version || 0) + 1; count++; }
      }
      return { changed: pairs, materials: count };
    };
    LOOK.edit = (edits) => {
      const missing = new Set(edits.map((e) => e[0]));
      for (const d of drawn()) { d.whole ??= d.code; let code = d.whole; for (const [from, to] of edits) if (code.includes(from)) { missing.delete(from); code = code.split(from).join(to); } if (code !== d.code) { d.code = code; d.version = (d.version || 0) + 1; } }
      return [...missing];
    };
  });
  console.log('live');
  for (let n = 1, idle = Date.now(); !existsSync(dir + '/quit') && Date.now() - idle < Number(arg('idle', 600)) * 1000;) {
    if (!existsSync(`${dir}/${n}.json`)) { await page.waitForTimeout(300); continue; }
    await page.waitForTimeout(150);
    try {
      const job = JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8')), to = job.out || out; await mkdir(to, { recursive: true });
      if (job.sun != null) sun = job.sun;
      if (job.reload) { console.log('reload', JSON.stringify(await page.evaluate((k) => LOOK.reload(k), Date.now()))); await page.waitForTimeout(1500); }
      if (job.edits) { for (const e of await page.evaluate((e) => LOOK.edit(e), job.edits)) console.log('NOT FOUND', e.slice(0, 90)); await page.waitForTimeout(1500); }
      const cdp = job.profile ? await page.context().newCDPSession(page) : null;
      if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start'); }
      const watched = job.trace ? await watchProcesses(job.trace) : null;
      if (job.eval) console.log('eval', JSON.stringify(await page.evaluate(job.eval)));
      const all = {}; for (const set of Object.keys(VIEWS)) if (set !== 'cloud' || job.views?.some((v) => String(v).startsWith('cloud'))) for (const [k, js] of await VIEWS[set]()) all[k] = js;
      for (const v of job.views || []) {
        const [name, js] = Array.isArray(v) ? v : [v, all[v]];
        if (js == null) { console.log('no view', name); continue; }
        await shoot(name, js, to, job.wait ? job.wait * 1000 : wait);
      }
      if (job.routes) { await installRoute(page); for (const [name, route] of Object.entries(job.routes)) { await flyRoute(page, name, typeof route === 'string' ? await page.evaluate(route) : route, to); } }
      if (watched) await watched(`${to}/trace-${n}.json`);
      if (job.memory) await holdings();
      if (job.dump) await ledger(to);
      if (cdp) { const { profile } = await cdp.send('Profiler.stop'); writeFileSync(`${to}/profile-${n}.json`, JSON.stringify(profile)); report(profile, Number(job.profile) || 30); await cdp.detach(); }
    } catch (e) { console.log('FAILED', String(e.stack || e).slice(0, 700)); }
    for (const e of errors.splice(0)) console.log('shader or page error', e);
    console.log('=== done', n); n++; idle = Date.now();
  }
}
// What each of the browser's processes has put its memory to, by its own books.
async function ledger(to) {
  const cdp = await page.context().newCDPSession(page), events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) events.push(e); });
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['disabled-by-default-memory-infra', '__metadata'], excludedCategories: ['*'], memoryDumpConfig: { triggers: [] } } });
  console.log('dump', JSON.stringify(await cdp.send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' })));
  const over = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok)); await cdp.send('Tracing.end'); await over; await cdp.detach();
  await writeFile(`${to}/memory.json`, JSON.stringify(events));
  const names = new Map(events.filter((e) => e.name === 'process_name').map((e) => [e.pid, e.args.name])), mb = (n) => (n / 1048576).toFixed(0).padStart(6);
  for (const pid of new Set(events.filter((e) => e.ph === 'v').map((e) => e.pid))) {
    const sizes = new Map(); let totals = {};
    for (const e of events) if (e.ph === 'v' && e.pid === pid) { const d = e.args.dumps ?? {}; Object.assign(totals, d.process_totals ?? {});
      for (const [name, { attrs }] of Object.entries(d.allocators ?? {})) for (const key of ['effective_size', 'size']) { const v = attrs?.[key]; if (v) { sizes.set(name, parseInt(v.value, 16)); break; } } }
    console.log(`-- ${names.get(pid) ?? pid}: ${Object.entries(totals).map(([k, v]) => k + (/^[0-9a-f]+$/.test(v) ? mb(parseInt(v, 16)) : ' ' + v)).join(', ')}`);
    const shown = [...sizes].filter(([name, n]) => n > 12e6 && name.split('/').length <= 4 && !/0x[0-9a-f]{6,}$/.test(name)).sort((a, b) => b[1] - a[1]).slice(0, 34);
    for (const [name, n] of shown) console.log('  ', mb(n), name);
  }
}
// Every array buffer and picture that is alive in the page, by owner, in megabytes.
async function holdings() {
  const card = await page.evaluate(() => window.onTheCard()), size = (n) => (n / 1048576).toFixed(0);
  console.log(`on the card: ${size(card.all)} MB in ${card.count}`);
  for (const [k, n, count] of card.list) console.log(`  ${size(n).padStart(6)} MB  ${String(count).padStart(5)}  ${k}`);
  const cdp = await page.context().newCDPSession(page), of = async (expression) => {
    const { result } = await cdp.send('Runtime.evaluate', { expression }); return (await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId })).objects.objectId;
  };
  await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.collectGarbage'); const use = await cdp.send('Runtime.getHeapUsage');
  // (a query for what all the typed arrays descend from finds none of them)
  const kinds = []; for (const k of ['ArrayBuffer', 'Uint8Array', 'Uint8ClampedArray', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'DataView']) kinds.push(await of(k + '.prototype'));
  const [attributes, textures, bitmaps] = [await of('NMS._THREE.BufferAttribute.prototype'), await of('NMS._THREE.Texture.prototype'), await of('ImageBitmap.prototype')];
  const { result, exceptionDetails } = await cdp.send('Runtime.callFunctionOn', { objectId: attributes, returnByValue: true, arguments: [attributes, textures, bitmaps, ...kinds].map((objectId) => ({ objectId })), functionDeclaration: `function (attributes, textures, bitmaps, ...kinds) {
    const owner = new Map(), sums = new Map(), held = new Set(kinds.flatMap((list) => Array.from(list, (v) => ArrayBuffer.isView(v) ? v.buffer : v))), add = (k, n) => { const v = sums.get(k) ?? [0, 0]; v[0] += n; v[1]++; sums.set(k, v); };
    for (const t of textures) if (t.source) for (const m of [t.image, ...(t.mipmaps ?? []), ...(Array.isArray(t.image) ? t.image : [])]) if (m?.data?.buffer) owner.set(m.data.buffer, 'texture ' + (t.name || t.constructor.name + ' ' + m.width + 'x' + m.height + (m.depth > 1 ? 'x' + m.depth : '')));
    const drawn = new Map(), scenes = [NMS._internals.scene]; for (const v of Object.values(NMS._internals)) if (v?.isObject3D && v !== scenes[0]) scenes.push(v);
    for (const scene of scenes) scene.traverse((o) => { const g = o.geometry; if (!g?.attributes) return; let top = o; while (top.parent && top.parent !== scene) top = top.parent;
      const name = (top.name || top.type) + ' / ' + (o.name || o.type).slice(0, 40); for (const a of [...Object.values(g.attributes), g.index]) { const b = (a?.data?.array ?? a?.array)?.buffer; if (b && !drawn.has(b)) drawn.set(b, name); } });
    for (const [b, name] of drawn) if (!owner.has(b)) owner.set(b, 'mesh ' + name.replace(/\d{3,}|[0-9a-f]{8,}/g, '#'));
    for (const a of attributes) if (a.array?.buffer && !owner.has(a.array.buffer)) owner.set(a.array.buffer, 'attribute ' + (a.name || a.constructor.name + ' of ' + a.itemSize));
    const seen = new Set(), queue = [], walk = (o, path, depth) => { if (o && (typeof o === 'object' || typeof o === 'function') && depth < 13 && !seen.has(o)) { seen.add(o); queue.push([o, path, depth]); } };
    const visit = ([o, path, depth]) => {
      if (ArrayBuffer.isView(o)) { if (!owner.has(o.buffer)) owner.set(o.buffer, path); return; } if (o instanceof ArrayBuffer) { if (!owner.has(o)) owner.set(o, path); return; } if (o instanceof Node || o === window) return;
      if (o instanceof Map || o instanceof Set) { let n = 0; for (const [k, e] of o.entries()) { if (n++ > 20000) break; walk(e, path + '[]', depth + 1); walk(k, path + '{}', depth + 1); } return; }
      if (Array.isArray(o)) { for (let i = 0; i < Math.min(o.length, 20000); i++) walk(o[i], path + '[]', depth + 1); return; }
      for (const k of Object.getOwnPropertyNames(o)) { const d = Object.getOwnPropertyDescriptor(o, k); if (d && 'value' in d) walk(d.value, path + '.' + k.replace(/\d{2,}|[0-9a-f]{8,}/g, '#'), depth + 1); }
    };
    for (const p of LOOK.planets()) walk(p, 'planet', 0); walk(NMS._ff, 'trees', 0); walk(NMS._pipeline, 'pipeline', 0); walk(NMS._internals, 'game', 0); walk(NMS, 'NMS', 0);
    for (let i = 0; i < queue.length; i++) visit(queue[i]);
    let all = 0; for (const b of held) { all += b.byteLength; add(owner.get(b) ?? (b.byteLength > 4e6 ? 'unknown of ' + (b.byteLength / 1048576).toFixed(1) + ' MB' : 'unknown, small'), b.byteLength); }
    let pictures = 0; for (const b of bitmaps) pictures += b.width * b.height * 4;
    return { all, pictures, count: [held.size, bitmaps.length], list: [...sums].map(([k, v]) => [k, ...v]).sort((a, b) => b[1] - a[1]).slice(0, 45) };
  }` }), mb = (n) => (n / 1048576).toFixed(0);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  console.log(`memory: heap ${mb(use.usedSize)} MB of ${mb(use.totalSize)}, outside it ${mb(use.backingStorageSize ?? 0)}; ${result.value.count[0]} buffers ${mb(result.value.all)} MB, ${result.value.count[1]} bitmaps ${mb(result.value.pictures)} MB`);
  for (const [k, n, count] of result.value.list) console.log(`  ${mb(n).padStart(6)} MB  ${String(count).padStart(5)}  ${k}`);
  await cdp.detach();
}
await writeFile(`${out}/report.json`, JSON.stringify({ query, sun, body, seen, errors }, null, 1));
// (a browser whose graphics process hangs never says it has closed)
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
server.close();
process.exit(errors.length ? 1 : 0);
