// A leaf worked out from how its kind is built: the outline with its lobes or
// teeth, the midrib and side veins that end in them, the ladder of small veins
// between, the net inside that, and the blade that swells between them all.
// Nothing here is a picture of a leaf. `drawLeafForm` computes the two maps a
// blade needs; the shape in space is made in leaf-blade.js.
//
// A blade is measured in its own length: the stalk joins at (0, 0) and the tip
// is at (0, 1), with x across. `frame` is the part of that plane the maps cover.
import { makeRng } from '../../rng.js';

export const LEAF_PX = 512;
export const LEAF_SHAPES = 6;                 // individuals of a kind
export const EDGE_REACH = 0.05;               // the furthest from the edge the maps still tell, in leaf lengths
export const SLOPE_REACH = 0.8;               // the steepest swelling they can hold
export const TINT_REACH = 2.4;                // and the brightest tint, against the mean of the blade

export const LEAF_FORMS = {
  // Broad, soft and pleated, its edge toothed twice over.
  hazel: {
    frame: [-0.53, -0.1, 1.06, 1.16],
    outline: [[0, 0.012], [0.07, -0.032], [0.18, -0.044], [0.325, 0.05], [0.42, 0.215], [0.455, 0.41], [0.432, 0.6], [0.352, 0.752], [0.236, 0.848], [0.128, 0.9], [0.058, 0.942], [0.02, 0.982], [0, 1.025]],
    wander: 0.045,
    teeth: { depth: 0.026, minor: 3, lean: 0.55, share: 0.5 },
    veins: { pairs: 7, first: 0.035, last: 0.8, rise: 0.2, arc: 0.05, forks: 3 },
    ladder: { step: 0.033, bow: 0.012, even: 0.7, wave: 0.0014 },
    net: 0.0135,
    width: { rib: 0.0125, side: 0.0056, rung: 0.0021 },
    swell: { side: 0.0088, sideOver: 0.03, rung: 0.0013, rungOver: 0.0075, net: 0.00022, groove: 0.0011 },
    rough: 0.6,
    lit: 0.22,                                // how much paler the veins are than the blade
  },
  // Leathery, with round lobes, a side vein to each and a short stalk between two small ears.
  oak: {
    frame: [-0.43, -0.05, 0.86, 1.09],
    lobes: { pairs: 5, first: 0.17, last: 0.745, reach: [0.135, 0.225, 0.315, 0.34, 0.265], rise: [0.07, 0.115, 0.15, 0.165, 0.15], round: [0.036, 0.052, 0.064, 0.07, 0.06], neck: 0.045, blend: 0.045, body: [0.03, 0.075, 0.12, 0.145, 0.135, 0.095], ear: 0.026 },
    wander: 0.03,
    veins: { pairs: 5, minor: true, arc: 0.03 },
    ladder: { step: 0.045, bow: 0.016, even: 0, wave: 0.004 },
    net: 0.0125,
    width: { rib: 0.013, side: 0.0055, rung: 0.0018 },
    swell: { side: 0.0044, sideOver: 0.05, rung: 0.0011, rungOver: 0.009, net: 0.0003, groove: 0.0012 },
    rough: 0.42,
    lit: 0.34,
  },
  // Thin and even, its edge waved more than toothed, straight side veins that run out to it like combed hair.
  beech: {
    frame: [-0.39, -0.05, 0.78, 1.1],
    outline: [[0, 0.004], [0.06, 0.012], [0.15, 0.062], [0.24, 0.17], [0.3, 0.31], [0.318, 0.46], [0.3, 0.61], [0.24, 0.76], [0.15, 0.885], [0.07, 0.96], [0.022, 1.005], [0, 1.035]],
    wander: 0.035,
    teeth: { depth: 0.009, minor: 1, lean: 0.35, share: 0.3 },
    veins: { pairs: 8, first: 0.055, last: 0.84, rise: 0.17, arc: 0.03, forks: 0 },
    ladder: { step: 0.036, bow: 0.01, even: 0.5, wave: 0.002 },
    net: 0.0125,
    width: { rib: 0.0115, side: 0.0055, rung: 0.0016 },
    swell: { side: 0.0092, sideOver: 0.034, rung: 0.0008, rungOver: 0.0075, net: 0.0002, groove: 0.0015 },
    rough: 0.4,
    lit: 0.3,
  },
  // Small, cut straight across at the foot and drawn out to a long point, saw-toothed twice over.
  birch: {
    frame: [-0.43, -0.05, 0.86, 1.12],
    outline: [[0, 0.012], [0.1, 0.004], [0.235, 0.05], [0.34, 0.16], [0.37, 0.27], [0.335, 0.41], [0.25, 0.56], [0.16, 0.7], [0.088, 0.82], [0.04, 0.925], [0.014, 1], [0, 1.05]],
    wander: 0.04,
    teeth: { depth: 0.03, minor: 2, lean: 0.55, share: 0.5 },
    veins: { pairs: 6, first: 0.045, last: 0.72, rise: 0.22, arc: 0.03, forks: 1 },
    ladder: { step: 0.045, bow: 0.012, even: 0.3, wave: 0.003 },
    net: 0.0165,
    width: { rib: 0.0145, side: 0.0066, rung: 0.002 },
    swell: { side: 0.0072, sideOver: 0.036, rung: 0.0009, rungOver: 0.009, net: 0.0003, groove: 0.0014 },
    rough: 0.46,
    lit: 0.32,
  },
  // Long, leathery and whole-edged, drawn out to a tip that sheds the rain: the young trees of a rainforest.
  hopea: {
    frame: [-0.27, -0.05, 0.54, 1.2],
    outline: [[0, 0.004], [0.045, 0.02], [0.115, 0.085], [0.175, 0.19], [0.208, 0.32], [0.211, 0.46], [0.186, 0.61], [0.135, 0.755], [0.078, 0.88], [0.036, 0.97], [0.014, 1.045], [0, 1.1]],
    wander: 0.045,
    teeth: { depth: 0.003, minor: 1, lean: 0.1, share: 0.2 },
    veins: { pairs: 11, first: 0.05, last: 0.86, rise: 0.14, arc: 0.055, forks: 0 },
    ladder: { step: 0.034, bow: 0.008, even: 0.5, wave: 0.002 },
    net: 0.0125,
    width: { rib: 0.0125, side: 0.0046, rung: 0.0012 },
    swell: { side: 0.0084, sideOver: 0.03, rung: 0.0006, rungOver: 0.0075, net: 0.0001, groove: 0.0024 },
    rough: 0.28,
    lit: 0.24,
  },
  // One finger of a hand of seven: narrow, widest past its middle, whole and smooth, with a short point: an umbrella tree.
  schefflera: {
    frame: [-0.2, -0.04, 0.4, 1.12],
    outline: [[0, 0.004], [0.02, 0.012], [0.05, 0.09], [0.088, 0.21], [0.122, 0.36], [0.142, 0.52], [0.138, 0.67], [0.106, 0.81], [0.062, 0.915], [0.026, 0.985], [0.01, 1.03], [0, 1.065]],
    wander: 0.04,
    teeth: { depth: 0.002, minor: 1, lean: 0.1, share: 0.2 },
    veins: { pairs: 12, first: 0.06, last: 0.9, rise: 0.08, arc: 0.03, forks: 0 },
    ladder: { step: 0.04, bow: 0.006, even: 0.3, wave: 0.002 },
    net: 0.0135,
    width: { rib: 0.0125, side: 0.0036, rung: 0.001 },
    swell: { side: 0.0058, sideOver: 0.024, rung: 0.0004, rungOver: 0.007, net: 0.0001, groove: 0.0026 },
    rough: 0.34,
    lit: 0.27,
  },
  // Broad, thick and whole, on a stout pale midrib, with a short drip tip: a strangler fig.
  fig: {
    frame: [-0.32, -0.05, 0.64, 1.17],
    outline: [[0, 0.004], [0.07, 0.014], [0.165, 0.075], [0.23, 0.185], [0.262, 0.32], [0.264, 0.48], [0.236, 0.64], [0.176, 0.79], [0.1, 0.9], [0.045, 0.965], [0.016, 1.025], [0, 1.07]],
    wander: 0.04,
    teeth: { depth: 0.002, minor: 1, lean: 0.1, share: 0.2 },
    veins: { pairs: 9, first: 0.05, last: 0.86, rise: 0.13, arc: 0.045, forks: 0 },
    ladder: { step: 0.036, bow: 0.008, even: 0.3, wave: 0.003 },
    net: 0.0125,
    width: { rib: 0.017, side: 0.005, rung: 0.0012 },
    swell: { side: 0.0066, sideOver: 0.034, rung: 0.0005, rungOver: 0.0075, net: 0.0001, groove: 0.0026 },
    rough: 0.3,
    lit: 0.34,
  },
  // Widest far past its middle and drawn in to nothing at the foot, the way leaves in a rosette are: a terminalia.
  terminalia: {
    frame: [-0.31, -0.04, 0.62, 1.1],
    outline: [[0, 0.004], [0.018, 0.02], [0.05, 0.12], [0.098, 0.26], [0.155, 0.41], [0.211, 0.56], [0.248, 0.7], [0.244, 0.82], [0.196, 0.92], [0.118, 0.985], [0.045, 1.02], [0, 1.04]],
    wander: 0.045,
    teeth: { depth: 0.003, minor: 1, lean: 0.1, share: 0.2 },
    veins: { pairs: 9, first: 0.12, last: 0.88, rise: 0.15, arc: 0.04, forks: 0 },
    ladder: { step: 0.036, bow: 0.01, even: 0.4, wave: 0.003 },
    net: 0.013,
    width: { rib: 0.014, side: 0.0052, rung: 0.0014 },
    swell: { side: 0.0072, sideOver: 0.034, rung: 0.0006, rungOver: 0.008, net: 0.00015, groove: 0.002 },
    rough: 0.36,
    lit: 0.3,
  },
  // Small, thick and dull, round at the end and drawn in to the foot, its veins sunk where one hardly
  // sees them: what grows by the sea and on dry hills, a lentisk or a sea grape.
  paddle: {
    frame: [-0.27, -0.04, 0.54, 1.1],
    outline: [[0, 0.004], [0.026, 0.014], [0.066, 0.085], [0.116, 0.21], [0.163, 0.36], [0.2, 0.51], [0.22, 0.65], [0.214, 0.775], [0.176, 0.885], [0.112, 0.958], [0.05, 0.99], [0, 0.994]],
    wander: 0.05,
    teeth: { depth: 0.002, minor: 1, lean: 0.1, share: 0.2 },
    veins: { pairs: 6, first: 0.1, last: 0.84, rise: 0.16, arc: 0.05, forks: 1 },
    ladder: { step: 0.05, bow: 0.012, even: 0.2, wave: 0.005 },
    net: 0.015,
    width: { rib: 0.013, side: 0.003, rung: 0.0009 },
    swell: { side: 0.0026, sideOver: 0.05, rung: 0.0003, rungOver: 0.009, net: 0.0001, groove: 0.0012 },
    rough: 0.5,
    lit: 0.12,
  },
  // A sword: broadest where it clasps the wood, stiff, whole, drawn out evenly to a point, its veins
  // running along it side by side with no midrib to speak of: a dragon tree.
  sword: {
    frame: [-0.056, -0.03, 0.112, 1.09],
    outline: [[0, 0.002], [0.026, 0.004], [0.0325, 0.05], [0.0315, 0.16], [0.0295, 0.32], [0.0265, 0.48], [0.0222, 0.63], [0.0166, 0.77], [0.0102, 0.885], [0.0046, 0.965], [0.0014, 1.01], [0, 1.03]],
    wander: 0.03,
    teeth: { depth: 0.0004, minor: 1, lean: 0.1, share: 0.2 },
    veins: { along: 6, pairs: 12, first: 0.06, last: 0.9, rise: 0.08, arc: 0, forks: 0 },
    ladder: { step: 0.3, bow: 0, even: 0.3, wave: 0 },
    net: 0.05,
    width: { rib: 0.004, side: 0.0016, rung: 0.0003 },
    swell: { side: 0.0007, sideOver: 0.003, rung: 0, rungOver: 0.003, net: 0, groove: 0.0004 },
    rough: 0.42,
    lit: 0.12,
  },
  // Thick, hollowed like a gutter and toothed along its edge, from a broad foot to a blunt point: a tree aloe.
  aloe: {
    frame: [-0.13, -0.03, 0.26, 1.08],
    outline: [[0, 0.002], [0.066, 0.004], [0.088, 0.05], [0.0885, 0.15], [0.082, 0.3], [0.0725, 0.45], [0.06, 0.6], [0.0445, 0.74], [0.0275, 0.86], [0.0125, 0.95], [0.004, 1], [0, 1.025]],
    wander: 0.03,
    teeth: { depth: 0.009, minor: 1, lean: 0.9, share: 0.6 },
    veins: { along: 5, pairs: 15, first: 0.06, last: 0.9, rise: 0.08, arc: 0, forks: 0 },
    ladder: { step: 0.3, bow: 0, even: 0.3, wave: 0 },
    net: 0.05,
    width: { rib: 0.003, side: 0.0016, rung: 0.0003 },
    swell: { side: 0.0006, sideOver: 0.012, rung: 0, rungOver: 0.006, net: 0, groove: 0.0002 },
    rough: 0.36,
    lit: 0.05,
  },
};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Value noise with a period of its own lattice, for the slow changes of a blade.
function noiseOf(rng) {
  const N = 64, table = Float32Array.from({ length: N * N }, () => rng());
  const at = (x, y) => table[((y % N) + N) % N * N + ((x % N) + N) % N];
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = smooth(x - ix), fy = smooth(y - iy);
    return mix(mix(at(ix, iy), at(ix + 1, iy), fx), mix(at(ix, iy + 1), at(ix + 1, iy + 1), fx), fy) * 2 - 1;
  };
}

