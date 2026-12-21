// Offline comparison of the local export from import-megascans-rock.mjs
// and the procedural replacement at exactly the same dimensions.
//   node tools/rock-profile.js
//   node tools/rock-profile.js outcrop ledge --seed=77281
//   node tools/rock-profile.js sandstone_boulder_b --json
// Only scalar summaries leave memory. No textures, meshes or images are written.
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import { Vector3 } from '../vendor/three.core.js';
import { buildRockShapes } from '../src/rock-shapes.js';

const root = new URL('../assets/fab/rock/', import.meta.url);
// Group by the game's placement sets, not by an inferred composition of
// the scanned specimens. Use each scan once under its actual export role.
const groups = {
  sandstone: ['canyon_sandstone_boulder', 'sandstone_boulder_a', 'sandstone_boulder_b',
    'sandstone_boulder_c', 'desert_ledge', 'quarry_shelf', 'sandstone_butte', 'quarry_wall', 'sandstone_cliff'],
  basalt: ['dolerite_rock_a', 'dolerite_rock_b', 'porous_lava_rock', 'icelandic_boulder',
    'tundra_boulder', 'volcanic_rock_ledge', 'volcanic_slab', 'coastal_crag', 'coastal_cliff'],
};
const resolution = 192, views = 6;
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const round = value => Math.round(value * 100) / 100;

function frame({ position, index }) {
  const lo = new Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate(), p = new Vector3();
  for (const i of index) {
    p.fromArray(position, i * 3);
    lo.min(p);
    hi.max(p);
  }
  const size = hi.sub(lo);
  if (!(Math.min(size.x, size.y, size.z) > 0)) throw new Error('Empty L0 bounds');
  return { lo, size };
}

// Equalize aspect ratios only for the side masks. Preserve the same frame
// for every LOD, including scans whose base extends below their ground.
function silhouette({ position, index }, { lo, size }, angle) {
  const c = Math.cos(angle), s = Math.sin(angle), span = Math.abs(c) + Math.abs(s);
  const x = new Float64Array(position.length / 3), y = new Float64Array(x.length);
  const mask = new Uint8Array(resolution * resolution);
  for (let i = 0; i < x.length; i++) {
    const u = (position[3 * i] - lo.x) / size.x - .5;
    const v = (position[3 * i + 2] - lo.z) / size.z - .5;
    x[i] = resolution * (.5 + (u * c + v * s) / span);
    y[i] = resolution * (position[3 * i + 1] - lo.y) / size.y;
  }
  const pixel = t => Math.max(0, Math.min(resolution, Math.ceil(t - .5)));
  const at = (a, b, t) => x[a] + (x[b] - x[a]) * (t - y[a]) / (y[b] - y[a]);
  for (let i = 0; i < index.length; i += 3) {
    let a = index[i], b = index[i + 1], d = index[i + 2];
    if (y[a] > y[b]) [a, b] = [b, a];
    if (y[b] > y[d]) [b, d] = [d, b];
    if (y[a] > y[b]) [a, b] = [b, a];
    for (let row = pixel(y[a]); row < pixel(y[d]); row++) {
      const t = row + .5;
      const left = pixel(at(a, d, t)), right = pixel(t < y[b] ? at(a, b, t) : at(b, d, t));
      mask.fill(1, row * resolution + Math.min(left, right), row * resolution + Math.max(left, right));
    }
  }
  return mask;
}

// Convex hull of the occupied pixel squares. Row extrema suffice, but all
// occupied pixels count towards the area so open returns remain visible.
function concavity(mask) {
  const points = [];
  for (let y = 0; y < resolution; y++) {
    const row = mask.subarray(y * resolution, (y + 1) * resolution);
    const a = row.indexOf(1), b = row.lastIndexOf(1) + 1;
    if (a >= 0) points.push([a, y], [a, y + 1], [b, y], [b, y + 1]);
  }
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function half(list) {
    const hull = [];
    for (const p of list) {
      while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), p) <= 0) hull.pop();
      hull.push(p);
    }
    return hull.slice(0, -1);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull = [...half(points), ...half(points.reverse())];
  let area = 0;
  for (let i = 2; i < hull.length; i++) area += .5 * cross(hull[0], hull[i - 1], hull[i]);
  if (!area) throw new Error('Empty side projection');
  return 100 * (1 - mask.reduce((a, b) => a + b, 0) / area);
}

function loss(a, b) {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) {
    intersection += a[i] & b[i];
    union += a[i] | b[i];
  }
  return 100 * (1 - intersection / union);
}

