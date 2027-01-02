// Plays procedural synthesized sounds (sfx-generators.js + weapon-sfx.js) on the
// game's AudioContext: renders lazily, caches one AudioBuffer per variant, rotates
// variants, caps voices per sound, and pre-renders a warm list on a short-lived worker.
import { renderSound, SOUND_TABLE } from './sfx-generators.js';
import { renderWeaponSound, WEAPON_SOUND_TABLE } from '../weapons/weapon-sfx.js';
import { renderTreeSound, TREE_SOUND_TABLE } from './tree-sfx.js';
import { renderRoverSound, ROVER_SOUND_TABLE } from './rover-sfx.js';
import { JET_SOUND_TABLE, renderJetSound } from './jet-sfx.js';
import { renderRockSound, ROCK_SOUND_TABLE } from './rock-sfx.js';
import { CANNON_SOUND_TABLE, renderCannonSound } from './cannon-sfx.js';
import { makeRng } from '../rng.js';

function lookupSoundDef(name) {
  if (name === 'swim_stroke') return { n: 3, max: 3, shuffle: true };
  return SOUND_TABLE[name] || WEAPON_SOUND_TABLE[name] || TREE_SOUND_TABLE[name] || ROVER_SOUND_TABLE[name] || JET_SOUND_TABLE[name] || ROCK_SOUND_TABLE[name] || CANNON_SOUND_TABLE[name] || null;
}

export function synthesizeSound(name, variant) {
  if (SOUND_TABLE[name]) return renderSound(name, variant);
  if (WEAPON_SOUND_TABLE[name]) return renderWeaponSound(name, variant);
  if (ROVER_SOUND_TABLE[name]) return renderRoverSound(name, variant);
  if (JET_SOUND_TABLE[name]) return renderJetSound(name, variant);
  if (ROCK_SOUND_TABLE[name]) return renderRockSound(name, variant);
  if (CANNON_SOUND_TABLE[name]) return renderCannonSound(name, variant);
  return renderTreeSound(name, variant);
}

export class ProceduralSfx {
  constructor() {
    this.warmQueue = new Set();
    this.worker = null;
    this.ctx = null;
    this.bus = null;
    this.buffers = new Map();   // `${name}#${variant}` -> AudioBuffer
    this.nextVariant = new Map();
    this.variantBags = new Map(); // name -> { queue: number[], last: number[] }
    this.variantRng = makeRng('sfx:variants:v1');
    this.voices = new Map();    // name -> [{ src, gain, end }]
    this.loops = new Map();     // name -> { src, gain }
    this.played = {};           // name -> count (diagnostics / tests)
  }

