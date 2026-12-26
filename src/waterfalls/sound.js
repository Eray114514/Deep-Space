// The sound of falling water: a deep roar that carries, and over it the hiss of the
// spray, which the air takes away with distance. One voice for the nearest falls.
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;

export class FallSound {
  // `level`: 0..1, `away` metres, `pan` -1..1, `cabin` 0..1 for how far one is shut in
  hear(audio, level, away, pan, cabin) {
    const ctx = audio.ctx; if (!ctx || !audio.noiseBuffer || audio.disposed) return;
    if (!this.out) { if (level < 0.002) return; this.open(ctx, audio); }
    const near = level < .002 ? 0 : Math.exp(-away / 160);
    const sampled = audio.samples?.bed('falls', near * 1.5, .18, 1, this.air);
    const t = ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, 0.18);
    set(this.roar.gain, sampled ? 1 - .86 * near : 1);
    set(this.out.gain, level < 0.002 ? 0 : level * (1 - 0.72 * cabin)); set(this.pan.pan, clamp(pan, -1, 1) * 0.8);
    set(this.air.frequency, (700 + 8200 * Math.exp(-away / 170)) * (1 - 0.8 * cabin)); set(this.hiss.gain, 0.95 * Math.exp(-away / 260));
  }

  open(ctx, audio) {
    const node = (make, values = {}) => { const n = ctx[make](); for (const k in values) n[k] instanceof AudioParam ? n[k].value = values[k] : n[k] = values[k]; return n; };
    this.out = node('createGain', { gain: 0 }); this.pan = node('createStereoPanner'); this.air = node('createBiquadFilter', { type: 'lowpass', frequency: 4000, Q: 0.3 }); this.hiss = node('createGain', { gain: 0.5 });
    this.roar = node('createGain', { gain: 1 });
    this.roar.connect(this.air);
    const voice = (rate, from, ...chain) => { const s = node('createBufferSource', { buffer: audio.noiseBuffer, loop: true, playbackRate: rate }); let n = s; for (const c of chain) n = n.connect(c); n.connect(this.roar); s.start(0, from); return s; };
    this.voices = [voice(0.8, 0, node('createBiquadFilter', { type: 'lowpass', frequency: 260, Q: 0.4 }), node('createGain', { gain: 0.9 })),
      voice(1.27, 1.7, node('createBiquadFilter', { type: 'bandpass', frequency: 620, Q: 0.35 }), node('createGain', { gain: 1.1 })),
      voice(2.9, 2.6, node('createBiquadFilter', { type: 'highpass', frequency: 1500, Q: 0.3 }), node('createGain', { gain: 3.2 }), this.hiss)];
    this.air.connect(this.pan).connect(this.out).connect(audio.master);
  }
}
