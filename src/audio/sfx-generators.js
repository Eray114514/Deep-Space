// Procedural synthesized sound library: every effect is rendered offline from
// noise, modal resonators and filtered bursts — there are no audio files.
//
// renderSound(name, variant = 0, sampleRate?) -> { sr, ch: Float32Array[], loop }
//   channels are peak-normalised to the table's `peak`; SOUND_TABLE lists every
//   name with its variant count `n`, bus, voice limit `max` and priority.
import { FOOTSTEP_SOUND_TABLE, renderFootstepSound } from './footstep-sfx.js';
var FULL_TURN = Math.PI * 2;
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state |= 0, state = state + 1831565813 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    return mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed, ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
  };
}
function soundSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash ^= text.charCodeAt(i), hash = Math.imul(hash, 16777619);
  return hash >>> 0;
}
var createBuffer = (sampleRate, seconds) => new Float32Array(Math.max(1, Math.round(sampleRate * seconds))), randomRange = (random, min, max) => min + (max - min) * random(), midiToFrequency = (note) => 440 * Math.pow(2, (note - 69) / 12);
function whiteNoise(sampleRate, seconds, random) {
  let buffer = createBuffer(sampleRate, seconds);
  for (let i = 0; i < buffer.length; i++) buffer[i] = random() * 2 - 1;
  return buffer;
}
function biquadCoefficients(type, cutoff, q, sampleRate) {
  let omega = FULL_TURN * Math.max(10, Math.min(cutoff, sampleRate * 0.47)) / sampleRate, cosine = Math.cos(omega), sine = Math.sin(omega), alpha = sine / (2 * q), b0, b1, b2, a0 = 1 + alpha, a1 = -2 * cosine, a2 = 1 - alpha;
  return type === "lp" ? (b0 = (1 - cosine) / 2, b1 = 1 - cosine, b2 = b0) : type === "hp" ? (b0 = (1 + cosine) / 2, b1 = -(1 + cosine), b2 = b0) : (b0 = alpha, b1 = 0, b2 = -alpha), [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function applyFilter(buffer, type, cutoff, q, sampleRate) {
  let [b0, b1, b2, a1, a2] = biquadCoefficients(type, cutoff, q, sampleRate), state1 = 0, state2 = 0;
  for (let i = 0; i < buffer.length; i++) {
    let input = buffer[i], output = b0 * input + state1;
    state1 = b1 * input - a1 * output + state2, state2 = b2 * input - a2 * output, buffer[i] = output;
  }
  return buffer;
}
function applySweptFilter(buffer, type, cutoffAt, q, sampleRate, passes = 1) {
  let length = buffer.length;
  for (let pass = 0; pass < passes; pass++) {
    let state1 = 0, state2 = 0, coefficients = null;
    pass > 0 && (state1 = applySweptFilter.z1, state2 = applySweptFilter.z2);
    let target = pass === passes - 1 ? buffer : null;
    for (let i = 0; i < length; i++) {
      (i & 31) === 0 && (coefficients = biquadCoefficients(type, cutoffAt(i / length), typeof q == "function" ? q(i / length) : q, sampleRate));
      let input = buffer[i], output = coefficients[0] * input + state1;
      state1 = coefficients[1] * input - coefficients[3] * output + state2, state2 = coefficients[2] * input - coefficients[4] * output, target && (target[i] = output);
    }
    applySweptFilter.z1 = state1, applySweptFilter.z2 = state2;
  }
  return buffer;
}
var expSweep = (from, to, curve = 1) => (progress) => from * Math.pow(to / from, Math.pow(progress, curve));
function applyEnvelope(buffer, sampleRate, envelopeAt) {
  for (let i = 0; i < buffer.length; i++) buffer[i] *= envelopeAt(i / sampleRate);
  return buffer;
}
var decayEnvelope = (decayTime, attackTime = 0) => attackTime > 0 ? (time) => (1 - Math.exp(-time / attackTime)) * Math.exp(-time / decayTime) : (time) => Math.exp(-time / decayTime);
function mixInto(target, source, offsetSeconds, gain, sampleRate) {
  let offset = Math.round(offsetSeconds * sampleRate), end = Math.min(source.length, target.length - offset);
  for (let i = Math.max(0, -offset); i < end; i++) target[offset + i] += source[i] * gain;
  return target;
}
function mixWrapped(target, source, offsetSeconds, gain, sampleRate) {
  let length = target.length, position = Math.round(offsetSeconds * sampleRate) % length;
  position < 0 && (position += length);
  for (let i = 0; i < source.length; i++) target[position] += source[i] * gain, ++position >= length && (position = 0);
  return target;
}
function peakOf(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    let level = Math.abs(buffer[i]);
    level > peak && (peak = level);
  }
  return peak;
}
function scaleBuffer(buffer, gain) {
  for (let i = 0; i < buffer.length; i++) buffer[i] *= gain;
  return buffer;
}
function softClip(buffer, drive) {
  let normalize = 1 / Math.tanh(drive);
  for (let i = 0; i < buffer.length; i++) buffer[i] = Math.tanh(buffer[i] * drive) * normalize;
  return buffer;
}
function fadeEdges(buffer, sampleRate, fadeInSeconds, fadeOutSeconds) {
  let fadeIn = Math.min(buffer.length >> 1, Math.round(fadeInSeconds * sampleRate)), fadeOut = Math.min(buffer.length >> 1, Math.round(fadeOutSeconds * sampleRate));
  for (let i = 0; i < fadeIn; i++) buffer[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) {
    let remaining = i / fadeOut;
    buffer[buffer.length - 1 - i] *= remaining * remaining;
  }
  return buffer;
}
function noiseBurst(sampleRate, random, seconds, decayTime, options = {}) {
  let buffer = whiteNoise(sampleRate, seconds, random);
  options.hp && applyFilter(buffer, "hp", options.hp, 0.707, sampleRate), options.lp && applyFilter(buffer, "lp", options.lp, 0.707, sampleRate), options.bp && applyFilter(buffer, "bp", options.bp, options.q || 1, sampleRate), applyEnvelope(buffer, sampleRate, decayEnvelope(decayTime, options.att || 0));
  let peak = peakOf(buffer);
  return peak > 0 ? scaleBuffer(buffer, 1 / peak) : buffer;
}
function pitchedThump(sampleRate, seconds, startHz, endHz, pitchDecay, ampDecay, attackTime = 6e-4) {
  let buffer = createBuffer(sampleRate, seconds), phase = 0;
  for (let i = 0; i < buffer.length; i++) {
    let time = i / sampleRate;
    phase += FULL_TURN * (endHz + (startHz - endHz) * Math.exp(-time / pitchDecay)) / sampleRate, buffer[i] = Math.sin(phase) * Math.exp(-time / ampDecay) * (1 - Math.exp(-time / attackTime));
  }
  return buffer;
}
function sineSweep(sampleRate, seconds, startHz, endHz, shaped = true) {
  let buffer = createBuffer(sampleRate, seconds), phase = 0, length = buffer.length;
  for (let i = 0; i < length; i++) {
    let progress = i / length;
    phase += FULL_TURN * startHz * Math.pow(endHz / startHz, progress) / sampleRate, buffer[i] = Math.sin(phase) * (shaped ? Math.sin(Math.PI * progress) : 1);
  }
  return buffer;
}
function modalRing(sampleRate, seconds, modes, random) {
  let buffer = createBuffer(sampleRate, seconds);
  for (let [hz, decayTime, amplitude] of modes) {
    if (hz > sampleRate * 0.46) continue;
    let phaseStep = FULL_TURN * hz / sampleRate, phase = random ? random() * FULL_TURN : 0, damping = Math.exp(-1 / (decayTime * sampleRate)), level = amplitude;
    for (let i = 0; i < buffer.length && (buffer[i] += Math.sin(phaseStep * i + phase) * level, level *= damping, !(level < 1e-5)); i++) ;
  }
  let attackLength = Math.min(buffer.length, Math.round(4e-4 * sampleRate));
  for (let i = 0; i < attackLength; i++) buffer[i] *= i / attackLength;
  return buffer;
}
function debrisGrains(sampleRate, random, seconds, count, options = {}) {
  let buffer = createBuffer(sampleRate, seconds), startTime = options.from || 0, fallPower = options.fall || 1;
  for (let i = 0; i < count; i++) {
    let time = startTime + (seconds - startTime - 0.02) * Math.pow(random(), fallPower), offset = Math.round(time * sampleRate), grainLength = Math.round(randomRange(random, options.minLen || 1e-3, options.maxLen || 4e-3) * sampleRate), grainGain = randomRange(random, 0.2, 1) * (options.ampFall ? Math.exp(-time / options.ampFall) : 1);
    for (let j = 0; j < grainLength && offset + j < buffer.length; j++) buffer[offset + j] += (random() * 2 - 1) * grainGain * Math.exp(-4 * j / grainLength);
  }
  return options.hp && applyFilter(buffer, "hp", options.hp, 0.707, sampleRate), options.lp && applyFilter(buffer, "lp", options.lp, 0.707, sampleRate), options.bp && applyFilter(buffer, "bp", options.bp, options.q || 1, sampleRate), buffer;
}
function crossfadeLoop(source, length, equalPower) {
  let overlap = source.length - length, looped = new Float32Array(length);
  looped.set(source.subarray(0, length));
  for (let i = 0; i < overlap; i++) {
    let blend = (i + 0.5) / overlap, fadeIn = equalPower ? Math.sin(blend * Math.PI / 2) : blend, fadeOut = equalPower ? Math.cos(blend * Math.PI / 2) : 1 - blend;
    looped[i] = source[i] * fadeIn + source[length + i] * fadeOut;
  }
  return looped;
}
function loopedNoise(sampleRate, seconds, random, shapeNoise, overlapSeconds = 0.4) {
  let noise = whiteNoise(sampleRate, seconds + overlapSeconds, random);
  return shapeNoise(noise), crossfadeLoop(noise, Math.round(sampleRate * seconds), true);
}
function mixLayers(length, ...layers) {
  let mixed = new Float32Array(length);
  for (let [layer, gain] of layers) for (let i = 0; i < Math.min(length, layer.length); i++) mixed[i] += layer[i] * gain;
  return mixed;
}
function rifleShot(sampleRate, random, variant) {
  let pitch = [1, 0.955, 1.045, 0.985][variant & 3], brightness = [1, 1.12, 0.9, 1.05][variant & 3], mix = createBuffer(sampleRate, 0.32);
  mixInto(mix, noiseBurst(sampleRate, random, 0.012, 11e-4, { hp: 2600 * brightness }), 0, 2.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.02, 3e-3, { hp: 1200, lp: 8e3 }), 2e-4, 1.2, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.11, 160 * pitch, 45 * pitch, 0.024, 0.03, 3e-3), 0, 0.62, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.22, 0.03, { hp: 300 * pitch, lp: 2500 * pitch * brightness, att: 12e-4 }), 0, 1.5, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.09, 0.016, { bp: 760 * pitch, q: 2.2, att: 1e-3 }), 0, 0.9, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.16, 0.04, { hp: 4800 }), 1e-3, 0.34, sampleRate);
  let boltDelay = 0.035 + (variant - 1.5) * 15e-4;
  return mixInto(mix, modalRing(sampleRate, 0.05, [[2150 * pitch, 7e-3, 1], [3420 * pitch, 6e-3, 0.7], [5230, 4e-3, 0.5], [880 * pitch, 0.012, 0.5]], random), boltDelay, 0.26, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.012, 2e-3, { bp: 3100, q: 1.2 }), boltDelay, 0.3, sampleRate), mixInto(mix, modalRing(sampleRate, 0.05, [[1780 * pitch, 8e-3, 1], [2890 * pitch, 6e-3, 0.6], [640 * pitch, 0.02, 0.5]], random), boltDelay + 0.027, 0.17, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.01, 2e-3, { bp: 2400, q: 1.2 }), boltDelay + 0.027, 0.16, sampleRate), mixInto(mix, modalRing(sampleRate, 0.2, [[712 * pitch, 0.05, 1], [1466 * pitch, 0.03, 0.4]], random), boltDelay + 0.03, 0.035, sampleRate), softClip(scaleBuffer(mix, 0.46), 1.5);
}
function rifleTailOutdoor(sampleRate, random, variant) {
  let renderChannel = (seed) => {
    let rng = seededRandom(seed), mix = createBuffer(sampleRate, 1.55), reflections = variant ? [[0.058, 0.5, 4200], [0.097, 0.4, 3300], [0.139, 0.28, 2500], [0.176, 0.2, 1900], [0.262, 0.1, 1300]] : [[0.066, 0.52, 4600], [0.088, 0.34, 3600], [0.124, 0.3, 2700], [0.169, 0.22, 2e3], [0.231, 0.12, 1400]];
    for (let [delay, gain, cutoff] of reflections) mixInto(mix, noiseBurst(sampleRate, rng, 0.09, 0.016, { hp: 420, lp: cutoff }), delay + randomRange(rng, -4e-3, 4e-3), gain * randomRange(rng, 0.8, 1.1), sampleRate);
    let boom = whiteNoise(sampleRate, 1.5, rng);
    applySweptFilter(boom, "lp", expSweep(3400, 380, 0.6), 0.6, sampleRate), applyFilter(boom, "hp", 130, 0.7, sampleRate), mixInto(mix, applyEnvelope(boom, sampleRate, decayEnvelope(0.3, 0.05)), 0.03, 0.55, sampleRate);
    let rumble = whiteNoise(sampleRate, 1.2, rng);
    return applyFilter(rumble, "lp", 150, 0.7, sampleRate), mixInto(mix, applyEnvelope(rumble, sampleRate, decayEnvelope(0.26, 0.03)), 0.02, 0.9, sampleRate), mix;
  }, seed = Math.floor(random() * 1e9);
  return [renderChannel(seed), renderChannel(seed + 77)];
}
function* rifleTailIndoor(sampleRate, random, variant) {
  let renderChannel = function* (seed) {
    let rng = seededRandom(seed), mix = createBuffer(sampleRate, 2.3), noise = whiteNoise(sampleRate, 2.25, rng);
    applySweptFilter(noise, "lp", expSweep(2400, 260, 0.5), 0.7, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.42, 0.012)), 8e-3, 0.6, sampleRate);
    for (let [hz, gain] of [[54, 1], [81, 0.8], [117, 0.6], [163, 0.45], [228, 0.3]]) {
      let band = whiteNoise(sampleRate, 2.2, rng);
      applyFilter(band, "bp", hz * (variant ? 1.06 : 1), 9, sampleRate), mixInto(mix, applyEnvelope(band, sampleRate, decayEnvelope(0.5, 0.02)), 0.01, gain * 2.4, sampleRate), yield;
    }
    let echoSpacing = variant ? 0.051 : 0.044;
    for (let echo = 1; echo < 9; echo++) mixInto(mix, noiseBurst(sampleRate, rng, 0.05, 9e-3, { hp: 500, lp: 3800 / (1 + echo * 0.35) }), echoSpacing * echo + randomRange(rng, -3e-3, 3e-3), 0.42 * Math.pow(0.74, echo), sampleRate);
    return mix;
  }, seed = Math.floor(random() * 1e9);
  return [yield* renderChannel(seed), yield* renderChannel(seed + 131)];
}
function rifleDryClick(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.13);
  return mixInto(mix, modalRing(sampleRate, 0.05, [[2840, 4e-3, 1], [4130, 4e-3, 0.7], [6320, 3e-3, 0.5], [1210, 8e-3, 0.4]], random), 0, 0.7, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 6e-3, 12e-4, { hp: 2e3 }), 0, 0.6, sampleRate), mixInto(mix, modalRing(sampleRate, 0.08, [[930, 0.018, 1], [1870, 0.012, 0.5]], random), 0.016, 0.16, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 4e-3, 1e-3, { hp: 3e3 }), 0.018, 0.2, sampleRate), mix;
}
function slideScrape(sampleRate, random, seconds, startHz, endHz, chatterRate) {
  let noise = whiteNoise(sampleRate, seconds, random);
  applySweptFilter(noise, "bp", expSweep(startHz, endHz), 1.6, sampleRate);
  let gain = 0.5, targetGain = 0.5;
  for (let i = 0; i < noise.length; i++) {
    i % Math.round(sampleRate / chatterRate) === 0 && (targetGain = 0.25 + random() * 0.75), gain += (targetGain - gain) * 0.02;
    let progress = i / noise.length;
    noise[i] *= gain * Math.sin(Math.PI * Math.pow(progress, 0.7));
  }
  return noise;
}
function magazineOut(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.46);
  return mixInto(mix, modalRing(sampleRate, 0.03, [[3300, 4e-3, 1], [5100, 3e-3, 0.6]], random), 4e-3, 0.45, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 5e-3, 1e-3, { hp: 2500 }), 4e-3, 0.35, sampleRate), mixInto(mix, slideScrape(sampleRate, random, 0.17, 1700, 3400, 190), 0.03, 0.5, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.06, 0.012, { lp: 950 }), 0.2, 0.8, sampleRate), mixInto(mix, modalRing(sampleRate, 0.12, [[415, 0.03, 1], [1140, 0.018, 0.6], [2290, 0.01, 0.4], [3470, 6e-3, 0.25]], random), 0.2, 0.42, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.08, 0.02, { bp: 2600, q: 0.8 }), 0.215, 0.14, sampleRate), mix;
}
function magazineIn(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.5);
  return mixInto(mix, slideScrape(sampleRate, random, 0.14, 1250, 2900, 240), 0, 0.55, sampleRate), mixInto(mix, modalRing(sampleRate, 0.03, [[2600, 4e-3, 1], [4300, 3e-3, 0.5]], random), 0.05, 0.2, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.07, 190, 88, 0.02, 0.022), 0.15, 0.8, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.05, 8e-3, { lp: 1600 }), 0.15, 0.8, sampleRate), mixInto(mix, modalRing(sampleRate, 0.1, [[655, 0.024, 1], [1710, 0.014, 0.6], [3120, 8e-3, 0.4]], random), 0.15, 0.4, sampleRate), mixInto(mix, modalRing(sampleRate, 0.04, [[3650, 5e-3, 1], [5600, 4e-3, 0.6], [2100, 7e-3, 0.5]], random), 0.187, 0.42, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 5e-3, 1e-3, { hp: 3e3 }), 0.187, 0.36, sampleRate), mix;
}
function boltRelease(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.38);
  mixInto(mix, modalRing(sampleRate, 0.03, [[2900, 5e-3, 1], [4600, 4e-3, 0.6]], random), 0, 0.3, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.03, 0.01, { bp: 2200, q: 0.8 }), 4e-3, 0.25, sampleRate);
  let slamTime = 0.03;
  return mixInto(mix, noiseBurst(sampleRate, random, 0.02, 4e-3, { hp: 1200 }), slamTime, 1, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.06, 230, 105, 0.012, 0.018), slamTime, 0.8, sampleRate), mixInto(mix, modalRing(sampleRate, 0.15, [[1310, 0.03, 1], [2460, 0.024, 0.8], [3920, 0.016, 0.6], [5640, 0.01, 0.45], [7900, 6e-3, 0.3]], random), slamTime, 0.36, sampleRate), mixInto(mix, modalRing(sampleRate, 0.3, [[722, 0.075, 1], [1451, 0.05, 0.35]], random), slamTime + 2e-3, 0.1, sampleRate), softClip(mix, 1.3);
}
function shellBounce(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.55), pitch = [1, 1.09, 0.93][variant % 3], time = 0, gain = 1, bounces = 2 + (variant !== 1 ? 1 : 0);
  for (let i = 0; i < bounces; i++) {
    let ringPitch = pitch * randomRange(random, 0.96, 1.05);
    mixInto(mix, modalRing(sampleRate, 0.22, [[4180 * ringPitch, randomRange(random, 0.03, 0.055), 1], [6830 * ringPitch, 0.03, 0.7], [9760 * ringPitch, 0.02, 0.5], [11900 * ringPitch, 0.012, 0.3], [2470 * ringPitch, 0.012, 0.3]], random), time, gain * 0.5, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 4e-3, 8e-4, { hp: 3500 }), time, gain * 0.5, sampleRate), time += randomRange(random, 0.085, 0.15) * (i ? 0.75 : 1), gain *= randomRange(random, 0.45, 0.62);
  }
  return mix;
}
function concreteStep(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.3), pitch = [1, 1.07, 0.94, 1.03][variant & 3];
  mixInto(mix, pitchedThump(sampleRate, 0.06, 112 * pitch, 58 * pitch, 0.018, 0.02, 2e-3), 0, 0.75, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.06, 0.016, { lp: 720 * pitch }), 0, 0.9, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.1, 0.028, { bp: 2500 * pitch, q: 0.7, att: 4e-3 }), 0.012, 0.22, sampleRate);
  let scuff = noiseBurst(sampleRate, random, 0.2, 0.05, { hp: 3800, att: 0.01 }), grain = 1;
  for (let i = 0; i < scuff.length; i++) i % 70 === 0 && (grain = 0.3 + random() * 0.7), scuff[i] *= grain;
  return mixInto(mix, scuff, 0.02, 0.16, sampleRate), mix;
}
function waterSplash(sampleRate, random, seconds, size) {
  let mix = createBuffer(sampleRate, seconds), noise = whiteNoise(sampleRate, seconds * 0.9, random);
  applySweptFilter(noise, "bp", expSweep(1500, 520), 0.8, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.085 * size, 7e-3)), 0, 0.9, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, seconds * 0.8, 0.07 * size, { hp: 3e3, att: 0.012 }), 0.01, 0.25, sampleRate);
  let bubbleCount = Math.round(5 * size);
  for (let i = 0; i < bubbleCount; i++) {
    let hz = randomRange(random, 500, 1700);
    mixInto(mix, sineSweep(sampleRate, randomRange(random, 8e-3, 0.02), hz, hz * randomRange(random, 1.3, 1.9)), randomRange(random, 0.03, seconds * 0.6), randomRange(random, 0.1, 0.3), sampleRate);
  }
  return mix;
}
function waterStep(sampleRate, random, variant) {
  let mix = waterSplash(sampleRate, random, 0.46, 1 + variant * 0.08);
  return mixInto(mix, pitchedThump(sampleRate, 0.06, 100, 55, 0.02, 0.02, 2e-3), 0, 0.5, sampleRate), mix;
}
function metalStep(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.38), pitch = [1, 1.08, 0.92][variant % 3];
  return mixInto(mix, pitchedThump(sampleRate, 0.06, 120, 62, 0.018, 0.02, 2e-3), 0, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.04, 8e-3, { lp: 2400 }), 0, 0.6, sampleRate), mixInto(mix, modalRing(sampleRate, 0.36, [[178 * pitch, 0.09, 1], [412 * pitch, 0.075, 0.8], [733 * pitch, 0.06, 0.55], [1214 * pitch, 0.045, 0.4], [1958 * pitch, 0.03, 0.3], [3130 * pitch, 0.016, 0.18]], random), 1e-3, 0.3, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.08, 0.02, { bp: 3e3, q: 0.8, att: 3e-3 }), 0.01, 0.1, sampleRate), mix;
}
function landingThud(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.45);
  mixInto(mix, pitchedThump(sampleRate, 0.14, 124, 44, 0.03, 0.045, 2e-3), 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.14, 0.035, { lp: 520 }), 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.2, 0.06, { bp: 1500, q: 0.7, att: 0.01 }), 0.01, 0.16, sampleRate);
  for (let time of [0.022, 0.05, 0.088]) mixInto(mix, noiseBurst(sampleRate, random, 0.012, 3e-3, { bp: randomRange(random, 2200, 4200), q: 2 }), time, randomRange(random, 0.1, 0.22), sampleRate);
  return mixInto(mix, noiseBurst(sampleRate, random, 0.2, 0.05, { hp: 3500, att: 0.01 }), 0.015, 0.1, sampleRate), softClip(mix, 1.2);
}
function jumpWhoosh(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.26);
  return mixInto(mix, noiseBurst(sampleRate, random, 0.2, 0.05, { bp: 900, q: 0.7, att: 0.02 }), 0, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.1, 0.025, { bp: 2600, q: 0.8, att: 4e-3 }), 5e-3, 0.35, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.05, 95, 60, 0.02, 0.018, 3e-3), 0, 0.4, sampleRate), mix;
}
function hurtThud(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.5);
  return mixInto(mix, pitchedThump(sampleRate, 0.25, 92, 38, 0.04, 0.06, 15e-4), 0, 1.1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.2, 0.04, { lp: 320 }), 0, 1.2, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.06, 0.01, { bp: 820, q: 1 }), 0, 0.55, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.03, 4e-3, { hp: 1800, lp: 5e3 }), 0, 0.2, sampleRate), softClip(mix, 1.6);
}
function earRing(sampleRate) {
  let buffer = createBuffer(sampleRate, 2.4);
  for (let i = 0; i < buffer.length; i++) {
    let time = i / sampleRate;
    buffer[i] = (Math.sin(FULL_TURN * 3150 * time) + 0.7 * Math.sin(FULL_TURN * 4013 * time + 1) + 0.35 * Math.sin(FULL_TURN * 5310 * time + 2)) * (1 - Math.exp(-time / 0.12)) * Math.exp(-time / 0.55);
  }
  return buffer;
}
function metalImpact(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.5), baseHz = [640, 880, 745][variant % 3] * randomRange(random, 0.97, 1.03);
  return mixInto(mix, noiseBurst(sampleRate, random, 0.015, 3e-3, { hp: 1500 }), 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.04, 8e-3, { lp: 1800 }), 0, 0.6, sampleRate), mixInto(mix, modalRing(sampleRate, 0.48, [1, 1.58, 2.24, 2.92, 3.71, 4.93, 6.31, 8.1].map((ratio, index) => [baseHz * ratio, 0.13 / (1 + index * 0.55), 1 / (1 + index * 0.5)]), random), 5e-4, 0.42, sampleRate), mix;
}
function concreteImpact(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.36), pitch = [1, 1.1, 0.9][variant % 3];
  return mixInto(mix, noiseBurst(sampleRate, random, 0.06, 0.013, { lp: 950 * pitch }), 0, 1.1, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.05, 150 * pitch, 70, 0.012, 0.016), 0, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.012, 2e-3, { hp: 2e3 }), 0, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.12, 0.024, { bp: 3500 * pitch, q: 0.7 }), 3e-3, 0.3, sampleRate), mixInto(mix, debrisGrains(sampleRate, random, 0.34, 16, { from: 0.03, fall: 1.8, hp: 1800, ampFall: 0.1 }), 0, 0.35, sampleRate), mix;
}
function woodImpact(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.26), pitch = variant ? 1.14 : 1;
  return mixInto(mix, modalRing(sampleRate, 0.2, [[238 * pitch, 0.03, 1], [512 * pitch, 0.022, 0.8], [893 * pitch, 0.016, 0.6], [1410 * pitch, 0.01, 0.4]], random), 0, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.03, 6e-3, { lp: 2100 }), 0, 0.8, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.01, 2e-3, { hp: 3e3 }), 0, 0.5, sampleRate), mixInto(mix, debrisGrains(sampleRate, random, 0.2, 6, { from: 0.01, fall: 2, bp: 2600, q: 1.5 }), 0, 0.3, sampleRate), mix;
}
function waterImpact(sampleRate, random, variant) {
  let mix = waterSplash(sampleRate, random, 0.5, 0.8 + variant * 0.2);
  return mixInto(mix, sineSweep(sampleRate, 0.035, 420, 1150), 0, 0.5, sampleRate), mix;
}
function enemyImpact(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.3), pitch = [1, 1.12, 0.9][variant % 3];
  mixInto(mix, noiseBurst(sampleRate, random, 0.03, 7e-3, { hp: 4e3 }), 0, 0.9, sampleRate), mixInto(mix, modalRing(sampleRate, 0.12, [[2920 * pitch, 0.022, 1], [4730 * pitch, 0.018, 0.8], [7310 * pitch, 0.012, 0.6], [1180 * pitch, 0.03, 0.5]], random), 0, 0.4, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.05, 0.012, { bp: 320 * pitch, q: 1.5 }), 0, 0.9, sampleRate);
  let buzz = whiteNoise(sampleRate, 0.06, random);
  applyFilter(buzz, "bp", 2400, 1, sampleRate);
  for (let i = 0; i < buzz.length; i++) {
    let time = i / sampleRate;
    buzz[i] *= (Math.sin(FULL_TURN * 118 * time) > 0.2 ? 1 : 0.1) * Math.exp(-time / 0.02);
  }
  return mixInto(mix, buzz, 4e-3, 0.5, sampleRate), mixInto(mix, debrisGrains(sampleRate, random, 0.28, 10, { from: 0.02, fall: 1.6, hp: 5e3, ampFall: 0.08 }), 0, 0.3, sampleRate), mix;
}
function glassShatter(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.45);
  mixInto(mix, noiseBurst(sampleRate, random, 0.01, 2e-3, { hp: 2500 }), 0, 1, sampleRate);
  for (let i = 0; i < 9; i++) {
    let hz = randomRange(random, 3200, 9500);
    mixInto(mix, modalRing(sampleRate, 0.1, [[hz, randomRange(random, 0.01, 0.03), 1], [hz * 1.47, 0.01, 0.5]], random), Math.pow(random(), 2) * 0.3, randomRange(random, 0.1, 0.35), sampleRate);
  }
  return mix;
}
function ricochet(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.75), startHz = [3300, 2700, 3900][variant % 3], endHz = [820, 1100, 700][variant % 3], phase = 0, noise = whiteNoise(sampleRate, 0.75, random);
  for (let i = 0; i < mix.length; i++) {
    let time = i / sampleRate, hz = endHz + (startHz - endHz) * Math.exp(-time / 0.16), wobble = 1 + 0.035 * Math.sin(FULL_TURN * (18 + 30 * time) * time);
    phase += FULL_TURN * hz * wobble / sampleRate, mix[i] = (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) * (1 - Math.exp(-time / 4e-3)) * Math.exp(-time / 0.19);
  }
  return applySweptFilter(noise, "bp", (progress) => endHz + (startHz - endHz) * Math.exp(-progress * 0.75 / 0.16), 6, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.15, 3e-3)), 0, 1.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.01, 2e-3, { hp: 2500 }), 0, 0.7, sampleRate), mix;
}
function bulletWhiz(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.3), noise = whiteNoise(sampleRate, 0.28, random), startHz = [5200, 4300, 6100][variant % 3], endHz = [1300, 1e3, 1700][variant % 3];
  applySweptFilter(noise, "bp", expSweep(startHz, endHz, 0.8), 3.5, sampleRate);
  for (let i = 0; i < noise.length; i++) {
    let offset = (i / sampleRate - 0.05) / (i / sampleRate < 0.05 ? 0.018 : 0.05);
    noise[i] *= Math.exp(-offset * offset);
  }
  mixInto(mix, noise, 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 6e-3, 8e-4, { hp: 3e3 }), 0.048, 0.25, sampleRate);
  let tone = sineSweep(sampleRate, 0.2, startHz * 0.5, endHz * 0.6);
  return mixInto(mix, tone, 0, 0.03, sampleRate), mix;
}
var snapToLoop = (hz, loopSeconds) => Math.round(hz * loopSeconds) / loopSeconds;
function* droneRotorLoop(sampleRate, random) {
  let length = sampleRate * 2, buffer = new Float32Array(length), partials = [[184, 2.5], [207.5, 3.5], [233, 2], [258.5, 4.5]];
  for (let [hz, tremoloHz] of partials) {
    let loopHz = snapToLoop(hz, 2), loopTremoloHz = snapToLoop(tremoloHz, 2), phase = random() * FULL_TURN, tremoloPhase = random() * FULL_TURN;
    for (let i = 0; i < length; i++) {
      let time = i / sampleRate, angle = FULL_TURN * loopHz * time + phase;
      buffer[i] += (Math.sin(angle) + 0.5 * Math.sin(2 * angle + 1) + 0.3 * Math.sin(3 * angle + 2) + 0.16 * Math.sin(4 * angle) + 0.08 * Math.sin(6 * angle)) * (0.72 + 0.28 * Math.sin(FULL_TURN * loopTremoloHz * time + tremoloPhase)) * 0.25;
    }
    yield;
  }
  let air = loopedNoise(sampleRate, 2, random, (noise) => {
    applyFilter(noise, "hp", 1100, 0.7, sampleRate), applyFilter(noise, "lp", 5200, 0.7, sampleRate);
  }, 0.25), flutterHz = snapToLoop(46, 2);
  for (let i = 0; i < length; i++) buffer[i] += air[i] * (0.55 + 0.45 * Math.sin(FULL_TURN * flutterHz * i / sampleRate)) * 0.5;
  return buffer;
}
function houndServoLoop(sampleRate, random) {
  let length = sampleRate * 2, buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, vibrato = 1.1 * Math.sin(FULL_TURN * 0.5 * time) + 0.5 * Math.sin(FULL_TURN * 1.5 * time + 1), phase = FULL_TURN * 310 * time + vibrato, tremolo = 0.7 + 0.3 * Math.sin(FULL_TURN * 1.5 * time), sample = (Math.sin(phase) + 0.45 * Math.sin(2 * phase + vibrato) + 0.2 * Math.sin(4 * phase + 0.5)) * 0.3 * tremolo, humPhase = FULL_TURN * 62 * time;
    sample += (Math.sin(humPhase) + 0.5 * Math.sin(2 * humPhase) + 0.33 * Math.sin(3 * humPhase) + 0.2 * Math.sin(5 * humPhase)) * 0.28, buffer[i] = sample;
  }
  let hiss = loopedNoise(sampleRate, 2, random, (noise) => {
    applyFilter(noise, "hp", 2800, 0.7, sampleRate), applyFilter(noise, "lp", 7e3, 0.7, sampleRate);
  }, 0.25);
  for (let i = 0; i < length; i++) buffer[i] += hiss[i] * 0.12 * (0.6 + 0.4 * Math.sin(FULL_TURN * 1.5 * i / sampleRate + 2));
  return buffer;
}
function relayHumLoop(sampleRate, random) {
  let length = sampleRate * 2, buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, phase = FULL_TURN * 50 * time;
    buffer[i] = (Math.sin(phase) * 0.5 + Math.sin(2 * phase + 0.4) + 0.5 * Math.sin(3 * phase + 1) + 0.3 * Math.sin(4 * phase) + 0.22 * Math.sin(6 * phase + 2) + 0.12 * Math.sin(10 * phase)) * 0.3 * (0.9 + 0.1 * Math.sin(FULL_TURN * 0.5 * time)) + Math.sin(FULL_TURN * 4100 * time) * 0.012 * (0.6 + 0.4 * Math.sin(FULL_TURN * 1 * time)) + Math.sin(FULL_TURN * 1250 * time + 0.6 * Math.sin(FULL_TURN * 2 * time)) * 0.02;
  }
  let noise = loopedNoise(sampleRate, 2, random, (raw) => applyFilter(raw, "bp", 2100, 1.2, sampleRate), 0.25);
  for (let i = 0; i < length; i++) buffer[i] += noise[i] * 0.16 * Math.pow(0.5 + 0.5 * Math.sin(FULL_TURN * 100 * i / sampleRate), 3);
  return buffer;
}
function gullFire(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.3), pitch = variant ? 1.07 : 1, phase = 0;
  mixInto(mix, noiseBurst(sampleRate, random, 8e-3, 12e-4, { hp: 3200 }), 0, 1.1, sampleRate);
  let zap = createBuffer(sampleRate, 0.12);
  for (let i = 0; i < zap.length; i++) {
    let time = i / sampleRate, hz = (380 + 620 * Math.exp(-time / 0.018)) * pitch;
    phase += hz / sampleRate;
    let saw = 2 * (phase - Math.floor(phase)) - 1;
    zap[i] = (saw + 0.5 * Math.sign(Math.sin(FULL_TURN * phase * 2.02))) * Math.exp(-time / 0.024);
  }
  return applyFilter(zap, "bp", 1500 * pitch, 0.9, sampleRate), mixInto(mix, zap, 0, 1.5, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.08, 0.014, { bp: 2400 * pitch, q: 1.4 }), 0, 0.7, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.05, 240, 120, 0.012, 0.014), 0, 0.5, sampleRate), mixInto(mix, modalRing(sampleRate, 0.05, [[3400 * pitch, 6e-3, 1], [5200, 5e-3, 0.6], [1900, 8e-3, 0.5]], random), 0.021, 0.2, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.15, 0.04, { hp: 6e3 }), 2e-3, 0.1, sampleRate), softClip(scaleBuffer(mix, 0.6), 1.6);
}
function houndFire(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.48), pitch = variant ? 0.94 : 1;
  return mixInto(mix, noiseBurst(sampleRate, random, 0.012, 2e-3, { hp: 1500, lp: 6e3 }), 0, 0.7, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.3, 112 * pitch, 37 * pitch, 0.035, 0.07), 0, 1.4, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.3, 0.045, { hp: 90, lp: 900 * pitch }), 0, 1.2, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.12, 0.024, { bp: 420 * pitch, q: 1.6 }), 0, 1.2, sampleRate), mixInto(mix, modalRing(sampleRate, 0.12, [[310 * pitch, 0.03, 1], [642 * pitch, 0.022, 0.7], [985 * pitch, 0.016, 0.5], [2200, 6e-3, 0.3]], random), 0.055, 0.3, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.02, 4e-3, { bp: 1800, q: 1 }), 0.055, 0.25, sampleRate), softClip(scaleBuffer(mix, 0.42), 1.8);
}
function houndStep(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.42), pitch = [1, 1.07, 0.93][variant % 3];
  mixInto(mix, sineSweep(sampleRate, 0.035, 920 * pitch, 610 * pitch), 0, 0.06, sampleRate);
  let impactTime = 0.03;
  return mixInto(mix, pitchedThump(sampleRate, 0.2, 84 * pitch, 41, 0.03, 0.05, 2e-3), impactTime, 1.1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.12, 0.03, { lp: 360 }), impactTime, 1.1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.03, 6e-3, { lp: 2600, hp: 500 }), impactTime, 0.4, sampleRate), mixInto(mix, modalRing(sampleRate, 0.12, [[522 * pitch, 0.026, 1], [1133 * pitch, 0.02, 0.7], [1871 * pitch, 0.014, 0.5], [3040 * pitch, 8e-3, 0.3]], random), impactTime, 0.2, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.14, 0.04, { hp: 3e3, att: 6e-3 }), impactTime + 0.01, 0.06, sampleRate), softClip(mix, 1.5);
}
function gullDeath(sampleRate, random) {
  let mix = createBuffer(sampleRate, 1.5), phases = [0, 0, 0, 0];
  mixInto(mix, noiseBurst(sampleRate, random, 0.02, 4e-3, { hp: 2500 }), 0, 0.9, sampleRate);
  let rotorHz = [184, 207, 233, 258];
  for (let i = 0; i < Math.round(1.1 * sampleRate); i++) {
    let time = i / sampleRate, pitchDrop = Math.pow(0.16, time / 1) * (1 + 0.06 * Math.sin(FULL_TURN * (9 - 5 * time) * time)), tone = 0;
    for (let j = 0; j < 4; j++) phases[j] += FULL_TURN * rotorHz[j] * pitchDrop / sampleRate, tone += Math.sin(phases[j]) + 0.5 * Math.sin(2 * phases[j]) + 0.3 * Math.sin(3 * phases[j]);
    let chop = 0.6 + 0.4 * Math.sign(Math.sin(FULL_TURN * (26 - 16 * time) * time));
    mix[i] += tone * 0.16 * chop * Math.exp(-time / 0.55) * (1 - Math.exp(-time / 0.01));
  }
  let noise = whiteNoise(sampleRate, 1, random);
  applySweptFilter(noise, "bp", expSweep(3200, 500), 1, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.35, 0.01)), 0, 0.3, sampleRate);
  let crashTime = 0.72;
  return mixInto(mix, noiseBurst(sampleRate, random, 0.2, 0.035, { lp: 3e3 }), crashTime, 1, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.12, 130, 55, 0.02, 0.035), crashTime, 0.8, sampleRate), mixInto(mix, modalRing(sampleRate, 0.4, [[705, 0.07, 1], [1490, 0.05, 0.7], [2610, 0.035, 0.5], [4020, 0.02, 0.3]], random), crashTime, 0.28, sampleRate), mixInto(mix, debrisGrains(sampleRate, random, 0.7, 26, { from: 0.02, fall: 1.7, hp: 1500, ampFall: 0.2, maxLen: 8e-3 }), crashTime, 0.5, sampleRate), mixInto(mix, modalRing(sampleRate, 0.2, [[1900, 0.03, 1], [3350, 0.02, 0.6]], random), crashTime + 0.19, 0.14, sampleRate), softClip(mix, 1.4);
}
function houndDeath(sampleRate, random) {
  let mix = createBuffer(sampleRate, 1.9), sawPhase = 0, sinePhase = 0, whine = createBuffer(sampleRate, 1.3);
  for (let i = 0; i < whine.length; i++) {
    let time = i / sampleRate, sawHz = 30 + 112 * Math.pow(1 - time / 1.3, 1.6);
    sawPhase += sawHz / sampleRate, sinePhase += (180 + 1050 * Math.exp(-time / 0.3)) / sampleRate, whine[i] = (2 * (sawPhase - Math.floor(sawPhase)) - 1) * (1 - Math.exp(-time / 0.02)) * Math.pow(1 - time / 1.3, 0.7) + Math.sin(FULL_TURN * sinePhase) * 0.25 * Math.exp(-time / 0.4);
  }
  applySweptFilter(whine, "lp", expSweep(1100, 160), 2.5, sampleRate), mixInto(mix, whine, 0, 0.55, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.03, 6e-3, { hp: 2e3 }), 0, 0.5, sampleRate);
  for (let [time, gain, pitch] of [[0.62, 1, 1], [0.84, 0.75, 1.22], [0.98, 0.5, 0.86], [1.17, 0.42, 1.4], [1.33, 0.22, 1.1]]) mixInto(mix, pitchedThump(sampleRate, 0.1, 105 * pitch, 48, 0.02, 0.035), time, gain * 0.9, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.08, 0.016, { lp: 2400 }), time, gain * 0.8, sampleRate), mixInto(mix, modalRing(sampleRate, 0.3, [[388 * pitch, 0.07, 1], [861 * pitch, 0.05, 0.7], [1540 * pitch, 0.035, 0.5], [2750 * pitch, 0.02, 0.35]], random), time, gain * 0.3, sampleRate);
  return mixInto(mix, debrisGrains(sampleRate, random, 1, 22, { from: 0, fall: 1.2, hp: 1800, ampFall: 0.4, maxLen: 7e-3 }), 0.62, 0.3, sampleRate), softClip(scaleBuffer(mix, 0.55), 1.5);
}
function alertBeeps(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 0.52), lowHz = variant ? 622 : 1320, highHz = lowHz * 1.4142, phase = 0, addBeep = (start, duration, hz, bend) => {
    let length = Math.round(duration * sampleRate), offset = Math.round(start * sampleRate);
    for (let i = 0; i < length; i++) {
      let progress = i / length, time = i / sampleRate;
      phase += FULL_TURN * hz * (1 + bend * progress) / sampleRate;
      let tone = Math.sin(phase + 1.6 * Math.sin(phase * 0.25) + 0.4 * Math.sin(FULL_TURN * 71 * time));
      mix[offset + i] += Math.tanh(tone * 2.2) * Math.min(1, i / (4e-3 * sampleRate), (length - i) / (0.012 * sampleRate));
    }
  };
  return addBeep(0, 0.09, lowHz, 0), addBeep(0.12, 0.17, highHz, -0.05), variant && addBeep(0.3, 0.2, lowHz * 0.5, 0.5), applyFilter(mix, "bp", variant ? 1100 : 2100, 0.6, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.4, 0.2, { hp: 4e3, att: 0.02 }), 0, 0.03, sampleRate), mix;
}
function telegraphCharge(sampleRate, random, variant) {
  let buffer = createBuffer(sampleRate, 0.6), length = buffer.length, chargeTime = 0.55, phase = 0, phase2 = 0;
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, progress = Math.min(1, time / chargeTime), envelope = Math.pow(progress, 1.4) * (time < chargeTime ? 1 : Math.exp(-(time - chargeTime) / 8e-3));
    if (variant) {
      phase += (170 + 380 * progress * progress) / sampleRate, phase2 += (680 + 900 * progress) / sampleRate;
      let saw = 2 * (phase - Math.floor(phase)) - 1;
      buffer[i] = (saw * (0.7 + 0.3 * Math.sin(FULL_TURN * 38 * time)) + 0.35 * Math.sin(FULL_TURN * phase2)) * envelope;
    } else phase += (620 + 1900 * progress * progress * progress) / sampleRate, phase2 += (1240 + 3800 * progress * progress * progress) * 1.003 / sampleRate, buffer[i] = (Math.sin(FULL_TURN * phase) + 0.4 * Math.sin(FULL_TURN * phase2) + 0.25 * Math.sign(Math.sin(FULL_TURN * phase * 0.5))) * envelope * (0.8 + 0.2 * Math.sin(FULL_TURN * (20 + 60 * progress) * time));
  }
  applyFilter(buffer, "lp", variant ? 2600 : 7e3, 0.7, sampleRate), applyFilter(buffer, "hp", variant ? 120 : 400, 0.7, sampleRate);
  let tickCount = variant ? 7 : 5;
  for (let i = 0; i < tickCount; i++) {
    let tickTime = chargeTime * Math.sqrt(i / tickCount);
    mixInto(buffer, modalRing(sampleRate, 0.03, [[variant ? 1500 : 3800, 4e-3, 1], [variant ? 2600 : 6100, 3e-3, 0.6]], random), tickTime, 0.12 + 0.2 * i / tickCount, sampleRate);
  }
  return buffer;
}
function explosion(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 3), pitch = variant ? 0.9 : 1;
  mixInto(mix, noiseBurst(sampleRate, random, 0.03, 6e-3, { hp: 1500 }), 0, 1.8, sampleRate), mixInto(mix, pitchedThump(sampleRate, 1.6, 96 * pitch, 27, 0.16, 0.36, 1e-3), 0, 0.85, sampleRate);
  let blast = whiteNoise(sampleRate, 1.6, random);
  applySweptFilter(blast, "lp", expSweep(2800, 260, 0.5), 0.7, sampleRate), mixInto(mix, applyEnvelope(blast, sampleRate, decayEnvelope(0.26, 2e-3)), 0, 3.2, sampleRate);
  let rumble = whiteNoise(sampleRate, 2.6, random);
  applyFilter(rumble, "lp", 120, 0.7, sampleRate), mixInto(mix, applyEnvelope(rumble, sampleRate, decayEnvelope(0.7, 0.03)), 0, 2.2, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.5, 0.09, { bp: 520 * pitch, q: 1.2 }), 0, 1.3, sampleRate), mixInto(mix, debrisGrains(sampleRate, random, 2.5, 120, { from: 0.25, fall: 1.5, hp: 1500, lp: 9e3, ampFall: 0.8, maxLen: 0.01 }), 0, 0.5, sampleRate);
  for (let i = 0; i < 7; i++) {
    let hz = randomRange(random, 900, 3600);
    mixInto(mix, modalRing(sampleRate, 0.2, [[hz, randomRange(random, 0.02, 0.06), 1], [hz * 1.61, 0.02, 0.5]], random), randomRange(random, 0.4, 1.9), randomRange(random, 0.03, 0.09), sampleRate);
  }
  return softClip(scaleBuffer(mix, 0.36), 1.7);
}
function relayCut(sampleRate, random) {
  let mix = createBuffer(sampleRate, 1.7);
  mixInto(mix, noiseBurst(sampleRate, random, 0.01, 2e-3, { hp: 2500 }), 0, 1, sampleRate);
  let sparks = whiteNoise(sampleRate, 0.5, random);
  applyFilter(sparks, "bp", 3e3, 0.8, sampleRate);
  let gate = 1;
  for (let i = 0; i < sparks.length; i++) {
    let time = i / sampleRate;
    i % 220 === 0 && (gate = random() < 0.55 + 0.4 * (1 - time / 0.5) ? 1 : 0), sparks[i] = (sparks[i] * (Math.sin(FULL_TURN * 100 * time) > -0.2 ? 1 : 0.15) + 0.35 * Math.sign(Math.sin(FULL_TURN * 100 * time)) * (random() - 0.3)) * gate * Math.exp(-time / 0.3);
  }
  mixInto(mix, sparks, 5e-3, 0.8, sampleRate);
  let powerDown = createBuffer(sampleRate, 1.25), humPhase = 0, whinePhase = 0;
  for (let i = 0; i < powerDown.length; i++) {
    let time = i / sampleRate, pitchDrop = Math.pow(0.22, time / 1.2);
    humPhase += FULL_TURN * 100 * pitchDrop / sampleRate, whinePhase += FULL_TURN * (150 + 1900 * Math.pow(1 - time / 1.25, 2.2)) / sampleRate, powerDown[i] = ((Math.sin(humPhase) + 0.6 * Math.sin(2 * humPhase) + 0.4 * Math.sin(3 * humPhase) + 0.25 * Math.sin(5 * humPhase)) * 0.5 + Math.sin(whinePhase) * 0.22) * Math.pow(1 - time / 1.25, 1.2) * (1 - Math.exp(-time / 0.03));
  }
  return mixInto(mix, powerDown, 0.4, 0.8, sampleRate), mixInto(mix, pitchedThump(sampleRate, 0.12, 140, 60, 0.03, 0.04), 0.4, 0.5, sampleRate), softClip(mix, 1.3);
}
function* thunder(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 6.5), noise = whiteNoise(sampleRate, 6.4, random);
  yield, applySweptFilter(noise, "lp", expSweep(variant ? 520 : 380, 70, 0.6), 0.7, sampleRate), yield;
  let rolls = [];
  for (let i = 0; i < 9; i++) rolls.push([randomRange(random, 0.05, 3.6), randomRange(random, 0.12, 0.5), randomRange(random, 0.4, 1)]);
  for (let i = 0; i < noise.length; i++) {
    let time = i / sampleRate, swell = 0;
    for (let [center, width, gain] of rolls) {
      let offset = (time - center) / width;
      swell += gain * Math.exp(-offset * offset);
    }
    noise[i] *= (0.25 + swell) * Math.exp(-time / 1.9) * (1 - Math.exp(-time / 0.05));
  }
  mixInto(mix, noise, 0, 1, sampleRate), yield;
  let rumble = whiteNoise(sampleRate, 6, random);
  return applyFilter(rumble, "bp", 48, 1.2, sampleRate), mixInto(mix, applyEnvelope(rumble, sampleRate, decayEnvelope(2, 0.2)), 0.05, 3, sampleRate), variant && mixInto(mix, noiseBurst(sampleRate, random, 0.3, 0.06, { hp: 300, lp: 2500 }), 0.02, 0.25, sampleRate), mix;
}
var foghornHarmonics = [0, 1, 0.435, 0.268, 0.19, 0.145, 0.116, 0.097];
function foghorn(sampleRate, random) {
  let buffer = createBuffer(sampleRate, 5), length = buffer.length;
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, vibrato = 25e-4 * Math.sin(FULL_TURN * 4.3 * time), envelope = Math.min(1, time / 0.45) * Math.min(1, (5 - time) / 1.5) * (time < 3.2 ? 1 : Math.exp(-(time - 3.2) / 0.7)), sample = 0;
    for (let harmonic = 1; harmonic <= 7; harmonic++) sample += Math.sin(FULL_TURN * 92.5 * harmonic * time * (1 + vibrato) + harmonic) * foghornHarmonics[harmonic];
    for (let harmonic = 1; harmonic <= 4; harmonic++) sample += 0.45 * Math.sin(FULL_TURN * 138.6 * harmonic * time + harmonic * 2) * foghornHarmonics[harmonic];
    buffer[i] = sample * envelope;
  }
  return applyFilter(buffer, "lp", 520, 0.7, sampleRate), buffer;
}
function gullCry(sampleRate, random, variant) {
  let buffer = createBuffer(sampleRate, 1.4), noteCount = variant ? 3 : 4, cursor = 0.02;
  for (let note = 0; note < noteCount; note++) {
    let duration = randomRange(random, 0.17, 0.26) * (variant ? 1.4 : 1), length = Math.round(duration * sampleRate), start = Math.round(cursor * sampleRate), baseHz = (variant ? 1250 : 1550) * (1 - note * 0.04), phase = 0;
    for (let i = 0; i < length && start + i < buffer.length; i++) {
      let progress = i / length, hz = baseHz * (1 + 0.55 * Math.sin(Math.PI * Math.pow(progress, 0.6)) - 0.25 * progress);
      phase += FULL_TURN * hz / sampleRate;
      let trill = 1 + 0.3 * Math.sin(FULL_TURN * 63 * i / sampleRate);
      buffer[start + i] += (Math.sin(phase) + 0.6 * Math.sin(2 * phase + 0.5) + 0.35 * Math.sin(3 * phase) + 0.15 * Math.sin(4 * phase)) * trill * Math.pow(Math.sin(Math.PI * progress), 0.7) * (1 - note * 0.14);
    }
    cursor += duration + randomRange(random, 0.05, 0.12);
  }
  return applyFilter(buffer, "lp", 4200, 0.7, sampleRate), buffer;
}
function halyardClink(sampleRate, random, variant) {
  let mix = createBuffer(sampleRate, 1.1), pitch = variant ? 1.19 : 1, time = 0.01, hitCount = variant ? 3 : 4;
  for (let i = 0; i < hitCount; i++) mixInto(mix, modalRing(sampleRate, 0.5, [[2310 * pitch, randomRange(random, 0.06, 0.13), 1], [3740 * pitch, 0.07, 0.7], [5910 * pitch, 0.04, 0.5], [8130 * pitch, 0.025, 0.3], [1012 * pitch, 0.03, 0.3]], random), time, randomRange(random, 0.35, 1), sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 4e-3, 1e-3, { hp: 3e3 }), time, 0.3, sampleRate), time += randomRange(random, 0.09, 0.26);
  return mix;
}
function containerBang(sampleRate, random) {
  let mix = createBuffer(sampleRate, 2.8), bang = createBuffer(sampleRate, 2.2);
  return mixInto(bang, modalRing(sampleRate, 2.2, [[47, 0.7, 1], [77, 0.55, 0.9], [121, 0.4, 0.7], [163, 0.3, 0.5], [214, 0.22, 0.4], [330, 0.12, 0.25]], random), 0, 0.5, sampleRate), mixInto(bang, noiseBurst(sampleRate, random, 0.5, 0.11, { lp: 420 }), 0, 1, sampleRate), mixInto(mix, bang, 0, 1, sampleRate), mixInto(mix, bang, 0.36, 0.3, sampleRate), mixInto(mix, bang, 0.61, 0.12, sampleRate), mix;
}
function uiClick(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.09);
  return mixInto(mix, modalRing(sampleRate, 0.08, [[1820, 9e-3, 1], [2730, 7e-3, 0.6], [640, 0.012, 0.5]], random), 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 4e-3, 1e-3, { hp: 2500 }), 0, 0.5, sampleRate), mix;
}
function uiHover(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.06);
  return mixInto(mix, modalRing(sampleRate, 0.05, [[3200, 8e-3, 1], [4800, 5e-3, 0.3]], random), 0, 1, sampleRate), mix;
}
function shutterClick(sampleRate, random) {
  let mix = createBuffer(sampleRate, 0.095);
  mixInto(mix, noiseBurst(sampleRate, random, 0.014, 0.0022, { bp: 2900, q: 1.8 }), 0, 0.9, sampleRate);
  mixInto(mix, modalRing(sampleRate, 0.018, [[1450, 0.004, 0.45], [3800, 0.003, 0.3]], random), 0, 0.5, sampleRate);
  mixInto(mix, noiseBurst(sampleRate, random, 0.018, 0.0028, { bp: 2150, q: 1.6 }), 0.025, 0.85, sampleRate);
  mixInto(mix, modalRing(sampleRate, 0.022, [[980, 0.005, 0.4], [2600, 0.0035, 0.25]], random), 0.025, 0.45, sampleRate);
  return mix;
}
function* rainLoop(sampleRate, random) {
  let renderChannel = function* (rng) {
    let hiss = loopedNoise(sampleRate, 6, rng, (noise) => {
      applyFilter(noise, "hp", 900, 0.6, sampleRate), applyFilter(noise, "lp", 8500, 0.6, sampleRate);
    });
    yield;
    let body = loopedNoise(sampleRate, 6, rng, (noise) => {
      applyFilter(noise, "bp", 420, 0.5, sampleRate);
    }), length = hiss.length, mix = mixLayers(length, [hiss, 0.5], [body, 0.75]), drops = new Float32Array(length);
    for (let i = 0; i < 1020; i++) {
      let position = Math.floor(rng() * length), dropLength = Math.round(randomRange(rng, 6e-4, 3e-3) * sampleRate), loudness = Math.pow(rng(), 3) * 1.6 + 0.15;
      for (let j = 0; j < dropLength; j++) drops[position] += (rng() * 2 - 1) * loudness * Math.exp(-5 * j / dropLength), ++position >= length && (position = 0);
    }
    yield, applySweptFilter(drops, "hp", () => 2200, 0.7, sampleRate, 2), yield;
    for (let i = 0; i < 30; i++) {
      let hz = randomRange(rng, 700, 2100);
      mixWrapped(drops, sineSweep(sampleRate, randomRange(rng, 8e-3, 0.02), hz, hz * 1.7), rng() * 6, randomRange(rng, 0.08, 0.3), sampleRate);
    }
    for (let i = 0; i < length; i++) mix[i] += drops[i] * 0.55;
    return mix;
  };
  return [yield* renderChannel(seededRandom(Math.floor(random() * 1e9))), yield* renderChannel(seededRandom(Math.floor(random() * 1e9)))];
}
function* rainInteriorLoop(sampleRate, random) {
  let renderChannel = function* (rng) {
    let bed = loopedNoise(sampleRate, 6, rng, (noise) => {
      applyFilter(noise, "lp", 1300, 0.6, sampleRate), applyFilter(noise, "hp", 110, 0.7, sampleRate);
    }), length = bed.length, impulses = new Float32Array(length);
    for (let i = 0; i < 1560; i++) impulses[Math.floor(rng() * length)] += (rng() * 2 - 1) * (0.2 + Math.pow(rng(), 4) * 3);
    let mix = mixLayers(length, [bed, 0.8]);
    for (let [hz, q, gain] of [[1820, 14, 1], [2740, 16, 0.8], [4150, 18, 0.6], [6200, 14, 0.35], [940, 8, 0.7]]) {
      let resonance = Float32Array.from(impulses);
      applySweptFilter(resonance, "bp", () => hz, q, sampleRate, 2);
      for (let i = 0; i < length; i++) mix[i] += resonance[i] * gain * 5;
      yield;
    }
    for (let i = 0; i < 4; i++) {
      let hz = randomRange(rng, 900, 1600);
      mixWrapped(mix, sineSweep(sampleRate, 0.014, hz, hz * 1.8), rng() * 6, 0.25, sampleRate);
    }
    return mix;
  };
  return [yield* renderChannel(seededRandom(Math.floor(random() * 1e9))), yield* renderChannel(seededRandom(Math.floor(random() * 1e9)))];
}
function windLoop(sampleRate, random) {
  let gust = whiteNoise(sampleRate, 8.5, random), whistle = Float32Array.from(gust);
  applySweptFilter(gust, "bp", (progress) => {
    let time = progress * 8.5;
    return 380 + 190 * Math.sin(FULL_TURN * time / 8) + 90 * Math.sin(FULL_TURN * time / 2.667 + 1);
  }, 1.3, sampleRate), applySweptFilter(whistle, "bp", (progress) => {
    let time = progress * 8.5;
    return 1350 + 260 * Math.sin(FULL_TURN * time / 4 + 2);
  }, 9, sampleRate);
  for (let i = 0; i < gust.length; i++) {
    let time = i / sampleRate;
    gust[i] = gust[i] * (0.7 + 0.3 * Math.sin(FULL_TURN * time / 8 + 0.5)) + whistle[i] * 0.22 * Math.pow(0.5 + 0.5 * Math.sin(FULL_TURN * time / 4 + 1), 2);
  }
  return crossfadeLoop(gust, sampleRate * 8, true);
}
function* seaLoop(sampleRate, random) {
  let surf = whiteNoise(sampleRate, 8.5, random), foam = whiteNoise(sampleRate, 8 + 0.5, random), slap = whiteNoise(sampleRate, 8 + 0.5, random);
  yield, applyFilter(surf, "lp", 1100, 0.6, sampleRate), applyFilter(surf, "hp", 70, 0.7, sampleRate), applyFilter(foam, "hp", 2400, 0.7, sampleRate), applyFilter(slap, "bp", 520, 1.2, sampleRate), yield;
  for (let i = 0; i < surf.length; i++) {
    let time = i / sampleRate, wavePhase = time % 4 / 4, swell = Math.pow(0.5 - 0.5 * Math.cos(FULL_TURN * wavePhase), 1.5), crash = Math.exp(-Math.pow((wavePhase - 0.5) / 0.05, 2)), wash = Math.exp(-Math.pow((wavePhase - 0.68) / 0.16, 2)), backSwell = 0.5 - 0.5 * Math.cos(FULL_TURN * ((time + 1.3) % 2.667) / 2.667);
    surf[i] = surf[i] * (0.3 + 0.7 * swell + 0.25 * backSwell) + slap[i] * crash * 1.8 + foam[i] * wash * 0.35;
  }
  return crossfadeLoop(surf, sampleRate * 8, true);
}
var MUSIC = { bpm: 100, bar: 2.4, loopBars: 8, sr: 32e3 }, CHORDS = [{ root: 38, tones: [0, 3, 7, 12, 10], base: 50 }, { root: 34, tones: [0, 4, 7, 12, 11], base: 46 }, { root: 31, tones: [0, 3, 7, 12, 10], base: 43 }, { root: 33, tones: [0, 5, 7, 12, 10], base: 45 }];
function padNote(sampleRate, hz, holdSeconds, attackTime, releaseSeconds, detune, random) {
  let length = Math.round((holdSeconds + releaseSeconds) * sampleRate), buffer = new Float32Array(length), phases = [random(), random(), random()], ratios = [1 - detune, 1, 1 + detune * 1.1];
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, sum = 0;
    for (let j = 0; j < 3; j++) phases[j] += hz * ratios[j] / sampleRate, phases[j] -= Math.floor(phases[j]), sum += 2 * phases[j] - 1;
    let envelope = time < holdSeconds ? 1 - Math.exp(-time / attackTime) : (1 - Math.exp(-holdSeconds / attackTime)) * Math.exp(-(time - holdSeconds) / (releaseSeconds * 0.3));
    buffer[i] = sum * envelope * 0.33;
  }
  return fadeEdges(buffer, sampleRate, 0, 0.1), buffer;
}
function* musicDrone(sampleRate, random) {
  let loopSeconds = MUSIC.bar * 8, length = Math.round(loopSeconds * sampleRate), renderChannel = function* (rng) {
    let buffer = new Float32Array(length);
    for (let bar = 0; bar < 4; bar++) {
      let chord = CHORDS[bar], start = bar * 4.8;
      for (let [semitone, level] of [[0, 1], [7, 0.6], [12, 0.5], [chord.tones[1] + 12, 0.28]]) mixWrapped(buffer, padNote(sampleRate, midiToFrequency(chord.root + semitone), 4.6, 1.3, 1.8, 35e-4, rng), start - 0.5, level * 0.3, sampleRate), yield;
    }
    return mixWrapped(buffer, padNote(sampleRate, midiToFrequency(26), loopSeconds - 0.2, 2.5, 0.2, 2e-3, rng), 0.1, 0.16, sampleRate), yield, applySweptFilter(buffer, "lp", (progress) => 560 + 300 * Math.sin(FULL_TURN * progress * 2) + 120 * Math.sin(FULL_TURN * progress * 5 + 1), 0.9, sampleRate, 2), yield, buffer;
  };
  return [yield* renderChannel(seededRandom(Math.floor(random() * 1e9))), yield* renderChannel(seededRandom(Math.floor(random() * 1e9)))];
}
function pluckNote(sampleRate, hz, brightness) {
  let length = Math.round(0.42 * sampleRate), buffer = new Float32Array(length), phase = 0, subPhase = 0, stage1 = 0, stage2 = 0, smoothing = 0;
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate;
    phase += hz / sampleRate, phase -= Math.floor(phase), subPhase += hz * 0.5 / sampleRate, subPhase -= Math.floor(subPhase);
    let wave = 2 * phase - 1 + 0.4 * (subPhase < 0.5 ? 1 : -1);
    (i & 15) === 0 && (smoothing = 1 - Math.exp(-FULL_TURN * (300 + 2600 * brightness * Math.exp(-time / 0.06)) / sampleRate)), stage1 += (wave - stage1) * smoothing, stage2 += (stage1 - stage2) * smoothing, buffer[i] = stage2 * Math.exp(-time / 0.1) * Math.min(1, i / 40);
  }
  return fadeEdges(buffer, sampleRate, 0, 0.03);
}
function* musicOstinato(sampleRate) {
  let loopSeconds = MUSIC.bar * 8, buffer = new Float32Array(Math.round(loopSeconds * sampleRate)), pattern = [0, 0, 2, 0, 1, 0, 2, 0, 3, 0, 2, 0, 1, 0, 4, 2], accents = [1, 0.45, 0.7, 0.45, 0.85, 0.45, 0.7, 0.5, 1, 0.45, 0.7, 0.45, 0.85, 0.5, 0.8, 0.6];
  for (let step = 0; step < 128; step++) {
    let chord = CHORDS[step >> 5 & 3], slot = step & 15, note = pluckNote(sampleRate, midiToFrequency(chord.base + chord.tones[pattern[slot]]), accents[slot]);
    mixWrapped(buffer, note, step * 0.15, 0.5 * (0.5 + 0.5 * accents[slot]), sampleRate), mixWrapped(buffer, note, step * 0.15 + 0.45, 0.14, sampleRate), (step & 7) === 7 && (yield);
  }
  return buffer;
}
function* musicPercussion(sampleRate, random) {
  let loopSeconds = MUSIC.bar * 4, buffer = new Float32Array(Math.round(loopSeconds * sampleRate)), makeKick = () => mixLayers(Math.round(0.9 * sampleRate), [pitchedThump(sampleRate, 0.9, 74, 34, 0.07, 0.24, 2e-3), 1], [noiseBurst(sampleRate, random, 0.4, 0.07, { lp: 240 }), 1.2], [noiseBurst(sampleRate, random, 0.05, 8e-3, { bp: 1400, q: 0.8 }), 0.25]), makeTom = (hz) => mixLayers(Math.round(0.5 * sampleRate), [pitchedThump(sampleRate, 0.5, hz, hz * 0.55, 0.05, 0.12, 2e-3), 1], [noiseBurst(sampleRate, random, 0.1, 0.02, { lp: 600 }), 0.5]), makeHat = (openness) => noiseBurst(sampleRate, random, 0.06, 8e-3 + openness * 0.01, { hp: 6500 });
  for (let bar = 0; bar < 4; bar++) {
    let start = bar * 2.4;
    mixWrapped(buffer, makeKick(), start, 1, sampleRate), mixWrapped(buffer, makeTom(104), start + 1.5, 0.55, sampleRate), bar % 2 === 1 && mixWrapped(buffer, makeKick(), start + 2.1, 0.6, sampleRate);
    for (let step = 0; step < 16; step++) mixWrapped(buffer, makeHat(step % 4 === 2 ? 1 : 0), start + step * 0.15, step % 4 === 2 ? 0.34 : step % 2 ? 0.11 : 0.2, sampleRate);
    yield;
  }
  for (let [step, hz] of [[12, 120], [13, 104], [14, 88], [15, 74]]) mixWrapped(buffer, makeTom(hz), 7.2 + step * 0.15, 0.6, sampleRate);
  return softClip(buffer, 1.3);
}
function brassSwell(sampleRate, hz, seconds) {
  let length = Math.round(seconds * sampleRate), buffer = new Float32Array(length), phase = 0, detunePhase = 0, state1 = 0, state2 = 0, coefficients = null;
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, progress = i / length, envelope = Math.pow(Math.sin(Math.PI * Math.pow(progress, 0.8)), 1.5), vibrato = 1 + 4e-3 * Math.sin(FULL_TURN * 5.1 * time) * Math.min(1, time);
    phase += hz * vibrato / sampleRate, phase -= Math.floor(phase), detunePhase += hz * 1.004 * vibrato / sampleRate, detunePhase -= Math.floor(detunePhase), (i & 31) === 0 && (coefficients = biquadCoefficients("lp", 240 + 1700 * envelope * envelope, 1.1, sampleRate));
    let wave = 2 * phase - 1 + (2 * detunePhase - 1), filtered = coefficients[0] * wave + state1;
    state1 = coefficients[1] * wave - coefficients[3] * filtered + state2, state2 = coefficients[2] * wave - coefficients[4] * filtered, buffer[i] = filtered * envelope * 0.5;
  }
  return buffer;
}
function* musicBrass(sampleRate) {
  let loopSeconds = MUSIC.bar * 8, buffer = new Float32Array(Math.round(loopSeconds * sampleRate));
  for (let bar = 0; bar < 4; bar++) {
    let chord = CHORDS[bar];
    for (let [semitone, level] of [[12, 1], [19, 0.7], [24 + chord.tones[1], 0.5], [24, 0.4]]) mixWrapped(buffer, brassSwell(sampleRate, midiToFrequency(chord.root + semitone), 4.7), bar * 4.8 + 0.05, level * 0.3, sampleRate), yield;
  }
  return buffer;
}
function bellNote(sampleRate, hz, seconds) {
  let buffer = modalRing(sampleRate, seconds, [[hz, seconds * 0.3, 1], [hz * 2.003, seconds * 0.18, 0.4], [hz * 3.01, seconds * 0.1, 0.18], [hz * 4.2, seconds * 0.05, 0.1], [hz * 0.5, seconds * 0.3, 0.25]]), attackLength = Math.round(6e-3 * sampleRate);
  for (let i = 0; i < attackLength; i++) buffer[i] *= i / attackLength;
  return fadeEdges(buffer, sampleRate, 0, 0.2);
}
function* musicMotif(sampleRate) {
  let loopSeconds = MUSIC.bar * 8, buffer = new Float32Array(Math.round(loopSeconds * sampleRate)), playNote = (time, note, gain) => {
    let bell = bellNote(sampleRate, midiToFrequency(note), 3.2);
    mixWrapped(buffer, bell, time, gain, sampleRate), mixWrapped(buffer, bell, time + 0.45, gain * 0.28, sampleRate), mixWrapped(buffer, bell, time + 0.9, gain * 0.1, sampleRate);
  };
  for (let [time, note] of [[0, 62], [0.9, 69], [1.8, 70], [3, 65]]) playNote(time, note, 0.5), yield;
  for (let [time, note] of [[0, 62], [0.9, 69], [1.8, 72], [3, 67]]) playNote(9.6 + time, note, 0.42), yield;
  return buffer;
}
function* objectiveStinger(sampleRate) {
  let mix = createBuffer(sampleRate, 2.8);
  [57, 62, 65, 69].forEach((note, index) => {
    mixInto(mix, bellNote(sampleRate, midiToFrequency(note), 1.6), index * 0.15, 0.45 + index * 0.08, sampleRate), mixInto(mix, pluckNote(sampleRate, midiToFrequency(note), 1), index * 0.15, 0.3, sampleRate);
  }), mixInto(mix, pitchedThump(sampleRate, 0.8, 73.4, 36.7, 0.1, 0.25, 2e-3), 0.45, 0.7, sampleRate);
  for (let note of [50, 57, 62, 64]) mixInto(mix, brassSwell(sampleRate, midiToFrequency(note), 2.2), 0.45, 0.14, sampleRate), yield;
  return mix;
}
function* allObjectivesStinger(sampleRate) {
  let mix = createBuffer(sampleRate, 4.2);
  mixInto(mix, pitchedThump(sampleRate, 1, 73.4, 36.7, 0.1, 0.3, 2e-3), 0, 0.9, sampleRate), mixInto(mix, pitchedThump(sampleRate, 1, 73.4, 36.7, 0.1, 0.3, 2e-3), 0.6, 0.7, sampleRate);
  for (let note of [50, 57, 62, 65]) mixInto(mix, brassSwell(sampleRate, midiToFrequency(note), 1.5), 0, 0.16, sampleRate), yield;
  for (let note of [48, 55, 60, 64]) mixInto(mix, brassSwell(sampleRate, midiToFrequency(note), 1.4), 0.6, 0.16, sampleRate), yield;
  for (let note of [50, 57, 62, 65, 69]) mixInto(mix, brassSwell(sampleRate, midiToFrequency(note), 2.9), 1.2, 0.17, sampleRate), yield;
  return [62, 65, 69, 74].forEach((note, index) => mixInto(mix, bellNote(sampleRate, midiToFrequency(note), 2), 1.2 + index * 0.15, 0.4, sampleRate)), mix;
}
function* completeStinger(sampleRate) {
  let mix = createBuffer(sampleRate, 6);
  mixInto(mix, pitchedThump(sampleRate, 1.4, 73.4, 36.7, 0.15, 0.4, 3e-3), 0, 0.9, sampleRate);
  for (let [note, level] of [[38, 1], [50, 0.8], [57, 0.7], [62, 0.7], [66, 0.7], [69, 0.5]]) mixInto(mix, brassSwell(sampleRate, midiToFrequency(note), 5.6), 0, 0.14 * level, sampleRate), yield;
  return [62, 66, 69, 74, 78, 81].forEach((note, index) => {
    mixInto(mix, bellNote(sampleRate, midiToFrequency(note), 3), 0.3 + index * 0.3, 0.42, sampleRate), mixInto(mix, bellNote(sampleRate, midiToFrequency(note), 3), 0.75 + index * 0.3, 0.12, sampleRate);
  }), mix;
}
function deathStinger(sampleRate, random) {
  let mix = createBuffer(sampleRate, 3.8), length = mix.length, phases = [0, 0, 0];
  for (let i = 0; i < length; i++) {
    let time = i / sampleRate, pitchDrop = Math.pow(2, -1.1 * Math.pow(time / 3.8, 0.7)), sum = 0;
    [73.42, 110, 146.83].forEach((hz, j) => {
      phases[j] += hz * pitchDrop * (1 + j * 2e-3) / sampleRate, phases[j] -= Math.floor(phases[j]), sum += (2 * phases[j] - 1) * (j === 1 ? 0.6 : 1);
    }), mix[i] = sum * 0.3 * Math.pow(1 - time / 3.8, 1.3) * (1 - Math.exp(-time / 0.01));
  }
  return applySweptFilter(mix, "lp", expSweep(1500, 110, 0.7), 1.2, sampleRate), mixInto(mix, pitchedThump(sampleRate, 1.2, 82, 30, 0.12, 0.35, 2e-3), 0, 1, sampleRate), mixInto(mix, noiseBurst(sampleRate, random, 0.3, 0.06, { lp: 300 }), 0, 0.8, sampleRate), mix;
}
function outdoorImpulse(sampleRate, random) {
  let renderChannel = (rng, side) => {
    let mix = createBuffer(sampleRate, 1.4), reflections = [[0.062, 0.55], [0.089, 0.42], [0.118, 0.36], [0.151, 0.26], [0.178, 0.2], [0.243, 0.1]];
    for (let [delay, gain] of reflections) mixInto(mix, noiseBurst(sampleRate, rng, 0.01, 18e-4, { hp: 700, lp: 5500 }), delay * (side ? 1.07 : 0.96) + randomRange(rng, 0, 6e-3), gain * randomRange(rng, 0.6, 1.15), sampleRate);
    let noise = whiteNoise(sampleRate, 1.3, rng);
    return applyFilter(noise, "hp", 300, 0.7, sampleRate), applySweptFilter(noise, "lp", expSweep(6e3, 900, 0.6), 0.7, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.27, 0.04)), 0.04, 0.045, sampleRate), mix;
  };
  return [renderChannel(seededRandom(Math.floor(random() * 1e9)), 0), renderChannel(seededRandom(Math.floor(random() * 1e9)), 1)];
}
function shedImpulse(sampleRate, random) {
  let renderChannel = (rng, side) => {
    let mix = createBuffer(sampleRate, 2.2), noise = whiteNoise(sampleRate, 2.18, rng);
    applySweptFilter(noise, "lp", expSweep(5200, 650, 0.5), 0.7, sampleRate), mixInto(mix, applyEnvelope(noise, sampleRate, decayEnvelope(0.33, 6e-3)), 0.012, 0.3, sampleRate);
    let lowNoise = whiteNoise(sampleRate, 2.1, rng);
    applyFilter(lowNoise, "lp", 260, 0.7, sampleRate), mixInto(mix, applyEnvelope(lowNoise, sampleRate, decayEnvelope(0.4, 0.01)), 0.012, 0.5, sampleRate);
    for (let [delay, gain] of [[0.018, 0.7], [0.031, 0.55], [0.047, 0.45], [0.093, 0.3], [0.139, 0.2]]) mixInto(mix, noiseBurst(sampleRate, rng, 8e-3, 15e-4, { lp: 4500 }), delay * (side ? 1.09 : 0.95), gain, sampleRate);
    return mix;
  };
  return [renderChannel(seededRandom(Math.floor(random() * 1e9)), 0), renderChannel(seededRandom(Math.floor(random() * 1e9)), 1)];
}
var SR_HI = 44100, SR_MID = 32e3, SR_LO = 22050, SOUND_TABLE = { rifle_shot: { gen: rifleShot, n: 4, sr: SR_HI, peak: 0.97, bus: "near", max: 5, pri: 9, boot: 1 }, rifle_tail_out: { gen: rifleTailOutdoor, n: 2, sr: SR_MID, peak: 0.5, bus: "dry", max: 3, pri: 8, boot: 1 }, rifle_tail_in: { gen: rifleTailIndoor, n: 2, sr: SR_MID, peak: 0.62, bus: "dry", max: 3, pri: 8, boot: 1 }, rifle_dry: { gen: rifleDryClick, n: 1, sr: SR_HI, peak: 0.5, bus: "near", max: 2, pri: 6, boot: 1 }, reload_magout: { gen: magazineOut, n: 1, sr: SR_HI, peak: 0.6, bus: "near", max: 2, pri: 6 }, reload_magin: { gen: magazineIn, n: 1, sr: SR_HI, peak: 0.65, bus: "near", max: 2, pri: 6 }, reload_bolt: { gen: boltRelease, n: 1, sr: SR_HI, peak: 0.8, bus: "near", max: 2, pri: 6 }, shell_bounce: { gen: shellBounce, n: 3, sr: SR_HI, peak: 0.3, bus: "world", max: 4, pri: 1, ref: 2, roll: 1 }, step_concrete: { gen: concreteStep, n: 4, sr: SR_MID, peak: 0.45, bus: "near", max: 3, pri: 3, boot: 1 }, step_water: { gen: waterStep, n: 3, sr: SR_MID, peak: 0.5, bus: "near", max: 3, pri: 3, boot: 1 }, step_metal: { gen: metalStep, n: 3, sr: SR_MID, peak: 0.5, bus: "near", max: 3, pri: 3, boot: 1 }, land: { gen: landingThud, n: 1, sr: SR_MID, peak: 0.7, bus: "near", max: 2, pri: 4 }, jump: { gen: jumpWhoosh, n: 1, sr: SR_MID, peak: 0.35, bus: "near", max: 2, pri: 3 }, hurt: { gen: hurtThud, n: 1, sr: SR_MID, peak: 0.85, bus: "dry", max: 2, pri: 8 }, ear_ring: { gen: earRing, n: 1, sr: SR_LO, peak: 0.2, bus: "dry", max: 1, pri: 5 }, impact_metal: { gen: metalImpact, n: 3, sr: SR_HI, peak: 0.7, bus: "world", max: 4, pri: 4, ref: 4, roll: 0.7 }, impact_concrete: { gen: concreteImpact, n: 3, sr: SR_HI, peak: 0.7, bus: "world", max: 4, pri: 4, ref: 4, roll: 0.7 }, impact_wood: { gen: woodImpact, n: 2, sr: SR_HI, peak: 0.7, bus: "world", max: 3, pri: 4, ref: 4, roll: 0.7 }, impact_water: { gen: waterImpact, n: 2, sr: SR_MID, peak: 0.6, bus: "world", max: 3, pri: 4, ref: 4, roll: 0.7 }, impact_enemy: { gen: enemyImpact, n: 3, sr: SR_HI, peak: 0.75, bus: "world", max: 4, pri: 5, ref: 5, roll: 0.6 }, impact_glass: { gen: glassShatter, n: 1, sr: SR_HI, peak: 0.6, bus: "world", max: 2, pri: 4, ref: 4, roll: 0.7 }, whiz: { gen: bulletWhiz, n: 3, sr: SR_HI, peak: 0.5, bus: "world", max: 3, pri: 5, ref: 2.5, roll: 0.6 }, ricochet: { gen: ricochet, n: 3, sr: SR_HI, peak: 0.4, bus: "world", max: 2, pri: 3, ref: 5, roll: 0.6 }, gull_fire: { gen: gullFire, n: 2, sr: SR_HI, peak: 0.85, bus: "world", max: 5, pri: 7, ref: 7, roll: 0.55 }, hound_fire: { gen: houndFire, n: 2, sr: SR_HI, peak: 0.95, bus: "world", max: 5, pri: 7, ref: 8, roll: 0.5 }, hound_step: { gen: houndStep, n: 3, sr: SR_MID, peak: 0.7, bus: "world", max: 4, pri: 3, ref: 5, roll: 0.8 }, gull_die: { gen: gullDeath, n: 1, sr: SR_MID, peak: 0.85, bus: "world", max: 3, pri: 7, ref: 7, roll: 0.5 }, hound_die: { gen: houndDeath, n: 1, sr: SR_MID, peak: 0.9, bus: "world", max: 3, pri: 7, ref: 7, roll: 0.5 }, telegraph: { gen: telegraphCharge, n: 2, sr: SR_MID, peak: 0.42, bus: "world", max: 4, pri: 6, ref: 6, roll: 0.6 }, alert: { gen: alertBeeps, n: 2, sr: SR_MID, peak: 0.5, bus: "world", max: 3, pri: 6, ref: 8, roll: 0.5 }, explosion: { gen: explosion, n: 2, sr: SR_HI, peak: 0.97, bus: "world", max: 3, pri: 10, ref: 12, roll: 0.5 }, relay_cut: { gen: relayCut, n: 1, sr: SR_MID, peak: 0.75, bus: "world", max: 2, pri: 8, ref: 6, roll: 0.5 }, thunder: { gen: thunder, n: 2, sr: SR_LO, peak: 0.8, bus: "dry", max: 2, pri: 6 }, foghorn: { gen: foghorn, n: 1, sr: SR_LO, peak: 0.5, bus: "world", max: 1, pri: 2 }, gull_cry: { gen: gullCry, n: 2, sr: SR_LO, peak: 0.4, bus: "world", max: 2, pri: 1 }, halyard: { gen: halyardClink, n: 2, sr: SR_MID, peak: 0.3, bus: "world", max: 2, pri: 1 }, container_bang: { gen: containerBang, n: 1, sr: SR_LO, peak: 0.6, bus: "world", max: 1, pri: 2 }, ui_click: { gen: uiClick, n: 1, sr: SR_HI, peak: 0.3, bus: "dry", max: 2, pri: 9 }, ui_hover: { gen: uiHover, n: 1, sr: SR_HI, peak: 0.12, bus: "dry", max: 2, pri: 9 }, shutter: { gen: shutterClick, n: 1, sr: SR_HI, peak: 0.42, bus: "dry", max: 2, pri: 9 }, objective: { gen: objectiveStinger, n: 1, sr: SR_MID, peak: 0.6, bus: "music", max: 1, pri: 9 }, objective_all: { gen: allObjectivesStinger, n: 1, sr: SR_MID, peak: 0.65, bus: "music", max: 1, pri: 9 }, complete: { gen: completeStinger, n: 1, sr: SR_MID, peak: 0.7, bus: "music", max: 1, pri: 9 }, death: { gen: deathStinger, n: 1, sr: SR_MID, peak: 0.75, bus: "music", max: 1, pri: 9 }, gull_rotor: { gen: droneRotorLoop, n: 1, sr: SR_MID, peak: 0.6, loop: 1, ref: 5, roll: 0.9 }, hound_servo: { gen: houndServoLoop, n: 1, sr: SR_MID, peak: 0.42, loop: 1, ref: 4, roll: 1 }, relay_hum: { gen: relayHumLoop, n: 1, sr: SR_MID, peak: 0.4, loop: 1, ref: 2.5, roll: 1.4 }, rain: { gen: rainLoop, n: 1, sr: SR_MID, peak: 0.5, loop: 1 }, rain_interior: { gen: rainInteriorLoop, n: 1, sr: SR_MID, peak: 0.7, loop: 1 }, wind: { gen: windLoop, n: 1, sr: SR_LO, peak: 0.5, loop: 1 }, sea: { gen: seaLoop, n: 1, sr: SR_LO, peak: 0.5, loop: 1, ref: 10, roll: 0.6 }, music_drone: { gen: musicDrone, n: 1, sr: MUSIC.sr, peak: 0.5, loop: 1, music: 1 }, music_ost: { gen: musicOstinato, n: 1, sr: MUSIC.sr, peak: 0.45, loop: 1, music: 1 }, music_perc: { gen: musicPercussion, n: 1, sr: MUSIC.sr, peak: 0.7, loop: 1, music: 1 }, music_brass: { gen: musicBrass, n: 1, sr: MUSIC.sr, peak: 0.45, loop: 1, music: 1 }, music_motif: { gen: musicMotif, n: 1, sr: MUSIC.sr, peak: 0.45, loop: 1, music: 1 }, ir_outdoor: { gen: outdoorImpulse, n: 1, sr: SR_HI, peak: 0.9, ir: 1 }, ir_shed: { gen: shedImpulse, n: 1, sr: SR_HI, peak: 0.9, ir: 1 } }, SOUND_ALIASES = { step: "step_concrete", impact: "impact_concrete", hurt: "hurt", objective_done: "objective", extraction: "complete", enemy_alert: "alert" }, isGenerator = (value) => value && typeof value.next == "function";
function finishSound(spec, rendered, sampleRate) {
  let channels = Array.isArray(rendered) ? rendered : [rendered];
  if (!spec.loop) for (let channel of channels) fadeEdges(channel, sampleRate, spec.ir ? 0 : 3e-4, spec.ir ? 0.05 : 0.012);
  let peak = 0;
  for (let channel of channels) peak = Math.max(peak, peakOf(channel));
  let gain = peak > 0 ? spec.peak / peak : 1;
  for (let channel of channels) scaleBuffer(channel, gain);
  return { sr: sampleRate, ch: channels, loop: !!spec.loop };
}
function renderSound(name, variant = 0, sampleRate) {
  if (FOOTSTEP_SOUND_TABLE[name]) return renderFootstepSound(name, variant, sampleRate);
  let spec = SOUND_TABLE[name];
  if (!spec) return null;
  let rate = sampleRate || spec.sr, take = variant % spec.n, result = spec.gen(rate, seededRandom(soundSeed(name) + take * 7919), take);
  if (isGenerator(result)) {
    let step;
    do
      step = result.next();
    while (!step.done);
    result = step.value;
  }
  return finishSound(spec, result, rate);
}
Object.assign(SOUND_TABLE, FOOTSTEP_SOUND_TABLE);

export { renderSound, SOUND_TABLE };
