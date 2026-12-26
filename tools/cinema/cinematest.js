import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { flockSettings, prepareRoute } from '../../src/life/flock.js';
import { PNG } from 'pngjs';
import { job } from '../cinema.js';
import { spline, timeline } from './timeline.js';
import { exposure } from './shutter.js';
import { match, openOutput } from './output.js';

const approx = (x, y, e = 1e-6) => assert.ok(Math.abs(x - y) < e, x + ' != ' + y);
const keys = [[0, 3], [0.25, 4], [2, 8], [4, 8], [5, 6]];
const curve = spline(keys), h = 1e-7;
for (const [t, value] of keys) {
  approx(curve(t), value);
  approx((curve(t) - curve(t - h)) / h, (curve(t + h) - curve(t)) / h, 0.00001);
}
approx(curve.integral(4) - curve.integral(2), 16);
const dir = [0,1,0], camera = [{ t: 0, pos: [1,2,3], mm: 25 }, { t: 2, pos: [5,2,3], mm: 45 }];
const shot = { duration: 2, dir, camera, handheld: 0.18, rate: [[0,0],[2,3600]] };
const a = timeline(shot, 'A'), b = timeline(shot, 'A');
approx(a(2).hours, 1);
approx(a(1).cam.mm, 35);
assert.deepEqual(a(0.7), b(0.7));
assert.notEqual(a(0.7).cam.pitch, timeline(shot, 'B')(0.7).cam.pitch);
assert.throws(() => timeline({ ...shot, dir: [0,0,0] }));
assert.throws(() => timeline({ ...shot, camera: [camera[0], camera[0]] }));
assert.throws(() => timeline({ ...shot, look: 'ship' }));
assert.throws(() => timeline({ ...shot, rate: [[0, 12], [1, -3]] }));
assert.throws(() => timeline({ ...shot, pad: true }));
assert.doesNotThrow(() => timeline({ ...shot, star: 'MW-0002' }));
for (const star of ['MW-2', 'home', 7]) assert.throws(() => timeline({ ...shot, star }));
assert.throws(() => timeline({ ...shot, clouds: 'false' }));
assert.throws(() => timeline({ ...shot, weatherHours: 'noon' }));
assert.doesNotThrow(() => timeline({ ...shot, weatherHours: 900 }));
assert.throws(() => job({ shots: [shot] }, 'wrong', { still: '120' }));
assert.throws(() => job({ shots: [shot] }, 'wrong', { resume: '121' }));
assert.throws(() => job({ shots: [{ ...shot, duration: 0.1234 }] }, 'wrong', {}));
assert.equal(job({ shots: [shot] }, 'shot', { still: '119' }).count, 1);
approx(timeline({ ...shot, rate: 60 })(-2).hours, -2 / 60);
const fly = timeline({ ...shot, ship: [
  { t: 0, pos: [0, 10, -20], velocity: [0, 0, 20] },
  { t: 2, pos: [0, 10, 20], velocity: [0, 0, 20] },
] });
for (let i = 0; i <= 120; i++) approx(fly(i / 60).hull.pos[2], i / 3 - 20);
assert.throws(() => job({ shots: [shot] }, '../bad', {}));
for (const [samples, shutter] of [[1, 0.5], [8, 0.5], [5, 1], [16, 0.25]]) {
  const steps = exposure(24, samples, shutter);
  assert.equal(steps.length, samples);
  approx(steps.reduce((sum, { dt }) => sum + dt, 0), 1 / 24);
  // (each step ends as long after the one before as it says it takes)
  steps.forEach(({ at, dt }, k) => approx(at - (k ? steps[k - 1].at : steps.at(-1).at - 1 / 24), dt));
  assert.ok(steps.at(-1).at < shutter / 24 + 1e-9);
}
assert.equal(job({ shots: [shot] }, 'plate', {}).samples, 16);
assert.equal(job({ shots: [shot] }, 'plate', { draft: true }).samples, 1);
assert.throws(() => job({ output: { samples: 0 }, shots: [shot] }, 'plate', {}));
assert.throws(() => job({ output: { shutter: 1.2 }, shots: [shot] }, 'plate', {}));
const cuts = job({ shots: [shot, shot] }, 'cuts', {});
assert.equal(cuts.cuts[1].start, 120);
assert.equal(cuts.count, 240);
const flock = { start: [0,70,0], heading: 16, count: 23, follow: 4, seed: 'ridge' };
assert.throws(() => timeline({ ...shot, relative:'flock' }));
assert.throws(() => timeline({ ...shot, look:'flock' }));
for (const invalid of [{ count:41 }, { count:14 }, { follow:23 }, { speed:0 }, { species:'duck' },
  { heading:null }, { path:[] }, { formation:'m' }, { seed:{} }, { start:[1,2] }]) {
  assert.throws(() => timeline({ ...shot, flock:{ ...flock, ...invalid } }));
}
const geese = timeline({ ...shot, flock, relative:'flock', look:'flock' }, 'A');
assert.deepEqual(a(0.7), geese(0.7));
const mountain = { R: 2e5, height: n => 270*Math.exp(-((n.z*2e5-470)**2)/24000) };
const axis = new Vector3(0,1,0);
for (const formation of ['line','v','uneven']) {
  const params = flockSettings({ ...flock, formation },'A');
  const route = prepareRoute(mountain,axis,params,127);
  const mark = route.at(44.37).pos.toArray();
  const phases = new Set(route.birds.map(b=>b.phase));
  assert.equal(phases.size, flock.count);
  for (let frame=0; frame<3000; frame+=5) {
    route.at(frame/24);
    for (const [j,bird] of route.birds.entries()) {
      approx(bird.dir.length(),1);
      const h = bird.pos.length()-mountain.R-mountain.height(bird.up);
      assert.ok(h>9, 'clearance '+h);
      for (let i=0; i<j; i++) {
        const d = route.birds[i].pos.distanceTo(bird.pos);
        assert.ok(d>1.61, 'separation '+d);
      }
    }
  }
  assert.deepEqual(route.at(44.37).pos.toArray(),mark);
  assert.deepEqual(prepareRoute(mountain,axis,params,127).at(44.37).pos.toArray(),mark);
}
const path = flockSettings({ path:[[0,180,4],[12,200,70],[45,130,128]] },'B');
assert.ok(Number.isFinite(prepareRoute(mountain,axis,path,12).at(8).pos.x));

