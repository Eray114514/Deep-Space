// Offline-only. Measurements use the pre-publication Planet height field, never a renderer.
import { Vector3, Vector4 } from 'three';
import { Planet } from '../src/planet.js';

const grids = new Map();
export function sphere(count) {
  if (grids.has(count)) return grids.get(count);
  const points = Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    return new Vector3(r * Math.cos(a), y, r * Math.sin(a));
  });
  // Fibonacci equal-area bands. Use chord neighbours, including across the
  // meridian and poles. Build once per resolution, not once per body.
  const edges = [], adj = points.map(() => []);
  for (let i = 0; i < count; i++) {
    const nearest = [];
    for (let j = 0; j < count; j++) {
      if (j === i) continue;
      const d = points[i].distanceToSquared(points[j]);
      if (nearest.length >= 6 && nearest[5].d <= d) continue;
      let k = nearest.length;
      while (k && nearest[k - 1].d > d) k--;
      nearest.splice(k, 0, { j, d });
      if (nearest.length > 6) nearest.pop();
    }
    for (const { j } of nearest) {
      if (adj[i].includes(j)) continue;
      adj[i].push(j);
      adj[j].push(i);
      edges.push([i, j]);
    }
  }
  const grid = { points, edges, adj };
  grids.set(count, grid);
  return grid;
}

export function largestPatch(mask, adj) {
  const seen = new Uint8Array(mask.length);
  let largest = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const queue = [i];
    seen[i] = 1;
    for (let k = 0; k < queue.length; k++) {
      for (const j of adj[queue[k]]) {
        if (mask[j] && !seen[j]) {
          seen[j] = 1;
          queue.push(j);
        }
      }
    }
    largest = Math.max(largest, queue.length);
  }
  return largest / mask.length;
}

const up = new Vector3(0, 1, 0);
const sorted = a => a.sort((x, y) => x - y);
const q = (a, f) => a[Math.floor((a.length - 1) * f)];
const range = a => q(a, .95) - q(a, .05);
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const round = v => Math.round(v * 1e6) / 1e6;

// Measure visible structures and separately record the bed under a liquid/ice cap.
// Relief depressions, rock exposure and lineaments are proxies, not mineral IDs
// or a census of impact centres. Neighbourhood statistics depend on resolution.
export function sampleSurface(p, count, phase = 0) {
  const { points, edges, adj } = sphere(count);
  const h = [], bed = [], slopes = [], water = [], caps = [], patches = [];
  const shares = {}, extra = new Vector4(), dir = new Vector3(), east = new Vector3();
  const north = new Vector3(), offset = new Vector3(), material = {};
  const f = p.fullMaxFreq, step = 500, floor = p.hasLiquid ? p.seaLevel : -Infinity;
  const nearby = (axis, sign) => Math.max(floor,
    p.height(offset.copy(dir).addScaledVector(axis, sign * step / p.R).normalize(), f));
  let ice = 0, exposure = 0, trough = 0, crater = 0, fissure = 0, strata = 0;
  for (const point of points) {
    dir.copy(point);
    if (phase) dir.applyAxisAngle(up, phase);
    const raw = p.height(dir, f, material), y = Math.max(floor, raw);
    const covered = raw < floor;
    bed.push(raw);
    h.push(y);
    water.push(covered && p.liquid === 'water' ? 1 : 0);
    caps.push(+covered);
    const biome = covered ? p.liquid : p.biomeAt(dir, raw);
    patches.push(biome);
    shares[biome] = (shares[biome] ?? 0) + 1;
    ice += +(biome === 'ice' || biome === 'snow');
    east.crossVectors(up, dir).normalize();
    north.crossVectors(dir, east);
    const a = nearby(east, 1), b = nearby(east, -1), c = nearby(north, 1), d = nearby(north, -1);
    const slope = Math.hypot(a - b, c - d) / (2 * step);
    slopes.push(slope);
    if (covered) continue;
    exposure += Math.max(0, Math.min(1, (slope - p.pal.slopeLo) / (p.pal.slopeHi - p.pal.slopeLo)));
    const ex = (a + b) / 2 - y, ey = (c + d) / 2 - y;
    if (Math.max(ex, ey) > 5 && Math.max(ex, ey) > 3 * Math.abs(Math.min(ex, ey))) trough++;
    if (p.craterAmp && p.impactRelief(dir.x, dir.y, dir.z, f, 0) < -5) crater++;
    if (p.pal.crevasse || p.pal.strata) {
      p.extrasAt(dir, raw, f, extra, material);
      if (p.pal.crevasse) fissure += extra.w;
      if (p.pal.strata) strata += extra.w;
    }
  }
  let transitions = 0, roughness = 0;
  for (const [i, j] of edges) {
    transitions += +(patches[i] !== patches[j]);
    roughness += Math.abs(h[i] - h[j]);
  }
  sorted(slopes);
  const relief = range(sorted(h));
  const result = {
    relief, bedRelief: range(sorted(bed)), medianSlope: q(slopes, .5), steepSlope: q(slopes, .95),
    water: mean(water), waterPatch: largestPatch(water, adj), cap: mean(caps), ice: ice / count,
    crater: crater / count, trough: trough / count, exposure: exposure / count,
    fissure: fissure / count, strata: strata / count, patchEdges: transitions / edges.length,
    roughness: roughness / edges.length, habitat: 1 - Object.values(shares).reduce((s, n) => s + (n / count) ** 2, 0),
    forest: (shares.forest ?? 0) / count, grass: (shares.grass ?? 0) / count,
    sand: (shares.sand ?? 0) / count, lava: ((shares.lava ?? 0) + (shares.ember ?? 0)) / count,
  };
  if (!Object.values(result).every(Number.isFinite)) throw Error('Invalid terrain sample: ' + p.name);
  return { count, phase, shares, features: Object.fromEntries(Object.entries(result).map(([k, v]) => [k, round(v)])) };
}

export function measureBody({ key, body, tuning }, count, phases = [0]) {
  // streamWeather stops construction before finishScene. No meshes, scheduler
  // or GPU allocations. Planet.dispose() requires a published scene.
  const planet = new Planet({ ...body, tuning, posUniv: new Vector3(), deferRoots: true, streamWeather: true });
  try {
    return { key, samples: phases.map(phase => sampleSurface(planet, count, phase)) };
  } finally {
    planet.reliefLight?.dispose();
  }
}
