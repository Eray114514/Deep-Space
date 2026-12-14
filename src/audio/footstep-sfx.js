// Offline 44.1 kHz stereo procedural footstep synthesizers.
//
// Matches the `{ sr, ch, loop }` contract of `renderSound` in `sfx-generators.js`.
// Every surface models a heavy rubber-soled exploration boot (grounded broadband
// heel contact, seamlessly blended forefoot sole settle, faint suit/leather
// micro-movement, and heavily damped surface-specific texture) with zero
// bell/anvil ringing.

const TAU = Math.PI * 2;
const SR_STEP = 44100;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makePrng(seed) {
  let t = seed >>> 0;
  const next = () => {
    t = (t + 0x6d2b79f5) | 0;
    let e = Math.imul(t ^ (t >>> 15), 1 | t);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  return next;
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeBuf(sr, seconds) {
  return new Float32Array(Math.max(1, Math.round(sr * seconds)));
}

function whiteNoise(len, rng) {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = rng() * 2 - 1;
  return out;
}

function pinkNoise(len, rng) {
  const out = new Float32Array(len);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let peak = 1e-6;
  for (let i = 0; i < len; i++) {
    const w = rng() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    out[i] = v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  const s = 1 / peak;
  for (let i = 0; i < len; i++) out[i] *= s;
  return out;
}

function brownNoise(len, rng) {
  const out = new Float32Array(len);
  let acc = 0;
  let peak = 1e-6;
  for (let i = 0; i < len; i++) {
    acc = acc * 0.975 + (rng() * 2 - 1) * 0.08;
    out[i] = acc;
    const a = Math.abs(acc);
    if (a > peak) peak = a;
  }
  const s = 1 / peak;
  for (let i = 0; i < len; i++) out[i] *= s;
  return out;
}

// Zero-delay-feedback State Variable Filter (0=LP, 1=HP, 2=BP).
const SVF_LP = 0;
const SVF_HP = 1;
const SVF_BP = 2;

function svf(buf, sr, mode, f0, q = 0.707, f1 = 0, sweepDur = 0) {
  const n = buf.length;
  const k = 1 / Math.max(0.08, q);
  const nyq = sr * 0.45;
  const sweeping = f1 > 0 && sweepDur > 0;
  const decay = sweeping ? Math.exp(-7 / (sr * sweepDur)) : 1;
  let ic1 = 0, ic2 = 0, g = 0, a1 = 0, a2 = 0, a3 = 0;
  let df = sweeping ? f0 - f1 : 0;

  const setFreq = (hz) => {
    g = Math.tan((Math.PI * clamp(hz, 16, nyq)) / sr);
    a1 = 1 / (1 + g * (g + k));
    a2 = g * a1;
    a3 = g * a2;
  };
  setFreq(f0);

  for (let i = 0; i < n; i++) {
    if (sweeping && (i & 15) === 0) {
      setFreq(f1 + df);
      df *= decay;
    }
    const v3 = buf[i] - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    buf[i] = mode === SVF_LP ? v2
      : mode === SVF_HP ? buf[i] - k * v1 - v2
      : k * v1;
  }
  return buf;
}

function peakAbs(buf) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > m) m = a;
  }
  return m;
}

function normalize(buf, target = 1) {
  const p = peakAbs(buf);
  if (p > 1e-7) {
    const g = target / p;
    for (let i = 0; i < buf.length; i++) buf[i] *= g;
  }
  return buf;
}

function softClip(buf, drive = 1.12) {
  const inv = 1 / Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive) * inv;
  return buf;
}

function applyEnvelope(buf, sr, attack, decay) {
  const att = Math.max(1e-4, attack);
  const dec = Math.max(1e-4, decay);
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    buf[i] *= (1 - Math.exp(-t / att)) * Math.exp(-t / dec);
  }
  return buf;
}

function fadeEdges(buf, sr, fadeIn = 0.001, fadeOut = 0.016) {
  const nIn = Math.min(buf.length >> 1, Math.round(fadeIn * sr));
  const nOut = Math.min(buf.length >> 1, Math.round(fadeOut * sr));
  for (let i = 0; i < nIn; i++) buf[i] *= i / nIn;
  for (let i = 0; i < nOut; i++) {
    const k = i / nOut;
    buf[buf.length - 1 - i] *= k * k;
  }
  return buf;
}

