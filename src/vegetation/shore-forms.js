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

// What a ribbon is. SHADE is the shadow of one on the sand; WOOD is no ribbon but the skin of
// a round thing; a LEAFLET goes with the stalk it is on, and is of its age. STOOL is the skin of
// the stool a plant comes out of, SKIRT the old leaves that hang about that, SHEATH the foot of a few leaves that stand close together on it.
export const LIVE = 0, DEAD = 1, HEAD = 2, SHADE = 3, WOOD = 4, LEAFLET = 5, STOOL = 6, SKIRT = 7, SHEATH = 8, THATCH = 9;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Within so many metres every ribbon of a form is there at its own width: for blades, for the leaflets of a fern, and for leaves as broad as a hand. */
export const FULL = 11, FEATHERED = 14, BROAD = 30;
/**
 * The shares of its ribbons that the meshes of a form have, and how far off
 * each begins. The last is for the five sixths of a dune's grass that are
 * further away than the shadows of clouds are wide.
 */
export const SHARES = [1, 0.5, 0.25, 0.15], FROM = [0, 1.25 * FULL / SHARES[1], 1.25 * FULL / SHARES[2], 165];
// (a broad leaf has fewer steps to it before there are fewer leaves)
const SPREADS = {
  arum: { full: BROAD, shares: [1, 1, 0.5, 0.25], from: [0, 20, 2.5 * BROAD, 5 * BROAD], steps: [10, 5, 4, 3] },
  raft: { full: 16, shares: [1, 1, 0.5, 0.25], from: [0, 11, 40, 85], steps: [10, 4, 3, 2] },
  fern: { full: FEATHERED, shares: SHARES, from: [0, 2.5 * FEATHERED, 5 * FEATHERED, 8.4 * FEATHERED], steps: [2, 1, 1, 1] },
};

const mix = (a, b, t) => a + (b - a) * t;
const corput = (i) => { let f = 0.5, v = 0; for (let k = i; k; k >>= 1, f /= 2) v += (k & 1) * f; return v; };

/** One ribbon: where it stands, which way and how far it leans, and how it bends on the way up. */
// `at`: of a leaflet, how far along its stalk; `steps` it is drawn in at each distance, if it has its own.
// `pace`: how far along each of its steps ends, if they are not all as long. `lobed`: how much broader, where the shader cuts it into lobes.
// `flat`: which way it is broad and which way it faces, if it does not lie level across.
function stem(root, heading, { long, wide, lean, bend, up = 0, kind = LIVE, profile, power = 1.6, twist = 0, at, steps, pace = EVEN, lobed, flat }) {
  return { root, heading, long, wide, lean, bend, up, kind, profile, power, twist, at, steps, pace, lobed, flat };
}
const EVEN = (u) => u;
// (a fifth of them for the stalk of a broad leaf, the rest for its blade)
const STALKED = (u) => (u < 0.2 ? 2.75 * u : 0.55 + 0.45 * (u - 0.2) / 0.8);
// (more of the steps where a blade that hangs over bends most, near its tip)
const ARCHED = (u) => 1 - (1 - u) ** 1.12;
// (a blade as broad as the sheath it comes out of)
const sheathed = (t) => (0.72 + 0.75 * Math.exp(-t * 16) + 0.28 * Math.min(1, 3 * t)) * (1 - t ** 2.6);
// (one that has fallen, and is drawn together where it hangs on)
const fallen = (t) => sheathed(t) * Math.min(1, 0.22 + 5 * t);
const blade = (t) => Math.min(1, 0.55 + 2.2 * t) * (1 - t ** 2.6);
const straw = (t) => (t < 0.80 ? 0.32 : Math.sin(Math.PI * Math.min(1, (t - 0.78) / 0.22)) * 1.9);
const leaf = (t) => Math.sin(Math.PI * Math.min(1, 0.10 + 0.90 * t)) ** 0.7;
const strap = (t) => 0.75 + 0.25 * Math.sin(7 * t) - 0.55 * t ** 6;
const spoon = (t) => (t < 0.56 ? 0.055 + 0.075 * Math.exp(-t * 22) : Math.max(0, Math.sin(Math.PI * Math.min(1, (t - 0.56) / 0.44) ** 0.8)) ** 0.85);
// (the shader cuts the nearest of these to their outline: shore-wgsl.js OUTLINE has the same numbers)
const spare = (t) => spoon(t) + (t > 0.551 && t < 0.999 ? 0.06 : 0);
const disc = (t) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
const surface = (profile, steps, pace) => { let sum = 0; for (let k = 0; k < steps; k++) { const a = pace(k / steps), b = pace((k + 1) / steps); sum += (profile(a) + profile(b)) * (b - a) / 2; } return sum; };

// A leaflet lies in its frond: broad along the stalk there (told by two of three numbers, the third being up), and facing as that does
const inFrond = ({ heading, lean, bend }, t, way, tilt) => {
  const a = lean + bend * t ** 1.5, along = [Math.sin(a) * Math.cos(heading), Math.cos(a), Math.sin(a) * Math.sin(heading)], out = [Math.sin(tilt) * Math.cos(way), Math.cos(tilt), Math.sin(tilt) * Math.sin(way)];
  const dot = along.reduce((sum, v, k) => sum + v * out[k], 0), across = along.map((v, k) => v - dot * out[k]), size = Math.hypot(...across) * (across[1] < 0 ? -1 : 1), side = across.map((v) => v / size);
  const face = [side[1] * out[2] - side[2] * out[1], side[2] * out[0] - side[0] * out[2], side[0] * out[1] - side[1] * out[0]], upper = -Math.cos(a) * Math.cos(heading) * face[0] + Math.sin(a) * face[1] - Math.cos(a) * Math.sin(heading) * face[2];
  return { side, face: face.map((v) => (upper < 0 ? -v : v)) };
};

