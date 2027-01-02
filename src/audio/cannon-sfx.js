// The ship's gun as the hull carries it inside: a slug leaves the rail. A dull blow low in the
// frame, the snap of the field letting go, and the plates of that side answering. No bang: there
// is no air to make one, and no whistle either.
const TAU = Math.PI * 2;
function low(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] = y; } return x; }
function high(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] -= y; } return x; }

function shot(sr, random) {
  const n = Math.floor(sr * .62), out = new Float32Array(n), snap = new Float32Array(n), air = new Float32Array(n);
  const from = 128 + 14 * random(), to = 41 + 4 * random();
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    phase += TAU * (to + (from - to) * Math.exp(-t / .030)) / sr;
    out[i] = Math.sin(phase) * Math.min(1, t / .0012) * Math.exp(-t / .115) * 1.15;
    snap[i] = (random() * 2 - 1) * Math.exp(-t / .0026);
    air[i] = (random() * 2 - 1) * Math.min(1, t / .004) * Math.exp(-t / .052);
  }
  // the plates: short tones, none of them a note
  for (let k = 0; k < 11; k++) {
    const hz = 170 * (1900 / 170) ** ((k + random()) / 11), r = Math.exp(-1 / (.040 * (170 / hz) ** .4 * sr)), a = 2 * r * Math.cos(TAU * hz / sr), b = -r * r, g = (1 - r) * 2 * (.5 + random());
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) { const y = g * snap[i] * 9 + a * y1 + b * y2; y2 = y1; y1 = y; out[i] += y * .32; }
  }
  low(high(air, 190, sr), 1500, sr); low(snap, 5200, sr);
  for (let i = 0; i < n; i++) out[i] = Math.tanh((out[i] + air[i] * .55 + snap[i] * .30) * 1.5);
  return out;
}

export const CANNON_SOUND_TABLE = { cannon_shot: { gen: shot, n: 5, sr: 32000, peak: .9, bus: 'near', max: 6, pri: 7, shuffle: 1 } };

export function renderCannonSound(name, variant = 0) {
  const def = CANNON_SOUND_TABLE[name];
  if (!def) return null;
  let lot = Math.imul((variant % def.n) + 1, 0x9e3779b1);
  const random = () => { lot = (lot + 0x6d2b79f5) | 0; let t = Math.imul(lot ^ (lot >>> 15), 1 | lot); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const x = def.gen(def.sr, random), end = Math.floor(def.sr * .05);
  let peak = 1e-6;
  for (let i = 0; i < end; i++) x[x.length - 1 - i] *= i / end;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] *= def.peak / peak;
  return { sr: def.sr, ch: [x], loop: false };
}
