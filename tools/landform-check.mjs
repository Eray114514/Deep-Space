// Shared checks for the pure landform functions: no steps anywhere, the same
// ground from any copy in any order, coarse levels that agree, and the cost.
import assert from 'node:assert/strict';
import { position } from '../src/landform/lattice.js';
import { TerrainSimplex } from '../src/terrain-noise.js';
import { makeRng } from '../src/rng.js';

const norm = (v) => { const q = 1 / Math.hypot(...v); return v.map((c) => c * q); };
const add = (a, b, t) => norm(a.map((c, i) => c + b[i] * t));

// Walks from `from` along `dir`. Where neighbours differ by more than ground
// can climb, halves the gap: a slope shrinks with it, a step does not.
function walk(land, from, dir, dx, steps, see) {
  const at = (t) => { const p = add(from, dir, t / land.R); return land.sample(p[0], p[1], p[2], see); };
  let worst = 0, where = 0, last = at(0);
  for (let i = 1; i <= steps; i++) {
    const h = at(i * dx); assert.ok(Number.isFinite(h), 'height is a number');
    if (Math.abs(h - last) > 0.6 * dx) {
      let a = (i - 1) * dx, b = i * dx, ha = last, hb = h;
      while (b - a > 2e-3) { const m = (a + b) / 2, hm = at(m); if (Math.abs(hm - ha) > Math.abs(hb - hm)) { b = m; hb = hm; } else { a = m; ha = hm; } }
      if (Math.abs(hb - ha) > worst) { worst = Math.abs(hb - ha); where = a; }
    }
    last = h;
  }
  return { worst, where };
}

export function check(name, make, { step = 0.05, budget = 130, coarse = 0.3 } = {}) {
  const rng = makeRng('landform-check:' + name), pick = () => norm([rng() - 0.5, rng() - 0.5, rng() - 0.5]);
  let t = performance.now(); const land = make(); const build = performance.now() - t;

  // steps: open ground, then straight across the edges and corners of the cube
  const starts = Array.from({ length: 24 }, pick), p = {};
  for (let f = 0; f < 6; f++) for (const [s, u] of [[0, 0.37], [0.61, 0], [0, 0], [1, 1]]) { position(f, s, u, p); starts.push([p.x, p.y, p.z]); }
  for (const see of [1e12, 0.4 * land.R / 60]) for (const c of starts) {
    const dir = pick(), dx = see > 1e9 ? 1.5 : 60, steps = 1500, from = add(c, dir, -dx * steps / 2 / land.R), r = walk(land, from, dir, dx, steps, see);
    assert.ok(r.worst < step, `${name}: a step of ${r.worst.toFixed(2)} m at ${add(from, dir, r.where / land.R).join(', ')} (see ${see.toPrecision(3)})`);
  }

  // the same ground from another copy, asked in another order, with or without colour
  const again = make(), points = Array.from({ length: 1500 }, pick), out = {}, first = points.map((v) => land.sample(v[0], v[1], v[2], 1e12));
  for (let i = points.length - 1; i >= 0; i--) assert.equal(again.sample(points[i][0], points[i][1], points[i][2], 1e12, out), first[i], `${name}: another copy gives other ground`);
  for (const [k, v] of Object.entries(out)) assert.ok(Number.isFinite(Number(v)), `${name}: ${k} is not a number`);

  // a coarser look differs only by what is too small for it
  let before = Infinity;
  for (const dx of [4000, 1000, 250, 60, 15]) {
    let sum = 0; const see = 0.4 * land.R / dx;
    points.forEach((v, i) => { sum += (land.sample(v[0], v[1], v[2], see) - first[i]) ** 2; });
    const rms = Math.sqrt(sum / points.length); assert.ok(rms < coarse * dx, `${name}: ${rms.toFixed(1)} m missing at ${dx} m spacing`);
    assert.ok(rms <= before * 1.02 + 0.01, `${name}: detail does not converge`); before = rms;
  }

  // cost, measured against one noise sample. A busy machine may slow one of the two and not the other,
  // so both are taken in turn again before the ground is called too dear.
  const noise = new TerrainSimplex(makeRng('cost')),
    best = (run, n) => { let b = Infinity; for (let i = 0; i < 9; i++) { const a = performance.now(); run(); b = Math.min(b, (performance.now() - a) * 1000 / n); } return b; };
  let sink = 0, one = 0, cost = 0; const see = 0.4 * land.R / 1.5, spots = points.slice(0, 12), v = 1.5 / land.R;
  for (let round = 0; round < 6 && (!round || cost >= budget * one); round++) {
    cost = 0; one = best(() => { for (let i = 0; i < 1e5; i++) sink += noise.noise(i * 0.013, i * 0.007, i * 0.003); }, 1e5);
    for (const c of spots) cost += best(() => {
      for (let j = 0; j < 33; j++) for (let i = 0; i < 33; i++) {
        const x = c[0] + i * v, y = c[1] + j * v, q = 1 / Math.sqrt(x * x + y * y + c[2] * c[2]); sink += land.sample(x * q, y * q, c[2] * q, see);
      }
    }, 1089) / spots.length;
  }
  assert.ok(sink === sink && cost < budget * one, `${name}: ${cost.toFixed(1)} us is ${(cost / one).toFixed(0)} noise samples`);
  console.log(`${name}: ok, built in ${build.toFixed(0)} ms, ${cost.toFixed(2)} us a sample (${(cost / one).toFixed(0)} noise samples of ${(one * 1000).toFixed(0)} ns)`);
  return land;
}