function mixInto(dst, src, sr, offsetSec, gain = 1) {
  const off = Math.round(offsetSec * sr);
  const end = Math.min(src.length, dst.length - off);
  for (let i = Math.max(0, -off); i < end; i++) dst[off + i] += src[i] * gain;
  return dst;
}

// Filtered noise burst with smooth attack-decay envelope.
// `color`: 'brown' | 'pink' | 'white'
function noiseLayer(sr, rng, dur, attack, decay, {
  color = 'pink', hp = 0, lp = 0, bp = 0, q = 0.8, f1 = 0, sweep = 0, modHz = 0,
} = {}) {
  const len = Math.max(1, Math.round(sr * dur));
  const buf = color === 'brown' ? brownNoise(len, rng)
    : color === 'white' ? whiteNoise(len, rng)
    : pinkNoise(len, rng);
  if (hp) svf(buf, sr, SVF_HP, hp, 0.707);
  if (lp) svf(buf, sr, SVF_LP, lp, 0.707, f1, sweep);
  if (bp) svf(buf, sr, SVF_BP, bp, q, f1, sweep);
  if (modHz > 0) {
    const stepSamples = Math.max(12, Math.round(sr / modHz));
    let cur = rng.range(0.55, 1.0);
    let target = cur;
    const smooth = 1 - Math.exp(-1 / (stepSamples * 0.45));
    for (let i = 0; i < len; i++) {
      if (i % stepSamples === 0) target = rng.range(0.28, 1.0);
      cur += (target - cur) * smooth;
      buf[i] *= cur;
    }
  }
  applyEnvelope(buf, sr, attack, decay);
  return normalize(buf, 1);
}

// Restrained sub-floor impact weight (very fast decay, low pitch, never kick-drummy).
function subWeight(sr, dur, fStart, fEnd, pitchTau, ampTau, attack = 0.003) {
  const buf = makeBuf(sr, dur);
  let phase = 0;
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    const f = fEnd + (fStart - fEnd) * Math.exp(-t / pitchTau);
    phase += (TAU * f) / sr;
    buf[i] = Math.sin(phase) * (1 - Math.exp(-t / attack)) * Math.exp(-t / ampTau);
  }
  return normalize(buf, 1);
}

// Stochastic micro-grain scatter (grit, pebbles, sand grains, snow crystals).
function grainScatter(sr, rng, dur, count, {
  start = 0,
  spreadPow = 1.35,
  minGrain = 0.0007,
  maxGrain = 0.0026,
  hp = 0,
  lp = 0,
  bp = 0,
  q = 0.9,
  ampDecay = 0.05,
} = {}) {
  const buf = makeBuf(sr, dur);
  const avail = Math.max(0.006, dur - start - maxGrain);
  for (let k = 0; k < count; k++) {
    const t0 = start + avail * Math.pow(rng(), spreadPow);
    const off = Math.round(t0 * sr);
    const gLen = Math.max(4, Math.round(rng.range(minGrain, maxGrain) * sr));
    const amp = rng.range(0.30, 0.95) * (ampDecay > 0 ? Math.exp(-(t0 - start) / ampDecay) : 1);
    const polarity = rng() < 0.5 ? -1 : 1;
    for (let i = 0; i < gLen && off + i < buf.length; i++) {
      const u = i / gLen;
      const win = Math.sin(Math.PI * u) * Math.exp(-2.6 * u);
      buf[off + i] += ((rng() * 2 - 1) * 0.78 + polarity * 0.22) * amp * win;
    }
  }
  if (hp) svf(buf, sr, SVF_HP, hp, 0.707);
  if (lp) svf(buf, sr, SVF_LP, lp, 0.707);
  if (bp) svf(buf, sr, SVF_BP, bp, q);
  return normalize(buf, 1);
}

