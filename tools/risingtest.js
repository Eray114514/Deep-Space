// Getting out of bed (src/station/habitat/rising.js), told frame by frame without a picture of it:
// nothing of the body goes through the mattress or the floor, no arm or leg is pulled longer than it
// is, a hand that bears does not slide, and the eye never jerks.
//   node tools/risingtest.js [--trace]
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { REST } from '../src/surface/explorer/rig.js';
import { Rising, STOOD, TIMES, TOP } from '../src/station/habitat/rising.js';

const trace = process.argv.includes('--trace'), body = new Rising(), { at } = body.rig, dt = 1 / 60, rows = [], faults = new Map();
const note = (what, much, when) => { const had = faults.get(what); if (!had || much > had.much) faults.set(what, { much, when }); };
// how thick each part is, where it lies on something
const THICK = { pelvis: .095, chest: .10, elbow: .035, wrist: .030, knee: .060, ankle: .055 }, GIVES = .050;
const onBed = (p) => p.z > .02 && p.z < 1.05 && p.x > -1.13 && p.x < .92;
const was = { eye: new Vector3(), pace: new Vector3(), gaze: new Quaternion() }, seen = { pace: 0, jerk: 0 };
let n = 0; const frames = [];
for (let t = 0; t <= TIMES.up; t += dt) frames.push({ up: t / TIMES.up, off: 0 });
for (let t = 0; t <= TIMES.off; t += dt) frames.push({ up: 1, off: t / TIMES.off });
for (const f of frames) {
  body.lay(f); const when = f.off ? `off ${f.off.toFixed(2)}` : `up ${f.up.toFixed(2)}`, { eye, pose } = body;
  for (const [name, list] of Object.entries({ pelvis: [at.pelvis], chest: [at.chest], elbow: at.elbow, wrist: at.wrist, knee: at.knee, ankle: at.ankle })) for (const [i, p] of list.entries()) {
    const floor = onBed(p) ? TOP : 0, deep = floor + THICK[name] - p.y; if (deep > GIVES) note(`${name} ${list.length > 1 ? 'lr'[i] : ''} into ${floor ? 'the bed' : 'the floor'}`, deep, when);
    assert.ok([p.x, p.y, p.z].every(Number.isFinite), `${name} at ${when}`);
  }
  for (let i = 0; i < 2; i++) {
    const leg = at.ankle[i].distanceTo(pose.ankle[i]); if (leg > .012) note(`leg ${'lr'[i]} too short by`, leg, when);
    const arm = at.wrist[i].distanceTo(body.at?.[i] ?? at.wrist[i]); if (arm > .01) note(`arm ${'lr'[i]}`, arm, when);
    const bent = at.elbow[i].distanceTo(at.shoulder[i]); assert.ok(Math.abs(bent - REST.upper) < .002);
  }
  const pace = eye.clone().sub(was.eye).divideScalar(dt); if (n > 0) { seen.pace = Math.max(seen.pace, pace.length()); if (n > 1) { const j = pace.distanceTo(was.pace) / dt; if (j > seen.jerk) { seen.jerk = j; seen.at = when; } } } was.pace.copy(n ? pace : pace.setScalar(0)); was.eye.copy(eye); n++;
  if (trace && n % 12 === 1) rows.push(`${when.padEnd(9)} eye ${eye.toArray().map((v) => v.toFixed(2)).join(' ')}  hips ${at.pelvis.toArray().map((v) => v.toFixed(2)).join(' ')}  knees ${at.knee.map((p) => p.toArray().map((v) => v.toFixed(2)).join(' ')).join(' | ')}  wrists ${at.wrist.map((p) => p.toArray().map((v) => v.toFixed(2)).join(' ')).join(' | ')}`);
}
for (const row of rows) console.log(row);
if (trace) { for (const [what, { much, when }] of faults) console.log(what, much.toFixed(3), when); console.log('eye at most', seen.pace.toFixed(2), 'm/s', seen.jerk.toFixed(1), 'm/s2 at', seen.at); }
body.lay({ up: 0 }); assert.ok(body.eye.y > .85 && body.eye.y < 1.02, `the eye over the pillow: ${body.eye.y}`);
body.lay({ up: 1 }); const sat = body.eye.y; assert.ok(sat > 1.28 && sat < 1.46, `the eye of somebody who sits: ${sat}`);
body.lay({ up: 1, off: 1 }); assert.ok(Math.abs(body.eye.y - 1.70) < .035 && Math.abs(-body.eye.z - STOOD) < .05, `on the feet: ${body.eye.toArray()}`);
if (!trace) assert.deepEqual([...faults].map(([what, { much, when }]) => `${what} ${much.toFixed(3)} ${when}`), []);
assert.ok(seen.pace < 1.9 && seen.jerk < 14, `the eye is thrown about: ${seen.pace.toFixed(2)} m/s, ${seen.jerk.toFixed(1)} m/s2`);
console.log('rising: ok');
