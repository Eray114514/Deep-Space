// ARGALI and the hoist as they are heard: six hub motors under load, lugs on the
// ground, an air spring at its stop, a door on its ram, line running off a drum.
const TAU = Math.PI * 2;
function lowpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] = y; } return x; }
function highpass(x, hz, sr) { const k = 1 - Math.exp(-TAU * hz / sr); let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * k; x[i] -= y; } return x; }
function ring(from, to, hz, decay, gain, sr) {
  const r = Math.exp(-1 / (decay * sr)), a = 2 * r * Math.cos(TAU * hz / sr), b = -r * r, g = gain * (1 - r) * 2;
  let y1 = 0, y2 = 0;
  for (let i = 0; i < from.length; i++) { const y = g * from[i] + a * y1 + b * y2; y2 = y1; y1 = y; to[i] += y; }
}
const noise = (n, random) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = random() * 2 - 1; return x; };
// the end of a loop laid over its beginning
function seam(x, over) { const n = x.length - over, y = x.slice(0, n); for (let i = 0; i < over; i++) { const k = i / over; y[i] = x[i] * Math.sqrt(k) + x[n + i] * Math.sqrt(1 - k); } return y; }

// Whole turns to the loop, so it closes by itself. Two gear meshes, the poles of
// the motors, and none of the six quite alike.
function motor(sr, random) {
  const long = 2, n = sr * long, x = new Float32Array(n);
  const parts = [[52, .55], [104, .42], [156, .20], [208, .26], [312, .16], [416, .13], [624, .10], [832, .055], [1248, .035], [1664, .018]];
  for (let m = 0; m < 6; m++) for (const [hz, loud] of parts) {
    const f = (Math.round(hz * long * (1 + (random() - .5) * .012)) || 1) / long, p = random() * TAU, wob = Math.round(1 + random() * 5) / long, wp = random() * TAU, deep = .12 + .2 * random();
    for (let i = 0; i < n; i++) { const t = i / sr; x[i] += loud / 6 * Math.sin(TAU * f * t + p + .3 * Math.sin(TAU * wob * t + wp)) * (1 + deep * Math.sin(TAU * wob * 2 * t + wp)); }
  }
  return x;
}
function whine(sr, random) {
  const long = 1, n = sr * long, x = new Float32Array(n);
  for (const [hz, loud] of [[1180, .5], [1187, .35], [2360, .22], [3540, .10], [1770, .12]]) { const p = random() * TAU; for (let i = 0; i < n; i++) x[i] += loud * Math.sin(TAU * hz * i / sr + p) * (1 + .15 * Math.sin(TAU * 6 * i / sr)); }
  return x;
}
// Lugs coming down one after another, and what they press aside.
function roll(sr, random) {
  const over = Math.floor(sr * .25), n = sr * 2 + over, x = lowpass(noise(n, random), 520, sr);
  highpass(x, 60, sr);
  for (let i = 0; i < n; i++) x[i] *= .55 + .45 * Math.sin(TAU * 19 * i / sr) * Math.sin(TAU * 2.5 * i / sr);
  const grit = noise(n, random); for (let i = 0; i < n; i++) grit[i] *= random() < .012 ? 1 : .03; highpass(lowpass(grit, 5200, sr), 900, sr);
  for (let i = 0; i < n; i++) x[i] = x[i] * 2.2 + grit[i] * 1.6;
  return seam(x, over);
}
function gravel(sr, random) {
  const over = Math.floor(sr * .25), n = sr * 2 + over, hits = new Float32Array(n), x = new Float32Array(n);
  for (let t = 0; t < n / sr;) { t += -Math.log(1 - random()) / 160; const at = Math.floor(t * sr), size = .1 + .9 * random() ** 4, long = Math.floor(sr * (.0006 + .003 * random())); for (let i = 0; i < long && at + i < n; i++) hits[at + i] += size * (random() * 2 - 1) * (1 - i / long); }
  for (const [hz, d, g] of [[420, .008, 1.4], [980, .005, 1.8], [2300, .003, 2], [4100, .002, 1.4]]) ring(hits, x, hz, d, g, sr);
  return seam(x, over);
}
// Water driven aside: it hisses where it is torn, and gurgles where the air it took down comes up again.
function wash(sr, random) {
  const over = Math.floor(sr * .5), n = sr * 4 + over, x = highpass(lowpass(noise(n, random), 1900, sr), 240, sr), deep = lowpass(noise(n, random), 240, sr), heave = lowpass(lowpass(noise(n, random), 3, sr), 3, sr);
  let most = 1e-6; for (const v of heave) most = Math.max(most, Math.abs(v));
  for (let i = 0; i < n; i++) x[i] = (x[i] * .75 + deep[i] * 1.6) * (.72 + .5 * heave[i] / most);
  for (let t = 0; t < n / sr;) {
    t += -Math.log(1 - random()) / 70; const at = Math.floor(t * sr), hz = 340 * 6 ** (random() ** 1.3), ring_ = .004 + 5 / hz, loud = .30 * random() ** 2 * (400 / hz) ** .35, long = Math.floor(sr * ring_ * 5);
    for (let i = 0; i < long && at + i < n; i++) { const s = i / sr; x[at + i] += loud * Math.min(1, s / .0012) * Math.exp(-s / ring_) * Math.sin(TAU * hz * s * (1 + 1.6 * s / ring_ * .06)); }
  }
  return seam(x, over);
}
function thump(sr, random) {
  const n = Math.floor(sr * .7), x = noise(n, random); for (let i = 0; i < n; i++) x[i] *= Math.exp(-i / (sr * .035));
  const y = new Float32Array(n); for (const [hz, d, g] of [[46, .09, 7], [83, .06, 4], [171, .04, 1.8], [390, .022, .8], [1240, .012, .3]]) ring(x, y, hz * (.94 + .12 * random()), d, g, sr);
  return y;
}
function creak(sr, random) {
  const n = Math.floor(sr * .55), x = new Float32Array(n); let t = .01, pace = 60 + 60 * random();
  while (t < .45) { const at = Math.floor(t * sr); for (let i = 0; i < 30 && at + i < n; i++) x[at + i] += (random() * 2 - 1) * Math.sin(Math.PI * t / .46); pace *= .985 + .04 * random(); t += 1 / pace; }
  const y = new Float32Array(n); for (const [hz, d, g] of [[310, .02, 2], [720, .014, 2], [1650, .008, 1.5]]) ring(x, y, hz * (.9 + .2 * random()), d, g, sr);
  return y;
}
// A ram fills, the seal lets go, the leaf swings.
function door(sr, random) {
  const n = Math.floor(sr * 1.15), x = new Float32Array(n), hiss = highpass(lowpass(noise(n, random), 6200, sr), 1200, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr, k = Math.min(1, t / .1) * Math.min(1, Math.max(0, .95 - t) / .2), f = 96 + 60 * Math.min(1, t / .3) - 40 * Math.max(0, t - .7);
    x[i] = hiss[i] * (.8 * Math.exp(-t / .11) + .10 * k) + k * (.20 * Math.sin(TAU * f * t) + .09 * Math.sin(TAU * f * 3.02 * t) + .05 * Math.sin(TAU * f * 7.1 * t));
  }
  const click = new Float32Array(n), body = new Float32Array(n); for (const [t, s] of [[.004, 1], [.93, .8]]) for (let i = 0; i < 90; i++) click[Math.floor(t * sr) + i] += s * (random() * 2 - 1) * (1 - i / 90);
  for (const [hz, d, g] of [[240, .03, 3], [610, .02, 2.4], [1500, .012, 1.6]]) ring(click, body, hz, d, g, sr);
  for (let i = 0; i < n; i++) x[i] += body[i];
  return x;
}
function shut(sr, random) { const x = thump(sr, random), n = noise(x.length, random); for (let i = 0; i < n.length; i++) n[i] *= Math.exp(-i / (sr * .012)) ; const y = new Float32Array(x.length); for (const [hz, d, g] of [[520, .02, 2], [1320, .012, 1.4]]) ring(n, y, hz, d, g, sr); let a = 0; for (const v of x) a = Math.max(a, Math.abs(v)); for (let i = 0; i < x.length; i++) y[i] += x[i] / a * .8; return y; }
function winch(sr, random) {
  const long = 1, n = sr * long, x = new Float32Array(n), rough = lowpass(noise(n, random), 1400, sr);
  for (let i = 0; i < n; i++) { const t = i / sr, tooth = (t * 38) % 1; x[i] = .30 * Math.sin(TAU * 76 * t) + .22 * Math.sin(TAU * 228 * t) + .13 * Math.sin(TAU * 684 * t) * (1 - tooth) + rough[i] * (.4 + 1.2 * Math.exp(-tooth * 9)); }
  return x;
}
function hook(sr, random) {
  const n = Math.floor(sr * .9), hit = new Float32Array(n), x = new Float32Array(n);
  for (const [t, s] of [[.002, 1], [.045 + .02 * random(), .6], [.13, .25]]) for (let i = 0; i < 60; i++) hit[Math.floor(t * sr) + i] += s * (random() * 2 - 1) * (1 - i / 60);
  for (const [hz, d, g] of [[640, .10, 1.4], [1490, .13, 1.6], [2330, .09, 1.2], [3710, .06, .8], [180, .04, 2]]) ring(hit, x, hz * (.97 + .06 * random()), d, g, sr);
  return x;
}