// Weld UV and normal seams before measuring the angle between incident
// faces. Open boundaries on cliff scans do not count as sharp folds.
function surface({ position, index }, diagonal) {
  const ids = new Map(), points = [], edges = new Map();
  const vertices = Array.from({ length: position.length / 3 }, (_, i) => {
    const p = new Vector3().fromArray(position, i * 3), key = p.toArray().join(',');
    if (!ids.has(key)) ids.set(key, points.push(p) - 1);
    return ids.get(key);
  });
  const side = new Vector3();
  let sharp = 0, paired = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = points[vertices[index[i]]], b = points[vertices[index[i + 1]]], c = points[vertices[index[i + 2]]];
    const n = new Vector3().subVectors(b, a).cross(side.subVectors(c, a)).normalize();
    if (!n.lengthSq()) continue;
    for (let j = 0; j < 3; j++) {
      const u = vertices[index[i + j]], v = vertices[index[i + (j + 1) % 3]];
      const key = Math.min(u, v) * points.length + Math.max(u, v);
      const edge = edges.get(key);
      if (!edge) edges.set(key, { n, length: points[u].distanceTo(points[v]) });
      else if (edge.n) {
        paired += edge.length;
        if (edge.n.dot(n) < Math.SQRT1_2) sharp += edge.length;
        edge.n = null;
      }
    }
  }
  const lengths = Array.from(edges.values(), e => e.length).sort((a, b) => a - b);
  if (!paired) throw new Error('No paired edges');
  return { edgePct: round(100 * lengths[Math.floor(lengths.length / 2)] / diagonal),
    sharpPct: round(100 * sharp / paired) };
}

function profile(levels) {
  const box = frame(levels[0]);
  const masks = levels.map(mesh => Array.from({ length: views }, (_, i) => silhouette(mesh, box, Math.PI * i / views)));
  return levels.map((mesh, i) => ({
    triangles: mesh.index.length / 3,
    concavePct: round(mean(masks[i].map(concavity))),
    ...surface(mesh, box.size.length()),
    fromL0Pct: round(mean(masks[i].map((mask, j) => loss(masks[0][j], mask)))),
    switchPct: i ? round(mean(masks[i].map((mask, j) => loss(masks[i - 1][j], mask)))) : 0,
  }));
}

async function compare(filters, seed) {
  const io = new NodeIO().registerExtensions([EXTTextureWebP]);
  const pairs = [], skipped = [];
  const manifest = await readFile(new URL('manifest.json', root), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!manifest) return { pairs, skipped: ['No local assets/fab/rock/manifest.json'] };
  const { rocks } = JSON.parse(manifest);
  for (const [family, ids] of Object.entries(groups)) for (const id of ids) {
    const entry = rocks[id];
    if (filters.length && !filters.some(f => f === id || f === family || f === entry?.role)) continue;
    if (!entry?.file) {
      skipped.push(id + ' missing in manifest');
      continue;
    }
    const bytes = await readFile(new URL(basename(entry.file), root)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!bytes) {
      skipped.push(id + ' missing GLB');
      continue;
    }
    const doc = await io.readBinary(bytes);
    const scan = doc.getRoot().listMeshes()[0].listPrimitives().map(p => ({
      position: p.getAttribute('POSITION').getArray(), index: p.getIndices().getArray(),
    }));
    if (scan.length !== 4) throw new Error(id + ' needs four exported LODs');
    const role = entry.role, bedded = family === 'sandstone';
    const prototype = seed === undefined ? id : (bedded ? 'strata-' : 'joint-') + role + '-' + seed;
    const size = frame(scan[0]).size.toArray();
    const shapes = buildRockShapes({ id: prototype, role, about: { size } }, bedded);
    const generated = shapes.map(g => ({ position: g.attributes.position.array, index: g.index.array }));
    pairs.push({ family, role, id, prototype, scan: profile(scan), generated: profile(generated) });
  }
  return { pairs, skipped };
}

const args = process.argv.slice(2);
const filters = args.filter(a => !a.startsWith('--'));
const seed = args.find(a => a.startsWith('--seed='))?.slice(7);
const { pairs, skipped } = await compare(filters, seed);
if (args.includes('--json')) {
  console.log(JSON.stringify({ views, resolution, pairs, skipped }, null, 2));
} else if (!pairs.length) {
  console.log('SKIP no matching local scans', ...skipped);
} else {
  console.log('Game families include proxy scans. Each cell compares scan > generated. L0 bounds held across LODs.');
  console.log('L0 percentages measure missing area inside the side hull, median edge / diagonal, and edge length folded over 45 degrees.');
  console.log('Loss is mean 100 * (1 - IoU) over ' + views + ' azimuths. --json includes every LOD and adjacent switch loss.');
  const rows = {};
  for (const { id, family, role, scan, generated } of pairs) {
    const compare = (key, first = 0, last = 1) => [scan, generated].map(levels =>
      levels.slice(first, last).map(l => key === 'triangles' ? l[key] : l[key].toFixed(1)).join('/')).join(' > ');
    rows[id] = { family, role, 'concave%': compare('concavePct'), 'edge%': compare('edgePct'),
      'sharp%': compare('sharpPct'), 'L1/2/3 loss%': compare('fromL0Pct', 1, 4), 'L0/1/2/3 tris': compare('triangles', 0, 4) };
  }
  console.table(rows);
  if (skipped.length) console.log('SKIP', skipped.join(', '));
}
