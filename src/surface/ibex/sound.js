// What IBEX sounds like, all of it made here: tyres on whatever is under them, the ratchet of
// the rear hub when nobody pedals, brakes, springs that come to their end, the engines and the wind.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TEETH = 54;

export class IbexSound {
  constructor(on, out = on.destination) {
    this.on = on; this.out = on.createGain(); this.out.gain.value = .9; const press = on.createDynamicsCompressor(); press.threshold.value = -16; press.ratio.value = 4; this.thin = on.createBiquadFilter(); this.thin.type = 'lowpass'; this.thin.frequency.value = 20000; this.last = press; this.out.connect(this.thin).connect(press).connect(out); this.on_ = [];
    const white = this.white = on.createBuffer(1, on.sampleRate * 3, on.sampleRate), d = white.getChannelData(0); let s = 9; for (let i = 0; i < d.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; d[i] = s / 2147483648; }
    // gravel is no hiss: small knocks, some louder than others
    const grit = this.grit = on.createBuffer(1, on.sampleRate * 3, on.sampleRate), g = grit.getChannelData(0); let left = 0, high = 0, ring = 0; for (let i = 0; i < g.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; const r = (s >>> 0) / 4294967296; if (--left < 0) { left = 20 + r * r * 700; high = r ** 5; ring = .12 + .5 * ((s >>> 9 & 255) / 255); } high *= .986; g[i] = high * Math.sin(i * ring) * 1.6; }
    const voice = (buffer, type, hz, q, more) => { const src = on.createBufferSource(), f = on.createBiquadFilter(), v = on.createGain(); src.buffer = buffer; src.loop = true; f.type = type; f.frequency.value = hz; f.Q.value = q; v.gain.value = 0; src.connect(f); let last = f; if (more) { const b = on.createBiquadFilter(); b.type = more[0]; b.frequency.value = more[1]; b.gain.value = more[2] || 0; f.connect(b); last = b; } last.connect(v).connect(this.out); src.start(0, hz % 2.7); this.on_.push(src); return { hz: f.frequency, gain: v.gain, rate: src.playbackRate }; };
    this.wind = voice(white, 'bandpass', 380, .45); this.howl = voice(white, 'bandpass', 900, 3.2); this.roll = voice(white, 'lowpass', 190, .5); this.tread = voice(white, 'bandpass', 640, .7); this.gravel = voice(grit, 'highpass', 500, .4); this.skid = voice(white, 'bandpass', 1500, .8, ['peaking', 420, 8]); this.rub = voice(white, 'bandpass', 2900, 7); this.roar = voice(white, 'lowpass', 300, .7); this.hiss = voice(white, 'bandpass', 2400, .6); this.leaves = voice(white, 'highpass', 3200, .4);
    // the ratchet: one click for every tooth that goes by
    const o = this.click = on.createOscillator(), n = 40, real = new Float32Array(n), imag = new Float32Array(n); for (let k = 1; k < n; k++) real[k] = 1 / n; o.setPeriodicWave(on.createPeriodicWave(real, imag, { disableNormalization: false })); o.frequency.value = 40; const f = on.createBiquadFilter(), v = on.createGain(); f.type = 'bandpass'; f.frequency.value = 3300; f.Q.value = 1.1; v.gain.value = 0; o.connect(f).connect(v).connect(this.out); o.start(); this.on_.push(o); this.ratchet = v.gain;
    const w = this.whir = on.createOscillator(), wg = on.createGain(), wf = on.createBiquadFilter(); w.type = 'sawtooth'; w.frequency.value = 60; wf.type = 'lowpass'; wf.frequency.value = 620; wg.gain.value = 0; w.connect(wf).connect(wg).connect(this.out); w.start(); this.on_.push(w); this.motor = wg.gain; this.ends = [0, 0]; this.lit = 0;
  }

  /** Nobody hears any of it from now on. */
  end() { for (const s of this.on_) s.stop(); this.on_.length = 0; this.last.disconnect(); }

