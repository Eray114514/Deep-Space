// The stones of river bars (src/shingle-bed.js) are laid once, in tiles, and the
// ground, its picture and the stones drawn on it must agree on them. And what a
// flood left on a bar (src/vegetation/shore-country.js) lies on the bar. No browser.
//   node tools/shingletest.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { domeOf, GRAVEL, packStones, SHINGLE_BEDS, SHINGLE_HIGH, SHINGLE_LEAST, SHINGLE_TILE, SHINGLE_WIDEST, shingleBed, STONE_WORDS, stonyBeach, unpackStones } from '../src/shingle-bed.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { Planet } from '../src/planet.js';
import { squaresAbout } from '../src/rock-horizon.js';
import { buildRockCell } from '../src/rock-placement.js';
import { TIERS } from '../src/rock-reach.js';
import { createRockProducer, rockSnapshot } from '../src/rock-stream.js';
import { SHORE_FORMS, SHORE_RINGS, ShoreSower } from '../src/vegetation/shore-country.js';
import { directionToCubeFaceUV } from '../src/quadtree.js';
import { terrainScanChart } from '../src/terrain-detail-frame.js';
import { LAND_COVER_WGSL } from '../src/webgpu/world/materials/land-cover-wgsl.js';
import { NODES } from '../src/webgpu/world/shingle-stones-wgsl.js';
import { ShingleStones } from '../src/webgpu/world/shingle-stones.js';
import { OPENED } from '../src/vegetation/woodland-pattern.js';

const T = SHINGLE_TILE, bytes = readFileSync(new URL('../assets/surfaces/shingle/stones.bin', import.meta.url)), file = new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const { beds, words } = unpackStones(file), F = new Float32Array(words.buffer);
assert.equal(beds.length, SHINGLE_BEDS.length);
const stones = beds.map(({ first, many }) => Array.from({ length: many }, (_, i) => { const o = (first + i) * STONE_WORDS, [u, v, z, , a, b, c, turn, gx, gy, top] = F.subarray(o, o + STONE_WORDS); return { u, v, z, a, b, c, turn, gx, gy, top, seed: words[o + 3] }; }));
assert.deepEqual([...packStones(stones)], [...file], 'the list is not what comes of writing it again');
beds.forEach(({ many, widths }, k) => {
  assert.ok(many > 1000 && widths.every((w, i) => (!i || w <= widths[i - 1]) && w > SHINGLE_LEAST - 1e-5 && w < SHINGLE_WIDEST), `${SHINGLE_BEDS[k]}: not the widest first`);
  assert.ok(stones[k].every((s) => Object.values(s).every(Number.isFinite) && s.seed < 2 ** 24 && s.top < SHINGLE_HIGH + 0.012), `${SHINGLE_BEDS[k]}: a stone that the picture cannot hold`);
});
// Any tile of large stones may lie beside any other: what crosses an edge is in both
const reach = (s, axis) => Math.hypot(s.a * (axis ? Math.sin(s.turn) : Math.cos(s.turn)), s.b * (axis ? Math.cos(s.turn) : Math.sin(s.turn)));
const across = (s) => s.u < 0.8 * reach(s, 0) || T - s.u < 0.8 * reach(s, 0) || s.v < 0.8 * reach(s, 1) || T - s.v < 0.8 * reach(s, 1);
const names = stones.slice(0, GRAVEL).map((bed) => new Set(bed.map((s) => [s.seed, s.u.toFixed(4), s.v.toFixed(4), s.a.toFixed(4)].join())));
stones.slice(0, GRAVEL).forEach((bed, k) => { const over = bed.filter(across); assert.ok(over.length > 40, `${over.length} on the edges`); for (const s of over) assert.ok(names[1 - k].has([s.seed, s.u.toFixed(4), s.v.toFixed(4), s.a.toFixed(4)].join()), `${SHINGLE_BEDS[k]}: a stone is cut at an edge, at ${s.u.toFixed(3)}, ${s.v.toFixed(3)}`); });
const share = Array.from({ length: 4096 }, (_, i) => shingleBed(i & 63, i >> 6)).reduce((a, b) => a + b, 0) / 4096;
assert.ok(share > 0.45 && share < 0.55, `one bed lies on ${share} of the ground`); assert.equal(shingleBed(-3, 5), shingleBed(1021, 5 + 1024));
// the shapes: skin outward, and closing in under the rim
for (const rings of [[22, 6, 3], [12, 4, 2], [7, 2, 1]]) {
  const { points, index } = domeOf(...rings), at = (i) => new THREE.Vector3().fromArray(points, 3 * i); let lowest = 1;
  for (let k = 0; k < index.length; k += 3) { const [a, b, c] = [at(index[k]), at(index[k + 1]), at(index[k + 2])], n = b.clone().sub(a).cross(c.clone().sub(a)); assert.ok(n.dot(a.clone().add(b).add(c)) > 0, `${rings}: a face looks inward`); }
  for (let i = 0; i < points.length / 3; i++) { assert.ok(Math.abs(at(i).length() - 1) < 1e-6); lowest = Math.min(lowest, points[3 * i]); }
  assert.ok(lowest < -0.6, `${rings}: open too far up`);
}
console.log(`beds of ${beds.map((b) => b.many).join(', ')} stones, ${(bytes.length / 1024).toFixed(0)} kB`);

