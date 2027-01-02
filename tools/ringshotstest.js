// The ship's gun among the rocks of a ring (src/ring-shots.js), without a picture.
import assert from 'node:assert/strict';
import { rockShape, HULLS } from '../src/ring-chip-hull.js';
import { RingRocks } from '../src/ring-rocks.js';
import { rockForm, rockGap } from '../src/ring-rock-form.js';
import { LooseRocks, RingShots, lots, slugsFor } from '../src/ring-shots.js';
import { RingStrikes } from '../src/ring-strikes.js';
import { resolveRingSpec } from '../src/rings.js';

const spec = resolveRingSpec({ seed: 'strikes', type: 'gasGiant', radius: 1.3e7,
  ringSystem: { present: true, innerRadiusRatio: 1.45, outerRadiusRatio: 2.5, opticalDepth: .8, iceFraction: .8, gaps: [.35, .7] } });
const TAU = Math.PI * 2, R0 = spec.innerR + .3 * (spec.outerR - spec.innerR), TURN = .125, len = v => Math.hypot(...v);
const shapes = Array.from({ length: HULLS }, (_, n) => rockShape(spec.seed + ':' + n));
const place = { x: R0 * Math.cos(TURN * TAU), y: 30, z: R0 * Math.sin(TURN * TAU), angle: TURN * TAU };
const make = () => { const s = new RingStrikes(new RingRocks(spec), n => shapes[n]); s.shots = new RingShots(s.rocks, n => shapes[n], s.worn); s.loose = new LooseRocks(); return s; };
const shoot = (s, from, to, loose = null) => s.shots.meet({ r: R0, turn: TURN, from, to, time: 3, loose });

// 1. How much a rock takes
for (let r = .5, last = 0; r < 110; r *= 1.3) { const n = slugsFor(r); assert.ok(n >= last && n >= 1); last = n; }
assert.equal(slugsFor(1), 1); assert.ok(slugsFor(6) >= 4 && slugsFor(6) <= 7); assert.ok(slugsFor(60) > 50);

// 2. What one aims at is what is hit, on its skin, whatever the length of the frame
{
  const s = make(), rocks = s.rocks.near(R0, 30, TURN, 1500, [], 0, 0, 1).filter(r => r.radius > 1).map(r => ({ ...r }));
  assert.ok(rocks.length > 20, 'there are rocks to shoot at: ' + rocks.length);
  let hits = 0, first = 0;
  for (const rock of rocks.slice(0, 120)) {
    const aim = [rock.x, rock.y, rock.z], d = len([aim[0], aim[1] - 30, aim[2]]), end = [0, 1, 2].map(i => [0, 30, 0][i] + (aim[i] - [0, 30, 0][i]) * 1.2);
    const whole = shoot(s, [0, 30, 0], end);
    assert.ok(whole, 'a rock aimed at is hit'); hits++;
    if (whole.rock.level === rock.level && whole.rock.i === rock.i && whole.rock.j === rock.j) first++;
    assert.ok(whole.t * 1.2 <= 1.0001 && whole.far < d + 1);
    assert.ok(Math.abs(len(whole.out) - 1) < 1e-6);
    if (whole.rock.radius >= 1.5) {
      const gap = rockGap(rockForm(whole.rock, 3), shapes[rockForm(whole.rock, 3).hull], [whole.at[0] - whole.rock.x, whole.at[1] - whole.rock.y, whole.at[2] - whole.rock.z]);
      assert.ok(Math.abs(gap) < .8, 'on its skin: ' + gap);
    }
    // in steps, as the frames cut the way up
    let stepped = null; const parts = 23;
    for (let k = 0; k < parts && !stepped; k++) stepped = shoot(s, ...[k, k + 1].map(n => [0, 1, 2].map(i => [0, 30, 0][i] + (end[i] - [0, 30, 0][i]) * n / parts)));
    assert.ok(stepped, 'nothing slips between two frames');
    assert.ok(len([0, 1, 2].map(i => stepped.at[i] - whole.at[i])) < 1.2, 'the same place');
  }
  assert.ok(first > hits * .6, 'mostly the one that was aimed at');
  assert.equal(shoot(s, [0, 5000, 0], [0, 9000, 0]), null, 'nothing stands above the ring');
}

