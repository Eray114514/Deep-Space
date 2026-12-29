import { download } from '../binary-asset.js';
// Standalone sounds and seamless beds. Load off the input path and keep
// short transients synchronous: a late fetch must never replay a past action.
const names = [
  'pulse-thrust', 'pulse-charge', 'pulse-grains', 'ramp-open', 'ramp-close',
  'drive', 'boost', 'cabin', 'entry', 'voyage-charge', 'voyage-enter',
  'splash', 'chute', 'kr7', 'crack', 'thud', 'stroke-1', 'stroke-2', 'stroke-3',
  'snow-1', 'snow-2', 'snow-3', 'snow-4', 'snow-5', 'snow-6',
  'rain', 'forest', 'forest-call', 'surf', 'falls', 'rover',
];

// These use the existing spatial mix, voice limits and shuffle bags.
const replacements = {
  step_snow: ['snow-1', 'snow-2', 'snow-3', 'snow-4', 'snow-5', 'snow-6'],
  swim_stroke: ['stroke-1', 'stroke-2', 'stroke-3'],
  tree_crack: ['crack'], tree_thud: ['thud'], kr7_shot: ['kr7'], rover_gravel: ['rover'],
};

export class Samples {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.out = out;
    this.buffers = new Map();
    this.beds = new Map();
    this.abort = new AbortController();
    const queue = names.slice();
    const load = async () => {
      while (queue.length && !this.abort.signal.aborted) {
        const name = queue.shift();
        const ext = name.startsWith('pulse-') ? 'flac' : 'ogg';
        try {
          const bytes = await download(`/assets/audio/sfx/${name}.${ext}`, {
            signal: this.abort.signal, priority: 'low', show: false,
          });
          const buffer = await ctx.decodeAudioData(bytes);
          if (!this.abort.signal.aborted) this.buffers.set(name, buffer);
        } catch { /* Missing audio or unsupported codec: use the synth. */ }
      }
    };
    this.ready = Promise.all([load(), load(), load()]);
  }

  variant(name, index) {
    const list = replacements[name];
    return list && this.buffers.get(list[index % list.length]);
  }

  play(name, gain, { out = this.out, delay = 0, offset = 0, loop = false, loopStart = 0 } = {}) {
    const buffer = this.buffers.get(name);
    if (!buffer) return null;
    const ctx = this.ctx, src = ctx.createBufferSource(), amp = ctx.createGain();
    src.buffer = buffer;
    src.loop = loop;
    src.loopStart = loopStart;
    src.connect(amp).connect(out);
    amp.gain.value = gain;
    src.start(ctx.currentTime + delay, offset);
    return {
      src, amp,
      stop(time = .028) {
        const now = ctx.currentTime;
        amp.gain.setTargetAtTime(0, now, time / 5);
        src.stop(now + time);
      },
    };
  }

  // A bed is owned by its scene. Stop once inaudible, including when a
  // listener leaves the ship or a waterfall is no longer nearby.
  bed(name, gain, tau, rate = 1, out = this.out) {
    if (!this.buffers.has(name)) return false;
    let v = this.beds.get(name);
    if (!v) {
      if (gain < .0001) return true;
      v = this.play(name, 0, { loop: true, out });
      this.beds.set(name, v);
    }
    const now = this.ctx.currentTime;
    if (gain < .0001 && v.amp.gain.value < .0001) {
      v.stop();
      this.beds.delete(name);
    } else {
      v.amp.gain.setTargetAtTime(gain, now, tau);
      v.src.playbackRate.setTargetAtTime(rate, now, .12);
    }
    return true;
  }

  dispose() {
    this.abort.abort();
    for (const voice of this.beds.values()) voice.stop();
    this.beds.clear();
    this.buffers.clear();
  }
}
