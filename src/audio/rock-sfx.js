// Ice and rock against the hull, as the hull carries it inside: there is no air
// out there to bring it. Four sounds: a stone bursting, a great one that holds,
// what is left of it running along the plates, and single grains.

const TAU = Math.PI * 2;
function lowpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] = y; } return x; }
function highpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] -= y; } return x; }
// Rings one tone of the plates with whatever is in `from`, into `to`.
function ring(from, to, hz, decay, gain, sr) {
  const r = Math.exp(-1 / (decay * sr)), a = 2 * r * Math.cos(TAU * hz / sr), b = -r * r, g = gain * (1 - r) * 2;
  let y1 = 0, y2 = 0;
  for (let i = 0; i < from.length; i++) { const y = g * from[i] + a * y1 + b * y2; y2 = y1; y1 = y; to[i] += y; }
}
const noise = (n, random) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = random() * 2 - 1; return x; };
const add = (x, y, gain) => { for (let i = 0; i < x.length; i++) x[i] += y[i] * gain; return x; };

// Knocks at random moments, ever fewer: `rate` a second at first, falling off over `fade` seconds.
function knocks(n, sr, random, start, rate, fade, sharp) {
  const x = new Float32Array(n);
  for (let t = start; t < n / sr;) {
    const now = rate * Math.exp(-(t - start) / fade);
    if (now < 1.2) break;
    t += -Math.log(1 - random()) / now;
    const at = Math.floor(t * sr), long = Math.max(4, Math.floor(sr * sharp * (.4 + 1.4 * random()))), size = (.12 + .9 * random() ** 4) * (.3 + .7 * Math.exp(-(t - start) / fade));
    for (let i = 0; i < long && at + i < n; i++) x[at + i] += size * (random() * 2 - 1) * (1 - i / long) ** 2;
  }
  return x;
}
// The hull is ribs and plates of many sizes: a crowd of dull, short tones, none of them a note.
function plates(x, sr, random, low, high, count, decay) {
  const out = new Float32Array(x.length);
  for (let i = 0; i < count; i++) {
    const hz = low * (high / low) ** ((i + random()) / count);
    ring(x, out, hz, decay * (low / hz) ** .55 * (.6 + .8 * random()), .5 + random(), sr);
  }
  return out;
}
function boom(n, sr, random, hz, fade) {
  const x = noise(n, random);
  for (let i = 0; i < n; i++) x[i] *= Math.exp(-i / sr / fade) * Math.min(1, i / (sr * .003));
  return highpass(lowpass(lowpass(lowpass(x, hz, sr), hz * 1.3, sr), hz * 2, sr), 22, sr);
}

// A stone goes to pieces on the field: a hard crack, ice splitting, and the body of the blow.
function crack(sr, random) {
  const n = Math.floor(sr * 1.3), hit = new Float32Array(n);
  for (const [t, size] of [[.001, 1], [.009 + .012 * random(), .7], [.03 + .03 * random(), .45]]) {
    const at = Math.floor(t * sr), long = Math.floor(sr * .016);
    for (let i = 0; i < long; i++) hit[at + i] += size * 1.6 * (random() * 2 - 1) * Math.exp(-i / (sr * .0021));
  }
  const split = knocks(n, sr, random, .006, 420, .11, .0009);
  const x = plates(add(hit.slice(), split, .8), sr, random, 240, 3900, 18, .045);
  add(x, highpass(split, 1500, sr), .35);
  add(x, hit, .22);
  return add(x, boom(n, sr, random, 120, .10), 9);
}
// A mountain that holds: the whole frame takes it, and goes on ringing low for a while.
function thud(sr, random) {
  const n = Math.floor(sr * 2.6), blow = noise(n, random);
  for (let i = 0; i < n; i++) blow[i] *= Math.exp(-i / sr / .035);
  const x = plates(blow, sr, random, 41, 420, 16, .42);
  for (let i = 0; i < n; i++) x[i] *= 1 + .25 * Math.sin(i / sr * (17 + 5 * random()));
  add(x, boom(n, sr, random, 62, .24), 15);
  // the plates grind on it before they come free
  const grind = noise(n, random); let grip = 0;
  for (let i = 0; i < n; i++) { const t = i / sr; if (random() < 60 / sr) grip = random(); grind[i] *= grip * Math.min(1, t / .05) * Math.exp(-t / .32); }
  return add(x, lowpass(highpass(plates(grind, sr, random, 180, 1500, 9, .03), 130, sr), 2400, sr), .55);
}
// What is left of it, along the length of the hull.
function rubble(sr, random) {
  const n = Math.floor(sr * 1.9), k = knocks(n, sr, random, .02, 95, .45, .0016);
  const x = plates(k, sr, random, 170, 2600, 15, .05);
  add(x, highpass(k, 900, sr), .3);
  return add(x, boom(n, sr, random, 150, .3), .9);
}
// One grain.
function ping(sr, random) {
  const n = Math.floor(sr * .34), k = new Float32Array(n), long = Math.floor(sr * (.0006 + .0012 * random()));
  for (let i = 0; i < long; i++) k[i] = (random() * 2 - 1) * (1 - i / long);
  const x = plates(k, sr, random, 420 + 300 * random(), 4200, 8, .035);
  return add(x, k, .25);
}

export const ROCK_SOUND_TABLE = {
  rock_crack: { gen: crack, n: 5, sr: 32000, peak: .9, bus: 'world', max: 6, pri: 7, shuffle: 1 },
  rock_thud: { gen: thud, n: 3, sr: 32000, peak: .95, bus: 'world', max: 3, pri: 8, shuffle: 1 },
  rock_rubble: { gen: rubble, n: 4, sr: 32000, peak: .55, bus: 'world', max: 4, pri: 5, shuffle: 1 },
  ice_ping: { gen: ping, n: 7, sr: 32000, peak: .5, bus: 'world', max: 8, pri: 2, shuffle: 1 },
};

export function renderRockSound(name, variant = 0) {
  const def = ROCK_SOUND_TABLE[name];
  if (!def) return null;
  let lot = Math.imul((variant % def.n) + 1, 0x9e3779b1);
  for (let i = 0; i < name.length; i++) lot = Math.imul(lot ^ name.charCodeAt(i), 0x01000193);
  const random = () => {
    lot = (lot + 0x6d2b79f5) | 0;
    let t = Math.imul(lot ^ (lot >>> 15), 1 | lot);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const x = def.gen(def.sr, random), out = Math.floor(def.sr * .04);
  let peak = 1e-6;
  for (let i = 0; i < out; i++) x[x.length - 1 - i] *= i / out;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let i = 0; i < x.length; i++) x[i] *= def.peak / peak;
  return { sr: def.sr, ch: [x], loop: false };
}
