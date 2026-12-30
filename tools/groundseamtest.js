// Tiles of the ground that lie side by side have the very same edge, whoever sampled
// them: the card, whose squares come out a centimetre or two apart, or the frame, which
// samples a tile itself when the card is slow to answer. Seen from where one stands a
// centimetre is a bright line of sky across the slope.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { flushChunkQueue } from '../src/quadtree.js';
import { cubeFaces } from '../src/terrain-grid.js';
import { TerrainPrefetch } from '../src/terrain-prefetch.js';
import { WORDS } from '../src/webgpu/world/ground-tiles-wgsl.js';
import { tileOf } from '../src/webgpu/world/ground-tiles.js';

const { spec, tuning } = canonicalHomeBody();
const p = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true }), { lod } = p, dir = new THREE.Vector3();
// (hills that cost nothing: how edges are shared has nothing to do with what the land is)
const wave = (x) => Math.sin(x * p.R / 900); p.height = (d) => 900 + 160 * wave(d.x) * wave(d.y + 0.3) + 40 * wave(5 * d.z) * wave(4 * d.x); p.extrasAt = (d, h, f, out) => out.set(0, 0, 0, 0);
const asked = []; let late = 0, told = 0, trip = 0;
p.terrainMaterial.userData.wgslWorld = { tiles: { ready: true, open: true, takes: () => true, ask: (squares, tell) => { for (const square of squares) asked.push({ square, tell, due: 0 }); } } };
const chance = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const answer = ({ square, tell }, shift) => {
  const { face, u0, v0, u1, cells, frequency } = square, cell = (u1 - u0) / (2 * cells), side = 2 * cells + 3, corners = new Float32Array(side * side * WORDS);
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) { cubeFaces[face](u0 + cell * (i - 1), v0 + cell * (j - 1), dir).normalize(); corners[WORDS * (j * side + i)] = p.height(dir, frequency) + shift; }
  tell(square, [0, 1, 2, 3].map((q) => tileOf(corners, 0, { side, cells, face, u0, v0, cell, R: p.R, bed: null, fold: 0 }, q & 1, q >> 1)));
};

lod.focused = true; if (p.waterLod) p.waterLod.focused = false;
for (const root of lod.roots) if (!root.mesh) lod.buildNodeMesh(root);
const eye = new THREE.Vector3(0.84572, 0.41277, 0.33821).normalize(); eye.multiplyScalar(p.R + p.height(eye, 1e9) + 2);
let now = performance.now(); Object.defineProperty(performance, 'now', { value: () => (now += 0.002), configurable: true });
lod.update(eye);
for (let frame = 0; frame < 160 && (frame < 30 || lod.groundLodDeficit > 0 || asked.length); frame++) {
  now += 70; flushChunkQueue(12);
  for (const trip_ of asked) if (!trip_.due) { const slow = chance(++trip) < 0.2; late += Number(slow); told++; trip_.due = frame + (slow ? 20 : 2); trip_.shift = 0.03 * (chance(trip + 0.5) - 0.5); }
  for (let k = asked.length - 1; k >= 0; k--) if (asked[k].due <= frame) { const [a] = asked.splice(k, 1); answer(a, a.shift); }
  lod.update(eye);
}
delete performance.now;

const standing = new Map(), key = (n, x, y) => [n.face, n.level, x, y].join('/');
const walk = (n) => { if (n.mesh) standing.set(key(n, n.ix, n.iy), n); n.children?.forEach(walk); }; lod.roots.forEach(walk);
const corner = (n, i, j, to) => { const k = j * (n.gridCells + 1) + i, at = n.mesh.geometry.getAttribute('position'); return to.set(at.getX(k), at.getY(k), at.getZ(k)).add(n.centerPos); };
const a = new THREE.Vector3(), b = new THREE.Vector3(); let worst = 0, open = 0, met = 0; const by = {};
for (const n of standing.values()) for (const [x, y] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
  const m = standing.get(key(n, n.ix + x, n.iy + y)), c = n.gridCells; if (!m || n.level < 6 || m.gridCells !== c) continue;
  let gap = 0; for (let k = 0; k <= (x && y ? 0 : c); k++) {
    if (x && y) { corner(n, x > 0 ? c : 0, c, a); corner(m, x > 0 ? 0 : c, 0, b); } else if (x) { corner(n, c, k, a); corner(m, 0, k, b); } else { corner(n, k, c, a); corner(m, k, 0, b); }
    gap = Math.max(gap, a.distanceTo(b));
  }
  // (the corners of a tile are kept as single floats, counted from its middle)
  const round = n.size * 2e-7; by[n.level] = Math.max(by[n.level] ?? 0, gap / round);
  met++; if (gap > round + 1e-5) { open++; worst = Math.max(worst, gap); }
}
console.log(standing.size, 'tiles,', told, 'squares told and', late, 'of them late,', lod.sampleMisses, 'tiles sampled by the frame;', met, 'edges and corners,', open, 'open, the widest', (worst * 1000).toFixed(2), 'mm');
assert.ok(late > 5 && lod.sampleMisses > 5, 'some tiles were sampled by the frame'); assert.ok(met > 200, 'tiles lie side by side');
if (process.argv.includes('--levels')) console.log(by);
assert.equal(open, 0, `the ground is open by ${(worst * 1000).toFixed(1)} mm at ${open} edges`);

// And so do those that a worker samples, while the card is not there: its mesh is made
// again where the edge has to give way, and is kept where it need not.
{
  const { tiles: card } = p.terrainMaterial.userData.wgslWorld, slots = [], pool = new TerrainPrefetch({ threads: 9, spawn: () => { const w = { postMessage() {}, terminate() {} }; slots.push(w); return w; } });
  let home = lod.roots[4]; while (home.level < 5) { if (!home.children) lod.createChildren(home); home = home.children[0]; if (!home.mesh) lod.buildNodeMesh(home); }
  const [west, east] = [0, 1].map((x) => { const q = home.parent.children[x]; if (!q.mesh) lod.buildNodeMesh(q); if (!q.children) lod.createChildren(q); return q; });
  const n = p.gridCellsAtLevel(west.level + 1), all = (h) => new Float64Array((n + 1) ** 2).fill(h); lod.toldRows = new Map(); lod.recentGrids = new Map();
  const bare = (list) => list.map((q) => { q.mesh = null; q.building = false; return q; });
  bare(west.children); pool.hear({ cells: n, nodes: west.children, sent: 0 }, west.children.map(() => ({ heights: all(7), lowland: null, extra: null, rim: null })));
  card.ready = card.open = false; const queue = bare(east.children); pool.pump(queue); assert.ok(slots.length, 'the workers sample');
  let met_ = 0, clear = 0; while (slots.some((w, i) => pool.slots[i]?.busy)) for (const [i, w] of slots.entries()) {
    const job = pool.slots[i]?.busy; if (!job) continue; const { node } = job, heights = all(7.02);
    w.onmessage({ data: { heights, rim: new Float64Array(n * 12), lowland: job.lowland ? new Float32Array(job.length) : null, extra: job.extra ? new Float32Array(job.length * 4) : null, vertices: {} } });
    const { values } = pool.jobs.get(node), beside = node.childX === 0;
    for (let k = 0; k <= n; k++) assert.equal(values.heights[k * (n + 1)], beside ? 7 : 7.02);
    assert.equal(!!values.vertices, !beside, beside ? 'its mesh is made again' : 'its mesh is kept'); if (beside) met_++; else clear++;
  }
  assert.ok(met_ && clear, `${met_} tiles gave way and ${clear} had no need to`); pool.stop();
}
