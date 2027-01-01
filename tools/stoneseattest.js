// No loose stone hangs over the ground it lies on. Where the stones of several kinds
// of country are put (src/rock-placement.js) is held against the ground as it is drawn,
// by the triangles of its finest tiles: all the way round, some part of a stone is in it.
// And none is let down so far that little of it is left: a boulder seen from afar is
// still that boulder when one stands before it.
//   node tools/stoneseattest.js [--tell]
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec } from '../src/astronomy.js';
import { buildGalaxyCatalog } from '../src/galaxy-layout.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { Planet } from '../src/planet.js';
import { directionToCubeFaceUV } from '../src/quadtree.js';
import { foldGap } from '../src/terrain-grid.js';
import { RockField, rockSet, rockTiers } from '../src/rock-field.js';
import { buildRockCell } from '../src/rock-placement.js';
import { farForm } from '../src/rock-distance.js';
import { seatRock } from '../src/rock-seat.js';
import { scannedStones } from './scanned-stones.mjs';

const tell = process.argv.includes('--tell'), V = THREE.Vector3, SECTORS = 16, LEAST = 0.3;
const stones = scannedStones(); if (!stones.length) { console.log('no scanned stones here: nothing to check'); process.exit(0); }
// (the last of a stone's meshes is made simpler still, as the game has it: rock-field.js)
for (const s of stones) if (!s.wood) { const g = s.geometries.at(-1), { position } = g.attributes; g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(position.count * 2), 2)); if (!g.attributes.normal) g.setAttribute('normal', position.clone()); s.geometries = [...s.geometries, farForm(g)]; }
const shapes = new Map(stones.map((s) => [s.id, s]));
const seed = getGalaxyConfig(ACTIVE_GALAXY_ID).seed, catalog = buildGalaxyCatalog(seed), systems = [...(catalog.systems ?? catalog)];
function world(id, n) {
  const tuned = (bodyId) => resolveBodyTuning({ galaxyId: ACTIVE_GALAXY_ID, seed, systemId: id, bodyId });
  const b = applySystemBodyTuning(generateSystemSpec(seed, systems.find((s) => s.id === id)), tuned).bodies[n];
  return new Planet({ seed: b.seed, name: b.name, posUniv: new V(), type: b.type, isMoon: b.isMoon, radius: b.radius, atmosphere: b.atmosphere, clouds: b.clouds, formation: b.formation, ringSystem: b.ringSystem, tuning: tuned(b.bodyId) });
}
const place = (lat, lon) => { const a = lat * Math.PI / 180, o = lon * Math.PI / 180; return new V(Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)); };
const onFace = [(u, v) => [1, v, -u], (u, v) => [-1, v, u], (u, v) => [u, 1, -v], (u, v) => [u, -1, v], (u, v) => [u, v, 1], (u, v) => [-u, v, -1]];
/** The radius of the drawn ground under a direction, by the finest tiles there are. */
function drawnGround(p) {
  const n = 2 ** p.maxLevel * p.gridCellsAtLevel(p.maxLevel), gap = foldGap(Math.PI / 2 * p.R / n), held = new Map(), d = new V(), uv = {};
  const corner = (face, i, j, half = 0) => {
    const key = `${face} ${i} ${j} ${half}`; let h = held.get(key);
    if (h === undefined) held.set(key, h = p.height(d.set(...onFace[face]((i + half) / n * 2 - 1, (j + half) / n * 2 - 1)).normalize(), p.fullMaxFreq));
    return h;
  };
  return (dir) => {
    const { face, u, v } = directionToCubeFaceUV(dir, uv), x = (u + 1) / 2 * n, y = (v + 1) / 2 * n, i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j;
    const a = corner(face, i, j), b = corner(face, i + 1, j), c = corner(face, i, j + 1), e = corner(face, i + 1, j + 1);
    const flip = gap > 0 && Math.abs(a + e - b - c) / 2 >= gap && Math.abs(corner(face, i, j, 0.5) - (a + e) / 2) < Math.abs(corner(face, i, j, 0.5) - (b + c) / 2);
    if (flip) return p.R + (s > t ? a + (b - a) * (s - t) + (e - a) * t : a + (c - a) * (t - s) + (e - a) * s);
    return p.R + (s + t <= 1 ? a + (b - a) * s + (c - a) * t : e + (c - e) * (1 - s) + (b - e) * (1 - t));
  };
}
/** How far the side that hangs the most is off the ground: of the outer half of the stone, each way round, its lowest point. */
const _p = new V(), _d = new V();
function gapOf(rock, ground) {
  const { geometries } = shapes.get(rock.asset.id), at = geometries[Math.min(1, geometries.length - 1)].attributes.position, low = new Float64Array(SECTORS).fill(Infinity), out = new Float64Array(SECTORS), step = Math.max(1, Math.floor(at.count / 2500));
  const way = (i) => Math.floor((Math.atan2(at.getZ(i), at.getX(i)) / 2 / Math.PI + 1) * SECTORS) % SECTORS, far = (i) => Math.hypot(at.getX(i), at.getZ(i));
  for (let i = 0; i < at.count; i += step) out[way(i)] = Math.max(out[way(i)], far(i));
  for (let i = 0; i < at.count; i += step) {
    const s = way(i); if (far(i) < 0.4 * out[s] || at.getY(i) > 0.8 * rock.asset.about.size[1]) continue;
    _p.set(at.getX(i) * rock.scale, at.getY(i) * rock.tall, at.getZ(i) * rock.scale).applyQuaternion(rock.quaternion).add(rock.root); const r = _p.length(); _d.copy(_p).divideScalar(r);
    low[s] = Math.min(low[s], r - ground(_d));
  }
  return Math.max(...low.filter(Number.isFinite));
}

