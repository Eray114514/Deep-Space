// What is heard in the living ring: air in the ducts, the doors, the lift, and the wrist in the dark.
// All of it is made here, on the ship's own voices (FlightAudio: tone, noiseBurst).
import { TIMES } from './habitat/ride.js';

export class HomeSounds {
  constructor(audio) { this.audio = audio; this.bed = null; this.hears = 1; }      // hears: how awake the ears are, 0 to 1

  // One held voice: air through a grille, and the low hum of a ring that turns.
  #open() {
    const { ctx, master, noiseBuffer } = this.audio; if (!this.audio.ready || !ctx || !noiseBuffer) return null;
    const out = ctx.createGain(), air = ctx.createBufferSource(), low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), airGain = ctx.createGain(), run = ctx.createGain(), runBand = ctx.createBiquadFilter(), hum = ctx.createGain(); out.gain.value = 0; out.connect(master);
    air.buffer = noiseBuffer; air.loop = true; low.type = 'lowpass'; low.frequency.value = 420; low.Q.value = .4; high.type = 'highpass'; high.frequency.value = 70; airGain.gain.value = .05; air.connect(low).connect(high).connect(airGain).connect(out);
    runBand.type = 'bandpass'; runBand.frequency.value = 180; runBand.Q.value = .5; run.gain.value = 0; air.connect(runBand).connect(run).connect(out); hum.gain.value = .010; hum.connect(out);
    const tones = [50.4, 75.8, 151].map((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = [1, .55, .16][i]; o.connect(g).connect(hum); o.start(); return o; }); air.start();
    return { out, low, airGain, run, runBand, hum, tones, air };
  }
  /** Every frame. level: how much of it is about one, 0 to 1; shut: how much a door keeps out; speed: of the car, m/s. */
  update(level, { shut = 1, speed = 0 } = {}) {
    if (!this.bed && level > 0) this.bed = this.#open(); const { bed, audio: { ctx } } = this; if (!bed) return; const now = ctx.currentTime, set = (p, v, tau = .25) => p.setTargetAtTime(v, now, tau), { hears } = this;
    set(bed.out.gain, level * (.55 + .45 * hears)); set(bed.low.frequency, (420 + 520 * (1 - shut)) * (.3 + .7 * hears)); this.#rings(now); set(bed.airGain.gain, .05 + .02 * (1 - shut)); const k = Math.min(1, speed / 6);
    set(bed.run.gain, .16 * k, .12); set(bed.runBand.frequency, 120 + 330 * k, .12); set(bed.hum.gain, .010 + .030 * k, .15); bed.tones.forEach((o, i) => set(o.frequency, [50.4, 75.8, 151][i] * (1 + .34 * k), .15));
  }
  // The alarm on the shelf by the bed: four short notes and a rest, each time a little louder; from under the blanket, only the low of it.
  alarm(on) {
    const { ctx, master } = this.audio; if (!on) { const { ringing } = this; if (!ringing) return; ringing.gain.gain.setTargetAtTime(0, ctx.currentTime, .018); setTimeout(() => ringing.gain.disconnect(), 300); this.ringing = null; return; }
    if (this.ringing || !this.audio.ready || !ctx) return; const ear = ctx.createBiquadFilter(), gain = ctx.createGain(); ear.type = 'lowpass'; ear.Q.value = .5; ear.frequency.value = 7000; ear.connect(gain).connect(master); this.ringing = { ear, gain, next: ctx.currentTime + .03, count: 0 };
  }
  #rings(now) {
    const { ringing: r, audio: { ctx } } = this; if (!r) return; const { hears } = this; r.ear.frequency.setTargetAtTime(240 + 7600 * hears ** 1.8, now, .12); r.gain.gain.setTargetAtTime(.42 + .58 * hears, now, .12);
    while (r.next < now + .35) {
      const loud = Math.min(1, .5 + .14 * r.count++);
      for (let i = 0; i < 4; i++) for (const [f, share, long] of [[1046.5, 1, .17], [2093, .30, .09], [523.25, .34, .12]]) {
        const o = ctx.createOscillator(), g = ctx.createGain(), at = r.next + i * .155; o.type = 'triangle'; o.frequency.value = i === 3 ? f * 1.1892 : f; g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(.085 * share * loud, at + .007); g.gain.exponentialRampToValueAtTime(.0001, at + long); o.connect(g).connect(r.ear); o.start(at); o.stop(at + long + .02);
      }
      r.next += 1.28;
    }
  }
  play(kind) {
    const a = this.audio, n = (duration, gain, from, to, q = .7, delay = 0) => a.noiseBurst({ duration, gain, from, to, q, delay }), h = (from, to, duration, gain, delay = 0, type = 'sine', lowpass = 1800) => a.tone({ from, to, duration, gain, delay, type, lowpass });
    if (kind === 'breath') { n(1.5, .016, 480, 1150, .6, .35); n(1.9, .012, 900, 380, .6, 2.1); }
    else if (kind === 'feet') { n(.46, .030, 1300, 700, .5, .02); n(.36, .026, 900, 1800, .5, .52); h(70, 46, .20, .040, .60, 'sine', 220); h(66, 44, .20, .034, 1.12, 'sine', 210); }
    else if (kind === 'message') { h(1318.5, 1317, .34, .040); h(1760, 1758, .62, .034, .09); h(150, 144, .09, .07, 0, 'triangle', 480); }
    // (on the licence: the nib, and the office's stamp coming down on the table)
    else if (kind === 'pen') { for (const [at, long] of [[0, .09], [.13, .06], [.22, .13], [.40, .07], [.50, .10]]) n(long, .020, 5200, 3600, 1.1, at); }
    else if (kind === 'stamp') { n(.05, .11, 1500, 500, .8); h(128, 58, .16, .20, 0, 'sine', 420); h(64, 46, .26, .12, .01, 'sine', 200); n(.10, .03, 3400, 1600, .7, .16); }
    else if (kind === 'lamp') { n(.03, .05, 4200, 2600, 2.2); h(1900, 1700, .03, .012, 0, 'sine', 5000); h(130, 90, .07, .03, .01, 'triangle', 400); }
    // (up on a hand, round on the sheet, one foot down and the other)
    else if (kind === 'sheets') { n(.55, .060, 1900, 900, .5); n(.42, .050, 1300, 2400, .5, .34); n(.70, .040, 800, 420, .5, .85); n(.52, .036, 1500, 700, .5, 1.5); n(.34, .030, 2300, 1100, .5, 2.02); h(82, 54, .18, .045, 2.52, 'sine', 240); n(.10, .020, 1400, 600, .6, 2.53); h(72, 48, .20, .05, 2.74, 'sine', 230); n(.12, .022, 1200, 500, .6, 2.75); }
    else if (kind === 'shade') { h(96, 104, 4.7, .020, 0, 'triangle', 360); n(4.7, .018, 620, 760, 1.2); n(.05, .05, 1800, 900, 1.4, 4.75); h(90, 58, .18, .06, 4.75, 'sine', 260); }
    else if (kind === 'cabin-open' || kind === 'cabin-shut') {
      const open = kind === 'cabin-open'; n(.035, .040, 3300, 2500, 2.2); if (open) n(.34, .034, 6400, 3200, .5, .02); h(open ? 118 : 136, open ? 136 : 112, 1.0, .018, .10, 'sine', 420); n(.95, .022, open ? 980 : 760, open ? 700 : 940, 1, .12); h(86, 50, .20, open ? .06 : .10, 1.06, 'sine', 240); if (!open) n(.22, .026, 2600, 4800, .6, 1.12);
    } else if (kind === 'lift-call') { n(.03, .05, 3800, 2600, 2.4); h(130, 96, .06, .05, 0, 'triangle', 420); h(1174.7, 1173, .34, .026, .05); }
    else if (kind === 'lift-here') { h(1568, 1566, .60, .040); h(1174.7, 1173, 1.0, .036, .20); }
    else if (kind === 'lift-open' || kind === 'lift-shut') {
      const T = kind === 'lift-open' ? TIMES.open : TIMES.shut, open = kind === 'lift-open'; h(78, 60, .12, .05, 0, 'sine', 260); n(.05, .030, 2400, 1500, 1.8); h(open ? 82 : 100, open ? 102 : 78, T, .030, .04, 'triangle', 330); n(T, .028, open ? 520 : 760, open ? 760 : 480, .9, .05); h(74, 44, .22, open ? .06 : .11, T, 'sine', 220); if (!open) n(.28, .024, 1900, 3600, .6, T + .02);
    } else if (kind === 'lift-run') { h(58, 74, 1.5, .09, 0, 'sine', 200); n(.9, .030, 220, 420, .7); h(72, 46, 1.6, .08, TIMES.ride - 1.7, 'sine', 200); h(96, 62, .18, .05, TIMES.ride + .1, 'sine', 240); }
  }
  dispose() { this.alarm(false); const { bed } = this; if (!bed) return; for (const o of [...bed.tones, bed.air]) o.stop(); bed.out.disconnect(); this.bed = null; }
}
