// The sky run forward to an hour that is waited for: over nights, months and years, on
// the worlds of the home system and of some others. No browser.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec, orbitalPosition, orientationAt } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { TimeWarp, dayLength, pace } from '../src/time-warp.js';

assert.equal(pace(0), 0); assert.equal(pace(1), 1);
for (let i = 1; i <= 200; i++) assert.ok(pace(i / 200) > pace((i - 1) / 200), 'time never stands still nor runs back');
assert.ok(pace(0.02) < 0.004 && 1 - pace(0.98) < 0.004, 'it starts and stops softly');

const skyOf = (specs, spec, up) => {
  const parent = specs.find((s) => s.bodyId === spec.parentId);
  return { up, spin: spec.rotationPeriodHours, sun: (h) => {
    const at = orbitalPosition(spec.orbit, h, new THREE.Vector3());
    if (parent) at.add(orbitalPosition(parent.orbit, h, new THREE.Vector3()));
    return at.negate().normalize().applyQuaternion(orientationAt(spec, h, new THREE.Quaternion()).invert()).toArray();
  } };
};
const angle = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;

let long = 0, still = 0, worst = 0, fastest = 0, at = '';
const catalog = new GalaxyCatalog('MILKY-038');
for (const id of [HOME_SYSTEM_ID, 'MW-0010', 'MW-0177', 'MW-0400', 'MW-0925']) {
  const { bodies } = generateSystemSpec('MILKY-038', catalog.getSystem(id));
  for (const spec of bodies) for (const [k, wait] of [3, 11, 60, 700, 1930, 11000].entries()) {
    const start = 17.3 + 411 * k, target = start + wait, up = new THREE.Vector3(Math.cos(k), 0.3, Math.sin(k)).normalize().toArray();
    const sky = skyOf(bodies, spec, up), warp = new TimeWarp({ start, target, ...sky }), of = `${id} ${spec.bodyId} +${wait} h`;
    assert.ok(warp.seconds >= 1.8 && warp.seconds <= 9, `${of}: ${warp.seconds} s`);
    let hours = start, was = sky.sun(start), jumps = 0;
    for (let i = 0; i < 700 && !warp.done; i++) {
      const next = warp.step(1 / 60), now = sky.sun(next); assert.ok(next >= hours && next <= target + 1e-9, `${of}: hours run on`);
      if (warp.skipped) {
        // The seasons may have gone on, so it need not be as deep under the ground; but it is
        // under the ground before and after, and in the same quarter of the sky.
        jumps++; const gone = Math.abs(((Math.atan2(was[2], was[0]) - Math.atan2(now[2], now[0])) * 180 / Math.PI + 540) % 360 - 180); worst = Math.max(worst, gone);
        assert.ok(gone < 8, `${of}: the sun jumps ${gone.toFixed(1)} degrees over the days left out`);
        if (warp.day !== Infinity) for (const s of [was, now]) assert.ok(s[0] * up[0] + s[1] * up[1] + s[2] * up[2] < -0.12, `${of}: they are left out while it is dark`);
      } else if (angle(was, now) > fastest) { fastest = angle(was, now); at = `${of}: ${warp.played.toFixed(0)} h played, a day of ${warp.day.toFixed(1)}, in ${warp.seconds.toFixed(1)} s`; }
      hours = next; was = now;
    }
    assert.ok(warp.done && warp.hours === target, `${of}: it ends at the very hour`);
    assert.ok(jumps <= 1); if (jumps) long++; if (warp.day === Infinity) still++;
  }
}
assert.ok(long > 40 && still > 0, 'long waits and worlds that keep one face to the sun were both tried');
assert.ok(fastest < 2.8, `the sun goes ${fastest.toFixed(2)} degrees in a sixtieth of a second, ${at}`);
// a card that can hardly keep up still gets there in its time
{ const warp = new TimeWarp({ start: 0, target: 2000 }); let t = 0; while (!warp.done) { warp.step(0.4); t += 0.4; } assert.ok(t <= 9.4 && warp.hours === 2000); }
// noon to noon where the year hardly counts
assert.ok(Math.abs(dayLength((h) => [Math.cos(h / 24 * 2 * Math.PI), 0, Math.sin(h / 24 * 2 * Math.PI)], 5, 24) - 24) < 1e-6);
console.log(`time warp: ${long} long waits, the sun ${worst.toFixed(2)}° off at the worst, ${fastest.toFixed(2)}° in a frame`);