const runner = (random) => Array.from({ length: 11 }, (_, i) => [[(corput(i + 1) - 0.5) * 1.7, (random() - 0.5) * 0.22], random() * 6.283, 0.65 + 0.5 * random()]);
const MAKE = {
  // Marram: narrow blades rolled up against the wind, from a foot as wide as a
  // hand, the outer ones lying over, with last year's still among them
  marram: (random) => tuft(random, 26, 0),
  marram_seed: (random) => tuft(random, 26, 7),
  // Sedge: a hundred narrow blades out of one stool, the inner ones up and the outer ones
  // arching over until their tips hang, some of last year's brown among them
  sedge: (random) => Array.from({ length: 104 }, (_, i) => {
    const a = i * GOLDEN + 0.6 * random(), r = Math.sqrt(corput(i + 1)), old = random() < 0.13 * (0.4 + r), foot = STOOLS.sedge.wide * 0.86 * r;
    const long = (1.18 - 0.22 * r) * (0.78 + 0.34 * random()), wide = 0.0090 + 0.0035 * random(), bend = (old ? 1.15 : 0.60) + 1.05 * r * random();
    return stem([Math.cos(a) * foot, Math.sin(a) * foot], a + 0.9 * (random() - 0.5), { long: long - 0.07, wide, lean: 0.05 + 0.40 * r, bend, power: 1.5, up: STOOLS.sedge.high * (0.80 - 0.45 * r * r), profile: sheathed, kind: old ? DEAD : LIVE, pace: ARCHED, steps: [bend > 1.25 ? 9 : bend > 0.95 ? 6 : r < 0.62 ? 4 : 5, 3, 2, 1] });
  }),
  // Broad leaves, each held out flat at the end of a stalk of its own
  arum: (random) => Array.from({ length: 30 }, (_, i) => {
    const a = i * GOLDEN + 0.5 * random(), r = Math.sqrt(corput(i + 1)), size = 0.50 + 0.62 * Math.sqrt(random()), foot = STOOLS.arum.wide * 0.82 * r;
    return stem([Math.cos(a) * foot, Math.sin(a) * foot], a + 1.1 * (random() - 0.5) * (1.1 - 0.4 * r), { long: 0.92 * (0.35 + 0.65 * size), wide: 0.205 * size * (0.85 + 0.3 * random()), up: STOOLS.arum.high * (0.7 - 0.5 * r * r), lean: 0.06 + 0.58 * r, bend: 0.95 + 0.95 * random(), power: 3.6, profile: spoon, twist: 1.1 * (random() - 0.5), pace: STALKED });
  }),
  // What floats: rosettes of round leaves on short stalks, those in the middle of each held up and the
  // outer ones flat on the water, so close side by side that they are one mat
  raft: (random) => {
    const own = Array.from({ length: 16 }, (_, k) => { const a = k * GOLDEN + 0.7 * random(), r = 0.60 * Math.sqrt((k + 0.4) / 16); return { at: [Math.cos(a) * r, Math.sin(a) * r], turn: 6.283 * random(), size: 0.72 + 0.50 * random() }; });
    return Array.from({ length: 16 * 9 }, (_, i) => {
      const { at, turn, size } = own[i % 16], leaf = Math.floor(i / 16), out = ((leaf * 4 + 2) % 9 + 0.6 * random()) / 9, a = turn + leaf * GOLDEN + 0.4 * random();
      return stem([at[0] + 0.012 * Math.cos(a), at[1] + 0.012 * Math.sin(a)], a, { long: size * (0.205 + 0.075 * random() - 0.035 * out), wide: size * (0.098 + 0.030 * random()), up: 0.012, lean: 0.10 + 1.02 * out, bend: 0.42 + 0.35 * random(), power: 3.2, profile: spoon, twist: 0.9 * (random() - 0.5), pace: STALKED });
    });
  },
  // Fronds that arch out of one crown, leaflets in pairs along each, smaller toward both its ends and closer toward its tip
  fern: (random) => {
    const fronds = Array.from({ length: 9 }, (_, k) => ({ heading: k * GOLDEN + 0.6 * random(), long: 0.82 + 0.36 * random(), lean: 0.20 + 0.60 * corput(k + 1), bend: 0.95 + 0.45 * random() }));
    const on = ({ heading, long, lean, bend }, t) => {
      let r = 0.03, y = 0;
      for (let i = 0; i / 16 < t; i++) { const s = Math.min(t, (i + 1) / 16) - i / 16, a = lean + bend * (i / 16 + s / 2) ** 1.5; r += Math.sin(a) * long * s; y += Math.cos(a) * long * s; }
      return [Math.cos(heading) * r, Math.sin(heading) * r, y];
    };
    const stalks = fronds.map(({ heading, long, lean, bend }) => stem([Math.cos(heading) * 0.03, Math.sin(heading) * 0.03], heading, { long, wide: 0.011, lean, bend, power: 1.5, profile: (t) => 1 - 0.7 * t, kind: LEAFLET, steps: [8, 4, 2, 2] }));
    return stalks.concat(Array.from({ length: 9 * 2 * 15 }, (_, i) => {
      const frond = fronds[i % 9], t = 0.17 + 0.83 * (1 - (1 - corput(Math.floor(i / 18) + 1)) ** 1.3), size = Math.sin(Math.PI * (0.08 + 0.92 * t) ** 0.72), side = Math.floor(i / 9) % 2 ? 1 : -1, [x, z, y] = on(frond, t);
      const heading = frond.heading + side * (1.44 - 0.5 * t) + 0.12 * (random() - 0.5), lean = 1.32 + 0.22 * random();
      return stem([x, z], heading, { long: frond.long * 0.27 * size, wide: 0.043 * size ** 0.7, lean, bend: 0.18, flat: inFrond(frond, t, heading, lean + 0.06), power: 1.2, up: y, profile: leaf, kind: LEAFLET, at: t, lobed: 1.5 });
    }));
  },
  // One runner's row of young shoots, two or three blades to each
  shoot: (random) => {
    const shoots = runner(random);
    return Array.from({ length: 30 }, (_, i) => { const [root, heading, tall] = shoots[i % 11], leaf = Math.floor(i / 11);
      return stem(root, heading + leaf * 2.3, { long: (0.62 - 0.13 * leaf) * tall, wide: 0.0055, lean: 0.02 + 0.05 * random(), bend: 0.42 + 0.55 * leaf + 0.4 * random(), power: 1.7, profile: sheathed, kind: leaf === 2 && random() < 0.4 ? DEAD : LIVE }); });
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

// What a plant comes out of: `wide` across from its middle and `high` over the
// root, both of a plant one metre tall. `skirts` old leaves hang down its sides and lie on what is
// under them, and `sheaths` stand close together on it, `tall` as they are, so that one does not see in between the leaves.
const STOOLS = {
  sedge: { wide: 0.112, high: 0.105, skirts: 14, mop: 20, sheaths: 33, fringe: 22, long: [0.20, 0.54], tall: [0.12, 0.36], ribbon: 0.0135, seed: 0x57001 },
  arum: { wide: 0.080, high: 0.062, skirts: 3, mop: 8, sheaths: 12, fringe: 11, long: [0.16, 0.40], tall: [0.08, 0.20], ribbon: 0.036, seed: 0x57002 },
  fern: { wide: 0.060, high: 0.070, skirts: 8, mop: 11, sheaths: 18, fringe: 10, long: [0.18, 0.50], tall: [0.06, 0.16], ribbon: 0.020, seed: 0x57003 },
  marram: { wide: 0.112, high: 0.092, skirts: 15, mop: 20, sheaths: 24, fringe: 14, long: [0.16, 0.50], tall: [0.10, 0.27], ribbon: 0.0080, seed: 0x57004 },
};
STOOLS.marram_seed = STOOLS.marram;
// What a young shoot has at its foot: the sheaths its leaves come out of, one in another, and last year's leaf fallen on the sand.
function budded(shoots) {
  const random = mulberry32(0x57005);
  return shoots.flatMap(([[x, z], heading, tall]) => [0, 1, 2].map((k) => { const a = heading + k * 2.2 + 0.6 * random(); return stem([x + 0.0035 * Math.cos(a), z + 0.0035 * Math.sin(a)], a, { long: (0.16 + 0.12 * random()) * (1.15 - 0.22 * k) * tall + 0.03, wide: 0.0105 - 0.001 * k, up: 0, lean: 0.02 + 0.07 * k + 0.05 * random(), bend: 0, profile: (t) => 1 - t, kind: SHEATH, steps: [1] }); })
    .concat({ ...stem([x, z], heading + 1.3 + 3 * random(), { long: 0.14 + 0.20 * random() ** 1.5, wide: 0.0062, up: 0.055 + 0.035 * random(), lean: 0.95 + 0.5 * random(), bend: 0.9 + 0.6 * random(), power: 0.7, twist: 2 * (random() - 0.5), profile: fallen, kind: SKIRT, steps: [3] }), sweep: 1.8 * (random() - 0.5) }));
}
// around it and up it, at each distance
const TURNED = [[11, 3], [8, 2], [6, 1], null];

// how far out and how high a stool is to each side, over what it is all in all
function lumps(seed) {
  const random = mulberry32(seed + 7), p1 = 6.283 * random(), p2 = 6.283 * random(), p3 = 6.283 * random();
  return [(a) => 1 + 0.13 * Math.sin(2 * a + p1) + 0.11 * Math.sin(3 * a + p2) + 0.08 * Math.sin(5 * a + p3), (a) => 0.92 + 0.20 * Math.sin(2 * a + p3) + 0.12 * Math.sin(5 * a + p1)];
}
function skirts({ wide, high, skirts: many, mop, sheaths, fringe, long, tall, ribbon, seed }) {
  const random = mulberry32(seed), [out, up] = lumps(seed), all = [];
  for (let i = 0; i < many; i++) {
    const a = i * GOLDEN + 0.5 * random(), foot = wide * (0.70 + 0.34 * random());
    all.push({ ...stem([Math.cos(a) * foot, Math.sin(a) * foot], a + 1.5 * (random() - 0.5), { long: mix(...long, random() ** 1.6), wide: ribbon * (0.6 + 0.8 * random()), up: high * (0.55 + 0.5 * random()), lean: 0.95 + 0.70 * random(), bend: 0.75 + 0.9 * random(), power: 0.55 + 0.4 * random(), twist: 2.4 * (random() - 0.5), profile: sheathed, kind: SKIRT, steps: [4] }), sweep: 2.6 * (random() - 0.5) });
  }
  for (let i = 0; i < sheaths; i++) {
    const a = i * GOLDEN + 2 + 0.7 * random(), r = Math.sqrt((i + 0.5) / sheaths), foot = wide * (0.10 + 0.86 * r);
    all.push(stem([Math.cos(a) * foot, Math.sin(a) * foot], a + 1.2 * (random() - 0.5), { long: mix(...tall, random()), wide: 0.026 * (0.75 + 0.6 * random()), up: high * (0.85 - 0.60 * r * r) - 0.02, lean: 0.04 + 0.46 * r + 0.2 * (random() - 0.5), bend: 0, profile: (t) => 1 - t, kind: SHEATH, steps: [1] }));
  }
  // Those of the years before hang down it like a mop, all round, from among the sheaths into the water or the mud:
  // a hand's breadth of them to a ribbon, that the shader cuts apart.
  for (let i = 0; i < mop; i++) {
    const a = (i + 0.9 * random()) / mop * 2 * Math.PI, foot = wide * out(a) * (0.50 + 0.32 * random()), top = high * up(a) * (0.80 + 0.30 * random()), lean = 1.35 + 0.55 * random(), bend = 2.95 - lean, drop = [1, 3, 5].reduce((sum, k) => sum - Math.cos(lean + bend * (k / 6) ** 0.75) / 3, 0);
    all.push(stem([Math.cos(a) * foot, Math.sin(a) * foot], a + 0.9 * (random() - 0.5), { long: (top + 0.045) / drop, wide: Math.min(0.105, 4.4 * ribbon + 0.012) * (1.05 + 0.55 * random()), up: top, lean, bend, power: 0.75, twist: 1.2 * (random() - 0.5), profile: (t) => 0.8 + 0.2 * t, kind: THATCH, steps: [3] }));
  }
  // What the heap is seen to be made of: leaves close side by side all round it, that come up out of the mud,
  // each a little nearer in than the next or further out, and are lost under those over them. The heap goes under behind them.
  for (let i = 0; i < fringe; i++) {
    const a = (i + 0.9 * random()) / fringe * 2 * Math.PI, foot = wide * out(a) * (1.27 + 0.42 * random() ** 1.5), rise = high * up(a) * (0.95 + 0.40 * random()) + 0.075, run = foot - wide * out(a) * (0.52 + 0.24 * random());
    all.push({ ...stem([Math.cos(a) * foot, Math.sin(a) * foot], a + Math.PI + 1.1 * (random() - 0.5), { long: Math.hypot(rise, run), wide: Math.min(0.044, 2.1 * ribbon + 0.006) * (0.7 + 0.7 * random()), up: -0.075, lean: Math.atan2(run, rise), bend: 0, twist: 0.7 * (random() - 0.5), profile: (t) => Math.min(1, 0.12 + 2.6 * t) * (1 - t) * 1.45, kind: SKIRT, steps: [3] }) });
  }
  return all;
}

// The skin of a stool: a low heap, that runs out under the ground and the water round it.
// uv: how far round it from 0 to 1, and how high of its height; foot: which way that side of it looks.
function stool({ wide, high, seed }, level, put, index) {
  if (!TURNED[level]) return;
  const [sides, rings] = TURNED[level], [lump, rises] = lumps(seed), tall = (a) => high * rises(a);
  // how far out and how high each ring is, from the rim of its top down
  const RINGS = level ? [[0.66, 0.92], [1.10, 0.55], [1.62, 0.02], [1.80, -0.12 / high]] : [[0.62, 0.90], [0.96, 0.50], [1.20, 0.02], [1.34, -0.12 / high]], edge = [1.66, -0.004 / high], used = rings === 3 ? RINGS : rings === 2 ? [RINGS[1], edge] : [edge];
  // (the middle of its top once for each side, or what is drawn round it would run askew there)
  const last = [], top = Array.from({ length: sides }, (_, s) => put(0, high * (level ? 1 : 0.82), 0, [0, 1, 0], (s + 0.5) / sides, 1.2, STOOL, 0, 1, [0, 0]));
  for (const [out, up] of used) {
    const row = [];
    for (let s = 0; s <= sides; s++) { const a = (s % sides) / sides * 2 * Math.PI, r = wide * out * lump(a), y = up > 0.1 ? up * tall(a) : up * high, c = Math.cos(a), d = Math.sin(a), rise = out < 0.9 ? 0.8 : 0.62; row.push(put(c * r, y, d * r, [c * (1 - rise), rise, d * (1 - rise)], s / sides, up, STOOL, -d, c, [0, 0])); }
    for (let s = 0; s < sides; s++) if (last.length) index.push(last[s], last[s + 1], row[s + 1], last[s], row[s + 1], row[s]); else index.push(top[s], row[s + 1], row[s]);
    last.splice(0, Infinity, ...row);
  }
}

// `shoots` side by side, each with four blades out of one sheath: the first
// stands up, the next ones lean out over it, and the last is one of last year's.
// All the first blades come before all the second in rank.
function tuft(random, shoots, heads) {
  const feet = Array.from({ length: shoots }, (_, i) => {
    const a = i * GOLDEN + 0.5 * (random() - 0.5), r = Math.sqrt((i + 0.5) / shoots);
    return { root: [Math.cos(a) * 0.118 * r, Math.sin(a) * 0.118 * r], up: STOOLS.marram.high * (0.72 - 0.55 * r * r), heading: a + 0.8 * (random() - 0.5), lean: 0.05 + 0.36 * r + 0.08 * random(), tall: 0.78 + 0.34 * corput(i + 3), order: corput(i + 1) };
  }).sort((a, b) => a.order - b.order);
  const ribbons = Array.from({ length: shoots * 4 }, (_, i) => {
    const { root, up, heading, lean, tall } = feet[i % shoots], leaf = Math.floor(i / shoots);
    if (leaf === 3) return stem(root, heading + 1.6 * (random() - 0.5), { long: (0.42 + 0.34 * random()) * tall, wide: 0.0058, lean: lean + 0.35 + 0.35 * random(), bend: 1.0 + 0.9 * random(), up, profile: sheathed, kind: DEAD });
    return stem(root, heading + [0, 1.0, -1.2][leaf] * (0.6 + 0.6 * random()), { long: ([1.06, 0.98, 0.80][leaf] + 0.10 * random()) * tall, wide: [0.0060, 0.0064, 0.0062][leaf], lean: lean + 0.03 * leaf, bend: [0.30, 0.95, 1.55][leaf] * (0.7 + 0.6 * random()), up, power: 1.9, profile: sheathed, pace: ARCHED, steps: [[5, 6, 7][leaf], 3, 2, 1], kind: leaf === 2 && random() < 0.18 ? DEAD : LIVE });
  });
  for (let k = 0; k < heads; k++) {
    const { root, heading } = feet[(k * 5 + 1) % shoots];
    ribbons.splice(3 + k * 12, 0, stem(root.map((v) => v * 0.6), heading, { long: 1.14 + 0.22 * random(), wide: 0.0075, lean: 0.05 + 0.14 * random(), bend: 0.12 + 0.2 * random(), profile: straw, kind: HEAD }));
  }
  return ribbons;
}

// The steps there are to the leaves of a form, shared out again: more to those that bend more, and along each
// where it bends, so that none is seen to be made of straight pieces.
function eased(ribbons, fewest) {
  const N = 48, given = new Map(), leaves = ribbons.filter((r) => r.profile === sheathed || r.profile === fallen).map((r) => {
    const upTo = [0], rate = (t) => Math.hypot(r.bend * r.power * t ** (r.power - 1), (r.sweep ?? 0) * Math.sin(r.lean + r.bend * t ** r.power));
    let turn = 0;
    for (let k = 0; k < N; k++) turn += rate((k + 0.5) / N) / N;
    for (let k = 0; k < N; k++) upTo.push(upTo[k] + Math.sqrt(rate((k + 0.5) / N) + 0.35 * turn + 0.05));
    const pace = (u) => { const want = u * upTo[N]; let k = 0; while (k < N - 1 && upTo[k + 1] < want) k++; return u >= 1 ? 1 : (k + (want - upTo[k]) / (upTo[k + 1] - upTo[k])) / N; };
    return { r, pace, steps: 3, weight: turn * Math.sqrt(r.long) };
  });
  for (let left = leaves.reduce((sum, { r }) => sum + (r.steps?.[0] ?? fewest) - 3, 0); left > 0; left--) leaves.reduce((a, b) => (b.weight / b.steps > a.weight / a.steps ? b : a)).steps++;
  for (const { r, pace, steps } of leaves) given.set(r, { ...r, pace, steps: [steps] });
  return ribbons.map((r) => given.get(r) ?? r);
}

// `shade`: with the shadow of each ribbon on the sand, for what is too far off and too fine for the shadow map
function mesh(ribbons, total, fewest, shade, level, base) {
  const place = [], normal = [], uv = [], own = [], foot = [], index = [], box = new THREE.Box3(), p = new THREE.Vector3();
  // (a leaflet's `t` is how far along its stalk it is, and before the point in sixty-fourths how far along itself, from 1: what is below that is the stalk)
  const put = (x, y, z, n, t, half, rank, sx, sz, [rx, rz]) => {
    place.push(x, y, z); normal.push(...n); uv.push(t, half); own.push(rank, sx, sz); foot.push(rx, rz);
    return place.length / 3 - 1;
  };
  const draw = (r, i, kind) => {
    // (in fewer steps it is as broad, taken all in all)
    const segments = r.steps?.[level] ?? fewest, rank = kind + Math.min(0.999, i / total), cut = level === 0 && r.profile === spoon, profile = cut ? spare : r.profile;
    const wide = cut ? r.wide : r.wide * (level < 2 ? r.lobed ?? 1 : 1) * surface(r.profile, 60, EVEN) / surface(r.profile, segments, r.pace);
    let [x, z] = r.root, y = r.up, last = null;
    for (let k = 0, past = 0; k <= segments; k++) {
      const t = r.pace(k / segments), angle = r.lean + r.bend * t ** r.power, turn = r.twist * (t - 0.3), way = r.heading + (r.sweep ?? 0) * t, c = Math.cos(way), s = Math.sin(way);
      if (k) {   // half way between the two, for the step that led here
        const before = r.lean + r.bend * ((past + t) / 2) ** r.power, step = r.long * (t - past);
        x += Math.sin(before) * c * step; z += Math.sin(before) * s * step; y += Math.cos(before) * step;
      }
      past = t;
      const low = kind === SKIRT || kind === THATCH ? Math.max(y, -0.08) : Math.max(y, 0.004), tip = k === segments && 0.5 * wide * profile(t) < 1e-4, fine = tip && level < 2 && (kind === LIVE || kind === DEAD), half = fine ? 2e-5 : 0.5 * wide * profile(t), n = r.flat?.face ?? [-Math.cos(angle) * c, Math.sin(angle), -Math.cos(angle) * s];
      const sx = r.flat?.side[0] ?? -s * Math.cos(turn) + c * Math.sin(turn), sz = r.flat?.side[2] ?? c * Math.cos(turn) + s * Math.sin(turn);
      box.expandByPoint(p.set(x, low, z));
      // (a tip near by has two corners, that the shader keeps most of a pixel apart: it would be a row of dots)
      const end = tip && !fine, along = r.at === undefined ? (kind === LEAFLET ? 0.999 * t : t) : Math.max(1, Math.round(64 * t)) + 0.999 * r.at, a = put(x, low, z, n, along, -half, rank, sx, sz, r.root), b = end ? a : put(x, low, z, n, along, half, rank, sx, sz, r.root);
      if (last) { index.push(last[0], last[1], b); if (!end) index.push(last[0], b, a); }
      last = [a, b];
    }
  };
  const old = base && level === 0 ? (base.high ? skirts(base) : base) : [], all = level ? ribbons : eased([...ribbons, ...old], fewest), many = ribbons.length;
  if (shade) ribbons.forEach((r, i) => draw(r, i, SHADE));
  all.slice(0, many).forEach((r, i) => draw(r, i, r.kind));
  if (base?.high) stool(base, level, put, index);
  all.slice(many).forEach((r, i) => draw(r, i * total / old.length, r.kind));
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
  // A tree that has come down in a swamp and lies on what is left of its boughs: its
  // butt out of the water, both its ends torn
  fallen: (random) => {
    const bow = 0.15 + 0.35 * random(), sway = random() * 6.283, limbs = [], high = 0.30 + 0.35 * random();
    const heart = (t) => [7.6 * (t - 0.5), 0.05 + high * (1 - t) ** 1.6 + 0.05 * Math.sin(5 * t + sway), bow * Math.sin(Math.PI * t) + 0.08 * Math.sin(7 * t + sway)];
    const girth = (t) => mix(0.33, 0.17, t ** 0.8) * (1 + 0.05 * Math.sin(17 * t + sway) + 0.10 * Math.exp(-(((t - 0.61) / 0.03) ** 2)));
    limbs.push({ at: heart, thick: girth, long: 7.6, lobes: 0.07, torn: 0.50 });
    for (let k = 0; k < 6; k++) {   // stubs, and a bough or two that it lies on
      const t0 = 0.28 + 0.12 * k + 0.05 * random(), a = k * 2.4 + 0.8 * random(), from = heart(t0), long = k % 3 === 1 ? 0.9 + 0.8 * random() : 0.16 + 0.34 * random(), r = 0.055 + 0.030 * random(), crook = (random() - 0.5) * 0.9;
      // (out of the bark and not out of the heart, from the swelling that a bough has at its foot)
      const skin = girth(t0), span = long + 0.45 * skin, out = (t) => 0.50 * skin + span * t, way = (t) => a + crook * t;
      limbs.push({ at: (t) => [from[0] + 0.55 * long * t, from[1] + Math.cos(way(t)) * out(t), from[2] + Math.sin(way(t)) * out(t)], thick: (t) => r * (1.30 - 0.65 * t ** 0.6) * (1 + 0.95 * Math.exp(-Math.max(0, span * t - 0.33 * skin) / 0.07)), long: span, lobes: 0.07, torn: 0.13, small: true });
    }
    return limbs;
  },
  // What still stands of one: a bole that spreads into its roots, one skin from the torn
  // top down to where they go under. `flare`: the roots, each with the way it points, how
  // far it is out where it meets the water and how high up the bole its ridge begins.
  stump: (random) => {
    const tall = 0.85 + 0.75 * random(), lean = 0.10 + 0.16 * random(), many = 7, sway = random() * 6.283;
    const flare = Array.from({ length: many }, (_, k) => ({ out: 0.20 + 0.62 * random() ** 1.6, high: 0.17 + 0.26 * random(), sharp: 0.24 + 0.10 * random(), crook: (random() - 0.5) * 0.9 }));
    const level = (t) => (tall + 0.7) * t - 0.7;
    return [{ at: (t) => [lean * tall * t + 0.03 * Math.sin(5 * t + sway), level(t), 0.04 * Math.sin(4 * t + 2 * sway)], thick: (t) => 0.195 + 0.13 * Math.exp(-Math.max(0, level(t) + 0.1) / 0.42) + 0.014 * Math.sin(9 * t + sway),
      long: tall + 0.7, lobes: 0.10, torn: 0.30, flare, level, sway }];
  },
  // Blunt knees that the roots of standing trees send up through the water
  knees: (random) => Array.from({ length: 9 }, (_, k) => {
    const a = k * GOLDEN + 0.7 * random(), r = 0.16 + 0.95 * Math.sqrt((k + 0.3) / 9), x = Math.cos(a) * r, z = Math.sin(a) * r, tall = 0.10 + 0.36 * random() ** 1.6, lean = 0.5 * (random() - 0.5), wide = 0.042 + 0.040 * random();
    return { at: (t) => [x + (lean + 0.02) * t * tall, (tall + 0.42) * t - 0.42, z + 0.3 * lean * t * tall], thick: (t) => wide * (0.42 + 2.3 * Math.exp(-3.4 * t)) * Math.sqrt(1 - 0.93 * t ** 9), long: tall + 0.42, lobes: 0.16, small: true };
  }),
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
// A bole that spreads into roots is drawn a root at a time, from the crease on one side
// of it over its ridge to the other: `v` from -1 to 1, finer about the ridge. Its grain
// is told as metres from the ridge, so that the bark runs down each root as it grew.
const _low = new THREE.Vector3(), _across = new THREE.Vector3(), _skin = new THREE.Vector3();
function flared(limb, k, v, t, frame, out) {
  const { flare, level, thick, lobes, sway } = limb, root = flare[k], half = Math.PI / flare.length, y = level(t), u = Math.sign(v) * Math.abs(v) ** 1.35;
  const down = Math.max(0, -y - 0.05), swell = Math.exp(-(Math.max(y, -0.05) + 0.05) / root.high) * (1 + 1.1 * down);
  // (creases stay where they are, so that one root meets the next)
  const on = (2 * k + 1 + u) * half + (1 - u * u) * root.crook * 0.5 * half * Math.min(1.5, swell), core = thick(t) * (1 + lobes * (0.6 * Math.sin(3 * on + 2.2 * t + sway) + 0.4 * Math.sin(5 * on - 3 * t)));
  const ridge = Math.exp(-0.5 * (u / root.sharp) ** 2) - Math.exp(-0.5 / root.sharp ** 2), r = core + root.out * swell * ridge * (1 + 0.07 * Math.sin(11 * y + 5 * k));
  frame(t, out).addScaledVector(frame.a, Math.cos(on) * r).addScaledVector(frame.b, Math.sin(on) * r);
  return out;
}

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
    const each = limb.flare ? Math.max(3, Math.round(sides * 0.42)) : 0, around = each ? limb.flare.length * (each + 1) - 1 : Math.max(3, limb.small ? sides >> 1 : sides), many = Math.max(2, limb.small ? rings >> 2 : rings), first = place.length / 3;
    // (which of the places round it a corner is: a crease has two at one place)
    const place_ = (s) => each ? (Math.floor(s / (each + 1)) * each + s % (each + 1)) % (limb.flare.length * each) : s % around;
    const frame = Object.assign((t, out) => { run(limb, t); frame.a.set(1, 0, 0).addScaledVector(axis, -axis.x).normalize(); frame.b.crossVectors(axis, frame.a); return out.fromArray(limb.at(t)); }, { a: new THREE.Vector3(), b: new THREE.Vector3() });
    for (let k = 0; k <= many; k++) {
      const t = k / many, r = limb.thick(t), rips = limb.torn && (k === 0 || k === many) ? limb.torn * (k ? 1 : -1) : 0; run(limb, t); p.fromArray(limb.at(t));
      a.set(0, 1, 0).addScaledVector(axis, -axis.y).normalize(); b.crossVectors(axis, a);
      if (a.lengthSq() < 0.5) { a.set(1, 0, 0); b.crossVectors(axis, a); }
      if (each) for (let s = 0, far = 0; s <= around; s++) {
        const root = Math.floor(s / (each + 1)), v = 2 * (s % (each + 1)) / each - 1, e = 0.004;
        flared(limb, root, Math.min(1, v + e), t, frame, _across).sub(flared(limb, root, Math.max(-1, v - e), t, frame, _low));
        flared(limb, root, v, Math.min(1, t + e), frame, n).sub(flared(limb, root, v, Math.max(0, t - e), frame, _low)); n.crossVectors(_across, n).normalize();
        flared(limb, root, v, t, frame, _skin);
        // (metres from the ridge, out along the ring of corners)
        if (v === -1) { far = 0; for (let j = 0; j < each >> 1; j++) far -= flared(limb, root, 2 * (j + 1) / each - 1, t, frame, _low).distanceTo(flared(limb, root, 2 * j / each - 1, t, frame, _across)); } else far += _skin.distanceTo(flared(limb, root, v - 2 / each, t, frame, _across));
        const id = place_(s), turn = id / (limb.flare.length * each) * 2 * Math.PI, rip = rips && rips * ((0.10 + 0.90 * corput(id * 5 + (k ? 7 : 1)) ** 2.4) + 1.5 * Math.max(0, Math.cos(turn - limb.sway)) ** 3); run(limb, t); if (rip) _skin.addScaledVector(axis, rip); box.expandByPoint(_skin);
        put(_skin, n, WOOD, limb.long * t + rip, 1.7 * root + far, axis);
        if (k && s % (each + 1)) { const o = first + k * (around + 1) + s, u = o - around - 1; index.push(u - 1, u, o, u - 1, o, o - 1); }
      } else for (let s = 0; s <= around; s++) {
        // (from below on, where nobody sees its bark begin and end)
        const turn = s / around * 2 * Math.PI, on = turn + Math.PI, bump = r * (1 + limb.lobes * (Math.sin(3 * on + 5 * t + which) + 0.6 * Math.sin(5 * on - 9 * t)));
        n.copy(a).multiplyScalar(Math.cos(on)).addScaledVector(b, Math.sin(on)); q.copy(p).addScaledVector(n, bump);
        // (torn across, it ends in splinters, some of them long)
        const rip = rips && rips * (0.12 + 0.88 * corput((s % around) * 5 + which * 3 + (k ? 7 : 1)) ** 2.2 * (0.55 + 0.45 * Math.sin(turn + which))); if (rip) q.addScaledVector(axis, rip); box.expandByPoint(q);
        put(q, n, WOOD, which * 3.7 + limb.long * t + rip, turn * r, axis);
        if (k && s) { const o = first + k * (around + 1) + s, u = o - around - 1; index.push(u - 1, u, o, u - 1, o, o - 1); }
      }
    }
    for (const [k, way] of [[0, -1], [many, 1]]) {   // its two ends, where it is broken across
      const t = k / many; run(limb, t); n.copy(axis).multiplyScalar(way); p.fromArray(limb.at(t)).addScaledVector(n, limb.torn ? -0.35 * limb.torn : 0.2 * limb.thick(t));
      // (a stub is not hollow)
      // Its grain runs out from the middle, so that it is told how far round it is, and further in what is
      // torn is torn at another height: one flat lid under a ring of teeth is a crown.
      const sound = limb.small ? 0.2 : 0, r = limb.thick(t), rim = [], inner = [], middle = p.clone(), out = new THREE.Vector3(), round = (s) => -1 - s / around;
      for (let s = 0; s <= around; s++) { const o = (first + k * (around + 1) + s) * 3; rim.push(put(q.set(place[o], place[o + 1], place[o + 2]), n, WOOD, round(s), sound + r, axis)); }
      if (limb.torn) for (let s = 0; s <= around; s++) {
        const o = rim[s] * 3, far = out.set(place[o], place[o + 1], place[o + 2]).sub(middle).dot(n), high = limb.torn * (0.05 + 0.75 * corput(place_(s) * 7 + which * 5 + (k ? 11 : 2)) ** 1.6);
        out.addScaledVector(n, -far).multiplyScalar(0.42 + 0.26 * corput(place_(s) * 3 + 5 + which)); a.copy(out).normalize();
        inner.push(put(q.copy(middle).add(out).addScaledVector(n, high), b.copy(n).multiplyScalar(0.5).addScaledVector(a, 0.85).normalize(), WOOD, round(s), sound + 0.55 * r, axis));
      }
      for (let s = 0; s < around; s++) {
        const [u, v] = way > 0 ? [s, s + 1] : [s + 1, s], [e, f] = inner.length ? [inner[u], inner[v]] : [rim[u], rim[v]];
        if (inner.length) index.push(e, rim[u], rim[v], e, rim[v], f);
        index.push(put(middle, n, WOOD, round(s + 0.5), sound, axis), e, f);
      }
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
      const limbs = DRIFT[id](mulberry32(0xd41f7 + i * 977)), geometries = (id === 'knees' ? [[14, 40, false], [8, 16, true], [6, 8, true]] : id === 'fallen' || id === 'stump' ? [[26, 44, false], [12, 18, true], [5, 7, true]] : [[24, 26, false], [10, 14, true], [5, 7, true]]).map((detail) => driftwood(limbs, ...detail));
      geometries[2].boundingSphere.radius += 2;
      return { id, geometries, count: 1, footprint: 0.5, crowd: false, lift: 0, wood: true, from: [0, 45, 140], shares: SHARES, full: FULL };
    }
    const ribbons = MAKE[id](mulberry32(0x5eed0 + i * 977)), weed = id.startsWith('weed'), fine = weed ? 4 : id === 'creeper' ? 3 : 6, own = SPREADS[id], shares = own?.shares ?? SHARES;
    const geometries = shares.slice(0, weed ? 3 : 4).map((share, level) => mesh(ribbons.slice(0, Math.ceil(ribbons.length * share)), ribbons.length, own?.steps[level] ?? [fine, Math.ceil(fine / 2), 2, id === 'creeper' ? 2 : 1][level], level > 0 && !weed && id !== 'creeper' && id !== 'raft', level, id === 'shoot' ? budded(runner(mulberry32(0x5eed0 + i * 977))) : STOOLS[id]));
    // (spread out far off, where one stands for all that stood round it, and with a shadow as long as four times its height)
    for (const { boundingSphere } of geometries.slice(1)) boundingSphere.radius += id.startsWith('marram') || id === 'sedge' ? 3.4 : 0.6;
    return { id, geometries, count: ribbons.length, footprint: 0.5, crowd: !weed && !own, lift: weed || id === 'creeper' ? 0 : 1, wood: false, broad: id === 'arum' || id === 'raft', cut: id === 'fern' || id === 'arum' || id === 'raft', thatch: id in STOOLS, stout: id === 'shoot', from: own?.from ?? FROM, shares, full: own?.full ?? FULL };
  });
}
