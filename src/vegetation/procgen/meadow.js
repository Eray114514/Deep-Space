// Meadow patches: tufts of curved, tapering blades fanning out from a crown,
// short undergrowth between them, and low weeds (rosettes, clover) with the
// odd flower. One patch is instanced many times per square metre by the
// scatter / GPU field, which tints each instance with the ground colour.
//
// Method and numbers are ported from Solstice
// (https://github.com/SamG-Coder/solstice, crates/solstice-procgen/src/foliage/
// grass.rs, weed.rs and grass/*.grass), MIT License, Copyright (c) Sam G.
// Changed for this engine: blades are untextured strips (two vertices a row,
// the fold carried by the normals), colours are vertex multipliers about the
// instance tint, and the patch is a small disc so it can be instanced.

import * as THREE from 'three';

const Y = [0, 1, 0];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a, f = Y) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-8 ? scale(a, 1 / l) : f; };

// Breeds after Solstice's grass files. Heights in metres; `variants` weight the
// lush / fresh / blue-green colour sets; `dry` is the share of dead blades.
// Colours are Solstice's linear mid-blade albedos, used here only as ratios.
const BREEDS = {
  // an unmown summer meadow: tufts to half a metre, fanning out and arcing over
  meadow: {
    height: [0.22, 0.55], lean: [0.12, 0.82], under: [0.05, 0.16], dry: 0.05,
    variants: [0.45, 0.3, 0.25],
    colors: [[0.05, 0.105, 0.018], [0.085, 0.13, 0.022], [0.042, 0.09, 0.034], [0.23, 0.18, 0.08]],
    rosette: { leaves: [6, 9], length: [0.08, 0.16], width: 0.28, leaf: [0.045, 0.095, 0.02] },
    clover: { length: [0.011, 0.016], stalk: [0.03, 0.07], leaf: [0.035, 0.08, 0.03] },
  },
  // a verge: shorter, patchier, thick with weeds
  verge: {
    height: [0.14, 0.38], lean: [0.15, 0.85], under: [0.04, 0.12], dry: 0.12,
    variants: [0.4, 0.35, 0.25],
    colors: [[0.05, 0.1, 0.02], [0.08, 0.125, 0.022], [0.045, 0.09, 0.032], [0.22, 0.17, 0.08]],
    rosette: { leaves: [6, 10], length: [0.08, 0.18], width: 0.32, leaf: [0.045, 0.095, 0.02] },
    clover: { length: [0.012, 0.018], stalk: [0.04, 0.09], leaf: [0.035, 0.08, 0.03] },
  },
  // the end of a dry summer: straw-coloured, half dead, loose leaning tufts
  dry: {
    height: [0.26, 0.6], lean: [0.2, 0.9], under: [0.04, 0.12], dry: 0.5,
    variants: [0.4, 0.35, 0.25],
    colors: [[0.11, 0.12, 0.035], [0.16, 0.14, 0.05], [0.09, 0.1, 0.04], [0.32, 0.25, 0.12]],
    rosette: { leaves: [4, 7], length: [0.07, 0.14], width: 0.55, leaf: [0.05, 0.09, 0.025] },
    clover: null,
  },
  // broad alien sward, taller and arching, after Solstice's tall grass (kept below eye level)
  tall: {
    height: [0.4, 0.8], lean: [0.2, 0.85], under: [0.08, 0.22], dry: 0.1,
    variants: [0.35, 0.25, 0.4],
    colors: [[0.045, 0.1, 0.02], [0.07, 0.12, 0.025], [0.035, 0.085, 0.04], [0.24, 0.19, 0.09]],
    rosette: { leaves: [5, 8], length: [0.1, 0.22], width: 0.4, leaf: [0.04, 0.09, 0.03] },
    clover: null,
  },
};

// Flowers (linear albedo of petals and centre), from Solstice's meadow, verge and lawn.
const FLOWERS = {
  dandelion: { petals: [0.6, 0.42, 0.01], centre: [0.55, 0.32, 0.0], size: 0.016, height: [0.12, 0.3], dome: 0.25 },
  daisy: { petals: [0.7, 0.7, 0.65], centre: [0.6, 0.42, 0.02], size: 0.012, height: [0.06, 0.16], dome: 0.2 },
  clover: { petals: [0.55, 0.5, 0.48], centre: [0.5, 0.42, 0.42], size: 0.009, height: [0.07, 0.14], dome: 0.9 },
};

