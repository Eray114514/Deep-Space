import { makeRng } from './rng.js';

// How thick the ring is and what it is made of, from its inner edge to its outer
// one. The broad sheets stand where the shadows on the planet expect them (the
// shadow has its own short formula: giant-light.js, ring-shadow-wgsl.js); the
// lanes within them are drawn once per ring into a table that every shader, the
// rocks and the CPU read alike.
export const PROFILE_SIZE = 4096;

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const smooth = (a, b, x) => { const t = clamp((x - a) / Math.max(b - a, 1e-6), 0, 1); return t * t * (3 - 2 * t); };
const within = (d, half, hem) => 1 - smooth(half - hem, half + hem, Math.abs(d));
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const bell = (u, at, width) => Math.exp(-(((u - at) / width) ** 2));

// Lanes with crisp edges: neighbouring strips of uneven width, each of one value.
function lanes(rand, count, edge) {
  const at = [0], value = [];
  while (at[at.length - 1] < 1) { const w = rand(); at.push(at[at.length - 1] + (.25 + 1.9 * w * w) / count); value.push(rand() * 2 - 1); }
  value.push(rand() * 2 - 1);
  let k = 0;
  return (u) => {
    if (u < at[k]) k = 0;
    while (k < at.length - 2 && u >= at[k + 1]) k++;
    const w = at[k + 1] - at[k], e = Math.min(edge * w, .5 * w);
    return mix(value[k], value[k + 1], smooth(at[k + 1] - e, at[k + 1], u));
  };
}

// Waves that a moon raises: they start at its resonance and tighten as they travel.
function waves(rand, from, to, count) {
  const trains = Array.from({ length: count }, (_, i) => ({
    at: mix(from, to, (i + .15 + .7 * rand()) / count), reach: (.010 + .018 * rand()), turns: 5 + 9 * rand(), size: .28 + .42 * rand(),
  }));
  return (u) => {
    let sum = 0;
    for (const w of trains) {
      const x = (u - w.at) / w.reach;
      if (x <= 0 || x >= 1) continue;
      sum += w.size * Math.sin(6.2832 * w.turns * x * (.35 + .65 * x)) * smooth(0, .05, x) * (1 - x) ** 1.4;
    }
    return sum;
  };
}

// Dust to ice: [thin sheets, broad outer sheet, bright inner sheet, its darker lanes].
const PALETTES = {
  ivory: [[.335, .30, .275], [.65, .63, .605], [.92, .87, .80], [.73, .635, .535]],
  sand: [[.31, .25, .205], [.60, .525, .44], [.89, .765, .605], [.655, .48, .335]],
  pearl: [[.27, .285, .315], [.58, .605, .64], [.86, .875, .885], [.60, .625, .68]],
  rust: [[.225, .165, .135], [.435, .33, .265], [.695, .52, .395], [.42, .265, .19]],
  slate: [[.155, .152, .158], [.30, .295, .30], [.52, .50, .485], [.29, .262, .25]],
};
function palette(ice, rand) {
  const pick = rand();
  if (ice > .66) return pick < .6 ? PALETTES.ivory : pick < .84 ? PALETTES.pearl : PALETTES.sand;
  if (ice > .4) return pick < .5 ? PALETTES.sand : pick < .76 ? PALETTES.ivory : pick < .9 ? PALETTES.pearl : PALETTES.rust;
  return pick < .5 ? PALETTES.rust : pick < .82 ? PALETTES.slate : PALETTES.sand;
}

const tables = new Map();