  /** air: how thick that is, 1 at home; without any only what comes up through the frame is heard, dull and low. */
  update(ride, { burn = 0, nose = 0, first = false, air = 1, quiet = 0 } = {}) {
    const thick = clamp(air, 0, 1); this.thin.frequency.setTargetAtTime(320 * 60 ** thick, this.on.currentTime, .2); this.out.gain.setTargetAtTime((1 - quiet) * (.42 + .48 * thick), this.on.currentTime, .06);
    const t = this.on.currentTime, set = (v, gain, hz, quick = .05) => { v.gain.setTargetAtTime(gain, t, quick); if (hz) v.hz.setTargetAtTime(hz, t, .06); }, v = ride.speed, on = ride.grounded && !ride.down && !ride.hung ? 1 : 0, load = clamp((ride.front.load + ride.rear.load) / ride.gravity, 0, 3), rough = ride.rough;
    set(this.wind, thick * .34 * smooth(v, 4, 36) ** 1.3 * (first ? 1.25 : 1), 240 + 20 * v); set(this.howl, thick * .055 * smooth(v, 18, 42), 620 + 17 * v);
    set(this.roll, on * .42 * smooth(v, .6, 15) * (.5 + .5 * load), 120 + 9 * v); set(this.tread, on * .13 * smooth(v, 2, 20) * (.4 + .6 * load), 420 + 24 * v); set(this.gravel, on * (.10 + .55 * rough) * smooth(v, 1, 12), 420 + 22 * v, .03); this.gravel.rate.setTargetAtTime(.6 + v / 20, t, .1); set(this.leaves, on * .05 * smooth(rough, .1, .25) * smooth(v, 3, 14));
    set(this.skid, on * .42 * ride.skid * smooth(v, 1.5, 9), 1050 + 26 * v, .03); set(this.rub, .035 * ride.brake * smooth(v, 1, 6) * on, 2500 + 30 * v);
    const rate = Math.abs(ride.rear.rate) * TEETH / (2 * Math.PI), free = ride.pedals < .3 ? 1 : 0; this.click.frequency.setTargetAtTime(clamp(rate, 6, 900), t, .03); this.ratchet.setTargetAtTime(free * .085 * smooth(rate, 6, 60) * (1 - .55 * smooth(v, 12, 30)), t, .04);
    const drive = on * ride.go * (1 - smooth(v, 12, 18)); this.whir.frequency.setTargetAtTime(48 + 7.5 * v, t, .06); this.motor.setTargetAtTime(.030 * drive, t, .06);
    const hot = Math.max(burn, nose * .5); set(this.roar, .85 * hot, 170 + 420 * hot, .035); set(this.hiss, .16 * hot + .10 * nose, 1700 + 1500 * hot, .03); if (hot > .25 && this.lit < .1) this.#burst(700, .16, .28, 'bandpass'); this.lit = hot;
    // springs at the end of their way
    for (const [i, w] of ride.wheels.entries()) { const deep = w.s > .172 && w.v > .4; if (deep && t > this.ends[i]) { this.ends[i] = t + .35; this.thump(.45 + .12 * Math.min(w.v, 5), 78); } }
  }

  #burst(hz, long, loud, type = 'bandpass', q = .7) { const { on } = this, t = on.currentTime, s = on.createBufferSource(), f = on.createBiquadFilter(), g = on.createGain(); s.buffer = this.white; f.type = type; f.frequency.setValueAtTime(hz * 1.6, t); f.frequency.exponentialRampToValueAtTime(hz * .5, t + long); f.Q.value = q; g.gain.setValueAtTime(loud, t); g.gain.exponentialRampToValueAtTime(.001, t + long); s.connect(f).connect(g).connect(this.out); s.start(t, (hz * .37) % 2, long + .05); }
  thump(loud, hz = 62) { const { on } = this, t = on.currentTime, o = on.createOscillator(), g = on.createGain(); o.frequency.setValueAtTime(hz * 1.9, t); o.frequency.exponentialRampToValueAtTime(hz * .62, t + .16); g.gain.setValueAtTime(loud, t); g.gain.exponentialRampToValueAtTime(.001, t + .26); o.connect(g).connect(this.out); o.start(t); o.stop(t + .3); }
  /** Down on both wheels, as hard as that; or down altogether. */
  land(hard, fell = false) { const k = smooth(hard, .8, 9); this.thump(.25 + .75 * k, 58); this.#burst(420, .20 + .12 * k, .12 + .42 * k, 'lowpass'); this.#burst(2600, .07, .05 + .10 * k); if (fell) { this.#burst(900, .5, .5); this.#burst(3400, .16, .25, 'bandpass', 5); } }
  leave(pop) { this.#burst(1100, .10, .05 + .03 * pop); }
  /** A hand or a foot that takes hold again. */
  catch_() { this.#burst(1900, .035, .22, 'bandpass', 2.5); this.#burst(480, .05, .20); }
}