// Levels of detail: the same breed with fewer, wider blades and simpler weeds.
// rows: heights along a blade that carry a pair of vertices (then one tip vertex);
// arched blades (lean above `arch`) get the extra row so the arc stays smooth.
const LEVELS = {
  near: { tufts: 13, blades: [4, 7], rows: [0, 0.5], archRows: [0, 0.42, 0.75], arch: 0.6, width: [0.016, 0.024],
    under: 34, underRows: [0, 0.5], rosette: 2, clover: true, flower: true },
  mid: { tufts: 7, blades: [4, 6], rows: [0, 0.5], archRows: [0, 0.5], arch: 1, width: [0.024, 0.036],
    under: 14, underRows: [0], rosette: 1, clover: false, flower: false },
  // far blades are single wide triangles: past 25 m only their number and
  // their colour are seen, and it is their number that closes the sward
  far: { tufts: 6, blades: [3, 4], rows: [0], archRows: [0], arch: 1, width: [0.05, 0.07],
    under: 0, underRows: [0], rosette: 0, clover: false, flower: false },
  // the sward past the planted ring, seen from a ship: one patch stands for
  // three metres of meadow, a few dozen blades as broad as a hand
  wide: { tufts: 11, blades: [3, 4], rows: [0], archRows: [0], arch: 1, width: [0.15, 0.21], spread: 1.5,
    under: 0, underRows: [0], rosette: 0, clover: false, flower: false },
};

export function meadowBreed(planet) {
  if (planet.type === 'desert' || planet.type === 'barren') return 'dry';
  if (planet.type === 'ocean') return 'verge';
  if (planet.type === 'toxic' || planet.type === 'exotic') return 'tall';
  return 'meadow';
}