function curveThrough(points, steps) {
  const out = [], at = (i) => points[clamp(i, 0, points.length - 1)];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let j = 0; j < steps; j++) {
      const t = j / steps, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)));
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}

// Exact distance to the nearest set cell, a row and then a column at a time
// (Felzenszwalb and Huttenlocher).
function distanceTo(mask, w, h, value) {
  const INF = 1e12, f = new Float64Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = mask[i] === value ? 0 : INF;
  const n = Math.max(w, h), line = new Float64Array(n), out = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (count, offset, stride) => {
    for (let q = 0; q < count; q++) line[q] = f[offset + q * stride];
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < count; q++) {
      let s = ((line[q] + q * q) - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((line[q] + q * q) - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      v[++k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < count; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) ** 2 + line[v[k]]; }
    for (let q = 0; q < count; q++) f[offset + q * stride] = out[q];
  };
  for (let x = 0; x < w; x++) pass(h, x, w);
  for (let y = 0; y < h; y++) pass(w, y * w, 1);
  return f;
}

// Whatever the outside cannot reach is leaf.
function fillWindows(mask, m) {
  const stack = [], open = (o) => { if (!mask[o]) { mask[o] = 2; stack.push(o); } };
  for (let i = 0; i < m; i++) { open(i); open((m - 1) * m + i); open(i * m); open(i * m + m - 1); }
  while (stack.length) {
    const o = stack.pop(), x = o % m;
    if (x) open(o - 1);
    if (x < m - 1) open(o + 1);
    if (o >= m) open(o - m);
    if (o < (m - 1) * m) open(o + m);
  }
  for (let o = 0; o < mask.length; o++) mask[o] = mask[o] === 2 ? 0 : 1;
}

const segment = (px, py, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1));
  return [Math.hypot(px - a[0] - dx * t, py - a[1] - dy * t), t];
};
const blend = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k); return mix(b, a, h) - k * h * (1 - h); };

