// The ground of a riverless world must only ever become clearer on the way down.
// Flies the real page scheduler on a clock of its own, with threads that take as
// long over a page as they do in the game, and reads how fine fixed places are
// drawn as the shader does (bare-lookup-wgsl.js).
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';

const THREADS = 5, PAGE_MS = 150, HEIGHT = 1000, R = 498000, HALF = Math.PI / 2;
let clock = 1000; const jobs = [];
performance.now = () => clock; globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2 };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: THREADS + 3 }, configurable: true });
globalThis.Worker = class { free = 0; postMessage({ id }) { this.free = Math.max(clock, this.free) + PAGE_MS; jobs.push({ at: this.free, to: this, id }); } terminate() {} };

const { FAR, PAGE, WAYS } = await import('../src/landform/bare-page.js');
const { locate } = await import('../src/landform/lattice.js');
const { RING } = await import('../src/webgpu/world/bare-lookup-wgsl.js');
const { BarePages, bareAtlas } = await import('../src/webgpu/world/bare-pages.js');
const { groundView } = await import('../src/webgpu/world/ground-pages.js');

const wide = Math.tan(31 * Math.PI / 180), focal = groundView.focal = 0.5 * HEIGHT / wide;
const lens = groundView.camera = { quaternion: new Quaternion(), projectionMatrix: { elements: [1 / (1.78 * wide), 0, 0, 0, 0, 1 / wide] } };
const device = { createTexture: () => ({ destroy() {} }), queue: { writeTexture() {} } }; bareAtlas(device, 18);
const made = { slope: null, tone: null, far: new Float32Array(FAR * FAR * WAYS), mean: 0 };
const open = () => { const pages = new BarePages({ bare: { spec: { seed: 'approach' } }, R, worldOffsetToLocal: (v, out) => out.copy(v) }); pages.attach(device); return pages; };

{ // the ground is placed by the lens that draws it, whoever else is on the way
  const pages = open(), eye = new Vector3(1e4, R + 40, 2e4), ship = new Vector3(1e4, R + 40, 2e4 + 60); pages.look(eye); const at = pages.eye.clone(), cell = pages.eyeCell.clone();
  pages.update(ship, { focalPx: focal }, true); assert.ok(pages.eye.equals(at) && pages.eyeCell.equals(cell), 'the ground stays where it is under a lens of its own');
  pages.look(ship); assert.ok(!(pages.eye.equals(at) && pages.eyeCell.equals(cell)), 'and goes with that lens'); jobs.length = 0;
}

const forward = new Vector3(), turn = new Matrix4(), lod = { focalPx: focal, viewCone: Math.cos(Math.atan(2.04 * wide)), viewForward: forward };
function frame(pages, eye, ahead, up) {
  clock += 1000 / 60; forward.copy(ahead); lens.quaternion.setFromRotationMatrix(turn.lookAt(new Vector3(), forward, up));
  jobs.sort((a, b) => a.at - b.at); while (jobs.length && jobs[0].at <= clock) { const job = jobs.shift(); job.to.onmessage({ data: { id: job.id, ...made } }); }
  pages.update(eye, lod, true);
}
// How far a page has come in at a place, 0 to 1, or -1 where there is none.
function ripeness(pages, level, at) {
  const n = 2 ** level, x = Math.min(n - 1, Math.floor(at.s * n)), y = Math.min(n - 1, Math.floor(at.t * n)), k = ((level * RING + (y & RING - 1)) * 6 * RING + at.f * RING + (x & RING - 1)) * 2, tag = pages.table[k];
  return !(tag & 1) || tag >>> 13 !== (x >> 5 | y >> 5 << 9) ? -1 : Math.min(1, Math.max(0, (pages.params.z - pages.table[k + 1] / 1000) / 0.35));
}
// The level a place is drawn at, and the one that would give a texel to a pixel.
function drawn(pages, eye, d, at) {
  const p = d.clone().multiplyScalar(R).sub(eye), far = p.length(), facing = -p.dot(d) / far; if (facing < 0.08 || p.dot(forward) / far < Math.cos(0.5)) return null;
  const top = pages.levels - 1, finest = HALF * R / PAGE / 2 ** top, foot = far / focal, full = Math.min(top, top - Math.log2(Math.max(foot, foot / facing / 4) / finest)), want = Math.min(top + 1, Math.max(0, full + Math.log2(pages.params.w)));
  let level = Math.min(top, Math.floor(want)), age = ripeness(pages, level, at); while (age < 0 && level > 0) age = ripeness(pages, --level, at);
  return { got: level - 1 + age * (level === Math.floor(want) ? want - level : 1), full };
}
const up0 = new Vector3(0.3, 0.42, 0.86).normalize(), side = new Vector3(1, 0, 0).addScaledVector(up0, -up0.x).normalize(), over = new Vector3().crossVectors(up0, side), eye = new Vector3(), way = new Vector3();
const places = [2, 8, 30, 120].flatMap((km) => Array.from({ length: 8 }, (_, a) => { const d = up0.clone().addScaledVector(side, Math.cos(a * Math.PI / 4) * km * 1000 / R).addScaledVector(over, Math.sin(a * Math.PI / 4) * km * 1000 / R).normalize(); return { d, at: locate(d.x, d.y, d.z, {}) }; }));

