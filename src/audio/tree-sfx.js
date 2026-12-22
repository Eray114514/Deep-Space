// A tree giving way, in the three moments that are heard: the wood breaking,
// the crown sweeping down through the others, and tonnes of it on the ground.
//
// Nothing here is a tone. Wood breaks fibre by fibre: every crackle is a click
// that rings for some hundredths of a second in the hollows and flats of the
// stem, and the many of them, thinning out, are the sound of the break.

const TAU = Math.PI * 2;

// One pole down and one up: takes the edge or the weight off a signal in place.
function lowpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] = y; } return x; }
function highpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] -= y; } return x; }

// Rings a resonance of the wood with whatever is in `from`, into `to`.
function ring(from, to, hz, decay, gain, sr) {
  const r = Math.exp(-1 / (decay * sr)), a = 2 * r * Math.cos(TAU * hz / sr), b = -r * r, g = gain * (1 - r) * 2;
  let y1 = 0, y2 = 0;
  for (let i = 0; i < from.length; i++) { const y = g * from[i] + a * y1 + b * y2; y2 = y1; y1 = y; to[i] += y; }
}

// Breaking fibres: `rate` a second at first, dying away over `fade` seconds.
function fibres(x, sr, random, start, rate, fade, loud) {
  for (let t = start; t < x.length / sr;) {
    const now = rate * Math.exp(-(t - start) / fade);
    if (now < 1.5) break;
    t += -Math.log(1 - random()) / now;
    const at = Math.floor(t * sr), size = loud * Math.min(1, 0.09 / Math.pow(random() + 0.02, 0.62)) * (0.4 + 0.6 * Math.exp(-(t - start) / fade));
    const long = Math.floor(sr * (0.0004 + 0.0022 * random()));
    for (let i = 0; i < long && at + i < x.length; i++) x[at + i] += size * (random() * 2 - 1) * (1 - i / long);
  }
}

// The flats and hollows of a stem of some thickness.
function stem(x, sr, random, scale) {
  const out = new Float32Array(x.length);
  for (const [hz, decay, gain] of [[181, 0.026, 0.8], [343, 0.019, 1.2], [655, 0.013, 1.6], [1130, 0.009, 1.9], [1940, 0.006, 2], [3300, 0.004, 1.8]]) ring(x, out, hz * scale * (0.94 + 0.12 * random()), decay, gain, sr);
  for (let i = 0; i < x.length; i++) out[i] += x[i] * 0.3;
  return out;
}

// Air through leaves: noise in countless small gusts.
function leaves(x, sr, random, shape, low, high) {
  const n = new Float32Array(x.length);
  let gust = 0, aim = 0, left = 0;
  for (let i = 0; i < n.length; i++) {
    if (left-- <= 0) { left = Math.floor(sr * (0.004 + 0.02 * random())); aim = 0.35 + 0.65 * random() * random() * 2; }
    gust += (aim - gust) * 0.004;
    n[i] = (random() * 2 - 1) * gust * shape(i / sr);
  }
  highpass(highpass(n, low, sr), low, sr); lowpass(n, high, sr);
  for (let i = 0; i < n.length; i++) x[i] += n[i];
}

function crack(sr, random) {
  const x = new Float32Array(Math.floor(sr * 1.25));
  // the stem goes at once, in two or three breaks close upon each other
  for (const [t, size] of [[0.002, 1], [0.018 + 0.03 * random(), 0.75], [0.07 + 0.06 * random(), 0.5]]) {
    const at = Math.floor(t * sr), long = Math.floor(sr * 0.012);
    for (let i = 0; i < long; i++) x[at + i] += size * 1.7 * (random() * 2 - 1) * Math.exp(-i / (sr * 0.0028));
  }
  fibres(x, sr, random, 0.03, 210, 0.26, 1.15);
  const y = stem(x, sr, random, 0.72 + 0.25 * random());
  // and the blow of it through the whole tree
  const thump = new Float32Array(x.length); for (let i = 0; i < thump.length; i++) thump[i] = (random() * 2 - 1) * Math.exp(-i / (sr * 0.055));
  lowpass(lowpass(thump, 150, sr), 220, sr); for (let i = 0; i < y.length; i++) y[i] += thump[i] * 2.1;
  return y;
}

