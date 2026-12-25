// The rain on the canopy: beads, runners and drying, without a browser.
import assert from 'node:assert/strict';
import { GlassDrops, RUNNERS, TRACKS } from '../src/weather/glass-drops.js';

// a raked pane before the seat and an upright one beside it
const seat = [0, 2.5, -7.4];
function plate(corner, u, v, n, cells = 24) {
  const position = [], normal = [], seal = [], index = [], lu = Math.hypot(...u), lv = Math.hypot(...v);
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) {
    const a = i / cells, b = j / cells;
    position.push(...corner.map((c, k) => c + u[k] * a + v[k] * b));
    normal.push(...n);
    seal.push(Math.min(a, 1 - a) * lu < Math.min(b, 1 - b) * lv ? Math.min(a, 1 - a) * lu : Math.min(b, 1 - b) * lv);
    if (i < cells && j < cells) { const o = j * (cells + 1) + i; index.push(o, o + 1, o + cells + 1, o + 1, o + cells + 2, o + cells + 1); }
  }
  return { position, normal, seal, index };
}
const front = plate([-1.5, 1.7, -11.5], [3, 0, 0], [0, 2, 1.6], [0, 0.6247, -0.7809]);
const side = plate([2.2, 1.7, -9], [0, 0, 2.4], [0, 1.6, 0], [1, 0, 0]);
const at = front.position.length / 3;
const pane = {
  position: [...front.position, ...side.position], normal: [...front.normal, ...side.normal], seal: [...front.seal, ...side.seal],
  index: [...front.index, ...side.index.map((i) => i + at)],
};
const down = [0, -1, 0], hover = { rain: 0.9, down, air: [0, 0, 0] };
const glass = new GlassDrops(pane, seat, 11);
const run = (seconds, weather) => { for (let i = 0; i < Math.round(seconds * 60); i++) glass.step(weather); };
const beads = () => { let n = 0, sum = 0, most = 0; for (const r of glass.radius) if (r > 0) { n++; sum += r; most = Math.max(most, r); } return { n, mean: sum / Math.max(1, n), most }; };
const print = () => { let a = 0; for (const v of glass.bead) a = (a * 31 + Math.round(v * 1e6)) | 0; return a; };
const heading = () => { const v = [0, 0, 0]; for (let k = 0; k < glass.running; k++) for (let c = 0; c < 3; c++) v[c] += glass.runner[k * 16 + 3 + c] / glass.running; return v; };

assert.ok(glass.count > 3000, 'sites on both panes');
for (let i = 0; i < 60; i++) glass.step({ rain: 0, down, air: [0, 0, 0] });
assert.equal(glass.wet, false, 'dry glass does nothing');

run(3, hover);
const early = beads();
run(9, hover);
const late = beads();
assert.ok(late.mean > early.mean * 1.05 && late.most > 3, 'beads grow');
assert.ok(glass.running > 5, 'and some let go');
const v = heading();
assert.ok(v[1] < -5, 'which run down in a hover');
const first = print();

glass.reset();
assert.equal(beads().n, 0, 'reset leaves dry glass');
run(12, hover);
assert.equal(print(), first, 'the same weather gives the same glass');

glass.advance(0, hover);
assert.equal(print(), first, 'and stands still with the clock');

run(4, { rain: 0.9, down, air: [0, 0, 110] });
const blown = heading();
assert.ok(blown[1] > 50 && blown[2] > 50, 'at speed the water goes up and aft');
assert.ok(beads().mean < late.mean, 'and stays in finer beads');
for (let i = 0; i < glass.count; i++) {
  const o = i * 4, h = i * 3, away = Math.hypot(glass.bead[o] - glass.home[h], glass.bead[o + 1] - glass.home[h + 1], glass.bead[o + 2] - glass.home[h + 2]);
  assert.ok(Number.isFinite(glass.radius[i]) && away < 0.35, 'beads stay near their places');
}
const arrays = [0, 1, 2].map(() => new Float32Array((RUNNERS + TRACKS) * 4)), n = glass.movers(...arrays);
assert.ok(n > 0 && n <= RUNNERS + TRACKS && arrays[0].subarray(0, n * 4).every(Number.isFinite), 'instances are whole');

glass.reset();
run(6, { ...hover, rain: 0.15 });
const drizzle = beads().mean;
glass.reset();
run(6, { ...hover, rain: 1 });
assert.ok(beads().mean > drizzle * 1.15, 'drizzle leaves less than a downpour');
run(90, { rain: 0, down, air: [0, 0, 60] });
assert.equal(glass.wet, false, 'the glass dries');
console.log('glass rain: ok');