// Diffuse stereo early-reflection / hall air tail (velvet-style dense dark bounces).
function addDiffuseRoom(mono, sr, rng, {
  taps = 24,
  minDelay = 0.016,
  maxDelay = 0.155,
  decayTau = 0.058,
  wetLevel = 0.13,
  lpHz = 780,
  hpHz = 175,
} = {}) {
  const L = Float32Array.from(mono);
  const R = Float32Array.from(mono);
  const wetL = new Float32Array(mono.length);
  const wetR = new Float32Array(mono.length);
  const span = maxDelay - minDelay;
  for (let k = 0; k < taps; k++) {
    const u = (k + rng.range(0.15, 0.85)) / taps;
    const dL = minDelay + u * span;
    const dR = minDelay + clamp(u + rng.range(-0.04, 0.04), 0, 1) * span;
    const env = Math.exp(-(dL - minDelay) / decayTau);
    const signL = rng() < 0.5 ? -1 : 1;
    const signR = rng() < 0.5 ? -1 : 1;
    const g = (wetLevel / Math.sqrt(taps)) * env * rng.range(0.7, 1.3);
    mixInto(wetL, mono, sr, dL, g * signL);
    mixInto(wetR, mono, sr, dR, g * signR);
  }
  svf(wetL, sr, SVF_HP, hpHz, 0.707);
  svf(wetL, sr, SVF_LP, lpHz, 0.707);
  svf(wetR, sr, SVF_HP, hpHz, 0.707);
  svf(wetR, sr, SVF_LP, lpHz, 0.707);
  for (let i = 0; i < mono.length; i++) {
    L[i] += wetL[i];
    R[i] += wetR[i];
  }
  return [L, R];
}

// Gentle natural stereo micro-width for outdoor footsteps.
function stereoize(mono, sr, rng, { width = 0.055, delayMs = 0.35 } = {}) {
  const L = Float32Array.from(mono);
  const R = Float32Array.from(mono);
  const shift = Math.max(1, Math.round((delayMs * 0.001) * sr));
  const tex = noiseLayer(sr, rng, mono.length / sr, 0.008, 0.04, {
    color: 'pink', hp: 500, lp: 2600,
  });
  for (let i = 0; i < mono.length; i++) {
    const delayed = i >= shift ? mono[i - shift] : 0;
    const diff = (mono[i] - delayed) * width;
    L[i] += diff + tex[i] * 0.012;
    R[i] -= diff + tex[i] * 0.012;
  }
  return [L, R];
}

// Subtle exploration suit / boot-flex cloth rustle.
function addSuitRustle(dst, sr, rng, offset = 0.012, level = 0.055) {
  const cloth = noiseLayer(sr, rng, 0.095, 0.014, 0.030, {
    color: 'pink', hp: 820, lp: 2800, modHz: 110,
  });
  mixInto(dst, cloth, sr, offset, level);
}

// Shared rubber-soled exploration boot contact core:
// Single cohesive footfall (broadband rubber heel strike + close blended
// forefoot sole settle at 18-30 ms so it never reads as a double-tap or drum).
function buildBootCore(sr, rng, dur, {
  tone = 1,
  weight = 0.17,
  attack = 0.0024,
  bodyLp = 520,
  contactBp = 960,
  contactLevel = 0.45,
  scuffBp = 2150,
  scuffLevel = 0.14,
  rollLevel = 0.25,
  rollDelay = 0.024,
} = {}) {
  const mono = makeBuf(sr, dur);

  // Subtle floor coupling weight (fast decay, zero drum pitch)
  mixInto(mono, subWeight(sr, 0.040, 78 * tone, 42 * tone, 0.008, 0.011, attack + 0.0008), 0, weight);

  // Primary rubber heel impact: dense low-mid brown/pink body
  mixInto(mono, noiseLayer(sr, rng, 0.048, attack, 0.014, {
    color: 'brown', hp: 58, lp: bodyLp * tone,
  }), 0, 0.88);

  // Rubber sole contact mid-body
  mixInto(mono, noiseLayer(sr, rng, 0.034, attack * 0.72, 0.0095, {
    color: 'pink', bp: contactBp * tone, q: 0.72,
  }), 0.0005, contactLevel);

  // Dry surface tread micro-scuff
  mixInto(mono, noiseLayer(sr, rng, 0.022, attack * 0.6, 0.0065, {
    color: 'pink', bp: scuffBp * tone, q: 0.85,
  }), 0.0008, scuffLevel);

  // Blended forefoot settle (close enough to feel like one fluid boot roll)
  mixInto(mono, noiseLayer(sr, rng, 0.062, 0.0075, 0.020, {
    color: 'brown', hp: 75, lp: (bodyLp * 1.15) * tone,
  }), rollDelay, rollLevel);
  mixInto(mono, noiseLayer(sr, rng, 0.048, 0.006, 0.015, {
    color: 'pink', bp: (contactBp * 1.45) * tone, q: 0.65, modHz: 180,
  }), rollDelay + 0.003, rollLevel * 0.44);

  addSuitRustle(mono, sr, rng, 0.012, 0.055);
  return mono;
}

