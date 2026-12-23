// The plants, the weed and the driftwood of a beach as meshes.
//
// All but the wood are handfuls of ribbons. A ribbon is a line through the air
// with a width, and the shader spreads it
// (materials/shore-wgsl.js). They are ranked. As a tuft goes away the ribbons
// of the last ranks grow thin and are gone, and those that are left grow as
// much wider: the tuft keeps its cover, its height and its outline, and none
// of them is ever much finer than a pixel. A simpler mesh has only the first
// ranks in it and comes in where the others have nothing left to show, so
// there is no change to be seen between them.
import * as THREE from 'three';
import { mulberry32 } from '../rng.js';
import { SHORE_FORMS } from './shore-country.js';

// What a ribbon is. SHADE is the shadow of one on the sand; WOOD is no ribbon but the skin of a round thing.
export const LIVE = 0, DEAD = 1, HEAD = 2, SHADE = 3, WOOD = 4;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Within so many metres every ribbon of a form is there at its own width. */
export const FULL = 11;
/**
 * The shares of its ribbons that the meshes of a form have, and how far off
 * each begins. The last is for the five sixths of a dune's grass that are
 * further away than the shadows of clouds are wide.
 */
export const SHARES = [1, 0.5, 0.25, 0.15], FROM = [0, 1.25 * FULL / SHARES[1], 1.25 * FULL / SHARES[2], 165];

const mix = (a, b, t) => a + (b - a) * t;
const corput = (i) => { let f = 0.5, v = 0; for (let k = i; k; k >>= 1, f /= 2) v += (k & 1) * f; return v; };

/** One ribbon: where it stands, which way and how far it leans, and how it bends on the way up. */
function stem(root, heading, { long, wide, lean, bend, up = 0, kind = LIVE, profile, power = 1.6, twist = 0 }) {
  return { root, heading, long, wide, lean, bend, up, kind, profile, power, twist };
}
const blade = (t) => Math.min(1, 0.55 + 2.2 * t) * (1 - t ** 2.6);
const straw = (t) => (t < 0.80 ? 0.32 : Math.sin(Math.PI * Math.min(1, (t - 0.78) / 0.22)) * 1.9);
const leaf = (t) => Math.sin(Math.PI * Math.min(1, 0.10 + 0.90 * t)) ** 0.7;
const strap = (t) => 0.75 + 0.25 * Math.sin(7 * t) - 0.55 * t ** 6;
const surface = (profile, steps) => { let sum = 0; for (let k = 0; k < steps; k++) sum += (profile(k / steps) + profile((k + 1) / steps)) / (2 * steps); return sum; };

