// Flight and traversal mix. One-shots follow control events and sustained
// sounds follow the simulation, with synth voices available during loading.
import { Samples } from './audio/samples.js';
import { PULSE_TIMING } from './transit.js';
import { mixBus } from './audio-mix.js';
import { makeRng } from './rng.js';
import { ProceduralSfx } from './audio/sfx.js';
import { SkydiveAudio } from './skydive-audio.js';
import { VoyageAudio } from './voyage-audio.js';
import { pad } from './pad-state.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
// The last sound of a voyage has died away this long after it is over, in seconds.
const VOYAGE_TAIL = 10;
// A sound card may ask for four times as many samples. Nobody hears them, and
// everything here would cost four times as much.
const MAX_SAMPLE_RATE = 48000;
// How often to ask for the sound back once something has stopped it, in ms.
const WAKE_EVERY = 1000;
const flightGain = (atmosphere = 0) => 0.52 + 0.20 * clamp01(atmosphere);

// Deterministic brown-noise and footstep RNG sources: same seed yields
// reproducible audio alongside the rest of the universe.
const _noiseRng = makeRng('audio:noise:v1');

const FOOTSTEP_SURFACE_MAP = {
  hangar:   { sound: 'step_hangar',   gain: 1.00 },
  deck:     { sound: 'step_deck',     gain: 0.94 },
  metal:    { sound: 'step_metal',    gain: 0.96 },
  concrete: { sound: 'step_concrete', gain: 1.00 },
  grass:    { sound: 'step_grass',    gain: 0.92 },
  sand:     { sound: 'step_sand',     gain: 0.96 },
  snow:     { sound: 'step_snow',     gain: 0.96 },
  water:    { sound: 'step_water',    gain: 1.14 },
  rug:      { sound: 'step_concrete', gain: 0.46, soft: 900 },
};

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.paused = false;
    this.wasBoosting = false;
    this.wasWarping = false;
    this.lastCue = null;
    this.lastState = null;
    this.lastAtmosphere = 0;
    this.lastWater = 0;
    this.started = false;
    this.pendingCues = [];
    this.disposed = false;
    this.wokenAt = -Infinity;
    this._stepRng = makeRng('audio:footstep:v1');
    this._stepFoot = 0;
    this.forestRng = makeRng('audio:woodland:v1');
    this.callIn = 3;
  }

  async unlock() {
    if (this.disposed) return;
    if (!this.ctx) this.build();
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { return; }
    }
    this.ready = this.ctx.state === 'running';
    if (this.ready && !this.started) {
      this.started = true;
      this.cue('start');
    }
    if (this.ready && this.pendingCues.length) {
      const queued = this.pendingCues.splice(0, 4);
      for (const kind of queued) this.cue(kind);
    }
  }

  build() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    let ctx = new AudioContext();
    if (ctx.sampleRate > MAX_SAMPLE_RATE) {
      ctx.close();
      ctx = new AudioContext({ sampleRate: MAX_SAMPLE_RATE });
    }
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.34;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 16;
    this.compressor.ratio.value = 5;
    this.compressor.attack.value = 0.006;
    this.compressor.release.value = 0.18;
    this.master.connect(mixBus(ctx, 'sfx')).connect(this.compressor);
    // The compressor glues sfx and menu foley; player volumes sit in front of it.
    this.compressor.connect(mixBus(ctx, 'out'));

    // Procedural synthesized foley (footsteps, weapon, rain, thunder) on its own bus.
    this.sfx = new ProceduralSfx();
    this.samples = this.sfx.samples = new Samples(ctx, this.master);
    this.sfx.attach(ctx, this.master, 1.15);
    this.sfx.prewarm(['step_deck', 'step_hangar', 'step_metal', 'step_concrete',
      'step_grass', 'step_sand', 'step_snow', 'step_water',
      'rifle_shot', 'rifle_tail_out', 'rifle_dry', 'reload_magout', 'reload_magin',
      'reload_bolt', 'shell_bounce', 'rain', 'rain_interior', 'thunder', 'wind', 'sea',
      'tree_crack', 'tree_strain', 'tree_thud', 'tree_rustle', 'impact_wood']);

    // Menu foley bypasses the master so it still plays while the game (and
    // therefore the master gain) is paused.
    this.uiSfx = new ProceduralSfx();
    this.uiSfx.attach(ctx, mixBus(ctx, 'ui'), 0.55);
    this.uiSfx.prewarm(['ui_hover', 'ui_click', 'shutter']);

    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = 0;
    this.engineBus.connect(this.master);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 230;
    this.engineFilter.Q.value = 0.1;
    this.engineFilter.connect(this.engineBus);

    // A diffuse stereo pressure bed. Keep the hull resonance centred underneath
    // it, so thrust can open up the sound without a rotor-like pitch sweep.
    const driveRng = makeRng('halcyon:drive-pressure:v1');
    const length = ctx.sampleRate * 8;
    const overlap = Math.round(ctx.sampleRate * 0.18);
    const pressure = ctx.createBuffer(2, length, ctx.sampleRate);
    const memory = Math.exp(-2 * Math.PI * 320 / ctx.sampleRate);
    const step = Math.sqrt(1 - memory * memory);
    for (let ch = 0; ch < pressure.numberOfChannels; ch++) {
      const channel = pressure.getChannelData(ch);
      let sample = 0;
      for (let i = 0; i < length + overlap; i++) {
        sample = memory * sample + step * (driveRng() * 2 - 1);
        if (i < length) channel[i] = sample;
        else {
          const j = i - length;
          const t = j / overlap;
          channel[j] = channel[j] * t + sample * (1 - t);
        }
      }
    }
    this.drivePressure = ctx.createBufferSource();
    this.drivePressure.buffer = pressure;
    this.drivePressure.loop = true;
    this.drivePressure.connect(this.engineFilter);
    this.drivePressure.start();

    this.sub = ctx.createOscillator();
    this.sub.type = 'sine';
    this.sub.frequency.value = 46;
    const resonance = ctx.createGain();
    resonance.gain.value = 0.11;
    this.sub.connect(resonance).connect(this.engineBus);
    this.sub.start();

    this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < data.length; i++) {
      brown = brown * 0.985 + (_noiseRng() * 2 - 1) * 0.15;
      data[i] = Math.max(-1, Math.min(1, brown * 1.8));
    }

    this.airNoise = ctx.createBufferSource();
    this.airNoise.buffer = this.noiseBuffer;
    this.airNoise.loop = true;
    this.airFilter = ctx.createBiquadFilter();
    this.airFilter.type = 'bandpass';
    this.airFilter.frequency.value = 900;
    this.airFilter.Q.value = 0.7;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0;
    this.airNoise.connect(this.airFilter).connect(this.airGain).connect(this.master);
    this.airNoise.start();

    this.waterNoise = ctx.createBufferSource();
    this.waterNoise.buffer = this.noiseBuffer;
    this.waterNoise.loop = true;
    this.waterFilter = ctx.createBiquadFilter();
    this.waterFilter.type = 'bandpass';
    this.waterFilter.frequency.value = 980;
    this.waterFilter.Q.value = 0.55;
    this.waterGain = ctx.createGain();
    this.waterGain.gain.value = 0;
    this.waterNoise.connect(this.waterFilter).connect(this.waterGain).connect(this.master);
    this.waterNoise.start();

    this.warpNoise = ctx.createBufferSource();
    this.warpNoise.buffer = this.noiseBuffer;
    this.warpNoise.loop = true;
    this.warpFilter = ctx.createBiquadFilter();
    this.warpFilter.type = 'bandpass';
    this.warpFilter.frequency.value = 1900;
    this.warpFilter.Q.value = 0.42;
    this.warpGain = ctx.createGain();
    this.warpGain.gain.value = 0;
    this.warpNoise.connect(this.warpFilter).connect(this.warpGain).connect(this.master);
    this.warpNoise.start();

    // What the hull itself says under load: deep, slow, heard through the seat.
    this.strainNoise = ctx.createBufferSource();
    this.strainNoise.buffer = this.noiseBuffer;
    this.strainNoise.loop = true;
    this.strainNoise.playbackRate.value = .41;      // (not the same hiss as the others, in step with them)
    this.strainFilter = ctx.createBiquadFilter();
    this.strainFilter.type = 'bandpass';
    this.strainFilter.frequency.value = 54;
    this.strainFilter.Q.value = 2.6;
    this.strainGain = ctx.createGain();
    this.strainGain.gain.value = 0;
    this.strainNoise.connect(this.strainFilter).connect(this.strainGain).connect(this.master);
    this.strainNoise.start();

    this.warpTone = ctx.createOscillator();
    this.warpTone.type = 'sine';
    this.warpTone.frequency.value = 58;
    this.warpToneGain = ctx.createGain();
    this.warpToneGain.gain.value = 0;
    this.warpTone.connect(this.warpToneGain).connect(this.master);
    this.warpTone.start();

    // Held pulse charge: a rising, slightly beating hum plus filtered air.
    this.chargeGain = ctx.createGain();
    this.chargeGain.gain.value = 0;
    this.chargeFilter = ctx.createBiquadFilter();
    this.chargeFilter.type = 'lowpass';
    this.chargeFilter.frequency.value = 400;
    this.chargeFilter.connect(this.chargeGain).connect(this.master);
    this.chargeOsc = ctx.createOscillator();
    this.chargeOsc.type = 'sawtooth';
    this.chargeOsc.frequency.value = 46;
    this.chargeOsc.connect(this.chargeFilter);
    this.chargeOsc.start();
    this.chargeBeat = ctx.createOscillator();
    this.chargeBeat.type = 'sine';
    this.chargeBeat.frequency.value = 93;
    this.chargeBeat.connect(this.chargeFilter);
    this.chargeBeat.start();
    this.chargeLevel = -1;

    // A spatial rift has its own resonant bed rather than borrowing the warp
    // whoosh. Three restrained layers make it feel like a large energized
    // volume; cue transients below provide the tear and the final seal.
    this.riftBus = ctx.createGain();
    this.riftBus.gain.value = 0;
    this.riftFilter = ctx.createBiquadFilter();
    this.riftFilter.type = 'lowpass';
    this.riftFilter.frequency.value = 680;
    this.riftFilter.Q.value = 1.4;
    this.riftFilter.connect(this.riftBus).connect(this.master);

    this.riftLow = ctx.createOscillator();
    this.riftLow.type = 'sine';
    this.riftLow.frequency.value = 34;
    this.riftLowGain = ctx.createGain();
    this.riftLowGain.gain.value = 0.58;
    this.riftLow.connect(this.riftLowGain).connect(this.riftFilter);
    this.riftLow.start();

    this.riftHarmonic = ctx.createOscillator();
    this.riftHarmonic.type = 'triangle';
    this.riftHarmonic.frequency.value = 69;
    this.riftHarmonicGain = ctx.createGain();
    this.riftHarmonicGain.gain.value = 0.12;
    this.riftHarmonic.connect(this.riftHarmonicGain).connect(this.riftFilter);
    this.riftHarmonic.start();

    this.riftNoise = ctx.createBufferSource();
    this.riftNoise.buffer = this.noiseBuffer;
    this.riftNoise.loop = true;
    this.riftNoiseFilter = ctx.createBiquadFilter();
    this.riftNoiseFilter.type = 'bandpass';
    this.riftNoiseFilter.frequency.value = 740;
    this.riftNoiseFilter.Q.value = 1.8;
    this.riftNoiseGain = ctx.createGain();
    this.riftNoiseGain.gain.value = 0.14;
    this.riftNoise.connect(this.riftNoiseFilter).connect(this.riftNoiseGain).connect(this.riftFilter);
    this.riftNoise.start();
    // These move all the time, but not from one sample to the next.
    for (const filter of [this.engineFilter, this.airFilter, this.waterFilter, this.warpFilter, this.strainFilter,
      this.chargeFilter, this.riftFilter, this.riftNoiseFilter]) filter.frequency.automationRate = 'k-rate';
  }

  tone({ from = 80, to = from, duration = 0.5, gain = 0.12,
    type = 'triangle', lowpass = 1800, delay = 0 }) {
    if (this.disposed) return;
    if (!this.ready || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, from), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), now + duration);
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + Math.min(0.06, duration * 0.18));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(filter).connect(amp).connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  noiseBurst({ duration = 0.5, gain = 0.1, from = 500, to = 1600, q = 0.7, delay = 0 }) {
    if (this.disposed) return;
    if (!this.ready || !this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    src.buffer = this.noiseBuffer;
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + duration);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + Math.min(0.08, duration * 0.2));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(amp).connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.03);
  }

  // Held pulse: k in 0..1 while charging, -1 when released or cancelled.
  pulseCharge(k) {
    if (this.disposed || !this.ready || !this.ctx || !this.chargeGain) return;
    const now = this.ctx.currentTime;
    // Zero is the tap window. Start only once there is charge, and never
    // restart the attack when the input stays down at full charge.
    if (k <= 0 || this.paused) {
      this.charging?.stop();
      this.charging = null;
      this.chargeGain.gain.setTargetAtTime(0, now, 0.04);
      this.chargeLevel = -1;
      return;
    }
    const level = Math.max(0, Math.min(1, k));
    if (!this.charging) {
      this.charging = this.samples.play('pulse-charge', .9, {
        loop: true, loopStart: PULSE_TIMING.fullCharge, offset: level * PULSE_TIMING.fullCharge,
      });
    }
    this.chargeGain.gain.setTargetAtTime(this.charging ? 0 : .035 + .11 * level, now, .03);
    this.chargeLevel = level;
    if (this.charging) return;
    this.chargeOsc.frequency.setTargetAtTime(46 + 70 * level, now, 0.08);
    this.chargeBeat.frequency.setTargetAtTime(93 + 147 * level + 2.5, now, 0.08);
    this.chargeFilter.frequency.setTargetAtTime(380 + 2600 * level * level, now, 0.08);
  }

  voyageVoice() {
    this.voyageHeard = this.ctx.currentTime;
    return this.voyageBed ??= new VoyageAudio(this.ctx, this.master, this.noiseBuffer);
  }

  cue(kind, options = {}) {
    if (this.disposed) return;
    pad.haptic?.(kind, options);
    this.lastCue = kind;
    if (!this.ready || !this.ctx) {
      if (kind !== 'start' && this.pendingCues.length < 4) this.pendingCues.push(kind);
      return;
    }
    if (this.paused) return;
    if (kind === 'start') {
      this.tone({ from: 92, to: 146, duration: 0.55, gain: 0.13, lowpass: 1100 });
      this.tone({ from: 184, to: 292, duration: 0.72, gain: 0.075, delay: 0.1, lowpass: 1700 });
    } else if (kind === 'boost') {
      // The chambers catch, and the whole weight of her is thrown forward: a crack, a blow
      // that is felt more than heard, and what was loose in her answering it. The held sound
      // is the continuous bed. One lit again at once has less to throw.
      const gain = flightGain(options.atmosphere) * (.45 + .55 * clamp01(options.kick ?? 1));
      this.noiseBurst({ duration: .09, gain: .15 * gain, from: 2600, to: 620, q: .6 });
      this.tone({ from: 66, to: 27, duration: .78, gain: .46 * gain, type: 'sine', lowpass: 240, delay: .035 });
      this.tone({ from: 121, to: 52, duration: .30, gain: .13 * gain, type: 'triangle', lowpass: 420, delay: .035 });
      this.noiseBurst({ duration: .62, gain: .17 * gain, from: 980, to: 170, q: .5, delay: .03 });
      this.noiseBurst({ duration: .34, gain: .035 * gain, from: 1900, to: 1250, q: 5, delay: .11 });
    } else if (kind === 'boost-cut') {
      // The thrust goes, and for a moment she is heard without it: the chambers sigh out, the hull eases.
      const gain = flightGain(options.atmosphere);
      this.noiseBurst({ duration: .55, gain: .10 * gain, from: 760, to: 130, q: .6 });
      this.tone({ from: 58, to: 31, duration: .5, gain: .16 * gain, type: 'sine', lowpass: 200 });
      this.noiseBurst({ duration: .22, gain: .022 * gain, from: 1500, to: 2100, q: 6, delay: .16 });
      this.noiseBurst({ duration: .16, gain: .016 * gain, from: 2300, to: 1700, q: 7, delay: .41 });
    } else if (kind === 'pulse') {
      const charge = clamp01(options.charge ?? ((options.power || 1) - 1) / .55);
      const delay = options.delay ?? PULSE_TIMING.jumpStart;
      this.pulseThrust?.stop();
      this.pulseGrains?.stop();
      this.pulseThrust = this.samples.play('pulse-thrust', .9 * (.82 + .13 * charge), { delay });
      if (this.pulseThrust) {
        this.pulseGrains = charge > .001 ? this.samples.play('pulse-grains', .9 * 1.05 * charge, { delay }) : null;
      } else {
        this.noiseBurst({ duration: .32, gain: .16, from: 5800, to: 680, q: .7, delay });
      }
    } else if (kind.startsWith('voyage-')) {
      if (kind === 'voyage-charge' || kind === 'voyage-enter' || kind === 'voyage-exit') {
        this.voyageLayer?.stop(.13);
        this.voyageLayer = kind === 'voyage-exit' ? null : this.samples.play(kind, .84);
      }
      this.voyageVoice()[kind.slice(7)]();
    } else if (kind === 'warp-spool') {
      // reactor spool over the 3 s spool phase
      this.tone({ from: 38, to: 96, duration: 3.1, gain: 0.16, type: 'sawtooth', lowpass: 900 });
      this.tone({ from: 120, to: 610, duration: 3.0, gain: 0.05, type: 'triangle', lowpass: 2600, delay: 0.2 });
      this.noiseBurst({ duration: 3.1, gain: 0.08, from: 260, to: 2400, q: 0.6 });
    } else if (kind === 'warp-enter') {
      // the streak field closes into the tunnel: rising rush, then the punch
      this.noiseBurst({ duration: 0.5, gain: 0.16, from: 900, to: 6200, q: 0.4 });
      this.tone({ from: 62, to: 24, duration: 1.4, gain: 0.32, type: 'sine', lowpass: 160, delay: 0.38 });
      this.noiseBurst({ duration: 1.6, gain: 0.14, from: 5200, to: 700, q: 0.5, delay: 0.4 });
      this.tone({ from: 220, to: 110, duration: 1.2, gain: 0.05, type: 'triangle', lowpass: 1200, delay: 0.42 });
    } else if (kind === 'warp-exit') {
      // the end light opens: reverse rush and a settling low tone
      this.noiseBurst({ duration: 1.1, gain: 0.12, from: 700, to: 5600, q: 0.5 });
      this.noiseBurst({ duration: 2.2, gain: 0.1, from: 4200, to: 260, q: 0.55, delay: 0.9 });
      this.tone({ from: 46, to: 33, duration: 2.6, gain: 0.16, type: 'sine', lowpass: 150, delay: 0.85 });
    } else if (kind === 'rift-open') {
      this.noiseBurst({ duration: 0.085, gain: 0.13, from: 6200, to: 1800, q: 1.2 });
      this.tone({ from: 39, to: 73, duration: 0.64, gain: 0.16, type: 'sine', lowpass: 190 });
      this.tone({ from: 260, to: 620, duration: 0.38, gain: 0.035, type: 'triangle', lowpass: 1800 });
    } else if (kind === 'rift-tear') {
      this.noiseBurst({ duration: 0.16, gain: 0.15, from: 5700, to: 780, q: 1.15 });
      this.noiseBurst({ duration: 0.065, gain: 0.10, from: 7600, to: 2100, q: 0.9, delay: 0.065 });
      this.tone({ from: 84, to: 40, duration: 0.42, gain: 0.15, type: 'sine', lowpass: 220 });
    } else if (kind === 'rift-close') {
      this.noiseBurst({ duration: 0.12, gain: 0.15, from: 3700, to: 190, q: 0.70 });
      this.tone({ from: 88, to: 34, duration: 0.27, gain: 0.22, type: 'sine', lowpass: 180 });
      this.noiseBurst({ duration: 0.19, gain: 0.06, from: 1600, to: 320, q: 0.6, delay: 0.09 });
    } else if (kind === 'atmosphere') {
      this.noiseBurst({ duration: 1.25, gain: 0.17, from: 3600, to: 720, q: 0.58 });
      this.tone({ from: 118, to: 64, duration: 0.9, gain: 0.08, lowpass: 900 });
    } else if (kind === 'landing') {
      // the drive swings from pushing to holding back
      this.tone({ from: 92, to: 47, duration: 1.1, gain: 0.12, type: 'sine', lowpass: 400 });
      this.noiseBurst({ duration: 1.3, gain: 0.07, from: 640, to: 210, q: 0.6 });
    } else if (kind === 'touchdown') {
      // tonnes onto two legs: ground, then oil pushed through the struts, then the frame giving a little
      this.noiseBurst({ duration: 0.5, gain: 0.22, from: 210, to: 58, q: 0.9 });
      this.tone({ from: 54, to: 27, duration: 0.75, gain: 0.3, type: 'sine', lowpass: 200 });
      this.noiseBurst({ duration: 0.09, gain: 0.07, from: 1500, to: 520, q: 1.6, delay: 0.02 });
      this.noiseBurst({ duration: 0.62, gain: 0.05, from: 2600, to: 1150, q: 0.9, delay: 0.1 });
      this.tone({ from: 101, to: 73, duration: 0.85, gain: 0.05, type: 'sawtooth', lowpass: 300, delay: 0.32 });
      this.tone({ from: 163, to: 149, duration: 0.4, gain: 0.018, type: 'triangle', lowpass: 700, delay: 0.95 });
    } else if (kind === 'gear-load') {
      // the nose leg takes its share
      this.noiseBurst({ duration: 0.34, gain: 0.12, from: 260, to: 80, q: 1 });
      this.tone({ from: 66, to: 35, duration: 0.5, gain: 0.17, type: 'sine', lowpass: 220 });
      this.noiseBurst({ duration: 0.5, gain: 0.04, from: 2900, to: 1400, q: 1, delay: 0.07 });
      this.tone({ from: 124, to: 96, duration: 0.6, gain: 0.03, type: 'sawtooth', lowpass: 340, delay: 0.4 });
    } else if (kind === 'board') {
      this.tone({ from: 220, to: 330, duration: 0.25, gain: 0.1, lowpass: 1200 });
      this.tone({ from: 330, to: 495, duration: 0.34, gain: 0.08, delay: 0.16, lowpass: 1500 });
    } else if (kind === 'takeoff') {
      this.noiseBurst({ duration: 1.0, gain: 0.12, from: 240, to: 1600, q: 0.55 });
      this.tone({ from: 42, to: 98, duration: 1.05, gain: 0.18, type: 'sawtooth', lowpass: 1300 });
    } else if (kind === 'recall') {
      this.tone({ from: 440, to: 660, duration: 0.22, gain: 0.07, lowpass: 1800 });
      this.tone({ from: 660, to: 880, duration: 0.3, gain: 0.08, delay: 0.2, lowpass: 2200 });
    } else if (kind === 'denied') {
      this.tone({ from: 180, to: 118, duration: 0.22, gain: 0.075, lowpass: 700 });
    } else if (kind === 'fire') {
      this.tone({ from: 1160, to: 390, duration: 0.078, gain: 0.065, type: 'sawtooth', lowpass: 3400 });
      this.noiseBurst({ duration: 0.045, gain: 0.026, from: 3600, to: 1300, q: 1.25 });
    } else if (kind === 'water-splash') {
      if (this.ctx.currentTime - (this.lastSplash ?? -Infinity) < .25) return;
      this.lastSplash = this.ctx.currentTime;
      if (this.samples.play('splash', .4)) return;
      this.noiseBurst({ duration: 0.32, gain: 0.085, from: 1600, to: 420, q: 0.48 });
    } else if (kind === 'chute-exit') {
      this.tone({ from: 114, to: 51, duration: .13, gain: .15, lowpass: 380 });
      this.noiseBurst({ duration: .09, from: 820, to: 240, gain: .19, q: .72 });
      this.noiseBurst({ duration: .34, from: 550, to: 2400, gain: .26, q: .6 });
      this.noiseBurst({ duration: .16, from: 2200, to: 570, gain: .16, delay: .14 });
    } else if (kind === 'chute-open') {
      this.canopyOpen = this.samples.play('chute', 1.45);
      if (this.canopyOpen) return;
      this.noiseBurst({ duration: .15, gain: .39, from: 3400, to: 1250, q: .83 });
      this.noiseBurst({ duration: .34, gain: .32, from: 620, to: 3100, q: .68, delay: .10 });
    } else if (kind === 'chute-load') {
      if (this.canopyOpen) { this.canopyOpen = null; return; }
      this.noiseBurst({ duration: .17, gain: .57, from: 1350, to: 290, q: .65 });
      this.tone({ from: 108, to: 38, duration: .29, gain: .31, type: 'sine', lowpass: 240 });
      this.noiseBurst({ duration: .51, gain: .31, from: 2600, to: 720, delay: .07 });
      this.noiseBurst({ duration: .12, gain: .16, from: 2200, to: 910, delay: .23 });
    } else if (kind === 'chute-land') {
      this.noiseBurst({ duration: 0.22, gain: 0.11, from: 420, to: 120, q: 1.1 });
      this.tone({ from: 78, to: 40, duration: 0.24, gain: 0.14, lowpass: 240 });
      this.noiseBurst({ duration: .14, from: 670, to: 190, gain: .21, delay: .115 });
      this.noiseBurst({ duration: .65, from: 2300, to: 510, gain: .21, delay: .23 });
    } else if (kind === 'aad-warn') {
      this.tone({ from: 980, to: 980, duration: 0.09, gain: 0.09, type: 'triangle', lowpass: 2600 });
      this.tone({ from: 1240, to: 1240, duration: 0.11, gain: 0.10, type: 'triangle', lowpass: 2800, delay: 0.11 });
    } else if (kind === 'recall-flyin') {
      this.tone({ from: 440, to: 660, duration: 0.18, gain: 0.06, lowpass: 1800 });
      this.noiseBurst({ duration: 2.2, gain: 0.14, from: 220, to: 1650, q: 0.55, delay: 0.18 });
      this.tone({ from: 44, to: 104, duration: 2.1, gain: 0.15, type: 'sawtooth', lowpass: 920, delay: 0.2 });
    }
  }

  // First-person weapon events from SurfaceWeapons (see surface-weapons.js).
  weaponEvent(type, data = {}, weaponDef = null) {
    if (!this.paused) pad.haptic?.(type, data);
    if (this.disposed || !this.ready || !this.sfx || this.paused) return;
    const jitter = () => 0.97 + Math.random() * 0.06;
    const id = weaponDef?.id || data?.weaponId || 'PAC9';
    if (type === 'weapon:fire') {
      if (id === 'KR7') {
        this.sfx.play('kr7_shot', { pitch: jitter() });
        if (!this.samples?.buffers.has('kr7')) {
          this.sfx.play('rifle_tail_out', { gain: data.ads > 0.5 ? 0.72 : 0.92, pitch: 0.94 });
        }
        if (Math.random() < 0.55) this.sfx.play('shell_bounce', { delay: 0.42 + Math.random() * 0.25, gain: 0.7, pitch: jitter() });
      } else if (id === 'KR7_VANTAGE') {
        this.sfx.play('suppressed_shot', { pitch: jitter() });
        if (Math.random() < 0.6) this.sfx.play('shell_bounce', { delay: 0.40 + Math.random() * 0.22, gain: 0.62, pitch: jitter() });
      } else if (id === 'VESPER9') {
        this.sfx.play('vesper_shot', { pitch: jitter() });
        if (Math.random() < 0.45) this.sfx.play('shell_bounce', { delay: 0.38 + Math.random() * 0.22, gain: 0.58, pitch: 1.08 * jitter() });
      } else if (id === 'M12') {
        this.sfx.play('shotgun_shot', { pitch: jitter() });
        this.sfx.play('rifle_tail_out', { gain: 1.0, pitch: 0.74 });
      } else if (id === 'STRIX9') {
        this.sfx.play('pistol_shot', { pitch: jitter() });
        this.sfx.play('rifle_tail_out', { gain: 0.48, pitch: 1.15 });
        if (Math.random() < 0.55) this.sfx.play('shell_bounce', { delay: 0.36 + Math.random() * 0.2, gain: 0.55, pitch: 1.12 * jitter() });
      } else {
        this.sfx.play('rifle_shot', { pitch: jitter() });
        this.sfx.play('rifle_tail_out', { gain: data.ads > 0.5 ? 0.8 : 1 });
        if (Math.random() < 0.55) this.sfx.play('shell_bounce', { delay: 0.42 + Math.random() * 0.25, gain: 0.7, pitch: jitter() });
      }
    } else if (type === 'weapon:pump') {
      if (data.phase === 'back') this.sfx.play('shotgun_pump_back', { pitch: jitter() });
      else if (data.phase === 'fwd') this.sfx.play('shotgun_pump_fwd', { pitch: jitter() });
    } else if (type === 'weapon:dry') {
      this.sfx.play('rifle_dry');
    } else if (type === 'weapon:reload') {
      if (data.phase === 'shell') this.sfx.play('shotgun_shell', { pitch: jitter() });
      else if (data.phase === 'magout') this.sfx.play('reload_magout', { pitch: id === 'STRIX9' ? 1.15 : 1.0 });
      else if (data.phase === 'magin') this.sfx.play('reload_magin', { pitch: id === 'STRIX9' ? 1.12 : 1.0 });
      else if (data.phase === 'bolt') {
        this.sfx.play(id === 'STRIX9' ? 'pistol_slide' : 'reload_bolt', { pitch: jitter() });
      }
    } else if (type === 'weapon:draw') {
      if (data.phase === 'start') {
        this.noiseBurst({ duration: 0.22, gain: 0.032, from: 620, to: 1850, q: 0.9 });
        this.tone({ from: 135, to: 195, duration: 0.14, gain: 0.025, lowpass: 520 });
      } else if (data.phase === 'rack') {
        if (id === 'STRIX9') this.sfx.play('pistol_slide', { gain: 0.85, pitch: 1.04 });
        else if (id === 'M12') this.sfx.play('shotgun_pump_fwd', { gain: 0.85 });
        else this.sfx.play('reload_bolt', { gain: 0.85, pitch: 1.06 });
      }
    } else if (type === 'weapon:holster' && data.phase === 'start') {
      this.noiseBurst({ duration: 0.24, gain: 0.036, from: 1650, to: 480, q: 0.85 });
      this.tone({ from: 190, to: 82, duration: 0.16, gain: 0.042, lowpass: 440, delay: 0.14 });
    }
  }

  playFootstep({ surface = 'deck', running = false, crouching = false, speed = 0, gainScale = 1 } = {}) {
    if (this.disposed || !this.ready || !this.sfx || this.paused) return;
    const entry = FOOTSTEP_SURFACE_MAP[surface] || FOOTSTEP_SURFACE_MAP.deck;
    const foot = this._stepFoot;
    this._stepFoot = 1 - foot;
    const baseGain = running ? 0.31 : crouching ? 0.13 : 0.22;
    const speedWeight = speed > 0 ? 0.72 + 0.28 * clamp01((speed - 0.45) / 1.4) : 1;
    const footGain = foot === 0 ? 1.0 : 0.93;
    const jitterGain = 0.94 + this._stepRng() * 0.12;
    const basePitch = running ? 1.055 : crouching ? 0.935 : 1.0;
    const footPitch = foot === 0 ? 1.012 : 0.988;
    const jitterPitch = 0.97 + this._stepRng() * 0.06;
    const pan = (foot === 0 ? -1 : 1) * 0.055;
    this.sfx.play(entry.sound, {
      gain: baseGain * entry.gain * gainScale * speedWeight * footGain * jitterGain,
      pitch: basePitch * footPitch * jitterPitch,
      pan,
      lowpass: entry.soft ?? (crouching ? 2400 : 0),
    });
  }

  cabinStep(info = {}) {
    this.playFootstep({ surface: 'deck', ...info });
  }

  // Delays run on simulation time. Never schedule a distant thunderclap
  // directly on the audio clock: the pilot may pause or leave the planet.
  weather({ dt = 0, body, forest = 0, rain = 0, cabin = 0, covered = 0, seated = false,
    lightning = 0, distance = 0, pan = 0, turbulence = 0, wind = 0, squall = 0, pressure = 0 } = {}) {
    if (this.disposed || !this.ready || !this.sfx) return;
    if (this.stormBody !== body || !this.echoes) {
      this.stormBody = body;
      this.echoes = [];
      this.lightningLatched = false;
      for (const voice of this.rolls || []) voice?.stop();
      this.rolls = [];
    }
    const audible = body && !this.paused;
    const shower = audible ? Math.min(1, rain) * (0.85 + 0.25 * squall) : 0;
    const windGain = audible ? Math.min(0.5, wind * 0.027) * (1 - 0.78 * cabin) * (1 - 0.31 * covered) : 0;
    const woodland = audible ? clamp01(forest) * (1 - .8 * shower) : 0;
    this.sfx.loop('wind', windGain * (1 - .96 * woodland), .48);
    this.sfx.loop('rain', shower * (1 - 0.94 * cabin) * (0.85 - 0.44 * covered), 0.27);
    const interior = shower * cabin * (seated ? .65 : .46);
    const rainBed = this.samples?.bed('rain', interior * 1.25, .38);
    this.sfx.loop('rain_interior', rainBed ? 0 : interior, .38);
    this.samples?.bed('forest', woodland * .24, 1.1);
    // Keep an identifiable call out of the short insect and foliage loop.
    if (woodland < .15 || this.callBody !== body) {
      this.forestCall?.stop(.3);
      this.forestCall = null;
      this.callBody = body;
    }
    if (woodland >= .15 && dt > 0 && (this.callIn -= dt) <= 0) {
      this.forestCall = this.samples?.play('forest-call', .16 * woodland);
      this.callIn = 21 + 36 * this.forestRng();
    }
    if (!audible || dt <= 0) {
      this.rumble?.amp.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }
    if (lightning > 0.05 && !this.lightningLatched) {
      this.lightningLatched = true;
      if (this.echoes.length >= 12) this.echoes.shift();
      // Giant discharges travel through dense gas and couple to the hull.
      // Keep the delayed roll distinct from the initial light even at G.
      const delay = body.isGasGiant ? .24 + Math.min(2.4, distance / 9500) : Math.hypot(distance, 360) / 343;
      this.echoes.push({ delay, pan, distance });
    } else if (lightning < 0.015) this.lightningLatched = false;
    for (let i = this.echoes.length - 1; i >= 0; --i) {
      const e = this.echoes[i];
      if ((e.delay -= dt) > 0) continue;
      this.echoes.splice(i, 1);
      const near = 1 / (1 + e.distance / 3100);
      const gain = (0.19 + near * 0.94) * (1 - cabin * 0.43);
      this.rolls = this.rolls.slice(-4);
      this.rolls.push(this.sfx.play('thunder', { pan: e.pan * 0.83, gain, pitch: 0.75 + near * 0.5,
        lowpass: (530 + near * 6000) * (1 - 0.7 * cabin) }));
      this.rolls.push(this.sfx.play('thunder', { delay: 0.26 + 0.7 * (1 - near),
        pan: e.pan * 0.31, gain: gain * 0.7, pitch: 0.67, lowpass: 390 }));
    }
    const ctx = this.ctx;
    if (turbulence + pressure > 0.002 && !this.rumble) {
      const osc = ctx.createOscillator(), amp = ctx.createGain();
      amp.gain.value = 0;
      osc.type = 'sine';
      osc.connect(amp).connect(this.master);
      osc.start();
      this.rumble = { osc, amp };
    }
    if (this.rumble) {
      const t = ctx.currentTime;
      const pitch = 47 + 6 * Math.sin(t * 3.8) + pressure * (19 + 3 * Math.sin(t * 1.7));
      const hum = .062 * pressure * (1 + .21 * Math.sin(t * 2.4));
      this.rumble.osc.frequency.setTargetAtTime(pitch, t, 0.08);
      this.rumble.amp.gain.setTargetAtTime(hum + .13 * turbulence * (1 + .34 * Math.sin(t * 12.1)), t, .12);
    }
  }

  /** Unplugged headphones or a sleeping machine stop the context, and nothing starts it again by itself. */
  wake() {
    if (!this.started || this.ctx.state === 'running') return;
    const now = performance.now();
    if (now - this.wokenAt < WAKE_EVERY) return;
    this.wokenAt = now;
    this.ctx.resume().catch(() => {});
  }

  update({ state, speed, atmosphere, boosting, warp, rift = 0, water = 0, underwater = false,
    cockpit = false, canopy = 0, cloud = 0, brake = 0, wind = 1, field = 0, spool = 0, heat = 0, gust = .5, jets = null, voyage = null, work = 1, kick = 0, strain = 0, paused }) {
    if (this.disposed) return;
    if (!this.ready || !this.ctx) return;
    this.wake();
    const now = this.ctx.currentTime;
    const set = (param, value, tau = 0.08) => param.setTargetAtTime(value, now, tau);
    const flight = state === 'space' || state === 'takeoff'
      || state === 'landing' || state === 'boarding';
    const speedK = clamp01(Math.log10(1 + Math.max(0, speed)) / 6.2);
    const boostK = boosting && state === 'space' ? 1 : 0;
    const warpK = clamp01(warp);
    if (spool >= 1 && !this.fieldEngaged && !paused) {
      this.tone({ from: 97, to: 34, duration: 1.25, gain: .16, lowpass: 410 });
      this.noiseBurst({ duration: 1.45, gain: .095, from: 1200, to: 108, q: .7 });
    }
    this.fieldEngaged = spool >= 1;
    const riftK = clamp01(rift);
    const active = paused ? 0 : 1;

    const jumping = state === 'skydive' && wind > 0;      // (where there is no air there is none to hear)
    if (jumping) {
      this.jumpWind ??= new SkydiveAudio(this.ctx, this.master);
      this.jumpWind.update(speed, canopy, cloud, brake, paused, this.samples.buffers.has('chute'), wind);
    } else this.jumpWind?.release();
    if (voyage) this.voyageVoice();
    this.voyageBed?.update(voyage, paused);
    if (this.voyageBed && now - this.voyageHeard > VOYAGE_TAIL) {
      this.voyageBed.dispose();
      this.voyageBed = null;
    }
    set(this.master.gain, active * 0.34, 0.05);
    const driveGain = flightGain(atmosphere);
    const flying = !paused && state === 'space' && !voyage && !jets;
    const power = clamp01(speed / 540);
    const drive = flying ? driveGain * (cockpit ? .65 : 1) * (1 - .75 * heat) : 0;
    const sampledDrive = this.samples.bed('drive', drive * (.08 + .48 * power) * (1 - .75 * boostK), .25, .78 + .3 * power);
    // (as loud as the drives work: full of it as they catch, and easing off near her top speed)
    const effort = clamp01(work);
    this.samples.bed('boost', drive * boostK * (.27 + .25 * effort + .16 * kick), boostK ? .07 : .16, .80 + .10 * effort + .12 * power + .10 * kick);
    set(this.strainGain.gain, flying ? strain * (cockpit ? 1.05 : .7) : 0, strain > this.strained ? .03 : .16);
    this.strained = strain;
    const entry = this.samples.bed('entry', active * heat * (.58 + .28 * gust), .18, .75 + .28 * heat);
    // Coming down or lifting off the engines are heard for the weight they carry,
    // nearer the ground also for what they blow along it; they wind down slowly.
    const near = jets ? 1 / (1 + (jets.distance / 70) ** 2) : 0;
    const load = jets ? Math.min(1.5, jets.load) * near : 0, blow = jets ? load * Math.exp(-Math.max(0, jets.height) / 13) * atmosphere : 0;
    const motor = flight ? (.065 + speedK * .065 + boostK * .070) * (flying && sampledDrive ? .28 : 1) : 0;
    set(this.engineBus.gain, active * driveGain * (motor * (jets ? .4 : 1) + load * .16),
      boostK ? 0.22 : jets ? 0.16 : this.hadJets && !boosting ? 1.1 : 0.38);
    if (jets) this.hadJets = true; else if (state === 'space') this.hadJets = false;
    set(this.engineFilter.frequency, underwater ? 150 : 220 + speedK * 190 + boostK * 540 + load * 420 * (0.4 + 0.6 * near), jets ? 0.14 : 0.32);
    set(this.airGain.gain, jumping ? 0 : active * (atmosphere * (flight ? driveGain : 1) * (0.02 + speedK * 0.25 + boostK * 0.12 + heat * (entry ? .08 : .30 + .30 * gust)) + blow * 0.2), 0.1);
    set(this.airFilter.frequency, 480 + (speedK * 3200 + boostK * 1200) * (1 - 0.8 * Math.min(1, blow)) * (1 - heat * (.72 - .16 * gust)) + blow * 260, 0.08);
    set(this.warpGain.gain, active * (warpK * .26 + field * .08), 0.05);
    set(this.warpFilter.frequency, 900 + warpK * 4800 + field * 640, 0.05);
    set(this.warpToneGain.gain, active * (warpK * .12 + field * .044 + spool * (1 - spool) * .31), .18);
    set(this.warpTone.frequency, 50 + warpK * 155 + spool * (1 - field) * 74 + field * 16, .15);
    set(this.riftBus.gain, active * riftK * 0.15, riftK > 0 ? 0.16 : 0.055);
    set(this.riftFilter.frequency, 430 + riftK * 760, 0.12);
    set(this.riftLow.frequency, 31 + riftK * 8, 0.16);
    set(this.riftHarmonic.frequency, 65 + riftK * 15, 0.13);
    set(this.riftNoiseFilter.frequency, 520 + riftK * 1250, 0.11);
    const waterK = clamp01(water);
    set(this.waterGain.gain, active * waterK * (state === 'walk' ? 0.12 : 0.22), 0.09);
    set(this.waterFilter.frequency, underwater ? 260 : 680 + waterK * 1700, 0.1);

    if (this.lastState !== null && state !== this.lastState) {
      if (state === 'landing') this.cue('landing');
      else if (state === 'walk' && this.lastState === 'landing') this.cue('touchdown');
      // (she lights nothing to fly off when the jets hold her already)
      else if (state === 'takeoff' && !this.carried) this.cue('takeoff');
    }
    this.carried = !!jets;
    if (atmosphere > 0.18 && this.lastAtmosphere <= 0.18 && speed > 180) this.cue('atmosphere');
    if (boostK && !this.wasBoosting) this.cue('boost', { atmosphere, kick: clamp01((now - (this.boostEnded ?? -9)) / .9) });
    if (!boostK && this.wasBoosting) {
      this.boostEnded = now;
      if (flying) this.cue('boost-cut', { atmosphere });
    }
    // Pulse and warp transients are cued explicitly by the transit timeline
    // ('pulse', 'warp-spool', 'warp-enter', 'warp-exit'); the bed above only
    // follows its intensity.
    if (waterK > 0.18 && this.lastWater <= 0.18) this.cue('water-splash');
    this.lastState = state;
    this.lastAtmosphere = atmosphere;
    this.lastWater = waterK;
    this.wasBoosting = !!boostK;
    this.wasWarping = warpK > 0.08;
  }

  playUi(name) {
    if (this.disposed || !this.ctx || !this.uiSfx || this.ctx.state === 'suspended') return;
    this.uiSfx.play(name);
  }

  setPaused(paused) {
    if (this.disposed) return;
    this.paused = paused;
    if (paused) {
      this.pulseCharge(-1);
      this.pulseThrust?.stop();
      this.pulseGrains?.stop();
    }
    if (!this.ready || !this.ctx) return;
    this.master.gain.setTargetAtTime(paused ? 0 : 0.34, this.ctx.currentTime, 0.04);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.started = false;
    this.pendingCues.length = 0;
    const stop = (node) => {
      if (!node) return;
      try { node.stop(); } catch { /* already stopped or never started */ }
    };
    this.samples?.dispose();
    this.sfx?.dispose();
    this.uiSfx?.dispose();
    stop(this.rumble?.osc);
    stop(this.drivePressure);
    stop(this.sub);
    stop(this.warpTone);
    stop(this.chargeOsc);
    stop(this.chargeBeat);
    stop(this.riftLow);
    stop(this.riftHarmonic);
    stop(this.airNoise);
    stop(this.warpNoise);
    stop(this.riftNoise);
    stop(this.waterNoise);
    this.jumpWind?.release();
    this.voyageBed?.dispose();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      try { ctx.close(); } catch { /* context already closing */ }
    }
  }
}