// ---------------------------------------------------------------------------
// Surface generators (8 organic variants per walking surface)
// ---------------------------------------------------------------------------

// 1. Massive coated hangar flight deck (Tianque A01 main bay).
// Heavy solid floor: grounded dry rubber boot step + dark, diffuse hall air.
function genStepHangar(sr, rng, variant) {
  const tone = 0.96 + ((variant * 37) % 11) * 0.007 + rng.range(-0.014, 0.014);
  const mono = buildBootCore(sr, rng, 0.26, {
    tone,
    weight: 0.16,
    attack: rng.range(0.0020, 0.0030),
    bodyLp: 520,
    contactBp: 940,
    contactLevel: 0.46,
    scuffBp: 2100,
    scuffLevel: 0.13,
    rollLevel: 0.24,
    rollDelay: rng.range(0.021, 0.031),
  });

  // Subtle anti-slip floor grit under sole
  mixInto(mono, grainScatter(sr, rng, 0.065, 3 + (variant % 3), {
    start: 0.004, spreadPow: 1.5, minGrain: 0.0006, maxGrain: 0.0018,
    bp: 1850 * tone, q: 0.8, ampDecay: 0.025,
  }), 0.002, 0.08);

  softClip(mono, 1.10);
  svf(mono, sr, SVF_HP, 44, 0.707);
  svf(mono, sr, SVF_LP, 4000, 0.65);

  return addDiffuseRoom(mono, sr, rng, {
    taps: 28,
    minDelay: 0.018,
    maxDelay: 0.170,
    decayTau: 0.064,
    wetLevel: 0.145,
    lpHz: 760,
    hpHz: 170,
  });
}

// 2. Enclosed composite deck (A01 cargo warehouse & HALCYON VII living cabin/cockpit).
// Intimate, solidly damped composite deck panel with warm rubber-boot contact.
function genStepDeck(sr, rng, variant) {
  const tone = 0.96 + ((variant * 29) % 11) * 0.007 + rng.range(-0.014, 0.014);
  const mono = buildBootCore(sr, rng, 0.18, {
    tone,
    weight: 0.18,
    attack: rng.range(0.0024, 0.0034),
    bodyLp: 430,
    contactBp: 780,
    contactLevel: 0.36,
    scuffBp: 1850,
    scuffLevel: 0.095,
    rollLevel: 0.22,
    rollDelay: rng.range(0.019, 0.029),
  });

  // Warm damped composite deck-panel body (broadband, decays in 13 ms, zero ring)
  mixInto(mono, noiseLayer(sr, rng, 0.042, 0.0020, 0.014, {
    color: 'brown', bp: 205 * tone, q: 1.3,
  }), 0.001, 0.26);

  softClip(mono, 1.10);
  svf(mono, sr, SVF_HP, 45, 0.707);
  svf(mono, sr, SVF_LP, 3300, 0.65);

  return addDiffuseRoom(mono, sr, rng, {
    taps: 14,
    minDelay: 0.009,
    maxDelay: 0.056,
    decayTau: 0.024,
    wetLevel: 0.08,
    lpHz: 680,
    hpHz: 195,
  });
}