// a bar on the inside of a bend, in a wood
const galaxyId = ACTIVE_GALAXY_ID, seed = getGalaxyConfig(galaxyId).seed, star = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID), tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId });
const system = applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf), planet = new Planet({ ...system.bodies.find((b) => b.bodyId === 'planet-0'), tuning: tuningOf('planet-0'), posUniv: new THREE.Vector3(), deferRoots: true });
const eye = new THREE.Vector3(0.7712894, -0.13249696, 0.62254094).normalize(), origin = eye.clone().multiplyScalar(planet.R).toArray(), root = new THREE.Vector3(), _o = new THREE.Vector3(), sown = {};
for (const ring of SHORE_RINGS.filter(({ shore }) => shore === 'flood')) {
  const r = { ...ring, n: Math.ceil(planet.R * Math.PI / (2 * ring.cell)) }, lay = () => {
    const out = { kinds: [], lanes: [], tints: [] }, sower = new ShoreSower(planet, 0, () => null);
    squaresAbout(eye, planet.R, r.n, r.chunk, 130, (face, x, y) => { for (let j = y * r.chunk; j < (y + 1) * r.chunk; j++) for (let i = x * r.chunk; i < (x + 1) * r.chunk; i++) sower.build(r, { face, x: i, y: j, n: r.n }, origin, out); }); return out;
  };
  const { kinds, lanes, tints } = lay(), again = lay(); assert.deepEqual([again.kinds, again.lanes, again.tints], [kinds, lanes, tints], `${ring.shore}: another time it lies elsewhere`); let wet = 0;
  kinds.forEach((kind, k) => {
    sown[SHORE_FORMS[kind]] = (sown[SHORE_FORMS[kind]] ?? 0) + 1; root.fromArray(lanes, k * 16 + 12).add(_o.fromArray(origin)); const up = root.length() - planet.R, g = planet.groundAt(root.normalize(), planet.fullMaxFreq);
    assert.ok(Math.abs(up - Math.max(g.h, g.h - g.rel)) < 0.5, `${ring.shore}: ${(up - g.h).toFixed(2)} m from the ground`); assert.ok(g.river < 45 && g.rel < 1.6, `${ring.shore}: ${g.rel.toFixed(2)} m over the river`); wet += g.rel < 0;
  });
  assert.ok(kinds.length > 12 && wet < 0.06 * kinds.length, `${ring.shore}: ${kinds.length} of them, ${wet} in the water`);
}
console.log(JSON.stringify(sown));
// great stones and branches on the bar, and none of the scans of small stones; in
// wooded country dead wood lies under trees (src/rock-placement.js)
const thing = (id, size, more) => ({ id, mean: { r: 0.1, g: 0.1, b: 0.1 }, reach: Math.hypot(...size) / 2, footprint: Math.max(size[0], size[2]) / 2, longest: Math.max(...size), about: { size }, ...more });
const block = thing('block', [1, 0.7, 0.9]), small = thing('small', [0.3, 0.15, 0.25]), patch = thing('patch', [1, 0.1, 1], { flat: true }), wood = ['log', 'stump', 'snag', 'stick'].map((id) => thing(id, [1.8, 0.25, 0.4], { wood: true }));
const roles = { stone: [block], woodStone: [block], shoreStone: [thing('mossy', [1, 0.7, 0.9])], barStone: [thing('washed', [3, 1.7, 2])], boulder: [block], shore: [block], ledge: [], outcrop: [], snow: [], cobble: [small], pebbles: [patch], rubble: [patch], ...Object.fromEntries(wood.map((w) => [w.id, [w]])) };
const cellsAbout = (at, tier, metres, visit) => { const n = Math.ceil(planet.R * Math.PI / (2 * tier.cell)); squaresAbout(at, planet.R, n, 1, metres, (face, x, y) => visit({ face, x, y, n })); };
const onBar = (up) => { const g = planet.groundAt(up, planet.fullMaxFreq); return g.river < 45 && g.rel < 0.24 + 0.018 * Math.max(0, g.river); }, lying = {};
for (const tier of [TIERS[0], TIERS[2]]) cellsAbout(eye, tier, 150, (cell) => { const rocks = buildRockCell(planet, roles, tier, cell); assert.deepEqual(buildRockCell(planet, roles, tier, cell).map((r) => r.root.toArray()), rocks.map((r) => r.root.toArray())); for (const r of rocks) if (onBar(r.up)) lying[r.asset.id] = (lying[r.asset.id] ?? 0) + 1; });
console.log('on the bars', JSON.stringify(lying)); assert.ok(lying.washed > 4 && lying.stick > 4 && !lying.mossy && !lying.stump && !lying.small && !lying.patch, 'not what a river leaves');
// (where old trees fell in a wood is no open country: there they lie)
const under = [0, 0, 0], ground = [0, 0, 0], shareAt = (d) => { const h = planet.height(d, planet.fullMaxFreq); const cover = planet.treeCoverAt(d, h, planet.landT(h), planet.landMoisture(d), planet.snowWeightAt(d, h), planet.fullMaxFreq); return cover / (1 - OPENED * (planet.opening ?? 0)); }, sort = (c) => c < 0.05 ? 0 : c > 0.35 ? 2 : 1;
const worker = createRockProducer(structuredClone(rockSnapshot(planet, roles, [TIERS[0]])));
for (let i = 0, found = 0; i < 4000 && found < 220; i++) {
  const y = 1 - 2 * (i + 0.5) / 4000, a = i * 2.399963, d = new THREE.Vector3(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y)); if (planet.biomeAt(d, planet.height(d, planet.fullMaxFreq)) !== 'forest') continue; found++;
  cellsAbout(d, TIERS[0], 26, (cell) => { const rocks = buildRockCell(planet, roles, TIERS[0], cell); if (found % 5 === 0) { const laid = worker([[cell]])[0][0].rocks; assert.deepEqual(laid.map((r) => r.id), rocks.map((r) => r.asset.id), 'a worker lays other wood than the game does'); laid.forEach((r, i) => assert.ok(rocks[i].root.distanceTo(root.fromArray(r.root)) < 1e-3, 'a worker lays it elsewhere')); } if (rocks.biome !== 'forest') return; ground[sort(shareAt(rocks.middle.up))]++; for (const r of rocks) if (r.asset.wood) under[sort(shareAt(r.up))]++; });
}
const each = under.map((n, k) => n / Math.max(1, ground[k])); console.log('dead wood to a cell in the open, at the edge and in a wood: ' + each.map((v) => v.toFixed(2)).join(', ') + ' (' + ground.join(', ') + ' cells)');
assert.ok(ground[0] > 8 && ground[2] > 8 && each[0] < 0.25 * each[2] && each[0] < each[1] && each[1] < 1.2 * each[2], 'as much dead wood in the open as in a wood');
// no stones on the plain behind a beach
const o = new THREE.Vector3(-0.221936947, 0.367162894, 0.903291426).normalize().multiplyScalar(planet.R);
assert.equal(stonyBeach(planet, o.x, o.y, o.z, 9, 0.1), 0); assert.ok(stonyBeach(planet, o.x, o.y, o.z, 0.2, 0.2) > 0.5);