class Builder {
  constructor() { this.pos = []; this.nrm = []; this.col = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vertex(p, n, c) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.col.push(c[0], c[1], c[2]);
    return this.count - 1;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}

// Normals lean far towards straight up so the sward shades with the field,
// keeping a little of each surface's own facing for depth (as before).
const upish = (n, keep = 0.32) => norm([n[0] * keep, Math.abs(n[1]) * keep + 1, n[2] * keep]);

/**
 * Build one meadow patch geometry.
 * @param {() => number} rng seeded generator (src/rng.js)
 * @param {string} breedName key of BREEDS
 * @param {string} levelName near | mid | far
 * @param {{ flower: string | null, accent: THREE.Color | null, tint: number[] }} look
 *   flower kind for this planet, an alien flower colour, and the estimated
 *   instance tint the flower colours are divided by
 */
export function buildMeadowPatch(rng, breedName, levelName, look) {
  const breed = BREEDS[breedName] || BREEDS.meadow;
  const level = LEVELS[levelName];
  const range = (r) => r[0] + (r[1] - r[0]) * rng();
  const b = new Builder();
  const spread = level.spread || 0.42;
  const meanTop = (breed.height[0] + breed.height[1]) * 0.5;

  // colour sets as multipliers about their weighted mean (the instance tint is
  // the mean); living sets at 60% strength, dead blades at 40%
  const w = breed.variants, wsum = w[0] + w[1] + w[2];
  const mean = [0, 1, 2].map((k) => (breed.colors[0][k] * w[0] + breed.colors[1][k] * w[1] + breed.colors[2][k] * w[2]) / wsum);
  const mult = breed.colors.map((c, i) => c.map((v, k) => 1 + (v / mean[k] - 1) * (i === 3 ? 0.4 : 0.6)));
  const pickVariant = () => {
    let p = rng() * wsum, v = 0;
    while (v < 2 && p >= w[v]) { p -= w[v]; v++; }
    return v;
  };

  // brightness from the shaded crown to the lit tips, half by the blade's own
  // length and half by height in the sward (short shoots stay in its shade)
  const ramp = (t, y) => 0.32 + 0.78 * Math.pow(Math.min(1, 0.5 * t + 0.5 * Math.max(0, y) / meanTop), 0.7);

  // Solstice's blade: a quadratic from the crown, arcing over so its tip is
  // `lean` of its length out; flat side towards the bend, half width
  // w/2 (1 - t^2.2); the fold lives in the two normals of each row.
  const blade = (root, bend, length, width, lean, rows, tone) => {
    const tip = add(add(root, scale(Y, length * Math.sqrt(1 - lean * lean) * 0.97)), scale(bend, length * lean));
    const control = add(root, scale(Y, length * 0.6));
    const point = (t) => add(add(scale(root, (1 - t) * (1 - t)), scale(control, 2 * t * (1 - t))), scale(tip, t * t));
    const direction = (t) => norm(add(scale(sub(control, root), 1 - t), scale(sub(tip, control), t)));
    const side = norm(cross(Y, bend), [1, 0, 0]);
    const first = b.count;
    for (const t of rows) {
      const c = point(t), along = direction(t);
      const face = norm(cross(side, along));
      const half = width * 0.5 * (1 - Math.pow(t, 2.2));
      const k = ramp(t, c[1]);
      const color = [tone[0] * k, tone[1] * k, tone[2] * k];
      b.vertex(sub(c, scale(side, half)), upish(norm(add(face, scale(side, 0.36)))), color);
      b.vertex(add(c, scale(side, half)), upish(norm(sub(face, scale(side, 0.36)))), color);
    }
    const kt = ramp(1, tip[1]);
    b.vertex(tip, upish(norm(cross(side, direction(1)))), [tone[0] * kt, tone[1] * kt, tone[2] * kt]);
    const n = rows.length;
    for (let r = 0; r < n - 1; r++) {
      const l0 = first + r * 2, r0 = l0 + 1, l1 = l0 + 2, r1 = l0 + 3;
      b.idx.push(l0, r0, r1, l0, r1, l1);
    }
    const last = first + (n - 1) * 2;
    b.idx.push(last, last + 1, last + 2);
  };

  const bladeTone = (variant) => {
    const dead = rng() < breed.dry;
    const m = mult[dead ? 3 : variant];
    const shade = 0.9 + rng() * 0.2;
    return [m[0] * shade, m[1] * shade, m[2] * shade];
  };

  // tufts: blades rise from a crown a few centimetres across and fan outward,
  // the outer ones leaning furthest
  // tuft heights are stratified over the breed's range, so every level of
  // detail has the same mean height (a lone far tuft stands at the middle)
  const order = Array.from({ length: level.tufts }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let ti = 0; ti < level.tufts; ti++) {
    const r = level.tufts === 1 ? 0.04 * rng() : Math.sqrt((ti + rng()) / level.tufts) * spread * 0.8;
    const a = rng() * Math.PI * 2;
    const centre = [Math.cos(a) * r, 0, Math.sin(a) * r];
    const q = (order[ti] + 0.5 + (rng() - 0.5) * 0.3) / level.tufts;
    const height = breed.height[0] + (breed.height[1] - breed.height[0]) * q;
    const width = range(level.width);
    const variant = pickVariant();
    const count = Math.round(range(level.blades));
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2;
      const reach = Math.sqrt(rng());
      const out = [Math.cos(angle), 0, Math.sin(angle)];
      const root = add(add(centre, scale(out, reach * 0.06 * spread / 0.42)), [0, -0.02, 0]);
      const swing = (rng() * 2 - 1) * 0.7;
      const bend = [Math.cos(angle + swing), 0, Math.sin(angle + swing)];
      const lean = Math.min(0.9, breed.lean[0] + (breed.lean[1] - breed.lean[0]) * (reach * 0.6 + rng() * 0.4));
      blade(root, bend, height * (0.65 + rng() * 0.5), width * (0.8 + rng() * 0.4), lean,
        lean > level.arch ? level.archRows : level.rows, bladeTone(variant));
    }
  }
  // short shoots and thatch between the tufts, reaching past them so the edge frays
  for (let i = 0; i < level.under; i++) {
    const r = Math.sqrt(rng()) * spread, a = rng() * Math.PI * 2;
    const angle = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, -0.02, Math.sin(a) * r];
    blade(root, [Math.cos(angle), 0, Math.sin(angle)], range(breed.under), range(level.width) * 0.9,
      0.1 + rng() * 0.6, level.underRows, bladeTone(Math.floor(rng() * 3)));
  }

  const bladeEnd = b.idx.length;

  // weeds after Solstice's weed.rs: leaves lying nearly flat, widest where
  // s^a (1-s)^b peaks, curling down to their tips
  const leafTone = (albedo, m = 1) => [0, 1, 2].map((k) => albedo[k] / mean[k] * m);
  const leaf = (base, axis, length, ratio, [pa, pb], tone, detailed) => {
    const face = norm(sub(Y, scale(axis, axis[1])));
    const side = norm(cross(axis, face), [1, 0, 0]);
    const peak = pa / (pa + pb), max = Math.pow(peak, pa) * Math.pow(1 - peak, pb);
    const half = (s) => length * ratio * 0.5 * Math.pow(s, pa) * Math.pow(1 - s, pb) / max;
    const at = (s) => sub(add(base, scale(axis, s * length)), scale(face, s * s * length * 0.15));
    const n = upish(face, 0.5);
    const first = b.vertex(base, n, scale(tone, 0.8));
    if (detailed) {
      const s = 0.45, c = at(s), h = half(s);
      b.vertex(sub(c, scale(side, h)), upish(norm(add(face, scale(side, 0.3))), 0.5), tone);
      b.vertex(add(c, scale(side, h)), upish(norm(sub(face, scale(side, 0.3))), 0.5), tone);
      b.vertex(at(1), n, scale(tone, 1.08));
      b.idx.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
    } else {
      const c = at(0.45), h = half(0.45);
      b.vertex(add(c, scale(side, h)), n, tone);
      b.vertex(sub(c, scale(side, h)), n, tone);
      b.idx.push(first, first + 1, first + 2);
    }
  };
  const stalk = (base, top, halfWidth, tone) => {
    const along = norm(sub(top, base));
    const side = scale(norm(cross(along, [1, 0, 0]), [0, 0, 1]), halfWidth);
    const n = upish(norm(cross(side, along)), 0.4);
    const first = b.count;
    b.vertex(sub(base, side), n, scale(tone, 0.6)); b.vertex(add(base, side), n, scale(tone, 0.6));
    b.vertex(sub(top, side), n, tone); b.vertex(add(top, side), n, tone);
    b.idx.push(first, first + 1, first + 3, first, first + 3, first + 2);
  };
  const flowerHead = (centre, facing, radius, dome, petals, middle, segments) => {
    const helper = Math.abs(facing[1]) < 0.9 ? Y : [1, 0, 0];
    const u = norm(cross(facing, helper)), v = cross(u, facing);
    const first = b.vertex(add(centre, scale(facing, radius * dome)), facing, middle);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const out = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
      // petals droop a little at their tips
      b.vertex(sub(add(centre, scale(out, radius)), scale(facing, radius * 0.15)), norm(add(facing, scale(out, dome))), petals);
    }
    for (let i = 0; i < segments; i++) b.idx.push(first, first + 1 + ((i + 1) % segments), first + 1 + i);
  };

  const rosettes = breed.rosette ? level.rosette : 0;
  let flowered = false;
  for (let k = 0; k < rosettes; k++) {
    const R = breed.rosette;
    const r = Math.sqrt(rng()) * spread * 0.85, a = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, 0.005, Math.sin(a) * r];
    const count = levelName === 'near' ? Math.round(range(R.leaves)) : 4;
    const turn = rng() * Math.PI * 2;
    const tone = leafTone(R.leaf, 0.62 + rng() * 0.16);
    for (let i = 0; i < count; i++) {
      const angle = turn + ((i + (rng() * 2 - 1) * 0.3) / count) * Math.PI * 2;
      const axis = norm([Math.cos(angle), 0.1 + rng() * 0.35, Math.sin(angle)]);
      leaf(root, axis, range(R.length) * (levelName === 'near' ? 1 : 1.2), R.width, [0.9, 0.55], tone, levelName === 'near');
    }
    // the first rosette of the near patch may carry this planet's flower
    if (level.flower && look.flower && !flowered && FLOWERS[look.flower] && look.flower !== 'clover') {
      flowered = true;
      const F = FLOWERS[look.flower];
      const height = range(F.height);
      const lean = [(rng() * 2 - 1) * height * 0.2, 0, (rng() * 2 - 1) * height * 0.2];
      const top = add(add(root, scale(Y, height)), lean);
      stalk(root, top, 0.0015, leafTone(R.leaf, 1.1));
      const [petals, middle] = flowerColours(F, look);
      flowerHead(top, norm(add(Y, scale(norm(lean), 0.4))), F.size, F.dome, petals, middle, 6);
    }
  }
  if (level.clover && breed.clover) {
    const C = breed.clover;
    const r = Math.sqrt(rng()) * spread * 0.85, a = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, 0, Math.sin(a) * r];
    const tone = leafTone(C.leaf, 0.7 + rng() * 0.12);
    for (let s = 0; s < 2; s++) {
      const angle = rng() * Math.PI * 2;
      const out = [Math.cos(angle), 0, Math.sin(angle)];
      const height = range(C.stalk);
      const top = add(add(root, scale(Y, height)), scale(out, height * (0.1 + rng() * 0.3)));
      stalk(root, top, 0.0012, scale(tone, 1.1));
      const length = range(C.length) * 1.4;
      for (let l = 0; l < 3; l++) {
        const la = angle + (l / 3) * Math.PI * 2;
        leaf(top, norm([Math.cos(la), 0.1, Math.sin(la)]), length, 0.9, [0.5, 0.35], tone, false);
      }
    }
    if (look.flower === 'clover' && level.flower) {
      const F = FLOWERS.clover;
      const height = range(F.height);
      const top = add(root, [0.01, height, -0.008]);
      stalk(root, top, 0.0012, scale(tone, 1.1));
      const [petals, middle] = flowerColours(F, look);
      flowerHead(top, Y, F.size, F.dome, petals, middle, 6);
    }
  }
  const geometry = b.geometry();
  geometry.userData.meadowColor = meanColor(b, bladeEnd);
  return geometry;
}

