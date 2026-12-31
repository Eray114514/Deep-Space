// The hull against the rocks of a ring (src/ring-strikes.js), without a picture.
import assert from 'node:assert/strict';
import { rockShape, HullSet, HULLS } from '../src/ring-chip-hull.js';
import { RingRocks } from '../src/ring-rocks.js';
import { rockForm, rockGap } from '../src/ring-rock-form.js';
import { RingStrikes, SHIP_MASS, Shield, rockMass, verdict } from '../src/ring-strikes.js';
import { resolveRingSpec } from '../src/rings.js';

const spec = resolveRingSpec({ seed: 'strikes', type: 'gasGiant', radius: 1.3e7,
  ringSystem: { present: true, innerRadiusRatio: 1.45, outerRadiusRatio: 2.5, opticalDepth: .8, iceFraction: .8, gaps: [.35, .7] } });
const TAU = Math.PI * 2, R0 = spec.innerR + .3 * (spec.outerR - spec.innerR), len = v => Math.hypot(...v);
const shapes = Array.from({ length: HULLS }, (_, n) => rockShape(spec.seed + ':' + n));
const make = () => new RingStrikes(new RingRocks(spec), n => shapes[n]);
// the ship flies the way round, nose first: its x axis outward, its y the pole, its -z ahead
const AHEAD = [-1, 0, 0, 0, 1, 0, 0, 0, -1];

// 1. What a blow does
for (const speed of [20, 80, 300, 900]) {
  let last = 0;
  for (const radius of [.3, 1, 2, 4, 9, 20, 60, 120]) {
    const v = verdict(radius, speed);
    assert.ok(v.slow >= 0 && v.slow <= speed * 1.31, 'a rock gives back a little at most');
    assert.ok(v.slow > last * .5, 'a heavier rock takes more of the way'); last = v.slow;
    assert.ok(verdict(radius, speed * 2).harm > v.harm);
    assert.ok(verdict(radius, speed, .5).harm === v.harm);
  }
}
assert.equal(verdict(.8, 60).kind, 'shatter');
assert.ok(verdict(.8, 200).slow < 200 * .02, 'a small one hardly slows a ship');
assert.equal(verdict(6, 180).kind, 'split');
assert.equal(verdict(6, 25).kind, 'chip');
assert.equal(verdict(60, 300).kind, 'graze');
assert.ok(verdict(60, 300).slow > 300, 'a mountain throws the ship back');
assert.ok(rockMass(3.6) > SHIP_MASS && rockMass(3) < SHIP_MASS);

// 2. What is met is what is seen: the surface of the drawn shape
for (let n = 0; n < HULLS; n += 2) {
  const at = new HullSet(spec.seed + ':' + n).step(1).attributes.position;
  const form = rockForm({ radius: 40, words: Uint32Array.of(0x9a1f3377, 0x51d0c0de, 0xc3a5b111, 0x1234567 * 6 + n) }, 12.5);
  assert.equal(form.hull, (0x1234567 * 6 + n) % HULLS);
  const q = form.turn;
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-9);
  for (let i = 0; i < at.count; i += 7) {
    const v = [at.getX(i) * form.stretch[0], at.getY(i) * form.stretch[1], at.getZ(i) * form.stretch[2]].map(c => c * 40);
    const t = [q[1] * v[2] - q[2] * v[1] + q[3] * v[0], q[2] * v[0] - q[0] * v[2] + q[3] * v[1], q[0] * v[1] - q[1] * v[0] + q[3] * v[2]];
    const p = [v[0] + 2 * (q[1] * t[2] - q[2] * t[1]), v[1] + 2 * (q[2] * t[0] - q[0] * t[2]), v[2] + 2 * (q[0] * t[1] - q[1] * t[0])];
    assert.ok(Math.abs(rockGap(form, shapes[n], p)) < .02);
  }
}

// 3. A flight the way round, its course held
function fly(strikes, { speed, seconds, fps, y = 30, held = true }) {
  let z = 0, vz = speed; const all = [];
  for (let f = 0; f < seconds * fps; f++) {
    z += vz / fps;
    const events = strikes.sweep({ r: R0, y, turn: z / (TAU * R0) + .125, moved: [0, 0, vz / fps], velocity: [0, 0, vz], axes: AHEAD, dt: 1 / fps, time: f / fps });
    for (const e of events) all.push({ ...e, z: z + e.at[2], ship: z });
    if (!held) { vz += strikes.push[2]; z += strikes.shift[2]; }
  }
  return all;
}
const first = fly(make(), { speed: 300, seconds: 40, fps: 60 });
assert.ok(first.length > 15 && first.length < 900, `12 km through the ring: ${first.length} rocks met`);
assert.deepEqual(first.map(e => [e.level, e.i, e.j]), fly(make(), { speed: 300, seconds: 40, fps: 60 }).map(e => [e.level, e.i, e.j]), 'the same flight meets the same rocks');
for (const e of first) {
  assert.ok(Math.hypot(e.at[0], e.at[1]) < 30 && Math.abs(e.at[2]) < 32, 'struck where the hull is');
  assert.ok(Math.abs(Math.hypot(e.at[0] - e.centre[0], e.at[1] - e.centre[1], e.at[2] - e.centre[2]) / e.radius - .95) < .75);
  const mass = e.pieces.reduce((n, p) => n + rockMass(p.radius), 0);
  assert.ok(mass < e.mass && e.pieces.length <= 13);
  if (e.kind === 'shatter' || e.kind === 'split') assert.ok(e.pieces.length >= 3);
  for (const p of e.pieces) assert.ok(p.radius < e.radius && p.velocity.every(Number.isFinite) && len(p.velocity) < 700);
}
// (no slower or faster machine, and no greater speed, lets the ship through a rock)
const names = list => new Set(list.filter(e => e.radius > .6).map(e => [e.level, e.i, e.j].join()));
const reference = names(first);
for (const [fps, speed, seconds] of [[24, 300, 40], [144, 300, 40], [60, 2400, 5]]) {
  const other = names(fly(make(), { speed, seconds, fps }));
  let missing = 0; for (const n of reference) if (!other.has(n)) missing++;
  assert.ok(missing <= Math.max(1, reference.size * .06), `${fps} fps, ${speed} m/s: ${missing} of ${reference.size} missed`);
}

