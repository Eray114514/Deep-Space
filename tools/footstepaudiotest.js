#!/usr/bin/env node
// Deterministic pure-Node verification for procedural footsteps:
//   - all walking surfaces synthesize clean, finite, stereo PCM deterministically
//   - indoor/metal footsteps have heavily damped tails with no bell/anvil ringing
//   - ProceduralSfx shuffled bags avoid consecutive variant repeats
//   - FlightAudio.playFootstep / cabinStep scale gain, pitch, pan & lowpass by gait
//   - stride cadence stays within natural human walk/run/crouch bounds
import assert from 'node:assert/strict';
import { FOOTSTEP_SOUND_TABLE, renderFootstepSound } from '../src/audio/footstep-sfx.js';
import { SOUND_TABLE, renderSound } from '../src/audio/sfx-generators.js';
import { ProceduralSfx } from '../src/audio/sfx.js';
import { FlightAudio } from '../src/audio.js';
import { PACE, stepDistance } from '../src/locomotion.js';

function rms(buf, start = 0, end = buf.length) {
  let sum = 0;
  const lo = Math.max(0, start);
  const hi = Math.min(buf.length, end);
  for (let i = lo; i < hi; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, hi - lo));
}

function peakAbs(buf) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > m) m = a;
  }
  return m;
}

// Measure local narrowband spectral peakiness in the tail to detect bell/anvil ringing.
function maxLocalPeakiness(buf, sr, startSec, endSec) {
  const i0 = Math.max(0, Math.round(startSec * sr));
  const i1 = Math.min(buf.length, Math.round(endSec * sr));
  const len = i1 - i0;
  if (len < 64) return 0;
  const powers = [];
  for (let hz = 160; hz <= 3200; hz += 15) {
    const w = (2 * Math.PI * hz) / sr;
    const coeff = 2 * Math.cos(w);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < len; i++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
      const s0 = buf[i0 + i] * win + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    powers.push(Math.max(1e-16, s1 * s1 + s2 * s2 - coeff * s1 * s2));
  }
  let worst = 0;
  for (let i = 5; i < powers.length - 5; i++) {
    const neigh = [...powers.slice(i - 5, i - 1), ...powers.slice(i + 2, i + 6)].sort((a, b) => a - b);
    const med = neigh[Math.floor(neigh.length / 2)] || 1e-16;
    const ratio = powers[i] / med;
    if (ratio > worst) worst = ratio;
  }
  return worst;
}

// 1. Contract, determinism & distinctness for every footstep surface
const surfaces = ['step_hangar', 'step_deck', 'step_metal', 'step_concrete',
  'step_grass', 'step_sand', 'step_snow', 'step_water'];

for (const name of surfaces) {
  const def = FOOTSTEP_SOUND_TABLE[name];
  assert.ok(def, `FOOTSTEP_SOUND_TABLE missing ${name}`);
  assert.equal(SOUND_TABLE[name], def, `SOUND_TABLE must expose ${name}`);
  assert.ok(def.n >= 6, `${name} should provide >= 6 variants`);
  assert.equal(def.shuffle, true, `${name} should shuffle variants`);

  const seenSums = new Set();
  for (let v = 0; v < def.n; v++) {
    const a = renderFootstepSound(name, v);
    const b = renderSound(name, v);
    assert.ok(a && b, `${name}#${v} must render via both entrypoints`);
    assert.equal(a.sr, b.sr);
    assert.equal(a.loop, false);
    assert.equal(a.ch.length, 2, `${name}#${v} should render stereo`);
    assert.equal(a.ch[0].length, b.ch[0].length);
    for (let i = 0; i < a.ch[0].length; i++) {
      assert.ok(Number.isFinite(a.ch[0][i]) && Number.isFinite(a.ch[1][i]), `${name}#${v} has non-finite sample`);
      assert.equal(a.ch[0][i], b.ch[0][i], `${name}#${v} must be deterministic`);
    }
    const peak = Math.max(peakAbs(a.ch[0]), peakAbs(a.ch[1]));
    assert.ok(Math.abs(peak - def.peak) < 0.015, `${name}#${v} peak ${peak} should match ${def.peak}`);
    // Click-free edges
    assert.ok(Math.abs(a.ch[0][0]) < 0.01, `${name}#${v} start must fade cleanly`);
    assert.ok(Math.abs(a.ch[0][a.ch[0].length - 1]) < 0.01, `${name}#${v} end must fade cleanly`);
    // Distinct variants
    let hash = 0;
    for (let i = 0; i < a.ch[0].length; i += 97) hash += a.ch[0][i] * (i + 1);
    seenSums.add(hash.toFixed(4));
  }
  assert.equal(seenSums.size, def.n, `${name} variants must all be distinct`);
}

// 2. Anti-clang regression check on indoor & metal footsteps
for (const name of ['step_hangar', 'step_deck', 'step_metal']) {
  const def = FOOTSTEP_SOUND_TABLE[name];
  for (let v = 0; v < def.n; v++) {
    const s = renderFootstepSound(name, v);
    const ch = s.ch[0];
    const bodyRms = rms(ch, 0, Math.round(0.05 * s.sr));
    const tailRms = rms(ch, Math.round(0.08 * s.sr), Math.round(0.18 * s.sr));
    const tailRatio = tailRms / Math.max(1e-6, bodyRms);
    assert.ok(tailRatio < 0.22, `${name}#${v} tail RMS ratio too high (${tailRatio.toFixed(3)}) — sounds ringy`);
    const peakiness = maxLocalPeakiness(ch, s.sr, 0.06, 0.17);
    assert.ok(peakiness < 120, `${name}#${v} tail has narrowband tonal spike (${peakiness.toFixed(1)}x local median)`);
  }
}