// Area-weighted mean vertex colour of the blades (the first `end` indices):
// what a patch adds up to once it is a few pixels across.
function meanColor(b, end) {
  const acc = [0, 0, 0];
  let total = 0;
  const P = b.pos, C = b.col, I = b.idx;
  for (let i = 0; i < end; i += 3) {
    const a = I[i] * 3, c = I[i + 1] * 3, d = I[i + 2] * 3;
    const ux = P[c] - P[a], uy = P[c + 1] - P[a + 1], uz = P[c + 2] - P[a + 2];
    const vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    for (let k = 0; k < 3; k++) acc[k] += area * (C[a + k] + C[c + k] + C[d + k]) / 3;
    total += area;
  }
  return acc.map((v) => v / Math.max(total, 1e-9));
}

// Scale a coarser level's blade colours so its mean matches the near level's:
// at the switch distance a patch is a few pixels and only its sum shows.
export function matchMeadowColor(geometry, target) {
  const own = geometry.userData.meadowColor;
  const color = geometry.attributes.color;
  const gain = own.map((v, k) => target[k] / Math.max(v, 1e-6));
  for (let i = 0; i < color.count; i++) {
    color.setXYZ(i, color.getX(i) * gain[0], color.getY(i) * gain[1], color.getZ(i) * gain[2]);
  }
  color.needsUpdate = true;
  geometry.userData.meadowColor = target.slice();
  return geometry;
}

