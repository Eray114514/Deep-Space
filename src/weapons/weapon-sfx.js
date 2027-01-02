// Offline 48 kHz stereo PCM of glass, blasts and hits, matching the
// `{ sr, ch, loop }` contract of `renderSound` in `src/audio/sfx-generators.js`.

const TAU = Math.PI * 2;
const SR_DEFAULT = 48000;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Deterministic mulberry32 PRNG & FNV-1a string seed.
function makePrng(seed) {
  let t = seed >>> 0;
  const next = () => {
    t = (t + 0x6d2b79f5) | 0;
    let e = Math.imul(t ^ (t >>> 15), 1 | t);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.int = (a, b) => Math.floor(a + (b - a + 1) * next());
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

function whiteNoise(len, rng) {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = rng() * 2 - 1;
  return out;
}

function brownNoise(len, rng) {
  const out = new Float32Array(len);
  let acc = 0;
  let peak = 1e-6;
  for (let i = 0; i < len; i++) {
    acc = (acc + 0.025 * (rng() * 2 - 1)) / 1.025;
    out[i] = acc;
    const a = Math.abs(acc);
    if (a > peak) peak = a;
  }
  const g = 0.92 / peak;
  for (let i = 0; i < len; i++) out[i] *= g;
  return out;
}

// Zero-delay-feedback State Variable Filter:
// mode: 0 = LP, 1 = HP, 2 = BP, 3 = Peaking
const SVF_LP = 0;
const SVF_HP = 1;
const SVF_BP = 2;
const SVF_PEAK = 3;

function svfFilter(buf, sr, mode, f0, q = 0.707, f1 = 0, sweepDur = 0, peakGain = 0) {
  const n = buf.length;
  const k = 1 / Math.max(0.05, q);
  const nyq = sr * 0.45;
  const sweeping = f1 > 0 && sweepDur > 0;
  const decay = sweeping ? Math.exp(-16 / (sr * sweepDur)) : 1;
  let ic1 = 0, ic2 = 0, g = 0, a1 = 0, a2 = 0, a3 = 0;
  let df = sweeping ? f0 - f1 : 0;

  const setFreq = (hz) => {
    g = Math.tan((Math.PI * clamp(hz, 12, nyq)) / sr);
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
      : mode === SVF_BP ? k * v1
      : buf[i] + peakGain * k * v1;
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

function rmsSlice(buf, start = 0, end = buf.length) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

function scaleInPlace(buf, gain) {
  for (let i = 0; i < buf.length; i++) buf[i] *= gain;
  return buf;
}

function applyADEnv(buf, sr, atk, dec, tailDec = 0, tailMix = 0) {
  const kA = atk > 0 ? Math.exp(-1 / (sr * atk)) : 0;
  const kD = Math.exp(-1 / (sr * Math.max(1e-5, dec)));
  const kT = tailDec > 0 ? Math.exp(-1 / (sr * tailDec)) : 0;
  let a = 1;
  let d = 1 - tailMix;
  let t = tailMix;
  for (let i = 0; i < buf.length; i++) {
    buf[i] *= (1 - a) * (d + t);
    a *= kA;
    d *= kD;
    t *= kT;
  }
  return buf;
}

function mixInto(dst, src, gain = 1, offset = 0) {
  const end = Math.min(src.length, dst.length - offset);
  for (let i = 0; i < end; i++) dst[offset + i] += src[i] * gain;
}

function addModalSine(bufL, sr, offset, hz, dec, gainL, bufR = null, gainR = 0) {
  if (hz > sr * 0.45 || offset >= bufL.length || offset < 0) return;
  const w = (TAU * hz) / sr;
  const r = Math.exp(-1 / (sr * Math.max(1e-5, dec)));
  const a1 = 2 * r * Math.cos(w);
  const a2 = r * r;
  const len = Math.min(bufL.length - offset, Math.ceil(sr * dec * 7));
  let y1 = 0;
  let y0 = Math.sin(w);
  for (let i = 0; i < len; i++) {
    bufL[offset + i] += y0 * gainL;
    if (bufR) bufR[offset + i] += y0 * gainR;
    const yn = a1 * y0 - a2 * y1;
    y1 = y0;
    y0 = yn;
  }
}

function softDrive(buf, drive, normRef) {
  if (normRef <= 1e-9) return buf;
  const invTanh = 1 / Math.tanh(drive);
  const k = drive / normRef;
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * k) * invTanh;
  return buf;
}

function fadeEdges(buf, sr, fadeInSec = 0.0003, fadeOutSec = 0.014) {
  const nIn = Math.min(buf.length, Math.floor(sr * fadeInSec));
  const nOut = Math.min(buf.length, Math.floor(sr * fadeOutSec));
  for (let i = 0; i < nIn; i++) buf[i] *= i / nIn;
  for (let i = 0; i < nOut; i++) buf[buf.length - 1 - i] *= i / nOut;
  return buf;
}

// ------------------------------------------------ Offline Foley Voice Builder
// A procedural voice worked out offline as PCM, in the manner of a WebAudio graph.

function createOfflineVoice(sr, durSec, rng) {
  const len = Math.max(64, Math.floor(sr * durSec));
  const L = new Float32Array(len);
  const R = new Float32Array(len);

  const panGains = (pan = 0) => {
    const p = clamp(pan, -1, 1) * 0.25 + 0.5;
    return [Math.cos(p * Math.PI * 0.5), Math.sin(p * Math.PI * 0.5)];
  };

  const voice = {
    L,
    R,
    noise({
      t = 0,
      buf = 'white',
      type = 'bandpass',
      f = 1200,
      f1 = 0,
      ft = 0,
      q = 1,
      a = 0.0005,
      d = 0.03,
      g = 1,
      pan = (rng() - 0.5) * 0.35,
    }) {
      const start = Math.floor(sr * t);
      if (start >= len) return;
      const nLen = Math.min(len - start, Math.max(32, Math.floor(sr * (a + d * 6.5))));
      const src = buf === 'brown' ? brownNoise(nLen, rng) : whiteNoise(nLen, rng);
      const mode = type === 'lowpass' ? SVF_LP : type === 'highpass' ? SVF_HP : SVF_BP;
      svfFilter(src, sr, mode, f, q, f1, ft);
      applyADEnv(src, sr, a, d);
      const [gL, gR] = panGains(pan);
      mixInto(L, src, g * gL, start);
      mixInto(R, src, g * gR, start);
    },

    tone({
      t = 0,
      type = 'sine',
      f = 440,
      f1 = 0,
      ft = 0.04,
      a = 0.0006,
      d = 0.04,
      g = 0.5,
      pan = (rng() - 0.5) * 0.25,
    }) {
      const start = Math.floor(sr * t);
      if (start >= len) return;
      const nLen = Math.min(len - start, Math.max(32, Math.floor(sr * (a + d * 6.5))));
      const fEnd = f1 > 0 ? f1 : f;
      const kF = f1 > 0 && ft > 0 ? Math.exp(-1 / (sr * ft)) : 0;
      const kA = a > 0 ? Math.exp(-1 / (sr * a)) : 0;
      const kD = Math.exp(-1 / (sr * Math.max(1e-5, d)));
      const [gL, gR] = panGains(pan);
      let ph = 0, df = f - fEnd, envA = 1, envD = 1;
      for (let i = 0; i < nLen; i++) {
        ph += (fEnd + df) / sr;
        ph -= Math.floor(ph);
        df *= kF;
        const w = type === 'triangle'
          ? 1 - 4 * Math.abs(ph - 0.5)
          : type === 'sawtooth' ? 2 * ph - 1 : Math.sin(TAU * ph);
        const s = w * (1 - envA) * envD * g;
        L[start + i] += s * gL;
        R[start + i] += s * gR;
        envA *= kA;
        envD *= kD;
      }
    },

    partials(baseHz, ratios, gain, dec, t = 0) {
      const start = Math.floor(sr * t);
      for (let i = 0; i < ratios.length; i++) {
        const g = gain / Math.pow(i + 1, 0.72);
        const pan = (rng() - 0.5) * 0.45;
        const [gL, gR] = panGains(pan);
        addModalSine(L, sr, start, baseHz * ratios[i], dec / (1 + i * 0.22), g * gL, R, g * gR);
      }
    },

    fm({ t = 0, f = 1400, ratio = 1.41, index = 1.5, id = 0.01, d = 0.05, g = 0.2, pan = 0 }) {
      const start = Math.floor(sr * t);
      if (start >= len) return;
      const nLen = Math.min(len - start, Math.max(32, Math.floor(sr * d * 6.5)));
      const kIdx = Math.exp(-1 / (sr * Math.max(1e-4, id)));
      const kAmp = Math.exp(-1 / (sr * Math.max(1e-4, d)));
      const [gL, gR] = panGains(pan);
      let idx = index, amp = g;
      for (let i = 0; i < nLen; i++) {
        const sec = i / sr;
        const s = amp * Math.sin(TAU * f * sec + idx * Math.sin(TAU * f * ratio * sec));
        L[start + i] += s * gL;
        R[start + i] += s * gR;
        idx *= kIdx;
        amp *= kAmp;
      }
    },

    click(t, hz, gain) {
      this.noise({ t, type: 'bandpass', f: hz, q: 4, a: 0.0004, d: 0.012, g: gain });
      this.tone({ t, type: 'triangle', f: hz * 0.83, a: 0.0004, d: 0.02, g: gain * 0.22 });
    },

    clack(t, gain, pitch = 1, ringDur = 0.035) {
      this.noise({ t, type: 'lowpass', f: 3400 * pitch, a: 0.0004, d: 0.02, g: 0.9 * gain });
      this.noise({ t, type: 'highpass', f: 4200, a: 0.0003, d: 0.004, g: 0.35 * gain });
      this.tone({ t, f: 250 * pitch, f1: 150 * pitch, ft: 0.03, a: 0.0005, d: 0.035, g: 0.6 * gain });
      this.fm({ t, f: 1870 * pitch * rng.range(0.97, 1.03), ratio: 1.41, index: 1.6, id: 0.006, d: ringDur, g: 0.18 * gain });
      this.tone({ t, f: 3150 * pitch * rng.range(0.97, 1.03), a: 0.0005, d: ringDur * 0.6, g: 0.08 * gain });
    },

    polyThud(t, gain, hz = 620) {
      this.noise({ t, type: 'bandpass', f: hz, q: 3.5, a: 0.0006, d: 0.028, g: 3.2 * gain });
      this.noise({ t, type: 'bandpass', f: hz * 2.3, q: 3, a: 0.0005, d: 0.014, g: 1.3 * gain });
      this.tone({ t, f: hz * 0.42, f1: hz * 0.3, ft: 0.03, a: 0.0008, d: 0.035, g: 0.42 * gain });
    },

    slideSweep(t, f0, f1, dur, gain, q = 1.6) {
      this.noise({ t, type: 'bandpass', f: f0, f1, ft: dur, q, a: dur * 0.3, d: dur * 0.7, g: gain });
      this.noise({ t, type: 'highpass', f: 5000, a: dur * 0.3, d: dur * 0.6, g: gain * 0.1 });
    },

    rattle(t, count, gain) {
      for (let i = 0; i < count; i++) {
        this.click(t + rng.range(0, 0.08), rng.range(2400, 4600), gain * rng.range(0.45, 1));
      }
    },
  };
  return voice;
}

// ------------------------------------------------ Glass & Explosion

function synthGlass(sr, mode, variant) {
  const rng = makePrng(hashSeed(`glass:${mode}:${variant}`));
  const dur = mode === 'crash' ? 1.85 : mode === 'debris' ? 1.0 : 0.48;
  const len = Math.floor(sr * dur);
  const L = new Float32Array(len);
  const R = new Float32Array(len);

  const shardPing = (tSec, hz, dec, gain) => {
    const p = rng();
    const start = Math.floor(sr * tSec);
    addModalSine(L, sr, start, hz, dec, gain * Math.cos(p * Math.PI * 0.5), R, gain * Math.sin(p * Math.PI * 0.5));
  };
  const logRand = (lo, hi) => lo * Math.pow(hi / lo, rng());

  if (mode === 'crash') {
    for (const ch of [L, R]) {
      const burst = whiteNoise(Math.floor(sr * 1.15), rng);
      svfFilter(burst, sr, SVF_HP, 1300, 0.7);
      svfFilter(burst, sr, SVF_PEAK, 4600, 0.8, 0, 0, 1);
      applyADEnv(burst, sr, 0.0008, 0.035, 0.24, 0.22);
      mixInto(ch, burst, 0.5, 2);

      const thump = whiteNoise(Math.floor(sr * 0.32), rng);
      svfFilter(thump, sr, SVF_BP, 340, 1.1);
      applyADEnv(thump, sr, 0.001, 0.048);
      mixInto(ch, thump, 1.45, 2);
    }
    for (let i = 0; i < 380; i++) {
      const u = Math.pow(rng(), 2.3);
      const t = 0.004 + 1.45 * u;
      shardPing(t, logRand(2300, 13000), 0.005 + 0.055 * rng() * rng(), (0.022 + 0.07 * rng()) * (1 - 0.75 * u));
    }
    for (let i = 0; i < 30; i++) {
      const u = Math.pow(rng(), 1.6);
      const t = 0.01 + 1.15 * u;
      const hz = logRand(1100, 3600);
      const g = (0.05 + 0.08 * rng()) * (1 - 0.6 * u);
      const d = 0.03 + 0.085 * rng();
      shardPing(t, hz, d, g);
      shardPing(t, hz * 1.47, d * 0.6, g * 0.5);
      shardPing(t, hz * 2.09, d * 0.4, g * 0.35);
    }
  } else {
    for (const ch of [L, R]) {
      const snap = whiteNoise(Math.floor(sr * 0.02), rng);
      svfFilter(snap, sr, SVF_HP, 3800, 0.7);
      applyADEnv(snap, sr, 5e-5, 0.0016);
      mixInto(ch, snap, 0.9, 2);

      const body = whiteNoise(Math.floor(sr * 0.05), rng);
      svfFilter(body, sr, SVF_BP, 2300, 1.2);
      applyADEnv(body, sr, 2e-4, 0.006);
      mixInto(ch, body, 0.7, 2);

      for (let i = 0; i < 9; i++) {
        const off = Math.floor(sr * (0.004 + 0.075 * Math.pow(rng(), 1.5)));
        const tick = whiteNoise(Math.floor(sr * 0.003), rng);
        svfFilter(tick, sr, SVF_HP, 5000, 0.7);
        applyADEnv(tick, sr, 4e-5, 0.0005);
        mixInto(ch, tick, 0.25 + 0.3 * rng(), off);
      }
    }
    shardPing(0.0005, 4300 + 900 * rng(), 0.03, 0.3);
    shardPing(0.0005, 7100 + 1200 * rng(), 0.022, 0.22);
    for (let i = 0; i < 10; i++) {
      shardPing(0.012 + 0.26 * Math.pow(rng(), 1.6), logRand(3400, 10500), 0.02 + 0.07 * rng(), 0.05 + 0.1 * rng());
    }
  }
  return [L, R];
}

function synthBlast(sr, variant) {
  const rng = makePrng(hashSeed(`exp:${variant}`));
  const len = Math.floor(sr * 2.8);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const offset = 2;

  // Initial supersonic shockwave impulse
  {
    const pSamples = 0.0011 * sr;
    const pLen = Math.ceil(pSamples * 10);
    L[offset - 1] += 0.4;
    R[offset - 1] += 0.4;
    for (let i = 0; i < pLen; i++) {
      const u = i / pSamples;
      const v = (1 - u) * Math.exp(-u);
      L[offset + i] += v;
      R[offset + i] += v;
    }
  }

  // High-frequency blast crack + sweeping mid roar (stereo decorrelated)
  for (let chIdx = 0; chIdx < 2; chIdx++) {
    const dst = chIdx === 0 ? L : R;
    const crack = whiteNoise(Math.floor(sr * 0.08), rng);
    svfFilter(crack, sr, SVF_HP, 900, 0.7);
    svfFilter(crack, sr, SVF_PEAK, 2800, 0.8, 0, 0, 0.8);
    applyADEnv(crack, sr, 1e-4, 0.005, 0.02, 0.3);
    mixInto(dst, crack, 0.78, offset);

    const rLen = Math.floor(sr * 1.6);
    const roar = whiteNoise(rLen, rng);
    svfFilter(roar, sr, SVF_LP, 5200, 0.7, 210, 0.11);
    svfFilter(roar, sr, SVF_HP, 60, 0.7);
    const lowRoar = Float32Array.from(roar);
    svfFilter(lowRoar, sr, SVF_LP, 380, 0.6);
    for (let i = 0; i < rLen; i++) roar[i] = roar[i] * 0.55 + lowRoar[i] * 2.6;
    applyADEnv(roar, sr, 0.0008, 0.045, 0.3, 0.42);
    mixInto(dst, roar, 0.75, offset);

    const rumble = whiteNoise(Math.floor(sr * 2.3), rng);
    svfFilter(rumble, sr, SVF_LP, 135, 0.6);
    svfFilter(rumble, sr, SVF_LP, 175, 0.6);
    svfFilter(rumble, sr, SVF_HP, 26, 0.7);
    applyADEnv(rumble, sr, 0.012, 0.42);
    mixInto(dst, rumble, 5.2, offset);
  }

  // Deep sub-bass detonation wave (`85 -> 27 Hz`)
  {
    const kF = Math.exp(-1 / (sr * 0.09));
    const kA = Math.exp(-1 / (sr * 0.006));
    const kD = Math.exp(-1 / (sr * 0.24));
    let ph = 0, df = 58, atk = 1, dec = 1;
    for (let i = offset; i < len; i++) {
      ph += (TAU * (27 + df)) / sr;
      df *= kF;
      const v = (1 - atk) * dec * (Math.sin(ph) + 0.15 * Math.sin(2 * ph));
      L[i] += v;
      R[i] += v;
      atk *= kA;
      dec *= kD;
    }
  }

  const ref = Math.max(peakAbs(L), peakAbs(R));
  softDrive(L, 2.55, ref);
  softDrive(R, 2.55, ref);

  // Scattered shrapnel & falling rock debris tail
  const debrisCount = 48 + Math.floor(rng() * 14);
  for (let i = 0; i < debrisCount; i++) {
    const tSec = 0.22 + 1.55 * Math.pow(rng(), 1.5);
    const start = Math.floor(sr * tSec);
    const g = (0.014 + 0.042 * rng()) * (1 - 0.5 * (tSec - 0.22) / 1.55);
    const pan = rng();
    const gL = g * Math.cos(pan * Math.PI * 0.5);
    const gR = g * Math.sin(pan * Math.PI * 0.5);
    if (rng() < 0.32) {
      addModalSine(L, sr, start, 1800 + 4200 * rng(), 0.008 + 0.03 * rng(), gL * 0.85, R, gR * 0.85);
    } else {
      const clat = whiteNoise(Math.floor(sr * (0.01 + 0.03 * rng())), rng);
      svfFilter(clat, sr, SVF_BP, 700 + 3600 * rng() * rng(), 1.3);
      applyADEnv(clat, sr, 0.0003, 0.004 + 0.01 * rng());
      mixInto(L, clat, gL * 3, start);
      mixInto(R, clat, gR * 3, start);
    }
  }

  svfFilter(L, sr, SVF_HP, 20, 0.7);
  svfFilter(R, sr, SVF_HP, 20, 0.7);
  return [L, R];
}

// ------------------------------------------------ Individual Sound Generators

function genBlast(sr, _rng, v) {
  return synthBlast(sr, v);
}

function genGlassCrack(sr, _rng, v) {
  return synthGlass(sr, 'crack', v);
}

function genGlassShatter(sr, _rng, v) {
  return synthGlass(sr, 'crash', v);
}

function genHitmarker(sr, rng, v) {
  const voice = createOfflineVoice(sr, 0.18, rng);
  const pitch = v % 2 === 1 ? 1.08 : 1.0;
  voice.tone({ type: 'triangle', f: 1900 * pitch, a: 0.0005, d: 0.026, g: 0.65, pan: -0.08 });
  voice.tone({ type: 'triangle', f: 2850 * pitch, a: 0.0005, d: 0.02, g: 0.38, pan: 0.08 });
  voice.noise({ type: 'highpass', f: 5000, a: 0.0004, d: 0.004, g: 0.72, pan: 0 });
  if (v % 2 === 1) {
    voice.partials(2640, [1, 1.5, 2.25, 2.81], 0.32, 0.09, 0.002);
  }
  return [voice.L, voice.R];
}

// ------------------------------------------------ Sound Table & Renderer

export const WEAPON_SOUND_TABLE = {
  blast: { gen: genBlast, n: 3, sr: SR_DEFAULT, peak: 0.98, bus: 'world', max: 3, pri: 10, ref: 12, roll: 0.5 },
  glass_crack: { gen: genGlassCrack, n: 3, sr: SR_DEFAULT, peak: 0.68, bus: 'world', max: 3, pri: 5, ref: 4, roll: 0.8 },
  glass_shatter: { gen: genGlassShatter, n: 2, sr: SR_DEFAULT, peak: 0.9, bus: 'world', max: 3, pri: 8, ref: 6, roll: 0.7 },
  hitmarker: { gen: genHitmarker, n: 2, sr: SR_DEFAULT, peak: 0.62, bus: 'dry', max: 3, pri: 9 },
};

export function renderWeaponSound(name, variant = 0, sampleRate) {
  const def = WEAPON_SOUND_TABLE[name];
  if (!def) return null;
  const sr = sampleRate || def.sr || SR_DEFAULT;
  const v = ((variant | 0) % def.n + def.n) % def.n;
  const rng = makePrng(hashSeed(`${name}:${v}`));
  const raw = def.gen(sr, rng, v);
  const ch = Array.isArray(raw) ? raw : [raw, Float32Array.from(raw)];

  let maxPeak = 0;
  for (const buf of ch) {
    fadeEdges(buf, sr, 0.00025, 0.012);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(buf[i])) buf[i] = 0;
      const a = Math.abs(buf[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  const targetPeak = Math.min(1, def.peak || 0.85);
  const scale = maxPeak > 1e-9 ? targetPeak / maxPeak : 1;
  for (const buf of ch) scaleInPlace(buf, scale);

  return { sr, ch, loop: !!def.loop };
}
