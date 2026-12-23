// What is laid on a beach (src/vegetation/shore-country.js) must be the same
// whenever it is laid, stand on the ground, and keep to its own height over the
// sea: grass on dry sand, weed and wood where the water left them. No browser.
//   node tools/shoreplacementtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { Planet } from '../src/planet.js';
import { RockHorizon, squaresAbout } from '../src/rock-horizon.js';
import { LOST } from '../src/rock-reach.js';
import { topAt } from '../src/rock-surface.js';
import { hasShore, LIES, SHORE_FORMS, SHORE_RINGS, ShoreSower } from '../src/vegetation/shore-country.js';
import { buildShoreForms, topOf } from '../src/vegetation/shore-forms.js';

const galaxyId = ACTIVE_GALAXY_ID, seed = getGalaxyConfig(galaxyId).seed, star = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
const tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId }), system = applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf);
const world = (id) => new Planet({ ...system.bodies.find((b) => b.bodyId === id), tuning: tuningOf(id), posUniv: new THREE.Vector3(), deferRoots: true });
const planet = world('planet-0'), sown = {}, _origin = new THREE.Vector3();
assert.ok(hasShore(planet) && !hasShore(world('planet-1-moon-0')) && !hasShore(world('planet-2')), 'only a living world with a sea has a dressed shore');

// a bay with a belt of dunes, sands behind the coast, and a wood that stands in water
for (const at of [[-0.22193539, 0.3671588, 0.90329347], [-0.37060716, 0.279994064, 0.885580971], [0.569671318, 0.281096517, -0.7723078]]) {
  const eye = new THREE.Vector3(...at).normalize(), origin = eye.clone().multiplyScalar(planet.R).toArray(), root = new THREE.Vector3(), seen = new Set(), wood = [], green = [];
  for (const ring of SHORE_RINGS) {
    const r = { ...ring, n: Math.ceil(planet.R * Math.PI / (2 * ring.cell)) }, lay = () => {
      const out = { kinds: [], lanes: [], tints: [] }, sower = new ShoreSower(planet, 0, () => null);
      squaresAbout(eye, planet.R, r.n, r.chunk, Math.min(ring.reach, 260), (face, x, y) => { for (let j = y * r.chunk; j < (y + 1) * r.chunk; j++) for (let i = x * r.chunk; i < (x + 1) * r.chunk; i++) sower.build(r, { face, x: i, y: j, n: r.n }, origin, out); });
      return out;
    };
    const { kinds, lanes, tints } = lay(), again = lay();
    assert.deepEqual([again.kinds, again.lanes, again.tints], [kinds, lanes, tints], `${ring.shore}: another time it is another beach`);
    assert.equal(lanes.length, kinds.length * 16); assert.equal(tints.length, kinds.length * 3);
    let worst = 0;
    kinds.forEach((kind, k) => {
      const e = lanes.slice(k * 16, k * 16 + 16), form = SHORE_FORMS[kind]; sown[form] = (sown[form] ?? 0) + 1;
      assert.ok(e.every(Number.isFinite) && e[15] !== 0, `${form}: a broken lane`);
      const g = planet.groundAt(root.fromArray(e, 12).add(_origin.fromArray(origin)).clone().normalize()), swamp = g.marsh > 0.5;
      assert.ok(swamp ? e[3] < 0 && e[3] >= -ring.reach / LOST : e[3] === -ring.reach / LOST, `${form}: it would not go when its ring ends`);
      root.set(e[12] + origin[0], e[13] + origin[1], e[14] + origin[2]); const key = root.toArray().map((v) => v.toFixed(3)).join(); assert.ok(!seen.has(key), `${form}: two of them in one place`); seen.add(key);
      if (swamp) {
        const v = (o) => new THREE.Vector3().fromArray(e, o), it = { form, at: v(12), run: v(0).normalize(), across: v(8).normalize(), scale: v(0).length(), lies: LIES[kind] };
        if (it.lies) wood.push(it); else if (form !== 'knees') green.push(it);
      }
      const up = root.length() - planet.R, h = planet.height(root.normalize(), planet.fullMaxFreq); worst = Math.max(worst, Math.abs(up - h));
      // (in a swamp it is the water beside it that counts, and that lies as high as its river)
      const over = swamp ? planet.groundAt(root).rel : h - planet.seaLevel, [least, most] = swamp ? [-1.6, 1.2] : ring.shore === 'grass' ? [0.3, 8.5] : ring.shore === 'weed' ? [-0.1, 3.6] : [0, 5];
      assert.ok(over > least && over < most, `${form} at ${over.toFixed(2)} m over the water`);
    });
    console.log(`${ring.shore.padEnd(6)}${String(kinds.length).padStart(6)}, the worst of them ${worst.toFixed(2)} m from the ground`);
    assert.ok(worst < (ring.shore === 'drift' ? 0.6 : 0.36), `${ring.shore}: ${worst.toFixed(2)} m from the ground`);
  }
  // in a swamp nothing grows out of a log, and no two logs run through one another
  const beside = (log, at) => {
    const d = at.clone().sub(log.at), u = d.dot(log.run), [from, to, half] = log.lies;
    return Math.hypot(Math.max(from * log.scale - u, u - to * log.scale, 0), d.dot(log.across)) - half * log.scale;
  };
  for (const log of wood) {
    for (const plant of green) assert.ok(plant.at.distanceTo(log.at) > 9 || beside(log, plant.at) > 0.05, `${plant.form} grows out of ${log.form}`);
    for (const other of wood) if (other !== log && other.at.distanceTo(log.at) < 14) for (let k = 0; k <= 20; k++)
      assert.ok(beside(log, other.at.clone().addScaledVector(other.run, (other.lies[0] + (other.lies[1] - other.lies[0]) * k / 20) * other.scale)) > 0, `${other.form} runs through ${log.form}`);
  }
}