// 3. Heavy bolted steel treadplate / cargo bay & aft ramp.
// Boot-dominant with heavily damped thick steel-plate low-mid chestiness and
// crisp dry diamond-plate tread contact. Completely free of bell/anvil clanging.
function genStepMetal(sr, rng, variant) {
  const tone = 0.96 + ((variant * 41) % 11) * 0.007 + rng.range(-0.014, 0.014);
  const mono = buildBootCore(sr, rng, 0.20, {
    tone,
    weight: 0.18,
    attack: rng.range(0.0018, 0.0026),
    bodyLp: 560,
    contactBp: 1120,
    contactLevel: 0.46,
    scuffBp: 2450,
    scuffLevel: 0.16,
    rollLevel: 0.22,
    rollDelay: rng.range(0.020, 0.030),
  });

  // Heavily damped bolted steel deck-plate character: short broadband resonances
  // (decays in 8-18 ms -> reads as thick structural steel plate, never ringing iron)
  mixInto(mono, noiseLayer(sr, rng, 0.052, 0.0016, 0.018, {
    color: 'brown', bp: 168 * tone, q: 1.70,
  }), 0.001, 0.32);
  mixInto(mono, noiseLayer(sr, rng, 0.036, 0.0012, 0.013, {
    color: 'pink', bp: 345 * tone, q: 1.85,
  }), 0.001, 0.22);
  mixInto(mono, noiseLayer(sr, rng, 0.024, 0.0010, 0.0085, {
    color: 'pink', bp: 620 * tone, q: 1.75,
  }), 0.0008, 0.13);

  softClip(mono, 1.12);
  svf(mono, sr, SVF_HP, 45, 0.707);
  svf(mono, sr, SVF_LP, 3900, 0.65);

  return addDiffuseRoom(mono, sr, rng, {
    taps: 16,
    minDelay: 0.012,
    maxDelay: 0.082,
    decayTau: 0.032,
    wetLevel: 0.10,
    lpHz: 840,
    hpHz: 185,
  });
}

// 4. Hard stone / planetary rock / regolith / concrete apron.
// Dry dense boot step + crisp loose mineral grit scatter.
function genStepConcrete(sr, rng, variant) {
  const tone = 0.96 + ((variant * 31) % 11) * 0.007 + rng.range(-0.013, 0.013);
  const mono = buildBootCore(sr, rng, 0.20, {
    tone,
    weight: 0.16,
    attack: rng.range(0.0018, 0.0026),
    bodyLp: 560,
    contactBp: 1120,
    contactLevel: 0.46,
    scuffBp: 2300,
    scuffLevel: 0.14,
    rollLevel: 0.24,
    rollDelay: rng.range(0.021, 0.032),
  });

  // Loose fine mineral grit / pebbles shifting under the sole
  mixInto(mono, grainScatter(sr, rng, 0.125, 6 + (variant % 4), {
    start: 0.007, spreadPow: 1.35, minGrain: 0.0007, maxGrain: 0.0021,
    bp: 2000 * tone, q: 0.75, ampDecay: 0.038,
  }), 0.004, 0.18);

  softClip(mono, 1.10);
  svf(mono, sr, SVF_HP, 42, 0.707);
  svf(mono, sr, SVF_LP, 4100, 0.65);

  return stereoize(mono, sr, rng, { width: 0.055, delayMs: 0.35 });
}

// 5. Lush grass, meadow & woodland floor.
// Cushioned soft soil thump + warm organic grass-blade brush & subtle leaf litter.
function genStepGrass(sr, rng, variant) {
  const tone = 0.96 + ((variant * 23) % 11) * 0.007 + rng.range(-0.013, 0.013);
  const mono = makeBuf(sr, 0.23);

  // Soft earth cushion (gentle attack, warm low end)
  mixInto(mono, subWeight(sr, 0.055, 66 * tone, 36 * tone, 0.014, 0.018, 0.0075), 0, 0.22);
  mixInto(mono, noiseLayer(sr, rng, 0.072, 0.008, 0.024, {
    color: 'brown', hp: 46, lp: 300 * tone,
  }), 0, 0.84);

  // Warm organic grass & foliage brush (heel entry + toe swish)
  mixInto(mono, noiseLayer(sr, rng, 0.105, 0.011, 0.034, {
    color: 'pink', bp: 1120 * tone, q: 0.68, f1: 640 * tone, sweep: 0.09, modHz: 145,
  }), 0.004, 0.40);
  mixInto(mono, noiseLayer(sr, rng, 0.095, 0.016, 0.032, {
    color: 'pink', bp: 2050 * tone, q: 0.72, modHz: 185,
  }), rng.range(0.020, 0.036), 0.20);

  // Subtle organic dry-stem / leaf-litter micro-crackles
  mixInto(mono, grainScatter(sr, rng, 0.145, 6 + (variant % 4), {
    start: 0.010, spreadPow: 1.2, minGrain: 0.0009, maxGrain: 0.0028,
    bp: 1750 * tone, q: 0.75, ampDecay: 0.055,
  }), 0.006, 0.16);

  softClip(mono, 1.08);
  svf(mono, sr, SVF_HP, 38, 0.707);
  svf(mono, sr, SVF_LP, 3300, 0.65);

  return stereoize(mono, sr, rng, { width: 0.07, delayMs: 0.40 });
}