// A stem leaning past what it can bear: it creaks, faster and faster, before it lets go.
function strain(sr, random) {
  const x = new Float32Array(Math.floor(sr * 1.5));
  let t = 0.02, pace = 17 + 9 * random();
  while (t < 1.35) {
    const at = Math.floor(t * sr), size = (0.18 + 0.4 * t) * (0.5 + random());
    for (let i = 0; i < sr * 0.0016; i++) if (at + i < x.length) x[at + i] += size * (random() * 2 - 1);
    pace *= 1.012 + 0.02 * random(); t += (0.75 + 0.5 * random()) / Math.min(150, pace);
  }
  fibres(x, sr, random, 0.5, 26, 0.6, 0.7);
  return highpass(stem(x, sr, random, 0.62 + 0.2 * random()), 110, sr);
}

function thud(sr, random) {
  const x = new Float32Array(Math.floor(sr * 1.7)), low = new Float32Array(x.length);
  // the stem strikes, and once more as it settles; soft ground takes the rest
  const again = 0.21 + 0.12 * random();
  for (let i = 0; i < low.length; i++) {
    const t = i / sr, u = t - again;
    low[i] = (random() * 2 - 1) * (Math.exp(-t / 0.1) * Math.min(1, t / 0.004) + (u > 0 ? 0.34 * Math.exp(-u / 0.07) * Math.min(1, u / 0.004) : 0));
  }
  const deep = Float32Array.from(low);
  lowpass(lowpass(lowpass(deep, 72, sr), 95, sr), 130, sr); highpass(deep, 24, sr);
  const body = Float32Array.from(low); lowpass(lowpass(body, 310, sr), 420, sr); highpass(body, 85, sr);
  // limbs snapping under it, all in the first half second
  const limbs = new Float32Array(x.length); fibres(limbs, sr, random, 0.0, 120, 0.15, 0.8);
  const wood = stem(limbs, sr, random, 1.15);
  leaves(x, sr, random, (t) => 0.55 * Math.min(1, t / 0.02) * (0.75 * Math.exp(-t / 0.16) + 0.25 * Math.exp(-t / 0.55)), 900, 6200);
  for (let i = 0; i < x.length; i++) x[i] += deep[i] * 15 + body[i] * 8.5 + wood[i] * 1.1;
  return x;
}

function rustle(sr, random) {
  const x = new Float32Array(Math.floor(sr * 1.15)), top = 0.05 + 0.08 * random();
  leaves(x, sr, random, (t) => Math.min(1, t / top) * Math.exp(-Math.max(0, t - top) / 0.26), 1100, 7600);
  const twigs = new Float32Array(x.length); fibres(twigs, sr, random, 0.01, 46, 0.2, 0.5);
  const wood = stem(twigs, sr, random, 1.9);
  for (let i = 0; i < x.length; i++) x[i] += wood[i] * 0.5;
  return x;
}

export const TREE_SOUND_TABLE = {
  tree_crack: { gen: crack, n: 5, sr: 32000, peak: 0.92, bus: 'world', max: 6, pri: 7, shuffle: 1 },
  tree_strain: { gen: strain, n: 3, sr: 32000, peak: 0.5, bus: 'world', max: 3, pri: 5, shuffle: 1 },
  tree_thud: { gen: thud, n: 4, sr: 32000, peak: 0.95, bus: 'world', max: 5, pri: 7, shuffle: 1 },
  tree_rustle: { gen: rustle, n: 5, sr: 32000, peak: 0.5, bus: 'world', max: 6, pri: 3, shuffle: 1 },
};

export function renderTreeSound(name, variant = 0) {
  const def = TREE_SOUND_TABLE[name];
  if (!def) return null;
  let lot = Math.imul((variant % def.n) + 1, 0x9e3779b1);
  for (let i = 0; i < name.length; i++) lot = Math.imul(lot ^ name.charCodeAt(i), 0x01000193);
  const random = () => {
    lot = (lot + 0x6d2b79f5) | 0;
    let t = Math.imul(lot ^ (lot >>> 15), 1 | lot);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const x = def.gen(def.sr, random), out = Math.floor(def.sr * 0.03);
  let peak = 1e-6;
  for (let i = 0; i < out; i++) x[x.length - 1 - i] *= i / out;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let i = 0; i < x.length; i++) x[i] *= def.peak / peak;
  return { sr: def.sr, ch: [x], loop: false };
}