/** Of many places on dry land the one whose hillside comes nearest to so steep, in radians. */
function hillside(p, steep) {
  let best = null; const q = new V(), h = (d) => p.height(d, p.fullMaxFreq), e = new V(), n = new V();
  for (let k = 0; k < 900; k++) {
    const y = 1 - (k + 0.5) / 450, a = k * 2.399963, d = new V(Math.cos(a) * Math.sqrt(1 - y * y), 0.7 * y, Math.sin(a) * Math.sqrt(1 - y * y)).normalize(), at = h(d); if (p.hasLiquid && at < p.seaLevel + 30) continue;
    e.set(-d.z, 0, d.x).normalize(); n.crossVectors(d, e);
    const run = (v) => (h(q.copy(d).addScaledVector(v, 30 / p.R).normalize()) - at) / 30, off = Math.abs(Math.atan(Math.hypot(run(e), run(n))) - steep); if (!best || off < best.off) best = { off, d };
  }
  return best.d;
}
const HOME = '0,0,0', COUNTRIES = [
  ['snow mountain', 'MW-0421', 3, place(8.4, -128.8)],
  ['green hills', HOME, 0, 0.3], ['steep green mountain', HOME, 0, 0.55], ['desert', 'MW-0220', 0, 0.45], ['bare moon', 'MW-0206', 7, 0.4], ['strange rock', 'MW-0409', 5, 0.45], ['lava country', 'MW-0669', 0, 0.35], ['ice', 'MW-0244', 8, 0.35],
];
/** How far the top of a stone stands over the ground beside it. */
const tops = new Map(stones.map((s) => { const at = s.geometries[0].attributes.position; let y = 0; for (let i = 0; i < at.count; i++) y = Math.max(y, at.getY(i)); return [s.id, y]; }));
const stands = (rock, ground) => tops.get(rock.asset.id) * rock.tall + rock.root.length() - ground(rock.up);
let failed = 0, buried = 0;
for (const [name, star, body, where, reach = 3] of COUNTRIES) {
  const p = world(star, body), middle = where.isVector3 ? where : hillside(p, where), field = new RockField(); field.planet = p; field.set = rockSet(p);
  field.beginScans({ rocks: Object.fromEntries(stones.map((s) => [s.id, { size: s.about.size, role: s.role, mean: [.2, .18, .17] }])) }, () => new Promise(() => {}));
  let big = 0, gone = 0; const ground = drawnGround(p), found = [], let_down = [], node = { level: p.maxLevel };
  const lod = { renderedRadiusAt(dir, sample) { if (sample) sample.node = node; return ground(dir); } };
  for (const tier of rockTiers(1, p.type === 'barren').filter((t) => !t.litter && t.cell < 100)) {
    const n = Math.round(Math.PI / 2 * p.R / tier.cell), axis = [Math.abs(middle.x), Math.abs(middle.y), Math.abs(middle.z)]; let k = axis.indexOf(Math.max(...axis)); const m = [middle.x, middle.y, middle.z], face = k * 2 + (m[k] < 0 ? 1 : 0);
    const cx = Math.floor((Math.atan(m[(k + 1) % 3] / axis[k]) / (Math.PI / 4) + 1) / 2 * n), cy = Math.floor((Math.atan(m[(k + 2) % 3] / axis[k]) / (Math.PI / 4) + 1) / 2 * n), around = Math.ceil(reach * 100 / tier.cell);
    for (let j = -around; j <= around; j++) for (let i = -around; i <= around; i++) for (const rock of buildRockCell(p, field.roles, tier, { face, x: cx + i, y: cy + j, n })) if (!rock.asset.flat && !rock.asset.wood && shapes.has(rock.asset.id) && rock.asset.longest * rock.scale > LEAST) { rock.asset.geometries = shapes.get(rock.asset.id).geometries; const was = rock.root.length() - rock.ground; const stood = stands(rock, () => rock.ground); if (!process.argv.includes('--unseated')) assert.ok(seatRock(rock, lod, p.maxLevel)); if (stood > 1) { big++; if (stands(rock, ground) < 0.5 * stood) { gone++; if (tell) console.log('    from', stood.toFixed(1), 'to', stands(rock, ground).toFixed(1), rock.asset.role, rock.asset.id, rock.up.toArray().map((v) => v.toFixed(6)).join(',')); } } let_down.push((was - rock.root.length() + rock.ground) / (rock.asset.about.size[1] * rock.tall)); found.push(rock); }
  }
  const gaps = found.map((rock) => ({ rock, gap: gapOf(rock, ground), off: ground(rock.up) - rock.ground })).sort((a, b) => b.gap - a.gap), at = (list, f) => list[Math.floor((1 - f) * (list.length - 1))], hang = gaps.filter((g) => g.gap > 0.025);
  console.log(`${name}: ${found.length} stones; hanging ${hang.length} (${(100 * hang.length / Math.max(1, found.length)).toFixed(1)}%), worst ${gaps[0]?.gap.toFixed(2)} m, 99 % ${at(gaps, 0.99)?.gap.toFixed(3)}, half ${at(gaps, 0.5)?.gap.toFixed(3)}; cell ${(Math.PI / 2 * p.R / 2 ** p.maxLevel / p.gridCellsAtLevel(p.maxLevel)).toFixed(2)} m, off the point ${Math.max(...gaps.map((g) => Math.abs(g.off))).toFixed(2)}; let down by ${(100 * let_down.reduce((a, b) => a + b, 0) / let_down.length).toFixed(1)}% of its height, more than a quarter: ${let_down.filter((v) => v > 0.25).length}`);
  if (tell) for (const { rock, gap, off } of gaps.slice(0, 12)) console.log('   ', gap.toFixed(2), rock.asset.role, rock.asset.id, (rock.asset.longest * rock.scale).toFixed(2) + ' m', 'off', off.toFixed(2), rock.up.toArray().map((v) => v.toFixed(8)).join(','));
  if (big) console.log(`    of ${big} that stand over a metre, ${gone} are left with less than half of it`);
  failed += hang.length; buried += Math.max(0, gone - Math.ceil(big * 0.04));
}
assert.equal(failed, 0, `${failed} stones hang over the ground`);
assert.equal(buried, 0, `${buried} boulders are gone when one comes near`);