const MAKE = {
  // Marram: narrow blades rolled up against the wind, from a foot as wide as a
  // hand, the outer ones lying over, with last year's still among them
  marram: (random) => tuft(random, 26, 0),
  marram_seed: (random) => tuft(random, 26, 7),
  // One runner's row of young shoots, two or three blades to each
  shoot: (random) => {
    const shoots = Array.from({ length: 11 }, (_, i) => [[(corput(i + 1) - 0.5) * 1.7, (random() - 0.5) * 0.22], random() * 6.283, 0.65 + 0.5 * random()]);
    return Array.from({ length: 30 }, (_, i) => { const [root, heading, tall] = shoots[i % 11], leaf = Math.floor(i / 11);
      return stem(root, heading + leaf * 2.3, { long: (0.62 - 0.13 * leaf) * tall, wide: 0.0055, lean: 0.06 + 0.10 * random(), bend: 0.35 + 0.55 * leaf + 0.4 * random(), power: 1.9, profile: blade, kind: leaf === 2 && random() < 0.4 ? DEAD : LIVE }); });
  },
  // Fleshy leaves on both sides of runners that lie on the sand
  creeper: (random) => {
    const arms = Array.from({ length: 9 }, (_, k) => ({ heading: k * GOLDEN + 0.6 * random(), long: 0.34 + 0.46 * random(), turn: (random() - 0.5) * 1.7 }));
    const on = ({ heading, long, turn }, t) => { const a = heading + turn * t * 0.5; return [Math.cos(a) * long * t, Math.sin(a) * long * t]; };
    const leaves = Array.from({ length: 126 }, (_, i) => {
      const arm = arms[i % 9], t = 0.12 + 0.88 * corput(Math.floor(i / 9) + 1), side = i % 2 ? 1 : -1, from = on(arm, t);
      return stem(from, arm.heading + arm.turn * t + side * (0.75 + 0.5 * random()), { long: 0.050 + 0.026 * random(), wide: (0.030 + 0.012 * random()) * (1.15 - 0.45 * t), lean: 0.62 + 0.55 * random(), bend: 0.75, up: 0.018 + 0.045 * (1 - t) + 0.02 * random(), profile: leaf, kind: random() < 0.05 ? DEAD : LIVE });
    });
    // (a runner for each eight leaves, so that some are left whichever ranks are)
    arms.forEach((arm, k) => leaves.splice(4 + k * 9, 0, ({ ...stem([0, 0], arm.heading, { long: arm.long, wide: 0.0065, lean: 1.5, bend: 0.07, up: 0.02, profile: () => 1, kind: DEAD }), sweep: arm.turn * 0.5 })));
    return leaves;
  },
  // What the tide has heaped up along its line: straps and strings of weed, on
  // a bed of broad fronds pressed flat
  weed_mat: (random) => Array.from({ length: 84 }, (_, i) => {
    const s = (corput(i + 1) - 0.5) * 1.35, t = (random() + random() - 1) * 0.34, heap = Math.max(0, 1 - (s / 0.72) ** 2) * Math.max(0, 1 - (t / 0.36) ** 2);
    if (i % 5 === 0) return stem([s, t * 0.7], (random() - 0.5) * 1.0 + (random() < 0.5 ? Math.PI : 0), { long: 0.26 + 0.26 * random(), wide: 0.075 + 0.075 * random(), lean: 1.50, bend: 0.12, up: 0.012 + 0.030 * heap, profile: strap, power: 1, twist: (random() - 0.5) * 0.8, kind: random() < 0.3 ? DEAD : LIVE });
    return stem([s, t], (random() < 0.7 ? (random() - 0.5) * 1.5 : random() * 6.283) + (random() < 0.5 ? Math.PI : 0),
      { long: 0.18 + 0.34 * random(), wide: 0.012 + 0.026 * random() ** 2, lean: 1.28 + 0.2 * random(), bend: 0.35, up: 0.012 + 0.085 * heap * random(), profile: strap, power: 1, twist: (random() - 0.5) * 0.9, kind: random() < 0.25 ? DEAD : LIVE });
  }),
  weed: (random) => Array.from({ length: 48 }, (_, i) => {
    const a = i * GOLDEN, r = 0.20 * Math.sqrt(corput(i + 1));
    return stem([Math.cos(a) * r * 1.5, Math.sin(a) * r], random() * 6.283,
      { long: 0.10 + 0.26 * random(), wide: i % 3 ? 0.0045 : 0.014 + 0.014 * random(), lean: 0.95 + 0.5 * random(), bend: 0.75, up: 0.008 + 0.055 * (1 - r / 0.2) * random(), profile: strap, power: 1, twist: (random() - 0.5) * 1.4, kind: random() < 0.3 ? DEAD : LIVE });
  }),
};