// A flower's vertex colours: its albedo divided by the instance tint the
// scatter multiplies every vertex by. Alien worlds use the palette accent.
function flowerColours(F, look) {
  let petals = F.petals, middle = F.centre;
  if (look.accent) {
    const a = look.accent;
    const peak = Math.max(a.r, a.g, a.b, 1e-3);
    petals = [a.r / peak * 0.55, a.g / peak * 0.55, a.b / peak * 0.55];
    middle = [0.55, 0.4, 0.05];
  }
  const t = look.tint;
  return [petals.map((v, k) => Math.min(12, v / t[k])), middle.map((v, k) => Math.min(12, v / t[k]))];
}

// The tint the scatter gives a grass instance is about the ground colour pulled
// 44% towards grassTint; the ground is unknown here, so use grassTint with a
// floor on its weak channels (overcompensating a near-zero channel would make
// a flower glow wherever the soil is a little warmer).
export function estimateMeadowTint(grassTint) {
  const c = [grassTint.r, grassTint.g, grassTint.b];
  const peak = Math.max(...c);
  return c.map((v) => Math.max(v * 1.1, peak * 0.35, 0.02));
}

// which flower a planet grows (one kind per world keeps a meadow coherent)
export function meadowFlower(planet, breed, rng) {
  const alien = planet.type === 'toxic' || planet.type === 'exotic';
  if (breed === 'dry') return { flower: rng() < 0.5 ? 'daisy' : null, alien };
  const roll = rng();
  return { flower: roll < 0.45 ? 'daisy' : roll < 0.8 ? 'dandelion' : 'clover', alien };
}
