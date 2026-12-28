// What the suit's jets do for a jump (src/surface/jets.js), in numbers.
import assert from 'node:assert/strict';
import { JETS, SuitJets } from '../src/surface/jets.js';

// From the ground, with the jump key down over the given spans of seconds.
function leap({ pull = 9.8, spans, dt = 1 / 60, drop = 0, most = 60 }) {
  const jets = new SuitJets(); let h = drop, v = 0, t = 0, was = false, high = 0, hit = 0, free = drop > 0;
  for (; t < most; t += dt) {
    const held = spans.some(([a, b]) => t >= a && t < b), pressed = held && !was; was = held;
    const gain = jets.step({ dt, pressed: pressed && free, held, free, climb: v, height: h, pull });
    v += gain - (free ? pull * dt : 0);
    if (!free && pressed) { v = Math.sqrt(2 * pull * 1.4); free = true; }
    h += v * dt; high = Math.max(high, h);
    if (free && h <= 0) { hit = -v; h = 0; v = 0; free = false; if (t > 0.3) break; }
  }
  return { jets, high, hit, t };
}
const tap = [[0, 0.1]], again = [[0, 0.1], [0.45, 0.55]], hold = [[0, 40]], both = [[0, 0.1], [0.4, 40]];
for (const pull of [1.6, 3.7, 9.8, 14]) {
  const one = leap({ pull, spans: tap }), two = leap({ pull, spans: again }), long = leap({ pull, spans: hold, most: 300 }), late = leap({ pull, spans: both, most: 300 });
  console.log(`pull ${pull}: jump ${one.high.toFixed(1)} m, twice ${two.high.toFixed(1)} m, held ${long.high.toFixed(1)} m for ${long.t.toFixed(1)} s, twice and held ${late.high.toFixed(1)} m; down at ${one.hit.toFixed(1)}, ${two.hit.toFixed(1)}, ${long.hit.toFixed(1)} m/s`);
  assert(Math.abs(one.high - 1.4) < 0.15, 'a jump by itself is what it was'); assert.equal(one.jets.kicks, 0); assert.equal(one.jets.charge, 1);
  assert(two.high > one.high + 3, 'the second goes much higher'); assert.equal(two.jets.kicks, 1);
  assert(long.high > 22 && long.high < 400, 'held, it climbs, and not for ever'); assert(late.high > two.high + 12);
  assert(long.hit < 9 && late.hit < 9, 'and comes down on its feet');
}
// a fall with nothing asked of them
const fall = leap({ spans: [], drop: 60 }); console.log('a fall of 60 m ends at', fall.hit.toFixed(1), 'm/s'); assert(fall.hit < 8 && fall.jets.charge > 0.5);
// dry, they give nothing more, and fill again on foot
const jets = new SuitJets(); for (let i = 0; i < 600; i++) jets.step({ dt: 1 / 60, pressed: i === 10, held: i >= 10, free: true, climb: 2, height: 50, pull: 9.8 });
assert.equal(jets.left, 0); assert.equal(jets.step({ dt: 1 / 60, pressed: true, held: true, free: true, climb: 1, height: 50, pull: 9.8 }), 0);
let t = 0; for (; jets.charge < 1; t += 1 / 60) jets.step({ dt: 1 / 60, free: false, climb: 0, height: 0, pull: 9.8 }); assert(Math.abs(t - JETS.rests - JETS.fills * (1 - JETS.keeps)) < 0.1);
// the same flight whatever the frame rate
const at = [30, 60, 144].map((f) => leap({ spans: both, dt: 1 / f }).high); console.log('at 30, 60 and 144 frames', at.map((v) => v.toFixed(1)).join(' ')); assert(Math.max(...at) / Math.min(...at) < 1.06);
console.log('jets: ok');