// How much of a beach is stones hangs on how steep it is. The ground goes by the
// mesh that is drawn, and leaves the stones that are to stand on it out of its
// picture, all but the shade under them; so must the tiles that lay them (when they
// had the slope from elsewhere, whole beaches were black holes). Held against each
// other on that mesh, coarse and fine and on the way from one to the other: what
// the shader's own line says for a place on it, and what the tile there says.
const line = LAND_COVER_WGSL.match(/let sheltered = [^;]+; let top = ([^;]+);\s*out\.strand = ([^;]+);\s*out\.stony = ([^;]+);/), step3 = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); }; assert.ok(line, 'the shader tells a beach in another way');
const shaded = new Function('h', 'tilt', 'sheltered', 'broken', 'c', 'smoothstep', 'ashore', `const metres = 0.01, g = { river: 1e5 }, { min, max } = Math, mix = (a, b, t) => a + (b - a) * t, saturate = (v) => min(1, max(0, v)), top = ${line[1]}; return (h < 0 ? 1 : ${line[2]}) * smoothstep(0.25, 0.75, ${line[3]}) * smoothstep(-6, -3, h);`);
const live = new Planet({ ...system.bodies.find((b) => b.bodyId === 'planet-0'), tuning: tuningOf('planet-0'), posUniv: new THREE.Vector3() }), F1 = (x, y, z) => live.fieldAt(x, y, z), _ray = new THREE.Vector3(), _uv = {}, [_a, _b, _c, _n] = Array.from({ length: 4 }, () => new THREE.Vector3());
const drawnThere = (node, dir) => {   // the triangle in that direction, by trying them all
  const { attributes: { position, normal, aPositionDelta, aNormalDelta, aSurfaceHeight, aLodMorph }, index } = node.mesh.geometry, n = node.gridCells, o = node.mesh.position, corner = [_a, _b, _c];
  for (let k = 0; k < 6 * n * n; k += 3) {
    const at = [0, 1, 2].map((i) => index.getX(k + i)); at.forEach((i, q) => corner[q].fromBufferAttribute(position, i).addScaledVector(_ray.fromBufferAttribute(aPositionDelta, i), aLodMorph.getX(i)).add(o)); if (_a.distanceTo(_ray.copy(dir).multiplyScalar(_a.length())) > 3 * node.size / n) continue;
    const face = _b.clone().sub(_a).cross(_c.clone().sub(_a)), hit = dir.clone().multiplyScalar(_a.dot(face) / dir.dot(face)), w = [0, 1, 2].map((q) => corner[(q + 1) % 3].clone().sub(hit).cross(corner[(q + 2) % 3].clone().sub(hit)).dot(face) / face.lengthSq()); if (w.some((v) => v < -1e-6)) continue;
    const found = { h: 0, n: new THREE.Vector3() }; at.forEach((i, q) => { const m = aLodMorph.getX(i); found.h += w[q] * (aSurfaceHeight.getX(i) + aSurfaceHeight.getY(i) * m); found.n.addScaledVector(_ray.fromBufferAttribute(normal, i).addScaledVector(_n.fromBufferAttribute(aNormalDelta, i), m).normalize(), w[q]); }); found.n.normalize(); return found;
  }
  return null;
};
const BEACHES = { strand: [-0.221924291, 0.367172898, 0.90329047], cove: [-0.221936947, 0.367162894, 0.903291426], point: [-0.22193594, 0.367149748, 0.903297017], stony: [-0.221944706, 0.366980872, 0.903363486] };
const spare = globalThis.fetch; globalThis.fetch = async (url) => new Response(readFileSync(new URL('..' + url, import.meta.url)));
for (const [name, at] of Object.entries(BEACHES)) {
  const d = new THREE.Vector3(...at).normalize(), here = d.clone().multiplyScalar(live.R + live.height(d, live.fullMaxFreq) + 1.7), field = new ShingleStones(live), frame = new THREE.Matrix3(); terrainScanChart(here, frame, Array.from({ length: 4 }, () => new THREE.Vector4()), null);
  Object.assign(field, { device: { queue: { writeBuffer() {} } }, axes: [...frame.elements] }); field.rebase(here); const [tx, ty, tz, bx, by, bz, nx, ny, nz] = field.axes, u = here.x * tx + here.y * ty + here.z * tz, v = here.x * bx + here.y * by + here.z * bz; field.look(u, v);
  let worst = 0, holes = 0, stood = 0, most = 0, rounds = 0, asked = 0, apart = 0, node = live.lod.roots[directionToCubeFaceUV(d, _uv).face];
  for (const level of [live.maxLevel - 4, live.maxLevel - 2, live.maxLevel]) for (const morph of [1, 0.35, 0]) {
    // (the one tile of the ground that the eye is over, at this level, is all that is drawn)
    while (node.level < level) { if (!node.children) live.lod.createChildren(node); node.splitActive = true; if (node.mesh) node.mesh.visible = false; node = node.children.find((c) => _uv.u >= c.u0 && _uv.u <= c.u1 && _uv.v >= c.v0 && _uv.v <= c.v1); if (node.level >= level - 1) live.lod.buildNodeMesh(node); }
    node.mesh.visible = true; live.lod.setMorph(node, morph); rounds++;
    for (const tile of field.about) if (!field.holds(tile)) field.build(tile); assert.ok(field.about.every((tile) => !tile.over.length || field.holds(tile)), `${name}: one is still of the ground there was`);
    for (const tile of field.about.slice(0, 60)) if (tile.over.length === 2 && tile.over[0] === node) for (const [part, q] of [[0.21, 0.67], [0.83, 0.42]]) {
      const U = (tile.x + part) * T, V = (tile.y + q) * T, w = field.high(U, V, tile.w), way = new THREE.Vector3(U * tx + V * bx + w * nx, U * ty + V * by + w * ny, U * tz + V * bz + w * nz).normalize(), drawn = drawnThere(node, way); if (!drawn) continue;
      const x = way.x * live.R, y = way.y * live.R, z = way.z * live.R, b = F1(y * 0.0027 + 1.6 * F1(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3), z * 0.0027 + 1.6 * F1(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3), x * 0.0027 + 1.6 * F1(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3)), c = F1(z * 0.017 + b * 1.3, x * 0.017 + b * 1.3, y * 0.017 + b * 1.3), e = F1(x * 0.094 + c * 1.1, y * 0.094 + c * 1.1, z * 0.094 + c * 1.1), sheltered = F1(x * 0.00071 + 13.6, y * 0.00071 + 13.6, z * 0.00071 + 13.6);
      const level = drawn.n.dot(way), shown = shaded(drawn.h - live.seaLevel, Math.sqrt(1 - level * level) / level, sheltered, (b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (e - 0.5) * 0.45, c, step3, Math.max(drawn.h - live.seaLevel, live.groundAt(way).shore));
      // (between the nodes of its tile, as shingle-stones-wgsl.js goes about it)
      const g = tile.ground, X = part * (NODES - 1), Y = q * (NODES - 1), i = Math.floor(X), j = Math.floor(Y), s_ = X - i, t_ = Y - j, of = (k) => { const o = 4 * (j * NODES + i) + k, r = 4 * NODES; return (g[o] * (1 - s_) + g[o + 4] * s_) * (1 - t_) + (g[o + r] * (1 - s_) + g[o + r + 4] * s_) * t_; };
      const laid = tile.slot < 0 ? 0 : stonyBeach(live, x, y, z, of(1), of(3)); most = Math.max(most, shown); const off = Math.abs(shown - laid); asked++; worst = Math.max(worst, off); if (off > 0.1) apart++; if (shown > 0.55) { stood++; if (laid < 0.08) holes++; }
    }
  }
  console.log(`${name}: up to ${(100 * most).toFixed(0)} % of it stones, looked at ${rounds} times; at ${asked} places the tiles are off by ${(100 * worst).toFixed(1)} % at most; ${holes} holes of ${stood}`);
  assert.equal(holes, 0, `${name}: the shade of stones that nobody laid`); assert.ok(asked > 300 && apart < 0.01 * asked && worst < 0.2, `${name}: the ground and the tiles are of two minds, at ${apart} places by more than a tenth`);
}
globalThis.fetch = spare; console.log('PASS');