// `shoots` side by side, each with four blades out of one sheath: the first
// stands up, the next ones lean out over it, and the last is one of last year's.
// All the first blades come before all the second in rank.
function tuft(random, shoots, heads) {
  const feet = Array.from({ length: shoots }, (_, i) => {
    const a = i * GOLDEN + 0.5 * (random() - 0.5), r = Math.sqrt((i + 0.5) / shoots);
    return { root: [Math.cos(a) * 0.16 * r, Math.sin(a) * 0.16 * r], heading: a + 0.8 * (random() - 0.5), lean: 0.05 + 0.30 * r + 0.08 * random(), tall: 0.78 + 0.34 * corput(i + 3), order: corput(i + 1) };
  }).sort((a, b) => a.order - b.order);
  const ribbons = Array.from({ length: shoots * 4 }, (_, i) => {
    const { root, heading, lean, tall } = feet[i % shoots], leaf = Math.floor(i / shoots);
    if (leaf === 3) return stem(root, heading + 1.6 * (random() - 0.5), { long: (0.42 + 0.34 * random()) * tall, wide: 0.0058, lean: lean + 0.35 + 0.35 * random(), bend: 1.0 + 0.9 * random(), profile: blade, kind: DEAD });
    return stem(root, heading + [0, 1.0, -1.2][leaf] * (0.6 + 0.6 * random()), { long: ([1.06, 0.98, 0.80][leaf] + 0.10 * random()) * tall, wide: [0.0060, 0.0064, 0.0062][leaf], lean: lean + 0.03 * leaf, bend: [0.30, 0.95, 1.55][leaf] * (0.7 + 0.6 * random()), power: 1.9, profile: blade, kind: leaf === 2 && random() < 0.18 ? DEAD : LIVE });
  });
  for (let k = 0; k < heads; k++) {
    const { root, heading } = feet[(k * 5 + 1) % shoots];
    ribbons.splice(3 + k * 12, 0, stem(root.map((v) => v * 0.6), heading, { long: 1.14 + 0.22 * random(), wide: 0.0075, lean: 0.05 + 0.14 * random(), bend: 0.12 + 0.2 * random(), profile: straw, kind: HEAD }));
  }
  return ribbons;
}

