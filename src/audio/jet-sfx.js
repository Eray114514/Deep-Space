// The jets of the suit as they are heard from inside the helmet: a valve, the
// hard push of a kick, the roar of a held burn, and the cough when it runs dry.
const TAU = Math.PI * 2;
const noise = (n, random) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = random() * 2 - 1; return x; };
// one band out of a noise, its middle moving from one pitch to another
function band(x, sr, from, to, q, curve = 1) {
  let low = 0, mid = 0; const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const hz = from * (to / from) ** ((i / x.length) ** curve), k = 2 * Math.sin(Math.PI * Math.min(hz, sr / 6) / sr);
    low += k * mid; const high = x[i] - low - mid / q; mid += k * high; y[i] = mid;
  }
  return y;
}
function seam(x, over) { const n = x.length - over, y = x.slice(0, n); for (let i = 0; i < over; i++) { const k = i / over; y[i] = x[i] * Math.sqrt(k) + x[n + i] * Math.sqrt(1 - k); } return y; }

function kick(sr, random) {
  const n = Math.floor(sr * 0.72), out = new Float32Array(n), own = 0.94 + 0.12 * random();
  const roar = band(noise(n, random), sr, 420 * own, 150, 0.9), hiss = band(noise(n, random), sr, 3300 * own, 900, 0.8, 0.6), air = band(noise(n, random), sr, 1500 * own, 520, 0.7, 0.7);
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, open = 1 - Math.exp(-t / 0.006), hz = 46 + 62 * Math.exp(-t / 0.05); turn += TAU * hz / sr;
    out[i] = open * (0.95 * Math.sin(turn) * Math.exp(-t / 0.085) + 1.25 * roar[i] * Math.exp(-t / 0.17) + 0.42 * hiss[i] * Math.exp(-t / 0.11) + 0.62 * air[i] * Math.exp(-t / 0.2));
    if (t < 0.012) out[i] += 0.4 * Math.sin(TAU * 2700 * own * t) * Math.exp(-t / 0.0025);
  }
  for (let i = 0; i < n; i++) out[i] = Math.tanh(1.5 * out[i]);
  return out;
}
function burn(sr, random) {
  const over = Math.floor(sr * 0.4), n = sr * 3 + over, deep = band(noise(n, random), sr, 135, 135, 0.8), body = band(noise(n, random), sr, 520, 520, 0.6), hiss = band(noise(n, random), sr, 2600, 2600, 0.6), slow = band(noise(n, random), sr, 7, 7, 1.2);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.tanh((1.5 * deep[i] + 0.75 * body[i] + 0.24 * hiss[i]) * (1 + 1.6 * slow[i]) * (1 + 0.14 * Math.sin(TAU * 41 * i / sr) + 0.08 * Math.sin(TAU * 67 * i / sr)));
  return seam(x, over);
}
function cough(sr, random) {
  const n = Math.floor(sr * 0.5), x = new Float32Array(n), air = band(noise(n, random), sr, 900, 380, 0.8);
  for (const [at, loud] of [[0, 1], [0.09 + 0.02 * random(), 0.7], [0.17 + 0.03 * random(), 0.42]]) for (let i = Math.floor(at * sr); i < n; i++) { const t = i / sr - at; x[i] += loud * (air[i] * Math.exp(-t / 0.035) + 0.5 * Math.sin(TAU * 74 * t) * Math.exp(-t / 0.03)) * (1 - Math.exp(-t / 0.002)); }
  return x;
}

export const JET_SOUND_TABLE = {
  suit_kick: { gen: kick, n: 3, sr: 32000, peak: 0.85, max: 3, shuffle: 1 },
  suit_burn: { gen: burn, n: 1, sr: 24000, peak: 0.6, loop: 1 },
  suit_cough: { gen: cough, n: 2, sr: 24000, peak: 0.6, max: 2, shuffle: 1 },
};

export function renderJetSound(name, variant = 0) {
  const def = JET_SOUND_TABLE[name]; if (!def) return null;
  let lot = Math.imul((variant % def.n) + 1, 0x9e3779b1); for (let i = 0; i < name.length; i++) lot = Math.imul(lot ^ name.charCodeAt(i), 0x01000193);
  const random = () => { lot = (lot + 0x6d2b79f5) | 0; let t = Math.imul(lot ^ (lot >>> 15), 1 | lot); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const x = def.gen(def.sr, random); let peak = 1e-6;
  if (!def.loop) { const out = Math.floor(def.sr * 0.03); for (let i = 0; i < out; i++) x[x.length - 1 - i] *= i / out; }
  for (const v of x) peak = Math.max(peak, Math.abs(v)); for (let i = 0; i < x.length; i++) x[i] *= def.peak / peak;
  return { sr: def.sr, ch: [x], loop: !!def.loop };
}
