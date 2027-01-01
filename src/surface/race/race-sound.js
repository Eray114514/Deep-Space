// A race as it is heard: the beats of the start, a gate gone through, what is won and lost.
// Made of a few tones and a breath of noise on the game's own bus; nothing to fetch.
const { exp, min, pow } = Math;
const STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];     // a gate after another goes up by these

export class RaceSound {
  constructor(audio) { this.audio = audio; this.row = 0; this.tells = (name, much) => this.tell(name, much); }

  #tone(hz, { at = 0, long = .5, gain = .1, to = hz, type = 'sine', rise = .006 } = {}) {
    const { ctx, bus } = this.audio.sfx, t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(hz, t); if (to !== hz) o.frequency.exponentialRampToValueAtTime(to, t + long * .8);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + rise); g.gain.exponentialRampToValueAtTime(gain * .001, t + long); o.connect(g).connect(bus); o.start(t); o.stop(t + long + .02);
  }
  // struck glass: the tone, and two over it that are gone sooner
  #bell(hz, { at = 0, long = .9, gain = .08 } = {}) { this.#tone(hz, { at, long, gain }); this.#tone(hz * 2.756, { at, long: long * .42, gain: gain * .34 }); this.#tone(hz * 5.404, { at, long: long * .2, gain: gain * .14 }); }
  #breath({ at = 0, long = .5, gain = .1, from = 500, to = 2400, q = .8 } = {}) {
    const { ctx, bus } = this.audio.sfx, t = ctx.currentTime + at, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); src.buffer = this.#noise(ctx); f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + long);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + long * .28); g.gain.exponentialRampToValueAtTime(gain * .001, t + long); src.connect(f).connect(g).connect(bus); src.start(t, (this.row * .13) % .5); src.stop(t + long + .02);
  }
  #noise(ctx) {
    if (this.noise?.on === ctx) return this.noise.buffer; const buffer = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate), d = buffer.getChannelData(0); let s = 5; for (let i = 0; i < d.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; d[i] = s / 2147483648; } this.noise = { on: ctx, buffer }; return buffer;
  }

  /** What BoardRace has to tell (race.sounds). */
  tell(name, much = 0) {
    const { sfx } = this.audio; if (!sfx?.ctx || !sfx.bus || sfx.ctx.state !== 'running') return;
    if (name === 'beat') { this.row = 0; this.#tone(523, { long: .20, gain: .17 }); this.#tone(1046, { long: .11, gain: .05 }); }
    else if (name === 'go') { this.#tone(784, { long: .75, gain: .17 }); this.#tone(1175, { long: .75, gain: .09 }); this.#breath({ long: .9, gain: .16, from: 300, to: 2600 }); }
    else if (name === 'gate') { const hz = 587 * pow(2, STEPS[min(this.row, STEPS.length - 1)] / 12); this.row++; this.#breath({ long: .42, gain: .15, from: 700, to: 3400 }); this.#bell(hz, { long: .8, gain: .10 }); this.#bell(hz * 1.5, { at: .06, long: .7, gain: .06 }); }
    else if (name === 'missed') { this.row = 0; this.#tone(247, { long: .42, gain: .16, to: 175, type: 'triangle' }); this.#tone(233, { at: .02, long: .42, gain: .10, to: 165, type: 'triangle' }); }
    else if (name === 'gain') { const n = 1 + min(3, Math.floor(much / 260)); for (let i = 0; i <= n; i++) this.#tone(660 * pow(2, STEPS[i] / 12), { at: i * .055, long: .22, gain: .075 }); }
    else if (name === 'ask') { this.#tone(659, { long: .13, gain: .08 }); this.#tone(988, { at: .07, long: .18, gain: .08 }); }
    else if (name === 'again') this.#breath({ long: .34, gain: .13, from: 1800, to: 380 });
    else if (name === 'leave') { this.#tone(659, { long: .13, gain: .07 }); this.#tone(440, { at: .07, long: .2, gain: .07 }); }
    else if (name === 'kick') this.#breath({ long: .5, gain: .24 * (1 - exp(-3)), from: 240, to: 1400, q: .6 });
    else if (name === 'medal') { [0, 4, 7, 12, 16].forEach((s, i) => this.#bell(523 * pow(2, s / 12), { at: i * .095, long: 1.7 - i * .1, gain: .10 })); this.#breath({ long: 1.2, gain: .12, from: 500, to: 3800 }); }
    else if (name === 'finish') { this.#bell(523, { long: 1.2, gain: .10 }); this.#bell(784, { at: .12, long: 1.2, gain: .09 }); this.#breath({ long: .8, gain: .10 }); }
  }
}