// 6. Loose sand & shoreline beach.
// Soft muffled sink + warm dry granular sand displacement (mid-focused, zero hiss).
function genStepSand(sr, rng, variant) {
  const tone = 0.96 + ((variant * 19) % 11) * 0.007 + rng.range(-0.013, 0.013);
  const mono = makeBuf(sr, 0.24);

  // Soft damped sink into loose sand
  mixInto(mono, subWeight(sr, 0.058, 62 * tone, 35 * tone, 0.015, 0.019, 0.009), 0, 0.20);
  mixInto(mono, noiseLayer(sr, rng, 0.076, 0.009, 0.026, {
    color: 'brown', hp: 48, lp: 290 * tone,
  }), 0, 0.68);

  // Gritty sand displacement shear (warm mid-band sweep + dense micro-grains)
  mixInto(mono, noiseLayer(sr, rng, 0.12, 0.014, 0.036, {
    color: 'pink', bp: 1280 * tone, q: 0.75, f1: 720 * tone, sweep: 0.10, modHz: 180,
  }), 0.006, 0.48);
  mixInto(mono, grainScatter(sr, rng, 0.15, 22 + (variant % 8), {
    start: 0.008, spreadPow: 1.15, minGrain: 0.0007, maxGrain: 0.0022,
    bp: 1900 * tone, q: 0.72, ampDecay: 0.060,
  }), 0.004, 0.36);

  softClip(mono, 1.08);
  svf(mono, sr, SVF_HP, 38, 0.707);
  svf(mono, sr, SVF_LP, 3300, 0.65);

  return stereoize(mono, sr, rng, { width: 0.07, delayMs: 0.40 });
}

// 7. Packed snow & icefield.
// Soft snowpack compression + crisp powdery snow-crystal crunch.
function genStepSnow(sr, rng, variant) {
  const tone = 0.96 + ((variant * 37) % 11) * 0.007 + rng.range(-0.013, 0.013);
  const mono = makeBuf(sr, 0.24);

  // Muffled snow compression weight
  mixInto(mono, subWeight(sr, 0.060, 62 * tone, 35 * tone, 0.016, 0.020, 0.010), 0, 0.18);
  mixInto(mono, noiseLayer(sr, rng, 0.078, 0.011, 0.026, {
    color: 'brown', hp: 48, lp: 270 * tone,
  }), 0, 0.58);

  // Signature crystalline snow crunch (warm-mid fracture cluster + powdery roll)
  mixInto(mono, grainScatter(sr, rng, 0.115, 32 + (variant % 8), {
    start: 0.006, spreadPow: 1.05, minGrain: 0.0009, maxGrain: 0.0028,
    bp: 1260 * tone, q: 1.0, ampDecay: 0.048,
  }), 0.004, 0.68);
  mixInto(mono, grainScatter(sr, rng, 0.13, 22 + (variant % 6), {
    start: 0.014, spreadPow: 1.2, minGrain: 0.0007, maxGrain: 0.0022,
    bp: 2200 * tone, q: 0.8, ampDecay: 0.048,
  }), 0.015, 0.28);
  mixInto(mono, noiseLayer(sr, rng, 0.10, 0.015, 0.030, {
    color: 'pink', bp: 850 * tone, q: 1.1, f1: 560 * tone, sweep: 0.085, modHz: 150,
  }), 0.007, 0.34);

  softClip(mono, 1.10);
  svf(mono, sr, SVF_HP, 38, 0.707);
  svf(mono, sr, SVF_LP, 3500, 0.65);

  return stereoize(mono, sr, rng, { width: 0.07, delayMs: 0.38 });
}

