// The dune grass, the weed and the driftwood of a beach on their way to the screen: the
// meshes and materials of every form, for the store that holds all things a
// worker lays far and wide (src/rock-distance.js).
import * as THREE from 'three';
import { FOLIAGE_SKY_FILL, FOLIAGE_SUN_DIR, FOLIAGE_SUN_RADIANCE, TIME, WIND, WIND_AXIS } from '../shaders.js';
import { weatherFilm } from '../weather/precipitation.js';
import { webgpuPort } from '../webgpu/registry.js';
import { rockCountry } from '../rock-cover.js';
import { hasShore, SHORE_RINGS } from './shore-country.js';
import { buildShoreForms, topOf } from './shore-forms.js';

const { uScatterCam, uNow, uLost } = rockCountry;
const shared = {
  uScatterCam, uNow, uLost, uTime: TIME, uWind: { value: WIND }, uWindAxis: { value: WIND_AXIS }, uFilm: weatherFilm.uFilm,
  uFoliageSunDir: FOLIAGE_SUN_DIR, uFoliageSunRadiance: FOLIAGE_SUN_RADIANCE, uFoliageSkyFill: FOLIAGE_SKY_FILL,
  uClear: { value: new THREE.Vector4() }, uThere: { value: new THREE.Vector3(1, 0, 0) },
};
const GRASS = SHORE_RINGS.filter(({ shore }) => shore === 'grass').length, GROWS = 0.7;   // seconds for a lattice to fill in
let spreadAt = 0;
const STANDS = new Set(['shore:trunk', 'shore:log', 'shore:fallen', 'shore:stump']), grids = new Map(), _m = new THREE.Matrix4(), _size = new THREE.Vector3();
let made = null;

/** What the beaches of a world are dressed with, or nothing: only this renderer's shader can spread the ribbons. */
export function shoreForms(planet) {
  const port = webgpuPort('shore');
  if (!port || !hasShore(planet)) return [];
  return made ??= buildShoreForms().map(({ id, geometries, footprint, crowd, lift, wood, broad = false, cut = false, thatch = false, stout = false, from, shares, full }) => ({
    id: `shore:${id}`, footprint, fades: true,
    forms: geometries.map((geometry, level) => ({ geometry, kind: 'shore', shadow: level < 2,
      material: port(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { shared, share: shares[level], full, from: from[level], crowd, lift, wood, broad, cut: cut && level < (broad ? 1 : 2), thatch: thatch && !level, stout }),
      // (the visibility pass begins a mesh at 0.88 of this for a shadow and at 0.76 for the eye: the shader waits for the rest)
      range: [from[level] / 0.88, from[level + 1] ?? 1e15] })),
  }));
}

/**
 * Add to `out` the logs within a few metres of a walker at `at`, as the stones
 * they step onto and walk round are held there (RockField.close). `far` is the
 * store they lie in.
 */
export function woodAbout(far, at, out) {
  if (!far.origin) return;
  const x = at.x - far.origin.x, y = at.y - far.origin.y, z = at.z - far.origin.z;
  for (const { id, asset, high, lanes } of far.banks) {
    if (!STANDS.has(id) || !asset) continue;
    const [{ geometry }] = asset.forms, { radius } = geometry.boundingSphere;
    for (let o = 0; o < high * 64; o += 16) {   // (blocks of four, sixteen numbers to each)
      if (!lanes[o + 15] || Math.hypot(lanes[o + 12] - x, lanes[o + 13] - y, lanes[o + 14] - z) > radius * 1.4 + 6) continue;
      if (!grids.has(id)) grids.set(id, topOf(geometry));
      const root = new THREE.Vector3(), quaternion = new THREE.Quaternion();
      _m.fromArray(lanes, o);
      _m.elements[3] = _m.elements[7] = _m.elements[11] = 0; _m.elements[15] = 1;
      _m.decompose(root, quaternion, _size);
      out.push({ root: root.add(far.origin), up: new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion), quaternion, inverse: quaternion.clone().invert(), scale: _size.x, tall: _size.y,
        reach: radius * _size.x, renderScale: 1, renderLift: 0, asset: { id, about: { grid: grids.get(id) } } });
    }
  }
}

/**
 * Out to what share of its reach each of the finer lattices of tufts has all
 * of them: the shader lets it go there, and has the broader ones stand for it.
 * So a stretch the worker is behind with is grown over all the same.
 */
export function spreadShore(far, eye, now) {
  const { value } = shared.uThere, gone = far.at ? _size.fromArray(far.at).distanceTo(eye) : Infinity, most = Math.max(0, now - spreadAt) / GROWS;
  spreadAt = now;
  for (let k = 1; k < GRASS; k++) {
    const there = far.near ? Math.min(1, Math.max(0, (far.near[k] - gone) / (0.97 * SHORE_RINGS[k].reach))) : 0;
    value.setComponent(k, Math.min(there, value.getComponent(k) + most));
  }
}

/** Nothing stands where a ship has set down: `clear` as RockField.clearing has it, `origin` where the instances are counted from. */
export function clearShore(clear, origin) {
  const { value } = shared.uClear;
  if (clear && origin) value.set(clear.at.x - origin.x, clear.at.y - origin.y, clear.at.z - origin.z, clear.radius * clear.amount);
  else value.set(0, 0, 0, 0);
}