  attach(ctx, destination, gain = 1) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = gain;
    this.bus.connect(destination);
  }

  // A timed-out idle callback has no budget. Synthesising a whole storm
  // or rifle tail there can stall flight for tens of milliseconds.
  prewarm(names) {
    if (!this.ctx) return;
    for (const name of names) {
      const def = lookupSoundDef(name);
      if (def) for (let v = 0; v < (def.n || 1); v++) {
        const key = name + '#' + v;
        if (!this.buffers.has(key)) this.warmQueue.add(key);
      }
    }
    if (this.worker || !this.warmQueue.size) return;
    let worker;
    const fallback = () => {
      worker?.terminate();
      if (this.worker !== worker && worker) return;
      this.worker = null;
      // Preserve the original lazy path on a host that blocks workers.
      this.warmQueue.clear();
    };
    const next = () => {
      const key = this.warmQueue.values().next().value;
      if (!key || this.ctx.state === 'closed') {
        worker.terminate();
        this.worker = null;
        this.warmQueue.clear();
        return;
      }
      const [name, variant] = key.split('#');
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        this.warmQueue.delete(key);
        if (data && !this.buffers.has(key)) this.cache(key, data);
        next();
      };
      worker.postMessage([name, Number(variant)]);
    };
    try {
      worker = new Worker(new URL('./sfx-worker.js', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onerror = worker.onmessageerror = fallback;
      next();
    } catch { fallback(); }
  }

  buffer(name, variant) {
    const take = this.samples?.variant(name, variant);
    if (take) return take;
    if (name === 'swim_stroke') name = 'step_water';
    const key = name + '#' + variant;
    if (this.buffers.has(key) || !this.ctx) return this.buffers.get(key) || null;
    const rendered = synthesizeSound(name, variant);
    return rendered ? this.cache(key, rendered) : null;
  }

  cache(key, rendered) {
    const buffer = this.ctx.createBuffer(rendered.ch.length, rendered.ch[0].length, rendered.sr);
    rendered.ch.forEach((data, i) => buffer.copyToChannel(data, i));
    this.buffers.set(key, buffer);
    return buffer;
  }

  _pickVariant(name, def) {
    const count = def.n || 1;
    if (count <= 1) return 0;
    if (!def.shuffle) {
      const v = this.nextVariant.get(name) || 0;
      this.nextVariant.set(name, (v + 1) % count);
      return v;
    }
    let state = this.variantBags.get(name);
    if (!state) {
      state = { queue: [], last: [] };
      this.variantBags.set(name, state);
    }
    if (!state.queue.length) {
      const bag = Array.from({ length: count }, (_, idx) => idx);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.variantRng() * (i + 1));
        const tmp = bag[i];
        bag[i] = bag[j];
        bag[j] = tmp;
      }
      // Avoid repeating the most recently played variant across bag boundaries.
      if (state.last.length && count > 2 && state.last.includes(bag[0])) {
        const swapIdx = bag.findIndex((x) => !state.last.includes(x));
        if (swapIdx > 0) {
          const tmp = bag[0];
          bag[0] = bag[swapIdx];
          bag[swapIdx] = tmp;
        }
      }
      state.queue = bag;
    }
    const v = state.queue.shift();
    state.last.push(v);
    if (state.last.length > Math.min(2, count - 1)) state.last.shift();
    return v;
  }

  // play(name, { gain, pitch, delay, variant, pan, lowpass }) -> source node or null
  play(name, { gain = 1, pitch = 1, delay = 0, variant = null, pan = 0, lowpass = 0 } = {}) {
    const def = lookupSoundDef(name);
    if (!def || !this.ctx || !this.bus) return null;
    const count = def.n || 1;
    let v = variant;
    if (v === null) {
      v = this._pickVariant(name, def);
    }
    const buffer = this.buffer(name, ((v % count) + count) % count);
    if (!buffer) return null;
    const now = this.ctx.currentTime + delay;
    const active = (this.voices.get(name) || []).filter((voice) => voice.end > this.ctx.currentTime);
    while (active.length >= (def.max || 4)) {
      const oldest = active.shift();
      oldest.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
      try { oldest.src.stop(this.ctx.currentTime + 0.05); } catch { /* already stopped */ }
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitch;
    const amp = this.ctx.createGain();
    amp.gain.value = gain;
    let tail = src;
    if (lowpass > 0 && typeof this.ctx.createBiquadFilter === 'function') {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowpass;
      filter.Q.value = 0.65;
      tail.connect(filter);
      tail = filter;
    }
    tail.connect(amp);
    if (pan && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      amp.connect(panner).connect(this.bus);
    } else {
      amp.connect(this.bus);
    }
    src.start(now);
    active.push({ src, gain: amp, end: now + buffer.duration / pitch });
    this.played[name] = (this.played[name] || 0) + 1;
    this.voices.set(name, active);
    return src;
  }

  // Looping bed (rain, wind…): fades toward `gain`; created on first use.
  loop(name, gain, tau = 0.6) {
    if (!this.ctx || !this.bus) return;
    let entry = this.loops.get(name);
    if (!entry) {
      if (gain <= 0.001) return;
      const buffer = this.buffer(name, 0);
      if (!buffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const amp = this.ctx.createGain();
      amp.gain.value = 0;
      src.connect(amp).connect(this.bus);
      src.start();
      entry = { src, gain: amp };
      this.loops.set(name, entry);
    }
    entry.gain.gain.setTargetAtTime(Math.max(0, gain), this.ctx.currentTime, tau);
  }

  // Independent looping voice with its own gain, pitch and stereo pan (a robot's
  // rotor or servo). Returns { setGain, setPitch, setPan, stop } or null.
  voice(name) {
    if (!this.ctx || !this.bus) return null;
    const buffer = this.buffer(name, 0);
    if (!buffer) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = 0;
    const amp = ctx.createGain();
    amp.gain.value = 0;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) src.connect(amp).connect(pan).connect(this.bus); else src.connect(amp).connect(this.bus);
    // start at a random point so two voices of the same loop never phase
    src.start(0, Math.random() * buffer.duration);
    let stopped = false;
    return {
      setGain: (g) => { if (!stopped) amp.gain.setTargetAtTime(Math.max(0, g), ctx.currentTime, 0.05); },
      setPitch: (p) => { if (!stopped) src.playbackRate.setTargetAtTime(Math.max(0.1, p), ctx.currentTime, 0.05); },
      setPan: (p) => { if (!stopped && pan) pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, p)), ctx.currentTime, 0.05); },
      stop: () => {
        if (stopped) return;
        stopped = true;
        amp.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        try { src.stop(ctx.currentTime + 0.3); } catch { /* already stopped */ }
      },
    };
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.warmQueue.clear();
    for (const { src } of this.loops.values()) { try { src.stop(); } catch { /* stopped */ } }
    this.loops.clear();
    this.bus?.disconnect();
    this.buffers.clear();
  }
}