// 8. Shallow water / shoreline wading.
// Submerged cushioned footstep + warm liquid displacement splash + soft droplets.
function genStepWater(sr, rng, variant) {
  const tone = 0.95 + ((variant * 29) % 9) * 0.010 + rng.range(-0.012, 0.012);
  const mono = makeBuf(sr, 0.36);

  // Submerged damped footstep body
  mixInto(mono, subWeight(sr, 0.058, 76 * tone, 42 * tone, 0.015, 0.020, 0.007), 0, 0.18);
  mixInto(mono, noiseLayer(sr, rng, 0.075, 0.008, 0.026, {
    color: 'brown', hp: 58, lp: 360 * tone,
  }), 0, 0.48);

  // Warm wet splash body (mid-band sweeping water surge, modulated like turbulent water)
  mixInto(mono, noiseLayer(sr, rng, 0.25, 0.012, 0.072, {
    color: 'pink', bp: 1080 * tone, q: 0.72, f1: 390 * tone, sweep: 0.16, modHz: 85,
  }), 0.005, 0.84);
  mixInto(mono, noiseLayer(sr, rng, 0.22, 0.018, 0.058, {
    color: 'pink', bp: 2050 * tone, q: 0.68, f1: 1080 * tone, sweep: 0.15, modHz: 130,
  }), 0.014, 0.28);

  // Soft natural water-droplet plops (very restrained liquid tail)
  const drops = 4 + (variant % 3);
  for (let d = 0; d < drops; d++) {
    const f0 = rng.range(520, 1180) * tone;
    const f1 = f0 * rng.range(1.25, 1.55);
    const dur = rng.range(0.010, 0.018);
    const drop = makeBuf(sr, dur);
    let ph = 0;
    for (let i = 0; i < drop.length; i++) {
      const u = i / drop.length;
      const f = f0 * Math.pow(f1 / f0, u);
      ph += (TAU * f) / sr;
      drop[i] = Math.sin(ph) * Math.sin(Math.PI * u);
    }
    mixInto(mono, drop, sr, rng.range(0.035, 0.23), rng.range(0.03, 0.075));
  }

  softClip(mono, 1.10);
  svf(mono, sr, SVF_HP, 44, 0.707);
  svf(mono, sr, SVF_LP, 3500, 0.65);

  return stereoize(mono, sr, rng, { width: 0.10, delayMs: 0.50 });
}

export const FOOTSTEP_SOUND_TABLE = {
  step_hangar:   { gen: genStepHangar,   n: 8, sr: SR_STEP, peak: 0.42, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_deck:     { gen: genStepDeck,     n: 8, sr: SR_STEP, peak: 0.38, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_metal:    { gen: genStepMetal,    n: 8, sr: SR_STEP, peak: 0.40, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_concrete: { gen: genStepConcrete, n: 8, sr: SR_STEP, peak: 0.42, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_grass:    { gen: genStepGrass,    n: 8, sr: SR_STEP, peak: 0.38, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_sand:     { gen: genStepSand,     n: 8, sr: SR_STEP, peak: 0.40, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_snow:     { gen: genStepSnow,     n: 8, sr: SR_STEP, peak: 0.40, bus: 'near', max: 3, pri: 3, shuffle: true },
  step_water:    { gen: genStepWater,    n: 6, sr: SR_STEP, peak: 0.44, bus: 'near', max: 3, pri: 3, shuffle: true },
};

export function renderFootstepSound(name, variant = 0, sampleRate) {
  const def = FOOTSTEP_SOUND_TABLE[name];
  if (!def) return null;
  const sr = sampleRate || def.sr;
  const v = ((variant % def.n) + def.n) % def.n;
  const rng = makePrng(hashSeed(`footstep:${name}:v3`) ^ Math.imul(v + 1, 2654435761));
  const raw = def.gen(sr, rng, v);
  const ch = Array.isArray(raw) ? raw : [raw];
  let peak = 0;
  for (const buf of ch) {
    fadeEdges(buf, sr, 0.001, 0.016);
    const p = peakAbs(buf);
    if (p > peak) peak = p;
  }
  const scale = peak > 1e-7 ? def.peak / peak : 1;
  for (const buf of ch) {
    for (let i = 0; i < buf.length; i++) buf[i] *= scale;
  }
  return { sr, ch, loop: false };
}