/** The lines of one individual: where its edge runs and where its veins do. */
export function leafLines(kind, individual) {
  const form = LEAF_FORMS[kind], rng = makeRng(`leaf-form:${kind}:${individual}`);
  const between = (a, b) => a + rng() * (b - a);
  const bend = between(-1, 1) * 0.03, bow = between(-1, 1) * 0.014;
  const rib = (t) => bend * Math.sin(Math.PI * clamp(t, 0, 1)) + bow * Math.sin(2 * Math.PI * clamp(t, 0, 1));
  const lines = { form, rib, edges: [], sides: [], minors: [], caps: null, tips: [] };

  if (form.lobes) {
    // a finger of the blade to every side vein, run together where they meet
    const L = form.lobes, caps = [], n = L.pairs;
    for (let i = 0; i + 1 < L.body.length; i++) {
      const t0 = 0.03 + 0.86 * i / (L.body.length - 1), t1 = 0.03 + 0.86 * (i + 1) / (L.body.length - 1);
      caps.push({ a: [rib(t0), t0], b: [rib(t1), t1], ra: L.body[i], rb: L.body[i + 1] });
    }
    // the lobe at the tip is broad and often a little cleft, unless its kind says otherwise
    const broad = between(0.07, 0.085), crown = L.crown ?? broad;
    caps.push({ a: [rib(0.84), 0.84], b: [rib(0.95), 1 - crown], ra: L.body.at(-1), rb: crown });
    if (L.point) caps.push({ a: [rib(0.92), 0.92], b: [rib(1), 1.03], ra: L.crown ?? 0.066, rb: Math.min(0.012, L.crown ?? 1) });
    for (const side of [-1, 1]) {
      const veins = [], shift = side * between(0.004, 0.02) + between(-0.012, 0.012);
      for (let i = 0; i < n; i++) {
        const t = L.first + (L.last - L.first) * (i / (n - 1)) ** 0.94 + shift + between(-0.012, 0.012);
        const size = between(0.86, 1.12) * (i === n - 1 ? between(0.85, 1.05) : 1), round = L.round[i] * between(0.88, 1.14);
        const tip = [rib(t) + side * L.reach[i] * size, t + L.rise[i] * between(0.8, 1.25)];
        const start = [rib(t), t], dir = [tip[0] - start[0], tip[1] - start[1]], long = Math.hypot(...dir);
        caps.push({ a: start, b: [tip[0] - dir[0] / long * round, tip[1] - dir[1] / long * round], ra: L.neck, rb: round });
        // drawn out to a point that looks up the leaf
        if (L.point) { const c = caps.at(-1).b, go = L.point * round / long; caps.push({ a: c, b: [c[0] + dir[0] * go, c[1] + dir[1] * go + round * 0.45], ra: round, rb: round * 0.14 }); }
        // big lobes carry a shoulder on their lower side
        if (i > 1 && !L.point && rng() < 0.62) {
          const s = between(0.55, 0.72), out = round * between(0.6, 0.85);
          caps.push({ a: [mix(start[0], tip[0], s * 0.7), mix(start[1], tip[1], s * 0.7)], b: [mix(start[0], tip[0], s) + side * out * 0.4, mix(start[1], tip[1], s) - out * 0.9], ra: L.neck * 0.8, rb: out * 0.8 });
        }
        const control = [mix(start[0], tip[0], 0.52), mix(start[1], tip[1], 0.52) - form.veins.arc * between(0.6, 1.4)];
        veins.push({ from: start, control, to: [mix(start[0], tip[0], 0.965), mix(start[1], tip[1], 0.965)] });
        // and a weaker vein runs to the hollow between two lobes
        if (i && form.veins.minor) {
          const p = lines.sides[side < 0 ? 0 : 1]?.at?.(-1) || veins[i - 1], ty = (p.from[1] + t) / 2;
          lines.minors.push({ side, from: [rib(ty), ty], to: [rib(ty) + side * L.reach[i - 1] * 0.55, ty + L.rise[i - 1] * 0.62], control: [rib(ty) + side * L.reach[i - 1] * 0.28, ty + L.rise[i - 1] * 0.22] });
        }
      }
      caps.push({ a: [0, 0.012], b: [side * L.ear * 0.9, 0.0], ra: 0.012, rb: L.ear * 0.62 }); // the small ears beside the stalk
      lines.sides.push(veins);
    }
    lines.caps = caps;
    return lines;
  }

  const V = form.veins, T = form.teeth;
  for (const side of [-1, 1]) {
    const wobble = form.outline.map(([x, y], i) => {
      const ends = i === 0 || i === form.outline.length - 1;
      return ends ? [rib(y), y] : [rib(y) + side * x * between(1 - form.wander * 1.6, 1 + form.wander * 1.6), y + between(-1, 1) * form.wander * 0.35];
    });
    const envelope = curveThrough(wobble, 48), along = [0];
    for (let i = 1; i < envelope.length; i++) along.push(along[i - 1] + Math.hypot(envelope[i][0] - envelope[i - 1][0], envelope[i][1] - envelope[i - 1][1]));
    const total = along.at(-1);
    // side veins run nearly straight to the edge, each into a tooth of its own
    const veins = [], ends = [], shift = side * 0.012 + between(-0.008, 0.008);
    // (or they run side by side from the foot to the tip, as in a lily: then none of them ends in a tooth)
    for (let i = 0; i < (V.along ?? 0); i++) {
      const f = (i + 1) / (V.along + 0.6), at = (t) => [rib(t) + side * f * widthAt(form, t), t], from = at(0.03), to = at(0.985), mid = at(0.5);
      veins.push({ from, to, control: [2 * mid[0] - (from[0] + to[0]) / 2, 2 * mid[1] - (from[1] + to[1]) / 2], hit: 0 });
    }
    for (let i = 0; i < (V.along ? 0 : V.pairs); i++) {
      const u = i / (V.pairs - 1), t = V.first + (V.last - V.first) * u ** 0.93 + (i ? shift + between(-0.008, 0.008) : side * 0.004);
      const start = [rib(t), t], lift = V.rise * mix(0.55, 1, smooth(u * 2.2)) * mix(1, 0.72, u), slope = [0.94, 0.34 + lift * 1.7];
      let hit = envelope.length - 1;
      for (let j = 24; j < envelope.length; j++) {
        const dx = (envelope[j][0] - start[0]) * side, dy = envelope[j][1] - start[1];
        if (dy > dx * slope[1] / slope[0]) { hit = j; break; }
      }
      const to = envelope[hit];
      veins.push({ from: start, to: [...to], control: [mix(start[0], to[0], 0.5), mix(start[1], to[1], 0.5) - V.arc * between(0.7, 1.3) * Math.hypot(to[0] - start[0], to[1] - start[1])], hit });
      ends.push(along[hit] / total);
    }
    // forks of the lowest veins, on their outer side
    for (let i = 0; i < (V.forks || 0); i++) {
      const v = veins[i], next = i ? veins[i - 1].hit : 60;
      for (const s of i ? [0.52] : [0.36, 0.62]) {
        const p = bezier(v, s), hit = Math.round(mix(v.hit, next, i ? 0.52 : mix(0.75, 0.34, (s - 0.36) / 0.26)));
        const to = envelope[clamp(hit, 0, envelope.length - 1)];
        lines.minors.push({ side, from: p, to: [...to], control: [mix(p[0], to[0], 0.5), mix(p[1], to[1], 0.5) - 0.006], outer: true });
      }
    }
    // The edge: from sinus to sinus every tooth climbs slowly toward the tip and
    // drops away behind it. A large one stands where a vein ends, with small ones between.
    const marks = [];
    const stops = [0.03, ...ends.filter((e, i) => i === 0 || e > ends[i - 1] + 0.01), 0.985];
    for (let i = 0; i + 1 < stops.length; i++) {
      const gap = stops[i + 1] - stops[i], count = Math.max(1, Math.round((T.minor + 1) * gap / (0.86 / V.pairs)));
      for (let j = 1; j <= count; j++) marks.push({ s: stops[i] + gap * (j / count) + (j < count ? between(-0.12, 0.12) * gap / count : 0), size: j === count ? 1 : between(0.42, 0.68) * T.share * 1.5 });
    }
    const edge = [];
    let k = 0;
    for (let i = 0; i < envelope.length; i++) {
      const s = along[i] / total;
      while (k < marks.length - 1 && s > marks[k].s) k++;
      const top = marks[k], low = k ? marks[k - 1].s : 0, u = clamp((s - low) / Math.max(1e-5, top.s - low));
      const a = envelope[Math.max(0, i - 1)], b = envelope[Math.min(envelope.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const tx = (b[0] - a[0]) / d, ty = (b[1] - a[1]) / d, nx = side * ty, ny = -side * tx;
      const fade = smooth(s / 0.08) * smooth((1 - s) / 0.05);
      // each tooth's back is a little convex and its front is nearly square to the edge
      const rise = Math.pow(u, 1.25) * top.size * T.depth * fade, sink = T.depth * 0.3 * top.size * (1 - u) ** 3 * fade;
      edge.push([envelope[i][0] + nx * (rise - sink) + tx * rise * T.lean, envelope[i][1] + ny * (rise - sink) + ty * rise * T.lean]);
    }
    lines.edges.push(edge);
    lines.sides.push(veins);
  }
  return lines;
}

export const bezier = (v, t) => [0, 1].map((k) => (1 - t) * (1 - t) * v.from[k] + 2 * t * (1 - t) * v.control[k] + t * t * v.to[k]);

/**
 * The maps of one leaf, `size` texels square over the frame of its kind.
 *   relief  slope across and along, how much light the blade lets through, distance from the edge
 *   tint    colour against the mean of the blade (rgb, encoded by its square root) and roughness
 * `wear` is how badly this one has been eaten and browned.
 */
export function drawLeafForm(kind, individual, size = LEAF_PX) {
  const lines = leafLines(kind, individual), { form, rib } = lines;
  const rng = makeRng(`leaf-wear:${kind}:${individual}`), between = (a, b) => a + rng() * (b - a);
  const noise = noiseOf(rng), [fx, fy, fw, fh] = form.frame, n = size, count = n * n;
  const X = (i) => fx + (i + 0.5) / n * fw, Y = (j) => fy + (j + 0.5) / n * fh;
  const px = fw / n, py = fh / n;

  // ---- what is leaf ----
  const M = 2, m = n * M, mask = new Uint8Array(m * m);
  const nibbles = [], holes = [];
  // the first individuals of a kind are whole, the later ones worn
  const worn = [0, 0, 0.25, 0.45, 0.75, 1][individual % 6], hard = Boolean(form.veins.along);
  for (let i = 0; i < (hard ? 0 : Math.round(worn * 3.2)); i++) {
    const t = between(0.18, 0.86), side = rng() < 0.5 ? -1 : 1, out = between(0.12, 0.62) * widthAt(form, t);
    holes.push({ x: rib(t) + side * out, y: t, r: between(0.011, 0.034), k: between(3, 7), ph: rng() * 6 });
  }
  for (let i = 0; i < (hard ? 0 : Math.round(worn * 2.4)); i++) {
    const t = between(0.2, 0.9), side = rng() < 0.5 ? -1 : 1;
    nibbles.push({ x: rib(t) + side * widthAt(form, t) * between(0.97, 1.05), y: t, r: between(0.022, 0.055), k: between(3, 6), ph: rng() * 6 });
  }
  const bite = (list, x, y) => {
    let d = 1;
    for (const h of list) {
      const dx = x - h.x, dy = y - h.y, far = Math.hypot(dx, dy);
      if (far > h.r * 2 + 0.03) continue;
      const a = Math.atan2(dy, dx);
      d = Math.min(d, far - h.r * (1 + 0.3 * Math.sin(2 * a + h.ph) + 0.16 * Math.sin(3 * a + h.ph * 2.3) + 0.07 * Math.sin(7 * a + h.ph * 3) + 0.04 * Math.sin(13 * a + h.k)));
    }
    return d;
  };
  if (lines.caps) {
    const warp = form.wander * 0.35;
    // the field of the lobes is smooth: work it out coarsely, then read between
    const c = n >> 1, field = new Float32Array((c + 1) * (c + 1));
    for (let j = 0; j <= c; j++) for (let i = 0; i <= c; i++) {
      let x = fx + i / c * fw, y = fy + j / c * fh;
      x += warp * noise(x * 7 + 3, y * 7); y += warp * noise(x * 7, y * 7 + 31);
      let d = 1;
      for (const cap of lines.caps) {
        const [e, t] = segment(x, y, cap.a, cap.b), here = e - mix(cap.ra, cap.rb, smooth(t));
        d = blend(d, here, form.lobes.blend);
      }
      field[j * (c + 1) + i] = d;
    }
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const u = (i + 0.5) / m * c, v = (j + 0.5) / m * c, iu = Math.floor(u), iv = Math.floor(v), a = u - iu, b = v - iv, o = iv * (c + 1) + iu;
      const d = mix(mix(field[o], field[o + 1], a), mix(field[o + c + 1], field[o + c + 2], a), b);
      mask[j * m + i] = d < 0 ? 1 : 0;
    }
  } else {
    const [left, right] = lines.edges, ring = [...left, ...right.slice().reverse()];
    for (let j = 0; j < m; j++) {
      const y = fy + (j + 0.5) / m * fh, hits = [];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if ((a[1] <= y) !== (b[1] <= y)) hits.push([a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]);
      }
      hits.sort((a, b) => a[0] - b[0]);
      // teeth fold over themselves: count turns rather than crossings
      let turns = 0;
      for (let i = 0; i + 1 < hits.length; i++) {
        turns += hits[i][1];
        if (!turns) continue;
        const from = Math.max(0, Math.ceil((hits[i][0] - fx) / fw * m - 0.5)), to = Math.min(m - 1, Math.floor((hits[i + 1][0] - fx) / fw * m - 0.5));
        for (let k = from; k <= to; k++) mask[j * m + k] = 1;
      }
    }
  }
  if (lines.caps) fillWindows(mask, m);
  const whole = distanceTo(mask, m, m, 0);     // how far inside the unbitten outline
  if (holes.length || nibbles.length) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const o = j * m + i;
    if (!mask[o]) continue;
    const x = fx + (i + 0.5) / m * fw, y = fy + (j + 0.5) / m * fh;
    if (bite(holes, x, y) < 0 || bite(nibbles, x, y) < 0) mask[o] = 0;
  }
  const inside = distanceTo(mask, m, m, 0), outside = distanceTo(mask, m, m, 1);
  // the texels are not quite square: near enough for an edge (of a sword they are many times as long as wide, and its edges run along it)
  const unit = form.veins.along ? fw / m : Math.sqrt(fw / m * (fh / m));
  const edge = new Float32Array(count), margin = new Float32Array(count);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let e = 0, w = 0;
    for (let b = 0; b < M; b++) for (let a = 0; a < M; a++) {
      const o = (j * M + b) * m + i * M + a;
      e += mask[o] ? Math.sqrt(inside[o]) - 0.5 : 0.5 - Math.sqrt(outside[o]);
      w += Math.sqrt(whole[o]);
    }
    edge[j * n + i] = e / (M * M) * unit;
    margin[j * n + i] = w / (M * M) * unit;
  }

  // ---- the veins ----
  const far = 1, toSide = new Float32Array(count).fill(far), toRung = new Float32Array(count).fill(far), vein = new Float32Array(count), cord = new Float32Array(count);
  const stroke = (points, w0, w1, reach, strength, field) => {
    const steps = points.length - 1;
    for (let k = 0; k < steps; k++) {
      const a = points[k], b = points[k + 1], r = reach + w0;
      const i0 = clamp(Math.floor((Math.min(a[0], b[0]) - r - fx) / px), 0, n - 1), i1 = clamp(Math.ceil((Math.max(a[0], b[0]) + r - fx) / px), 0, n - 1);
      const j0 = clamp(Math.floor((Math.min(a[1], b[1]) - r - fy) / py), 0, n - 1), j1 = clamp(Math.ceil((Math.max(a[1], b[1]) + r - fy) / py), 0, n - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const o = j * n + i, [d, t] = segment(X(i), Y(j), a, b), half = mix(w0, w1, (k + t) / steps) * 0.5;
        const from = Math.max(0, d - half * 0.6);
        if (from < field[o]) field[o] = from;
        // a line narrower than a texel is drawn fainter, not wider
        const wide = Math.max(half, px * 1.15), v = strength * Math.sqrt(half / wide) * (1 - smooth((d - wide * 0.45) / (wide * 0.9)));
        if (v > vein[o]) vein[o] = v;
        if (field === toSide) { const broad = Math.max(half * 1.5, px * 1.9), c = strength * Math.min(1, half * 2.2 / broad) * Math.max(0, 1 - (d / broad) ** 2) ** 2; if (c > cord[o]) cord[o] = c; }
      }
    }
  };
  const path = (v, steps) => Array.from({ length: steps + 1 }, (_, i) => bezier(v, i / steps));
  const W = form.width, ribEnd = form.lobes ? 0.965 : 0.99;
  stroke(Array.from({ length: 41 }, (_, i) => { const t = -0.02 + (ribEnd + 0.02) * i / 40; return [rib(t), t]; }), W.rib, W.rib * 0.18, 0.085, 1, toSide);
  for (const side of lines.sides) side.forEach((v, i) => {
    const fade = 1 - 0.35 * i / side.length;
    stroke(path(v, 14), W.side * fade * 1.15, W.side * 0.4, 0.085, 0.92, toSide);
  });
  // A fork at the edge parts the blade as its side vein does. The vein to the
  // hollow between two lobes only marks it: there an oak leaf is smooth.
  const minor = (outer, field) => { for (const v of lines.minors) if (!v.outer === !outer) stroke(path(v, 10), W.side * 0.62, W.side * 0.3, 0.06, 0.74, field); };
  minor(true, toSide);
  toRung.set(toSide);
  minor(false, toRung);
  // The ladder: small veins that cross from one side vein to the next, square to them.
  const L = form.ladder;
  for (let s = 0; s < 2; s++) {
    const side = lines.sides[s], sign = s ? 1 : -1;
    for (let i = -1; i < side.length; i++) {
      const low = side[i], high = side[i + 1], p = low || high, long = Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1]);
      const rungs = Math.max(4, Math.round(long / L.step));
      for (let r = 0; r < rungs; r++) {
        const q = (r + 0.55 + between(-0.22, 0.22) * (1 - 0.5 * L.even)) / rungs;
        let a, b;
        if (low && high) { a = bezier(low, q); b = bezier(high, clamp(q * between(0.86, 1.0) - 0.02)); }
        else if (high) { a = bezier(high, q); b = [a[0] + sign * long * 0.1, a[1] - long * between(0.3, 0.42)]; }
        else { a = bezier(low, q); b = [mix(a[0], rib(0.97), 0.42), a[1] + long * between(0.26, 0.4)]; }
        const span = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / span, ny = (b[0] - a[0]) / span, bow = L.bow * mix(between(-0.6, 1.4), 0.7, L.even) * sign, ph = rng() * 9;
        const pts = Array.from({ length: 8 }, (_, k) => { const t = k / 7, off = bow * Math.sin(Math.PI * t) + L.wave * Math.sin(t * 9 + ph) * Math.sin(Math.PI * t); return [mix(a[0], b[0], t) + nx * off, mix(a[1], b[1], t) + ny * off]; });
        stroke(pts, W.rung * between(0.8, 1.15), W.rung * 0.85, 0.024, 0.64, toRung);
        // half of them throw a branch across to the next
        if (rng() < 0.6) {
          const t = between(0.3, 0.7), from = pts[Math.round(t * 7)], dir = [nx * sign, ny * sign], w = long / rungs * between(0.75, 1.05), c = between(-0.3, 0.3);
          stroke([from, [from[0] + (dir[0] + dir[1] * c) * w * 0.5, from[1] + (dir[1] - dir[0] * c) * w * 0.5], [from[0] + dir[0] * w, from[1] + dir[1] * w]], W.rung * 0.7, W.rung * 0.5, 0.02, 0.45, toRung);
        }
      }
    }
  }
  // The net inside: the edges between cells scattered about evenly.
  const net = new Float32Array(count), g = form.net, gw = Math.ceil(fw / g) + 2, gh = Math.ceil(fh / g) + 2, sx = new Float32Array(gw * gh), sy = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) { sx[i] = rng(); sy[i] = rng(); }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = j * n + i;
    if (edge[o] < -0.02) { net[o] = 1; continue; }
    const x = (X(i) - fx) / g + 0.5, y = (Y(j) - fy) / g + 0.5, cx = Math.floor(x), cy = Math.floor(y);
    let a = 9, b = 9;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
      const ox = clamp(cx + u, 0, gw - 1), oy = clamp(cy + v, 0, gh - 1), k = oy * gw + ox, d = Math.hypot(ox + sx[k] - x, oy + sy[k] - y);
      if (d < a) { b = a; a = d; } else if (d < b) b = d;
    }
    net[o] = b - a;
  }

  // ---- how the blade stands and what it looks like ----
  const S = form.swell, height = new Float32Array(count);
  // (rounded at the bottom over a texel: a sharp valley aslant to the grid comes out as a row of beads)
  const bed = 1.8 * Math.max(px, py), into = (d) => Math.sqrt(d * d + bed * bed) - bed;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = j * n + i, x = X(i), y = Y(j);
    const slow = 1 + 0.35 * noise(x * 9 + 40, y * 9 + 7), toEdge = smooth(margin[o] / 0.05);
    const a = 1 - Math.exp(-into(toSide[o]) / S.sideOver), b = 1 - Math.exp(-into(toRung[o]) / S.rungOver), c = smooth(net[o] / 0.45);
    height[o] = S.side * a * slow * mix(0.45, 1, toEdge) + S.rung * b * mix(0.7, 1.2, a) + S.net * c + 0.0026 * noise(x * 16, y * 16) - S.groove * cord[o];
  }
  // (and the whole of it read as a tent over its neighbours, so that a line aslant has one slope along it)
  const eased = new Float32Array(count);
  for (const [from, to, step, end] of [[height, eased, 1, (o) => o % n], [eased, height, n, (o) => Math.floor(o / n)]]) for (let o = 0; o < count; o++) {
    const at = end(o);
    to[o] = 0.5 * from[o] + 0.25 * (from[at ? o - step : o] + from[at < n - 1 ? o + step : o]);
  }
  const relief = new Uint8Array(count * 4), tint = new Uint8Array(count * 4), raw = { edge, vein, height, margin };
  const bites = [...holes, ...nibbles], burn = worn > 0.4 ? between(0.35, 0.75) * worn : 0, burnAt = rng() * 40, spots = Array.from({ length: Math.round(2 + worn * 11) }, () => ({ x: between(-0.36, 0.36), y: between(0.1, 0.92), r: between(0.003, 0.0095) }));
  const mean = [0, 0, 0]; let sum = 0;
  const shade = new Float32Array(count * 5);   // r g b through rough
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = j * n + i, x = X(i), y = Y(j), v = vein[o], fine = (1 - smooth(net[o] / 0.3)) * 0.22;
    const mottle = 1 + 0.07 * noise(x * 6 + 11, y * 6) + 0.045 * noise(x * 19, y * 19 + 5) + 0.03 * noise(x * 60, y * 60);
    const old = smooth((0.035 - margin[o]) / 0.035) * 0.16 + 0.1 * smooth(noise(x * 3.1 + 70, y * 3.1) * 1.4 - 0.3);
    const crown = smooth((toSide[o] - 0.004) / 0.03);
    let r = mottle * mix(0.9, 1.06, crown), gg = mottle * mix(0.93, 1.04, crown), bb = mottle * mix(0.98, 0.99, crown);
    // older tissue yellows at the edge first
    r *= 1 + old * 1.5; gg *= 1 + old * 0.5; bb *= 1 - old * 0.35;
    const pale = clamp(v + fine) * form.lit / 0.34;
    r = mix(r, r * 1.62 + 0.1, pale); gg = mix(gg, gg * 1.32 + 0.05, pale); bb = mix(bb, bb * 1.25 + 0.06, pale);
    let through = mix(0.8, 0.885, crown) * (1 + 0.06 * noise(x * 8 + 5, y * 8 + 9) + 0.05 * noise(x * 40, y * 40)) * (1 + 0.5 * fine) * (1 + old * 0.35);
    through *= Math.sqrt(1 - 0.54 * v - 0.14 * v ** 6);
    let rough = form.rough + 0.1 * noise(x * 12, y * 12) + 0.12 * v + old * 0.2;
    // dead tissue round a bite, in spots and creeping in from the edge
    let dead = 0;
    if (bites.length) dead = 1 - smooth((bite(bites, x, y) - 0.002) / 0.011);
    // (nothing eats a hard leaf: it dies back from its point)
    if (hard) { if (worn) dead = smooth((y - 1.03 + 0.3 * worn * worn + 0.05 * noise(x * 60 + burnAt, y * 9)) / 0.03); } else if (burn) { const deep = burn * 0.24 * smooth(noise(x * 2.1 + burnAt, y * 2.1) * 2.4 - 0.62); if (deep > 0) dead = Math.max(dead, 1 - smooth((margin[o] - deep * (0.8 + 0.4 * noise(x * 22, y * 22))) / 0.012)); }
    for (const p of spots) { const d = Math.hypot(x - p.x, y - p.y); if (d < p.r * 2) dead = Math.max(dead, 0.85 * (1 - smooth((d - p.r * 0.5) / (p.r * 0.9)))); }
    if (dead > 0) {
      const dry = 1 + 0.25 * noise(x * 30 + 9, y * 30), rim = dead * (1 - dead) * 2.2;
      r = mix(r, 1.75 * dry, dead) - rim * 0.45; gg = mix(gg, 0.62 * dry, dead) - rim * 0.14; bb = mix(bb, 0.5 * dry, dead) - rim * 0.1;
      through = mix(through, 0.3 * dry, dead) * (1 - rim * 0.4); rough = mix(rough, 0.82, dead);
    }
    shade.set([Math.max(0, r), Math.max(0, gg), Math.max(0, bb), clamp(through), clamp(rough, 0.05, 1)], o * 5);
    if (edge[o] > 0) { mean[0] += r; mean[1] += gg; mean[2] += bb; sum++; }
  }
  for (let k = 0; k < 3; k++) mean[k] /= sum || 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = j * n + i, l = j * n + Math.max(0, i - 1), r = j * n + Math.min(n - 1, i + 1), d = Math.max(0, j - 1) * n + i, u = Math.min(n - 1, j + 1) * n + i;
    const gx = (height[r] - height[l]) / (2 * px), gy = (height[u] - height[d]) / (2 * py);
    relief[o * 4] = Math.round(clamp(0.5 + gx / (2 * SLOPE_REACH)) * 255);
    relief[o * 4 + 1] = Math.round(clamp(0.5 + gy / (2 * SLOPE_REACH)) * 255);
    relief[o * 4 + 2] = Math.round(shade[o * 5 + 3] * 255);
    relief[o * 4 + 3] = Math.round(clamp(0.5 + edge[o] / (2 * EDGE_REACH)) * 255);
    for (let k = 0; k < 3; k++) tint[o * 4 + k] = Math.round(Math.sqrt(clamp(shade[o * 5 + k] / mean[k] / TINT_REACH)) * 255);
    tint[o * 4 + 3] = Math.round(shade[o * 5 + 4] * 255);
  }
  return { size: n, relief, tint, lines, raw };
}

// How far the blade reaches to one side at a height, near enough to put marks on it.
export function widthAt(form, t) {
  if (form.lobes) {
    const L = form.lobes, u = clamp((t - L.first) / (L.last - L.first)) * (L.reach.length - 1), i = Math.min(L.reach.length - 2, Math.floor(u));
    return mix(L.reach[i], L.reach[i + 1], u - i) * 0.85;
  }
  const o = form.outline;
  let best = 0;
  for (let i = 0; i + 1 < o.length; i++) {
    const [a, b] = [o[i], o[i + 1]];
    if ((a[1] <= t) !== (b[1] <= t)) best = Math.max(best, a[0] + (t - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
  }
  return best;
}