// 3. It is worn down and comes apart, and is gone for everyone
for (const [least, most, kind] of [[1.2, 2.4, 'shatter'], [4, 9, 'split'], [13, 30, 'shatter']]) {
  const s = make(), rock = { ...s.rocks.near(R0, 30, TURN, 4000, [], 0, 0, least).find(r => r.radius > least && r.radius < most) };
  const back = [0, 1, 2].map(i => ([0, 30, 0][i] - [rock.x, rock.y, rock.z][i])), d = len(back), from = [rock.x, rock.y, rock.z].map((c, i) => c + back[i] / d * (rock.radius * 2 + 3));
  let n = 0, e = null;
  while (n < 400) {
    const m = shoot(s, from, [rock.x, rock.y, rock.z]);
    assert.ok(m, 'still there'); if (m.rock.level !== rock.level || m.rock.i !== rock.i || m.rock.j !== rock.j) { s.shots.strike(m, place, 3); n++; continue; }
    e = s.shots.strike(m, place, 3); n++;
    assert.ok(e.pieces.length && e.pieces.every(p => p.radius > 0 && p.radius < rock.radius && p.velocity.every(Number.isFinite)));
    assert.equal(e.at[1], m.at[1] - 30);
    if (e.kind !== 'chip') break;
  }
  assert.equal(e.kind, kind); assert.ok(n >= slugsFor(rock.radius));
  assert.ok(s.rocks.isBroken(rock.level, rock.i, rock.j));
  assert.ok(e.pieces.reduce((v, p) => v + p.radius ** 3, 0) < rock.radius ** 3, 'no more stone than there was');

  // 4. The great pieces can be shot again, and run into
  let dropped = 0; for (const p of e.pieces) { p.life = 60; p.held = { still: () => true, drop: () => dropped++ }; }
  s.loose.add(e.pieces, place, lots(e.seed)); s.loose.update(.5);
  if (rock.radius < 4) continue;
  const near = s.loose.from(place); assert.ok(near.length > 2, 'pieces worth a slug');
  const q = near.reduce((a, b) => a.radius > b.radius ? a : b), before = near.length, out = [q.x, q.y, q.z];
  for (let k = 0; k < 60 && !q.loose.gone; k++) {
    const m = s.shots.meet({ r: R0, turn: TURN, from: [out[0] + q.radius + .5, out[1], out[2]], to: out, time: 3, loose: s.loose.from(place) });
    const b = s.shots.strike(m, place, 3); if (b.loose && b.kind !== 'chip') s.loose.drop(b.loose);
  }
  assert.ok(q.loose.gone && dropped > 0, 'a piece bursts in its turn'); s.loose.update(.01); assert.ok(s.loose.list.length < before);
  const other = s.loose.from(place)[0];
  const met = s.sweep({ r: R0, y: other.y, turn: TURN, moved: [0, 0, 8], velocity: [0, 0, 200], axes: [-1, 0, 0, 0, 1, 0, 0, 0, -1], dt: .04, time: 3, loose: [{ ...other, x: 0, z: 12 }] });
  assert.ok(met.some(b => b.loose === other.loose), 'the hull meets them too');
}

// 5. Where the pieces go does not depend on where the ship has gone since
{
  const l = new LooseRocks(); l.add([{ radius: 2, life: 50, at: [10, 0, 100], velocity: [1, 2, 3] }], place, lots(1)); l.update(2);
  const a = TURN * TAU + 200 / R0, [p] = l.from({ x: R0 * Math.cos(a), y: 0, z: R0 * Math.sin(a), angle: a });
  assert.ok(Math.abs(p.x - 12) < .1 && Math.abs(p.y - 34) < 1e-6 && Math.abs(p.z + 94) < .1, JSON.stringify(p));
  l.update(60); assert.equal(l.list.length, 0);
}

// 6. What it costs
{
  const s = make(), began = performance.now(); let n = 0;
  for (let k = 0; k < 2000; k++) { const a = k * .7, z = 20 + (k * 37) % 3500; if (shoot(s, [Math.sin(a) * 60, 30, z], [Math.sin(a) * 60, 30, z + 26])) n++; }
  const each = (performance.now() - began) / 2000;
  assert.ok(each < .5, 'dear: ' + each);
  console.log(`PASS: ring shots (${n} of 2000 stretches met a rock; ${each.toFixed(3)} ms a slug and frame)`);
}