// `shade`: with the shadow of each ribbon on the sand, for what is too far off and too fine for the shadow map
function mesh(ribbons, total, segments, shade) {
  const place = [], normal = [], uv = [], own = [], foot = [], index = [], box = new THREE.Box3(), p = new THREE.Vector3();
  const put = (x, y, z, n, t, half, rank, sx, sz, [rx, rz]) => {
    place.push(x, y, z); normal.push(...n); uv.push(t, half); own.push(rank, sx, sz); foot.push(rx, rz);
    return place.length / 3 - 1;
  };
  const draw = (r, i, kind) => {
    // (in fewer steps it is as broad, taken all in all)
    const rank = kind + Math.min(0.999, i / total), wide = r.wide * surface(r.profile, 60) / surface(r.profile, segments);
    let [x, z] = r.root, y = r.up, last = null;
    for (let k = 0; k <= segments; k++) {
      const t = k / segments, angle = r.lean + r.bend * t ** r.power, turn = r.twist * (t - 0.3), way = r.heading + (r.sweep ?? 0) * t, c = Math.cos(way), s = Math.sin(way);
      if (k) {   // half way between the two, for the step that led here
        const before = r.lean + r.bend * ((k - 0.5) / segments) ** r.power, step = r.long / segments;
        x += Math.sin(before) * c * step; z += Math.sin(before) * s * step; y += Math.cos(before) * step;
      }
      const low = Math.max(y, 0.004), half = 0.5 * wide * r.profile(t), n = [-Math.cos(angle) * c, Math.sin(angle), -Math.cos(angle) * s];
      const sx = -s * Math.cos(turn) + c * Math.sin(turn), sz = c * Math.cos(turn) + s * Math.sin(turn);
      box.expandByPoint(p.set(x, low, z));
      const end = k === segments && half < 1e-4, a = put(x, low, z, n, t, -half, rank, sx, sz, r.root), b = end ? a : put(x, low, z, n, t, half, rank, sx, sz, r.root);
      if (last) { index.push(last[0], last[1], b); if (!end) index.push(last[0], b, a); }
      last = [a, b];
    }
  };
  if (shade) ribbons.forEach((r, i) => draw(r, i, SHADE));
  ribbons.forEach((r, i) => draw(r, i, r.kind));
  const geometry = new THREE.BufferGeometry(), set = (name, list, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  set('position', place, 3); set('normal', normal, 3); set('uv', uv, 2); set('own', own, 3); set('foot', foot, 2);
  geometry.setIndex(index);
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return geometry;
}

// Trees the sea has had for years, without bark or twigs. Each limb is a line
// it runs along, `t` from 0 to 1, and how thick it is there.
const DRIFT = {
  // a whole trunk, held off the sand by what is left of its roots
  trunk: (random) => {
    const bow = 0.30 + 0.25 * random(), sway = random() * 6.283, limbs = [];
    const heart = (t) => [6.6 * (t - 0.42), mix(0.52, 0.13, Math.min(1, 1.5 * t)) + 0.05 * Math.sin(4 * t + sway), bow * Math.sin(Math.PI * t) + 0.09 * Math.sin(7 * t + sway)];
    const thick = (t) => mix(0.235, 0.115, t ** 0.8) * (1 + 0.75 * Math.exp(-t * 22)) * (t > 0.985 ? 0.45 : 1);
    limbs.push({ at: heart, thick, long: 6.7, lobes: 0.10 });
    for (let k = 0; k < 13; k++) {   // roots, crooked and broken off short, a few of them long
      const a = k * GOLDEN + 0.5 * random(), out = 0.20 + 0.62 * random() ** 1.7, back = (random() - 0.25) * 0.42, knee = 0.25 + 0.4 * random(), crook = (random() - 0.5) * 1.7, from = heart(0.015), r = 0.048 + 0.040 * random();
      const way = (t) => a + crook * Math.max(0, t - knee) + 0.10 * Math.sin(9 * t + 5 * a), reach = (t) => 0.13 + out * t * (1 - 0.16 * t);
      limbs.push({ at: (t) => [from[0] + 0.10 - back * t * t + 0.03 * Math.sin(7 * t + a), from[1] + Math.cos(way(t)) * reach(t) - 0.07 * t * t, from[2] + Math.sin(way(t)) * reach(t)], thick: (t) => r * (1.25 - 0.80 * t ** 0.7), long: out, lobes: 0.10, small: true });
    }
    for (let k = 0; k < 4; k++) {   // what is left of the boughs
      const t0 = 0.34 + 0.15 * k + 0.06 * random(), a = -0.4 + k * 2.2 + 0.7 * random(), from = heart(t0), long = 0.22 + 0.55 * random() ** 2, r = 0.032 + 0.020 * random();
      limbs.push({ at: (t) => [from[0] + 0.45 * long * t, from[1] + Math.cos(a) * (0.05 + long * t), from[2] + Math.sin(a) * (0.05 + long * t)], thick: (t) => r * (1.35 - 0.75 * t), long, lobes: 0.05, small: true });
    }
    return limbs;
  },
  // a length of one, worn round at both ends
  log: (random) => {
    const bow = 0.10 + 0.22 * random(), knee = 0.3 + 0.4 * random();
    return [{ at: (t) => [2.9 * (t - 0.5), 0.085 + 0.05 * Math.sin(5 * t), bow * Math.sin(Math.PI * t) + 0.10 * Math.abs(t - knee)], thick: (t) => 0.150 * (1 - 0.25 * t) * (1 - 0.7 * Math.abs(2 * t - 1) ** 9), long: 2.9, lobes: 0.12 },
      { at: (t) => [0.4 + 0.10 * t, 0.12 + 0.24 * t, 0.10 + 0.20 * t], thick: (t) => 0.045 * (1.3 - 0.7 * t), long: 0.36, lobes: 0.05, small: true }];
  },
  // a bough that forks and forks again
  bough: (random) => {
    const limbs = [], grow = (from, a, long, r, order) => {
      const bend = (random() - 0.5) * 1.1, lift = 0.10 + 0.22 * random(), at = (t) => [from[0] + Math.cos(a + bend * t) * long * t, Math.max(r * 0.6, from[1] + lift * long * Math.sin(2.2 * t) * (order ? 1 : 0.6) - 0.05 * t), from[2] + Math.sin(a + bend * t) * long * t];
      limbs.push({ at, thick: (t) => r * (1 - 0.55 * t), long, lobes: 0.06, small: order > 0 });
      if (order < 2) for (const [t, side] of [[0.45, 1], [0.72, -1], [0.98, 0.5]]) if (order === 0 || side !== 1) grow(at(t), a + bend * t + side * (0.55 + 0.4 * random()), long * (0.42 + 0.2 * random()), r * 0.52, order + 1);
    };
    grow([-0.95, 0.05, 0], 0, 1.7, 0.052, 0);
    return limbs;
  },
};

// `sides` and `rings` of a limb, half as many of a small one. `shade`: with
// the shadow of it, thrown by an upright strip along its middle.
function driftwood(limbs, sides, rings, shade) {
  const place = [], normal = [], uv = [], own = [], foot = [], index = [], box = new THREE.Box3(), p = new THREE.Vector3(), q = new THREE.Vector3(), axis = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3();
  const put = (at, facing, kind, along, around, way) => { place.push(at.x, at.y, at.z); normal.push(facing.x, facing.y, facing.z); uv.push(0, 0); own.push(kind, along, around); foot.push(way.x, way.z); return place.length / 3 - 1; };
  const run = (limb, t) => axis.fromArray(limb.at(Math.min(1, t + 0.02))).sub(q.fromArray(limb.at(Math.max(0, t - 0.02)))).normalize();
  if (shade) for (const limb of limbs) {
    const many = limb.small ? 1 : Math.max(3, rings >> 1); let last = null;
    for (let k = 0; k <= many; k++) {
      const t = k / many, r = limb.thick(t); run(limb, t); p.fromArray(limb.at(t));
      const top = p.y + r, low = put(q.set(p.x, Math.max(0, p.y - r), p.z), n.set(0, 1, 0), SHADE, 0, 0, axis), high = put(q.setY(top), n, SHADE, 0, 0, axis);
      if (last) index.push(last[0], low, high, last[0], high, last[1]);
      last = [low, high];
    }
  }
  limbs.forEach((limb, which) => {
    const around = Math.max(3, limb.small ? sides >> 1 : sides), many = Math.max(2, limb.small ? rings >> 2 : rings), first = place.length / 3;
    for (let k = 0; k <= many; k++) {
      const t = k / many, r = limb.thick(t); run(limb, t); p.fromArray(limb.at(t));
      a.set(0, 1, 0).addScaledVector(axis, -axis.y).normalize(); b.crossVectors(axis, a);
      if (a.lengthSq() < 0.5) { a.set(1, 0, 0); b.crossVectors(axis, a); }
      for (let s = 0; s <= around; s++) {
        const turn = s / around * 2 * Math.PI, bump = r * (1 + limb.lobes * (Math.sin(3 * turn + 5 * t + which) + 0.6 * Math.sin(5 * turn - 9 * t)));
        n.copy(a).multiplyScalar(Math.cos(turn)).addScaledVector(b, Math.sin(turn)); q.copy(p).addScaledVector(n, bump); box.expandByPoint(q);
        put(q, n, WOOD, which * 3.7 + limb.long * t, turn * r, axis);
        if (k && s) { const o = first + k * (around + 1) + s, u = o - around - 1; index.push(u - 1, u, o, u - 1, o, o - 1); }
      }
    }
    for (const [k, way] of [[0, -1], [many, 1]]) {   // its two ends, where it is broken across
      const t = k / many; run(limb, t); n.copy(axis).multiplyScalar(way); p.fromArray(limb.at(t)).addScaledVector(n, 0.2 * limb.thick(t));
      const middle = put(p, n, WOOD, -1, 0, axis), rim = [];
      for (let s = 0; s <= around; s++) { const o = (first + k * (around + 1) + s) * 3; rim.push(put(q.set(place[o], place[o + 1], place[o + 2]), n, WOOD, -1, limb.thick(t), axis)); }
      for (let s = 0; s < around; s++) index.push(middle, rim[way > 0 ? s : s + 1], rim[way > 0 ? s + 1 : s]);
    }
  });
  const geometry = new THREE.BufferGeometry(), set = (name, list, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  set('position', place, 3); set('normal', normal, 3); set('uv', uv, 2); set('own', own, 3); set('foot', foot, 2);
  geometry.setIndex(index); geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return geometry;
}

/** How high a mesh stands over each place of its floor, in the way rock-surface.js reads it. */
export function topOf({ index, attributes: { position } }, cell = 0.06) {
  const box = new THREE.Box3().setFromBufferAttribute(position), { min } = box, nx = Math.ceil((box.max.x - min.x) / cell) + 1, nz = Math.ceil((box.max.z - min.z) / cell) + 1;
  const top = new Int16Array(nx * nz).fill(-32768), p = [0, 1, 2].map(() => new THREE.Vector3());
  for (let t = 0; t < index.count; t += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(position, index.getX(t + k)));
    const [a, b, c] = p, area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
    if (Math.abs(area) < 1e-9) continue;
    const from = (k) => Math.floor((Math.min(a[k], b[k], c[k]) - min[k]) / cell), to = (k) => Math.floor((Math.max(a[k], b[k], c[k]) - min[k]) / cell);
    for (let j = from('z'); j <= to('z'); j++) for (let i = from('x'); i <= to('x'); i++) {
      const x = min.x + (i + 0.5) * cell, z = min.z + (j + 0.5) * cell;
      const u = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / area, v = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / area;
      if (u < -0.05 || v < -0.05 || u + v > 1.05) continue;
      top[j * nx + i] = Math.max(top[j * nx + i], Math.round((a.y + u * (b.y - a.y) + v * (c.y - a.y)) * 100));
    }
  }
  return { x0: min.x, z0: min.z, cell, nx, nz, top };
}

/** The forms in the order the sower numbers them, each in three or four meshes, `from` how many metres off each of those begins. */
export function buildShoreForms() {
  return SHORE_FORMS.map((id, i) => {
    if (DRIFT[id]) {
      const limbs = DRIFT[id](mulberry32(0xd41f7 + i * 977)), geometries = [[14, 26, false], [8, 14, true], [5, 7, true]].map((detail) => driftwood(limbs, ...detail));
      geometries[2].boundingSphere.radius += 2;
      return { id, geometries, count: 1, footprint: 0.5, crowd: false, lift: 0, wood: true, from: [0, 45, 140] };
    }
    const ribbons = MAKE[id](mulberry32(0x5eed0 + i * 977)), weed = id.startsWith('weed'), fine = weed ? 4 : id === 'creeper' ? 3 : 6;
    const geometries = SHARES.slice(0, weed ? 3 : 4).map((share, level) => mesh(ribbons.slice(0, Math.ceil(ribbons.length * share)), ribbons.length, [fine, Math.ceil(fine / 2), 2, id === 'creeper' ? 2 : 1][level], level > 0 && !weed && id !== 'creeper'));
    // (spread out far off, where one stands for all that stood round it, and with a shadow as long as four times its height)
    for (const { boundingSphere } of geometries.slice(1)) boundingSphere.radius += id.startsWith('marram') ? 3.4 : 0.6;
    return { id, geometries, count: ribbons.length, footprint: 0.5, crowd: !weed, lift: weed || id === 'creeper' ? 0 : 1, wood: false, from: FROM };
  });
}