// 4. What broke is gone, what held is still there
const again = make(), hits = fly(again, { speed: 300, seconds: 20, fps: 60 }).filter(e => e.kind === 'shatter' || e.kind === 'split');
assert.ok(hits.length > 5);
for (const e of hits) assert.ok(again.rocks.isBroken(e.level, e.i, e.j));
const second = fly(again, { speed: 300, seconds: 20, fps: 60 });
for (const e of second) assert.ok(!hits.some(h => h.level === e.level && h.i === e.i && h.j === e.j), 'a rock breaks once');

// 5. A mountain in the way stops the ship and is left standing; it is never gone into
const big = make(); let cliff = null;
for (let i = 0; i < 400 && !cliff; i++) for (let j = 0; j < 40 && !cliff; j++) {
  const k = big.rocks.at(0, Math.floor(R0 / 540) + i, j); if (k && k.radius > 60) cliff = k;
}
assert.ok(cliff);
{
  const { rocks } = big, form = rockForm(cliff, 0); let p = [0, 0, -cliff.radius * 1.6 - 160], v = [0, 0, 220], met = 0, told = 0, fastest = 0, nearest = Infinity;
  for (let f = 0; f < 900; f++) {
    const moved = v.map(c => c / 60); p = p.map((c, i) => c + moved[i]);
    const events = big.sweep({ r: cliff.r + p[0], y: cliff.y + p[1], turn: cliff.turn + p[2] / (TAU * cliff.r), moved, velocity: v, axes: AHEAD, dt: 1 / 60, time: 0 });
    const held = events.filter(e => e.level === 0), before = len(v);
    v = v.map((c, i) => c + big.push[i]); p = p.map((c, i) => c + big.shift[i]);
    if (held.length) { met++; told += held.length; fastest = Math.max(fastest, len(v)); assert.ok(held[0].kind === 'graze' || held[0].kind === 'chip'); assert.ok(len(v) < before * 1.02); }
    nearest = Math.min(nearest, rockGap(form, shapes[form.hull], p));
    // the pilot goes on pushing at it
    if (met) v = v.map((c, i) => c * .995 + (i === 2 ? 20 / 60 : 0));
  }
  assert.ok(met >= 1 && fastest < 200, `${met} blows, the fastest it left at ${fastest.toFixed(0)} m/s`);
  assert.ok(told < 40, `leaning on it is no string of blows (${told})`);
  assert.ok(nearest > 0, `the middle of the ship stayed ${nearest.toFixed(1)} m out`);
  assert.equal(rocks.isBroken(cliff.level, cliff.i, cliff.j), false);
}

// 6. A rock of some metres gives way in the end
{
  const s = make(); let rock = null;
  for (let j = 0; j < 900 && !rock; j++) { const k = s.rocks.at(1, Math.floor(R0 / 130), j); if (k && k.radius > 8 && k.radius < 12) rock = k; }
  let blows = 0, kinds = [];
  for (; blows < 60 && !s.rocks.isBroken(rock.level, rock.i, rock.j); blows++) {
    // (what else stands there is no part of this)
    s.rocks.near = (r, y, turn, reach, out) => { out.length = 0; const k = { ...rock, words: rock.words, x: 0, z: rock.radius * .7 + 19 }; out.push(k); return out; };
    const [e] = s.sweep({ r: rock.r, y: rock.y, turn: rock.turn, moved: [0, 0, 8], velocity: [0, 0, 60], axes: AHEAD, dt: 8 / 60, time: 0 });
    if (e) kinds.push(e.kind);
  }
  assert.ok(blows > 1 && blows < 60, `${blows} blows at 60 m/s: ${kinds.join()}`);
  assert.equal(kinds[0], 'chip'); assert.ok(['split', 'shatter'].includes(kinds.at(-1)));
}

// 7. Nothing happens to a ship at rest, nor to one that was put somewhere else
const still = make();
assert.equal(still.sweep({ r: R0, y: 0, turn: .3, moved: [0, 0, 0], velocity: [0, 0, 0], axes: AHEAD, dt: 1 / 60, time: 0 }).length, 0);
assert.equal(still.sweep({ r: R0, y: 0, turn: .3, moved: [0, 9e5, 0], velocity: [0, 100, 0], axes: AHEAD, dt: 1 / 60, time: 0 }).length, 0);
const shield = new Shield();
for (let i = 0; i < 40; i++) shield.take(4e9);
assert.ok(shield.level > 0 && shield.level < .2);
for (let i = 0; i < 1200; i++) shield.update(1 / 60);
assert.equal(shield.level, 1);

// 8. And it costs next to nothing
const timed = make(); fly(timed, { speed: 400, seconds: 2, fps: 60 });
const start = performance.now(); fly(timed, { speed: 400, seconds: 10, fps: 60 }); const cost = (performance.now() - start) / 600;
assert.ok(cost < 1.5, `${cost.toFixed(2)} ms a frame`);
const kinds = {}; for (const e of first) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
console.log(`PASS: ring strikes (12 km at 300 m/s: ${JSON.stringify(kinds)}; ${cost.toFixed(2)} ms a frame)`);
