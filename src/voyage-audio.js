// The sustained voice of a voyage: a deep detuned pair that climbs with speed,
// torn air around the hull, and a thin glassy partial on top. Silent otherwise.
export class VoyageAudio {
  constructor(ctx, out, noise) {
    this.ctx = ctx;
    this.nodes = [];
    const gain = (value, to) => {
      const g = ctx.createGain();
      g.gain.value = value;
      g.connect(to);
      return g;
    };
    const osc = (type, frequency, to) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = frequency;
      o.connect(to);
      o.start();
      this.nodes.push(o);
      return o;
    };
    this.bus = gain(0, out);
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowpass';
    this.low.frequency.value = 160;
    this.low.Q.value = 2.2;
    this.low.connect(this.bus);
    const pair = gain(.30, this.low);
    this.a = osc('sawtooth', 41, pair);
    this.b = osc('sawtooth', 41.6, pair);
    this.sub = osc('sine', 27, gain(.5, this.bus));
    this.glassGain = gain(0, this.bus);
    this.glass = osc('sine', 520, this.glassGain);
    // A slow beat keeps the bed from sitting still.
    this.beat = osc('sine', 5.2, gain(.09, pair.gain));
    const air = ctx.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    this.air = ctx.createBiquadFilter();
    this.air.type = 'bandpass';
    this.air.Q.value = .8;
    this.airGain = gain(0, this.bus);
    air.connect(this.air).connect(this.airGain);
    air.start();
    this.nodes.push(air);
  }

  update(voyage, paused) {
    const { glow = 0, rush = 0, surge = 0, pace = 0 } = voyage || {};
    const set = (p, v, tau = .12) => p.setTargetAtTime(v, this.ctx.currentTime, tau);
    const on = paused ? 0 : 1;
    set(this.bus.gain, on * (.12 * glow + .23 * rush + .12 * surge), .09);
    set(this.low.frequency, 130 + 190 * glow + 520 * rush * pace + 900 * surge);
    const pitch = 37 + 16 * glow + 34 * rush * pace;
    set(this.a.frequency, pitch);
    set(this.b.frequency, pitch * 1.013 + .4);
    set(this.sub.frequency, 25 + 11 * pace);
    set(this.glass.frequency, 430 + 420 * glow + 900 * pace);
    set(this.glassGain.gain, .012 * glow + .022 * rush);
    set(this.air.frequency, 420 + 2600 * pace + 1600 * surge);
    set(this.airGain.gain, .10 * glow + .55 * rush * (.35 + .65 * pace) + .4 * surge);
  }

  dispose() {
    for (const node of this.nodes) { try { node.stop(); } catch { /* never started */ } }
  }
}