for (const halvings of [0.15, 0.35, 0.8]) {
  const pages = open(); let alt = 8 * R, lost = 0, softest = 0, turns = 0; const seen = places.map(() => ({ best: -9, mark: null, dir: 0 }));
  const stand = () => { eye.copy(up0).multiplyScalar(R + alt).addScaledVector(side, -Math.min(0.25 * alt, 0.6 * R)).setLength(R + alt); way.copy(up0).multiplyScalar(R).sub(eye).normalize(); };
  stand(); for (let i = 0; i < 900; i++) frame(pages, eye, way, side);
  for (let i = 0; alt > 1500; i++) {
    alt *= 2 ** (-halvings / 60); stand(); frame(pages, eye, way, side); if (i % 3) continue;
    places.forEach(({ d, at }, k) => {
      const now = drawn(pages, eye, d, at), s = seen[k]; if (!now) return;
      lost = Math.max(lost, s.best - now.got); s.best = Math.max(s.best, now.got);
      const soft = now.full - now.got; softest = Math.max(softest, soft); s.mark ??= soft;
      if (s.dir <= 0 && soft > s.mark + 0.4) { s.dir = 1; s.mark = soft; turns++; } else if (s.dir >= 0 && soft < s.mark - 0.4) { s.dir = -1; s.mark = soft; turns++; }
      else if (s.dir > 0) s.mark = Math.max(s.mark, soft); else if (s.dir < 0) s.mark = Math.min(s.mark, soft);
    });
  }
  assert.ok(lost < 0.1, `coming down at ${halvings} halvings a second a place lost ${lost.toFixed(2)} levels of what had been seen of it`);
  assert.ok(turns <= places.length, `at ${halvings} the ground went between clear and soft ${turns} times over ${places.length} places`);
  assert.ok(softest < 2.6, `at ${halvings} the ground was ${softest.toFixed(2)} levels short of a texel to a pixel`);
  console.log(`down at ${halvings} halvings a second: nothing lost, softest ${softest.toFixed(2)} levels, ${(turns / places.length).toFixed(1)} turns a place`);
  pages.dispose(); while (jobs.length) { const job = jobs.shift(); job.to.onmessage({ data: { id: job.id, ...made } }); }
}

// On foot every page underfoot stays where it is.
{
  const pages = open(), up = new Vector3(), go = new Vector3(); let run = 0, worst = 0;
  const step = (v) => { run += v / 60; const a = run / R; up.copy(up0).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)); go.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up0, -Math.sin(a)); eye.copy(up).multiplyScalar(R + 2); frame(pages, eye, way.copy(go).addScaledVector(up, -0.15).normalize(), up); };
  for (let i = 0; i < 1200; i++) step(0);
  for (let i = 0; i < 900; i++) { step(5); for (const m of [3, 8, 20]) { const d = eye.clone().addScaledVector(go, m).normalize(), at = locate(d.x, d.y, d.z, {}); let level = pages.levels - 1; while (level > 0 && ripeness(pages, level, at) < 0) level--; worst = Math.max(worst, pages.levels - 1 - level); } }
  assert.equal(worst, 0, `the ground at a walker's feet fell back ${worst} levels`); console.log('on foot: the finest pages stay underfoot'); pages.dispose();
}
process.exit(0);