// Float32 [r, g, b, optical depth] from the inner edge to the outer one.
export function ringProfile(spec) {
  const [g1, g2] = spec.gaps, key = [spec.seed, g1, g2, spec.opticalDepth, spec.iceFraction].join();
  let table = tables.get(key);
  if (table) return table;
  const rand = makeRng('ring-lanes:' + key);
  const thick = clamp(spec.opticalDepth, .2, .98), pal = palette(clamp(spec.iceFraction, .05, .98), rand);
  const broad = lanes(rand, 26, .5), mid = lanes(rand, 95, .35), fine = lanes(rand, 330, .3), hair = lanes(rand, 1100, .4), hue = lanes(rand, 60, .5);
  const plateaus = Array.from({ length: 9 }, () => [.045 + .15 * rand(), .0012 + .0028 * rand(), .5 + .9 * rand()]);
  const divided = Array.from({ length: 5 }, (_, i) => [g1 - .012 + .047 * (i + .2 + .6 * rand()) / 5, .0016 + .003 * rand(), .08 + .16 * rand()]);
  const train = waves(rand, g1 + .06, .90, 12), core = mix(.45, .8, rand());
  table = new Float32Array(PROFILE_SIZE * 4);
  for (let i = 0; i < PROFILE_SIZE; i++) {
    const u = (i + .5) / PROFILE_SIZE, b = broad(u), m = mid(u), f = fine(u), h = hair(u);
    // C: a thin veil with a few narrow plateaus.
    const inC = smooth(.004, .075, u) * (1 - smooth(.185, .222, u));
    let tau = inC * (.075 + .05 * smooth(.05, .19, u)) * (1 + .3 * m + .22 * f);
    for (const [at, width, size] of plateaus) tau += inC * .30 * size * within(u - at, width, width * .25);
    let colour = pal[0];
    // B: the thick one. It opens gently and has an opaque heart full of abrupt lanes.
    const inB = smooth(.19, .232, u) * (1 - smooth(g1 - .0272, g1 - .0245, u));
    const x = clamp((u - .2) / Math.max(.05, g1 - .025 - .2), 0, 1), heart = smooth(.18, .5, x) * (1 - .45 * smooth(.9, 1, x));
    const rough = mix(.45, 1, heart), lane = b * .55 + m * .55 + f * .42 + h * .22;
    tau += inB * mix(.95, 2.1 + core, heart) * Math.exp(rough * lane * .85 - .12);
    colour = mix3(colour, mix3(pal[2], pal[3], clamp(.34 - .42 * lane + .3 * hue(u), 0, 1)), inB);
    // The division: never quite empty, and its first part swept clean but for one thread.
    const inD = smooth(g1 - .0255, g1 - .024, u) * (1 - smooth(g1 + .028, g1 + .042, u));
    let sparse = .055 * smooth(g1 - .009, g1 + .004, u) * (1 + .5 * f) + .52 * bell(u, g1 - .0165, .0012);
    for (const [at, width, size] of divided) sparse += size * within(u - at, width * .8, width * .2);
    tau += inD * sparse;
    // A: greyer and even, with the wakes of moons and two swept gaps.
    const inA = smooth(g1 + .03, g1 + .041, u) * (1 - smooth(.9225, .9245, u));
    const past = clamp((u - g1 - .04) / Math.max(.05, .92 - g1 - .04), 0, 1);
    let sheet = mix(.88, .56, smooth(0, .3, past)) * (1 + .20 * b + .13 * m + .12 * f + .08 * h + train(u));
    const encke = within(u - g2, .0082, .0006), keeler = within(u - .9075, .0017, .0004);
    sheet = sheet * (1 - encke) * (1 - keeler) + encke * (.004 + .13 * bell(u, g2 + .0012, .0007));
    tau += inA * Math.max(.004, sheet);
    colour = mix3(colour, mix3(pal[1], pal[2], clamp(.14 + .2 * b + .12 * f + .25 * (1 - smooth(0, .22, past)), 0, 1)), inA);
    // F: a braided thread outside everything.
    const strand = .62 * bell(u, .9675, .0011) + .10 * bell(u, .9685, .0052) + .16 * bell(u, .9712, .0008) + .13 * bell(u, .9641, .0007);
    tau += strand;
    colour = mix3(colour, pal[1], smooth(.945, .955, u));
    const o = i * 4, value = .80 * (1 + .13 * b + .09 * m + .10 * f + .07 * h);
    table[o] = clamp(colour[0] * value, 0, 1); table[o + 1] = clamp(colour[1] * value, 0, 1); table[o + 2] = clamp(colour[2] * value, 0, 1);
    table[o + 3] = Math.max(0, tau * (.35 + .95 * thick));
  }
  if (tables.size > 12) tables.delete(tables.keys().next().value);
  tables.set(key, table);
  return table;
}

// The same reading of the table as ringLane in ring-optics.js: [r, g, b, optical depth].
export function readProfile(table, u, out = [0, 0, 0, 0]) {
  if (!(u > 0 && u < 1)) { out[0] = out[1] = out[2] = out[3] = 0; return out; }
  const x = clamp(u * PROFILE_SIZE - .5, 0, PROFILE_SIZE - 1), i = Math.min(PROFILE_SIZE - 2, Math.floor(x)), f = x - i;
  for (let c = 0; c < 4; c++) out[c] = mix(table[i * 4 + c], table[i * 4 + 4 + c], f);
  return out;
}

// What a stretch of the ring looks like as a whole (tests, charts).
export function sampleRingProfileCPU(u, spec, width = .004) {
  if (!spec?.present || u <= 0 || u >= 1) return { density: 0, alpha: 0, color: [0, 0, 0] };
  const table = ringProfile(spec), sum = [0, 0, 0, 0], one = [0, 0, 0, 0], n = 17;
  for (let i = 0; i < n; i++) { readProfile(table, u + width * ((i + .5) / n - .5), one); for (let c = 0; c < 4; c++) sum[c] += one[c] / n; }
  return { density: sum[3], alpha: 1 - Math.exp(-sum[3] * 1.38), color: sum.slice(0, 3) };
}