// every form in its three or four meshes, each simpler than the last and as large; and the top of a log as a walker finds it
for (const { id, geometries } of buildShoreForms()) {
  const size = geometries.map((g) => new THREE.Box3().setFromBufferAttribute(g.attributes.position).getSize(new THREE.Vector3())), many = geometries.map((g) => g.index.count / 3);
  console.log(`${id.padEnd(12)} ${many.join(', ')} triangles, ${size.map((s) => s.toArray().map((v) => v.toFixed(2)).join(' x ')).join(', ')} m`);
  for (const g of geometries) for (const a of Object.values(g.attributes)) assert.ok(a.array.every(Number.isFinite), `${id}: a broken vertex`);
  assert.ok(many.every((n, level) => !level || n < many[level - 1]), `${id}: a simpler mesh has more in it`);
  for (const one of size) for (const k of ['x', 'y', 'z']) assert.ok(one[k] > 0.55 * size[0][k] - 0.2 && one[k] < 1.1 * size[0][k] + 0.02, `${id}: far off it is another size`);
}
const log = topOf(buildShoreForms()[SHORE_FORMS.indexOf('log')].geometries[0]), over = [-1, 0, 1].map((x) => Math.max(...[-0.1, 0, 0.1, 0.2, 0.3].map((z) => topAt(log, x, z))));
assert.ok(over.every((v) => v > 0.1 && v < 0.5) && topAt(log, 0, 1.2) === -Infinity, `a log one cannot step on: ${over}`);
console.log(JSON.stringify(sown));

// Who flies has what stands ahead before it comes into view. What would be in view too
// briefly for that is left out and known to be missing, and made up for on slowing down.
{
  const up = new THREE.Vector3(-0.37060716, 0.279994064, 0.885580971).normalize(), way = up.clone().cross(new THREE.Vector3(0, 1, 0)).normalize(), at = up.clone().multiplyScalar(planet.R + 40).toArray();
  const fly = (horizon, speed) => {
    horizon.look({ up: up.toArray(), alt: 40, at, run: way.clone().multiplyScalar(speed * 1.5).toArray(), speed });
    let far = 0, last = null;
    for (let batch; (batch = horizon.work(1e6)); last = batch) for (let i = 0; i < batch.kinds.length; i++) if (batch.lanes[i * 16 + 3] > -211 / LOST && batch.lanes[i * 16 + 12] * way.x + batch.lanes[i * 16 + 13] * way.y + batch.lanes[i * 16 + 14] * way.z > 330) far++;
    return { far, near: last.near, at: last.at };
  };
  const horizon = () => new RockHorizon(planet, { roles: {}, rings: [], assets: [], split: 1, shore: true }, () => null), still = fly(horizon(), 0), fast = fly(horizon(), 300);
  assert.ok(!still.far && fast.far > 20, `of the smallest tufts ${fast.far} are there ahead of a flight, and ${still.far} of someone standing`);
  assert.deepEqual([still.near, fast.near, fast.at], [still.near, still.near, at], 'nothing in sight is missing');
  const one = horizon(), swift = fly(one, 900), slow = fly(one, 0);
  assert.ok(swift.near[2] < 60 && swift.near[1] > 1e8 && slow.near[2] > 1e8, `too fast for the smallest: the first gap at ${swift.near[2]} m, and then at ${slow.near[2]}`);
}
for (const form of SHORE_FORMS) assert.ok(sown[form] > 5, `hardly any ${form}`);
console.log('PASS');