export const ROVER_SOUND_TABLE = {
  rover_motor: { gen: motor, n: 1, sr: 24000, peak: .5, loop: 1 },
  rover_whine: { gen: whine, n: 1, sr: 24000, peak: .5, loop: 1 },
  rover_roll: { gen: roll, n: 1, sr: 24000, peak: .7, loop: 1 },
  rover_gravel: { gen: gravel, n: 1, sr: 24000, peak: .7, loop: 1 },
  rover_wash: { gen: wash, n: 1, sr: 24000, peak: .7, loop: 1 },
  rover_winch: { gen: winch, n: 1, sr: 24000, peak: .5, loop: 1 },
  rover_thump: { gen: thump, n: 4, sr: 24000, peak: .9, max: 4, shuffle: 1 },
  rover_creak: { gen: creak, n: 4, sr: 24000, peak: .4, max: 3, shuffle: 1 },
  rover_door: { gen: door, n: 1, sr: 32000, peak: .5, max: 2 },
  rover_shut: { gen: shut, n: 2, sr: 32000, peak: .7, max: 2 },
  rover_hook: { gen: hook, n: 3, sr: 32000, peak: .5, max: 4, shuffle: 1 },
};

export function renderRoverSound(name, variant = 0) {
  const def = ROVER_SOUND_TABLE[name];
  if (!def) return null;
  let lot = Math.imul((variant % def.n) + 1, 0x9e3779b1);
  for (let i = 0; i < name.length; i++) lot = Math.imul(lot ^ name.charCodeAt(i), 0x01000193);
  const random = () => { lot = (lot + 0x6d2b79f5) | 0; let t = Math.imul(lot ^ (lot >>> 15), 1 | lot); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const x = def.gen(def.sr, random);
  let peak = 1e-6;
  if (!def.loop) { const out = Math.floor(def.sr * .02); for (let i = 0; i < out; i++) x[x.length - 1 - i] *= i / out; }
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let i = 0; i < x.length; i++) x[i] *= def.peak / peak;
  return { sr: def.sr, ch: [x], loop: !!def.loop };
}