const examples = new URL('./examples/', import.meta.url);
for (const name of readdirSync(examples)) {
  const script = JSON.parse(readFileSync(new URL(name, examples)));
  const plan = job(script, name, {}), draft = job(script, name, { draft: true });
  assert.equal(plan.count / plan.fps, draft.count / draft.fps);
  assert.equal(draft.width, 640);
  if (/^0[13]/.test(name)) {
    assert.equal(plan.width, 3840);
    assert.ok(plan.count >= 600 && plan.fps === 60);
  }
  const sample = timeline(script.shots[0]);
  for (let i = 0; i < plan.count; i++) {
    const { cam, hours } = sample(i / plan.fps);
    assert.ok([hours, ...cam.pos, cam.roll, cam.mm, cam.yaw, cam.pitch].every(Number.isFinite));
  }
}

// Exercise a real broken sequence, recovery, lossless frame hashes and
// (when installed) decode and count a tiny silent H.264 file.
mkdirSync('test-results/cinema', { recursive: true });
const root = mkdtempSync('test-results/cinema/check-');
const config = job({ output: { width: 128, height: 72, fps: 12 }, shots: [shot] }, 'clip', {});
const frame = new PNG({ width: 128, height: 72 });
frame.data.fill(135);
const png = PNG.sync.write(frame);
const out = openOutput(config, undefined, root);
assert.throws(() => out.put(0, png.subarray(0, -4), { ms: 1 }));
out.put(0, png, { ms: 2 });
out.put(1, png, { ms: 2 });
out.put(2, png, { ms: 2 });
assert.throws(() => out.finish({}));
assert.throws(() => openOutput({ ...config, fps: 24 }, 'auto', root));
assert.equal(openOutput(config, '1', root).from, 1);
assert.throws(() => openOutput(config, '2', root));
const again = openOutput(config, 'auto', root);
assert.equal(again.from, 1);
assert.ok(match(png, again.previous(0)).same);
for (let i = 1; i < config.count; i++) again.put(i, png, { ms: 2 });
again.finish({});
const result = JSON.parse(readFileSync(join(root, 'clip/report.json')));
assert.equal(result.count, 24);
if (config.mode === 'video') assert.equal(+result.video.duration, 2);
console.log('PASS cinema timeline, camera, cuts, queue recovery, PNG integrity and output sequence');