// 3. ProceduralSfx shuffled variant bag + pan/lowpass graph
function makeMockCtx() {
  const played = [];
  const makeNode = (kind) => ({
    kind,
    connections: [],
    gain: { value: 1, setTargetAtTime() {} },
    frequency: { value: 0 },
    Q: { value: 0 },
    pan: { value: 0 },
    playbackRate: { value: 1 },
    connect(target) { this.connections.push(target); return target; },
    disconnect() {},
    start(when = 0) { this.startedAt = when; },
    stop() {},
  });
  return {
    currentTime: 10,
    sampleRate: 44100,
    state: 'running',
    played,
    createGain: () => makeNode('gain'),
    createBiquadFilter: () => makeNode('biquad'),
    createStereoPanner: () => makeNode('panner'),
    createBuffer: (nch, len, sr) => ({
      numberOfChannels: nch,
      length: len,
      sampleRate: sr,
      duration: len / sr,
      channels: Array.from({ length: nch }, () => new Float32Array(len)),
      copyToChannel(data, i) { this.channels[i].set(data); },
    }),
    createBufferSource: () => {
      const src = makeNode('source');
      played.push(src);
      return src;
    },
  };
}

{
  const ctx = makeMockCtx();
  const sfx = new ProceduralSfx();
  sfx.attach(ctx, ctx.createGain(), 1);
  const picks = [];
  for (let i = 0; i < 32; i++) {
    const v = sfx._pickVariant('step_hangar', FOOTSTEP_SOUND_TABLE.step_hangar);
    if (i > 0) assert.notEqual(v, picks[i - 1], 'shuffled footsteps must never repeat immediately');
    picks.push(v);
  }
  assert.equal(new Set(picks.slice(0, 8)).size, 8, 'first shuffled bag must visit all 8 variants');

  const src = sfx.play('step_deck', { gain: 0.2, pitch: 0.94, pan: -0.055, lowpass: 2400 });
  assert.ok(src, 'play should return source node');
  const filter = src.connections[0];
  assert.equal(filter.kind, 'biquad');
  assert.equal(filter.frequency.value, 2400);
  const gainNode = filter.connections[0];
  assert.equal(gainNode.kind, 'gain');
  assert.equal(gainNode.gain.value, 0.2);
  const panner = gainNode.connections[0];
  assert.equal(panner.kind, 'panner');
  assert.equal(panner.pan.value, -0.055);
}

// 4. FlightAudio.playFootstep & cabinStep dynamics and left/right alternation
{
  const audio = new FlightAudio();
  const calls = [];
  audio.ready = true;
  audio.sfx = { play: (name, opts) => calls.push({ name, ...opts }) };

  audio.cabinStep({ surface: 'hangar', speed: PACE.walk });
  audio.cabinStep({ surface: 'hangar', speed: PACE.walk });
  audio.playFootstep({ surface: 'metal', running: true, speed: PACE.run });
  audio.playFootstep({ surface: 'grass', crouching: true, speed: PACE.crouch });
  audio.playFootstep({ surface: 'snow', speed: PACE.walk });

  assert.equal(calls.length, 5);
  assert.equal(calls[0].name, 'step_hangar');
  assert.equal(calls[1].name, 'step_hangar');
  assert.ok(calls[0].pan < 0 && calls[1].pan > 0, 'left/right footsteps must alternate stereo pan');
  assert.equal(calls[2].name, 'step_metal');
  assert.ok(calls[2].gain > calls[0].gain, 'running steps should be louder than walking');
  assert.ok(calls[2].pitch > calls[0].pitch, 'running steps should be slightly higher pitched');
  assert.equal(calls[3].name, 'step_grass');
  assert.ok(calls[3].gain < calls[0].gain, 'crouching steps should be quieter than walking');
  assert.ok(calls[3].lowpass > 0, 'crouching steps should apply gentle lowpass softening');
  assert.equal(calls[4].name, 'step_snow');
}

// 5. Natural human gait cadence check
{
  const walkHz = PACE.walk / stepDistance(false, false);
  const runHz = PACE.run / stepDistance(true, false);
  const crouchHz = PACE.crouch / stepDistance(false, true);
  assert.ok(walkHz >= 1.8 && walkHz <= 2.4, `walk cadence ${walkHz.toFixed(2)} Hz outside natural range`);
  assert.ok(runHz >= 2.7 && runHz <= 3.4, `run cadence ${runHz.toFixed(2)} Hz outside natural range`);
  assert.ok(crouchHz < walkHz && crouchHz >= 1.4, `crouch cadence ${crouchHz.toFixed(2)} Hz outside range`);
}

console.log('footstepaudiotest: PASS (8 surfaces, 62 variants, anti-clang, shuffle, gait dynamics, cadence)');
