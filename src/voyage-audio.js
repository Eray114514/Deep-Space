// The sound of a voyage, all of it synthesised and led by the same signals as
// the picture (glow, rush, surge, pace), so the two cannot drift apart.
//   charge  a whine that climbs and beats faster, plasma snapping on the hull
//   jump    a held breath, the hull taking a pitch, a tenth of a second later a
//           short spray of fine grains, then dust settling for seconds
//   cruise  a muffled roar with things passing close by outside
//   shift   the second gear, between two stars: the floor drops away and a wide
//           open fifth stands in the room, the roar thins out behind it
//   ease    back into the first gear: the same fifth folding down
//   brake   the roar bends down and thickens for half a second
//   exit    everything is cut off at once and she is caught: a short press from
//           below, air slapping to, the hull's own notes, then metal cooling
// Neither end is one blow: each is many small sounds within a few hundredths.
const { min, max, exp, sin, tanh } = Math;
const clamp01 = x => min(1, max(0, x));
const ease = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// The hull's own notes, seconds they last, level: struck, and left humming.
const STRUCK = [[272, .62, 1], [372, .50, .85], [744, .36, .62], [1113, .27, .40], [1743, .19, .22]];
const HUM = [[100, 4.6, .8], [161, 4.0, .9], [270, 3.3, 1], [442, 2.6, .55], [521, 2.1, .42]];

// What takes time to work out is worked out once and kept for the next voyage.
const kits = new WeakMap();

// All of this plays on the audio thread, which has a few milliseconds for every
// block. It lives only as long as it can be heard: a voice left running is paid
// for until the page is closed, and a slow machine falls silent under it.
export class VoyageAudio {
  constructor(ctx, out, noise) {
    this.ctx = ctx;
    this.noise = noise;
    this.nodes = [];
    if (!kits.has(ctx)) kits.set(ctx, { seed: 90210 });
    this.kit = kits.get(ctx);
    this.nextPass = 0;
    const { gain } = this, keep = (name, make) => this.kit[name] ??= make();

    this.dry = gain(1, out);
    this.room = ctx.createConvolver();
    this.room.buffer = keep('hall', () => this.hall(2.8));
    this.back = gain(.70, out);
    this.room.connect(this.back);
    // Everything held goes through one bus, so the breath before the jump is total.
    this.bus = gain(0, this.dry);
    this.bus.connect(gain(.35, this.room));

    // Drive: a detuned pair and a growl, pushed until it thickens.
    this.low = this.filter('lowpass', 150, 1.4, this.bus);
    const press = ctx.createWaveShaper();
    press.curve = Float32Array.from({ length: 513 }, (_, i) => tanh((i / 256 - 1) * 2.6) / tanh(2.6));
    press.connect(gain(.42, this.low));
    const drive = gain(.42, press);
    this.a = this.osc('sawtooth', 82, drive);
    this.b = this.osc('sawtooth', 82.7, drive);
    this.growl = this.osc('sine', 41, gain(.13, drive.gain));
    // Steady hums of the structure under it, each breathing in its own time.
    this.hums = [[82, .30, .37], [164, .20, .53], [275, .050, .71]].map(([frequency, level, sway]) => {
      const held = gain(level, this.bus);
      this.osc('sine', sway, gain(level * .5, held.gain));
      return { frequency, osc: this.osc('sine', frequency, held) };
    });
    this.sub = this.osc('sine', 36, gain(.16, this.bus));

    // Spool: three partials that beat together, faster as the charge builds.
    this.spool = gain(0, this.bus);
    this.spool.connect(gain(.5, this.room));
    this.flutter = gain(.62, this.spool);
    this.beat = this.osc('sine', 4, gain(.38, this.flutter.gain));
    this.whine = [[1, .5, 'triangle'], [1.505, .30, 'sine'], [2.99, .13, 'sine']]
      .map(([ratio, level, type]) => ({ ratio, osc: this.osc(type, 180 * ratio, gain(level, this.flutter)) }));

    // Plasma: sparse snaps, no hiss between them.
    this.snapGain = gain(0, this.bus);
    this.snapGain.connect(gain(.8, this.room));
    this.snapTone = this.filter('bandpass', 2300, .7, this.snapGain);
    this.snap = this.loop(keep('snaps', () => this.crackle(3.7)), this.snapTone);

    // Air: one band to each ear, never swelling together.
    this.air = [-.75, .75].map((side, i) => {
      const level = gain(0, this.pan(side, this.bus));
      const band = this.filter('bandpass', 240, .55, level);
      this.loop(noise, band, .83 + .21 * i);
      this.osc('sine', [.23, .31][i], gain(70, band.frequency));
      return { level, band };
    });
    this.roarGain = gain(0, this.bus);
    this.roar = this.filter('bandpass', 130, .75, this.roarGain);
    this.loop(noise, this.roar, .53);
    // Outside rises and falls like weather, never on a beat.
    for (const [sway, depth] of [[.17, .20], [.43, .16], [1.13, .10]]) this.osc('sine', sway, gain(depth, this.roarGain.gain));
    // A fine glitter of dust on the skin, far above everything else.
    this.dustGain = gain(0, this.bus);
    this.dust = [-.8, .8].map((side, i) => this.loop(keep('dust' + i, () => this.crackle(2.9 + i)), this.filter('highpass', 3200, .5, this.pan(side, this.dustGain)), 1.6 + .3 * i));
    this.hissGain = gain(0, this.bus);
    this.loop(noise, this.filter('bandpass', 5200, .6, this.hissGain));

    // The fine work at either end is drawn grain by grain, once.
    const { random } = this, span = (a, b) => a * (b / a) ** random();
    this.spray = keep('spray', () => this.grains(.5, 560, () => {
      // It opens upwards and is cut off, all inside a tenth of a second.
      const t = random() ** .7;
      return { at: .004 + .092 * t + .05 * random() ** 6, pitch: span(1500 + 1900 * t, 5200 + 8800 * t), fall: span(.0012, .0065), level: (.12 + random() ** 3) * (.25 + .75 * t) };
    }));
    let at = .16;
    this.settle = keep('settle', () => this.grains(6.2, 150, i => {
      // Flurries, further and further apart, lower and lower.
      at += (i % 7 ? .004 + .05 * random() ** 2 : .10 + .42 * random()) * (.45 + .28 * at);
      return { at, pitch: span(1700, 9500) * exp(-at * .13), fall: span(.0008, .005), level: random() ** 2.4 * exp(-at * .42) };
    }));
    at = .14;
    let tick = 0, note = 0;
    this.cooling = keep('cooling', () => this.grains(4.6, 230, i => {
      // Each tick is a handful of grains a few milliseconds wide.
      if (i % 5 === 0) { at += (.016 + .16 * random() ** 2) * (1 + .035 * i / 5); tick = (.12 + random() ** 3) * exp(-at * .55); note = span(1100, 4600); }
      return { at: at + .006 * random() ** 2, pitch: note * span(.6, 2.1), fall: span(.0006, .0034), level: tick * (.3 + .7 * random()) };
    }));
    this.relay = keep('relay', () => this.grains(.5, 26, i => ({ at: [.002, .071, .205][i % 3] + .010 * random(), pitch: span(700, 4200), fall: span(.0012, .007), level: .3 + .7 * random() })));
  }

  gain = (value, to) => {
    const g = this.ctx.createGain();
    g.gain.value = value;
    if (to) g.connect(to);
    return g;
  };

  filter(type, frequency, q, to) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    // Followed sample by sample, a moving filter costs ten times as much.
    f.frequency.automationRate = 'k-rate';
    f.connect(to);
    return f;
  }

  pan(value, to) {
    const p = this.ctx.createStereoPanner();
    p.pan.value = value;
    p.connect(to);
    return p;
  }

  osc(type, frequency, to) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = frequency;
    o.connect(to);
    o.start();
    this.nodes.push(o);
    return o;
  }

  loop(buffer, to, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start();
    this.nodes.push(s);
    return s;
  }

  random = () => {
    this.kit.seed = this.kit.seed * 48271 % 2147483647;
    return this.kit.seed / 2147483647;
  };

  /** Many tiny struck notes laid into one stereo buffer. */
  grains(seconds, count, make) {
    const { sampleRate } = this.ctx, n = Math.floor(sampleRate * seconds), buffer = this.ctx.createBuffer(2, n, sampleRate);
    const sides = [buffer.getChannelData(0), buffer.getChannelData(1)];
    for (let i = 0; i < count; i++) {
      const { at, pitch, fall, level } = make(i), side = this.random(), begin = Math.floor(at * sampleRate);
      const last = min(n, begin + Math.floor(fall * 7 * sampleRate)), attack = 1 - exp(-1 / (.00025 * sampleRate));
      // A damped sine, stepped from sample to sample, with a softened edge.
      const turn = 2 * Math.PI * min(pitch, sampleRate * .42) / sampleRate, damp = exp(-1 / (fall * sampleRate));
      const next = 2 * damp * Math.cos(turn), hold = damp * damp;
      let a = 0, b = -sin(turn) / damp, open = 0;
      for (let k = begin; k < last; k++) {
        const x = next * a - hold * b;
        b = a; a = x;
        open += (1 - open) * attack;
        const y = x * level * open;
        sides[0][k] += y * Math.sqrt(1 - side);
        sides[1][k] += y * Math.sqrt(side);
      }
    }
    let peak = 0;
    for (const side of sides) for (const y of side) peak = max(peak, Math.abs(y));
    for (const side of sides) for (let i = 0; i < n; i++) side[i] /= peak || 1;
    return buffer;
  }

  play(buffer, level, { delay = 0, wet = .5, rate = 1 } = {}) {
    const source = this.ctx.createBufferSource(), out = this.gain(level, this.dry);
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(out);
    out.connect(this.gain(wet, this.room));
    source.start(this.ctx.currentTime + delay);
  }

  /** A large dark space: the tail loses its top long before it loses its weight. */
  hall(seconds) {
    const { sampleRate } = this.ctx, n = Math.floor(sampleRate * seconds), buffer = this.ctx.createBuffer(2, n, sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      let held = 0, power = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate, open = .04 + .5 * exp(-t * 4.5);
        held += (this.random() * 2 - 1 - held) * open;
        data[i] = held * exp(-t * 1.7) * min(1, t * 90) * (1 - t / seconds);
        power += data[i] ** 2;
      }
      const level = 1 / Math.sqrt(power);
      for (let i = 0; i < n; i++) data[i] *= level;
    }
    return buffer;
  }

  crackle(seconds) {
    const { sampleRate } = this.ctx, n = Math.floor(sampleRate * seconds), buffer = this.ctx.createBuffer(1, n, sampleRate);
    const data = buffer.getChannelData(0);
    for (let at = 0; at < n;) {
      // Snaps come in flurries.
      at += Math.floor(sampleRate * (this.random() < .72 ? .004 + .022 * this.random() : .05 + .2 * this.random()));
      const level = .15 + .85 * this.random() ** 3, fall = 260 + 1500 * this.random();
      for (let i = at; i < min(n, at + sampleRate * .02); i++) data[i] += (this.random() * 2 - 1) * level * exp(-(i - at) / sampleRate * fall);
    }
    return buffer;
  }

  /** One swept tone or band of noise. `rise`: seconds to full. */
  shot({ type = 'sine', noise = false, from, to, time, rise = .004, gain, delay = 0, q = .7, filter, pan = 0, swing = pan, wet = .4, sweep = time }) {
    const { ctx } = this, now = ctx.currentTime + delay, end = now + time;
    const level = this.gain(0, null), place = this.pan(pan, this.dry);
    place.pan.linearRampToValueAtTime(pan, now);
    place.pan.linearRampToValueAtTime(swing, end);
    if (wet) place.connect(this.gain(wet, this.room));
    level.gain.setValueAtTime(.0001, now);
    level.gain.exponentialRampToValueAtTime(gain, now + rise);
    level.gain.exponentialRampToValueAtTime(gain * .006, end - .05);
    level.gain.linearRampToValueAtTime(0, end);
    let source, swept;
    if (noise) {
      source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const band = this.filter(filter || 'bandpass', from, q, level);
      source.connect(band);
      swept = band.frequency;
    } else {
      source = ctx.createOscillator();
      source.type = type;
      source.connect(level);
      swept = source.frequency;
    }
    level.connect(place);
    swept.setValueAtTime(from, now);
    swept.exponentialRampToValueAtTime(to, now + sweep);
    if (noise) source.start(now, this.random() * 2); else source.start(now);
    source.stop(end + .02);
  }

  /** A chord of the hull's notes; each is two that beat, none start together. */
  chord(notes, level, { pitch = 1, bend = 1, delay = 0, rise = .010, wet = .9 } = {}) {
    notes.forEach(([f, time, part], i) => {
      for (const [side, detune] of [[-1, .9978], [1, 1.0024]]) {
        this.shot({ from: f * pitch * detune, to: f * pitch * detune * bend, time, rise: rise * (1 + .35 * i), gain: level * part * .5, delay: delay + .004 * i, pan: side * (.25 + .12 * i), wet });
      }
    });
  }

  charge() {
    // Relays close somewhere behind the seat, and something large wakes slowly.
    this.play(this.relay, .13, { wet: .6 });
    this.shot({ from: 47, to: 58, time: 1.7, rise: .55, gain: .15, wet: .2 });
    this.chord(HUM, .030, { pitch: .97, bend: 1.05, rise: .28, wet: 1 });
  }

  enter() {
    // The hull takes the note first.
    this.chord(STRUCK, .125, { bend: .992, rise: .009 });
    this.shot({ noise: true, from: 520, to: 760, time: .20, rise: .022, gain: .11, q: 1.1, wet: .6 });
    // A tenth of a second later it goes: a spray, not a bang.
    this.play(this.spray, .36, { delay: .112, wet: .55 });
    this.shot({ noise: true, filter: 'highpass', from: 2600, to: 6200, sweep: .08, time: .15, rise: .052, gain: .15, q: .4, delay: .108, wet: .5 });
    // Something soft leans in underneath and is gone again.
    this.shot({ from: 58, to: 49, time: 1.9, rise: .16, gain: .20, delay: .05, wet: .2 });
    // Light slides by on both sides.
    for (const side of [-1, 1]) this.shot({ noise: true, from: 640, to: 3600, sweep: .5, time: 1.7, rise: .42, gain: .085, q: .7, delay: .10 + .05 * (side + 1), pan: .15 * side, swing: side, wet: .7 });
    // What stays: the hum of the structure, and dust settling through seconds.
    this.chord(HUM, .058, { delay: .13, rise: .12, bend: .985, wet: 1 });
    this.shot({ noise: true, filter: 'highpass', from: 5200, to: 2300, time: 4.4, rise: .20, gain: .026, q: .3, delay: .14, wet: .6 });
    this.play(this.settle, .24, { delay: .10, wet: .4 });
  }

  shift() {
    // Everything leans back for a moment, then the bottom falls out of it.
    this.shot({ noise: true, from: 240, to: 1500, sweep: .55, time: .62, rise: .46, gain: .10, q: .8, wet: .8 });
    this.play(this.spray, .26, { delay: .44, rate: .72, wet: .8 });
    this.shot({ from: 66, to: 31, time: 3.2, rise: .10, gain: .34, delay: .46, wet: .25 });
    this.chord([[73, 9, 1], [110, 8.4, 1], [219, 8, .62], [329, 7.2, .46], [494, 6, .20], [658, 4.6, .13]], .15, { delay: .46, rise: .55, bend: 1.004, wet: 1.3 });
    for (const side of [-1, 1]) this.shot({ noise: true, from: 3800, to: 420, sweep: 2.4, time: 3, rise: .30, gain: .070, q: .6, delay: .42 + .07 * (side + 1), pan: .1 * side, swing: side, wet: .9 });
    this.play(this.settle, .20, { delay: .6, rate: .8, wet: .7 });
  }

  ease() {
    this.chord([[110, 3.2, .8], [165, 2.8, .7], [329, 2.2, .3]], .10, { rise: .20, bend: .89, wet: 1.1 });
    this.shot({ noise: true, from: 380, to: 1300, sweep: .7, time: 1.3, rise: .5, gain: .09, q: .7, wet: .7 });
    this.shot({ from: 40, to: 62, time: 1.3, rise: .35, gain: .20, wet: .2 });
  }

  exit() {
    // Grains first, like light hitting a wall, inside a twentieth of a second.
    this.play(this.spray, .26, { rate: 1.7, wet: .5 });
    // Then the weight of her: pressed in, not struck, and gone within the second.
    this.shot({ from: 88, to: 43, sweep: .16, time: .95, rise: .022, gain: .50, delay: .035, wet: .25 });
    this.shot({ from: 171, to: 96, sweep: .12, time: .42, rise: .014, gain: .20, delay: .035, wet: .5 });
    this.shot({ noise: true, filter: 'lowpass', from: 1500, to: 130, sweep: .20, time: .55, rise: .012, gain: .26, q: .5, delay: .03, wet: .7 });
    // Air slaps to on both sides, the highest first.
    for (const [from, time, level] of [[7400, .11, .070], [3300, .19, .066], [1500, .34, .064], [620, .60, .060]]) {
      for (const side of [-1, 1]) this.shot({ noise: true, from, to: from * .5, time, rise: .010 + time * .06, gain: level * .6, q: .8, delay: .03 + .006 * (side + 1), pan: .5 * side, swing: .9 * side, wet: .8 });
    }
    this.chord(STRUCK, .060, { pitch: .74, delay: .045, bend: .985, rise: .008 });
    this.chord(HUM, .050, { delay: .08, rise: .07, bend: .955, wet: 1.1 });
    // And the hull ticks as it cools.
    this.play(this.cooling, .15, { delay: .30, wet: .45 });
  }

  /** Something slides by outside: heard, never quite seen. */
  pass(pace) {
    const side = this.random() < .5 ? -1 : 1, near = this.random() ** 2, time = .55 + .7 * this.random();
    const pitch = 260 + 520 * near + 260 * pace;
    this.shot({ noise: true, from: pitch, to: pitch * .34, time, rise: time * .34, gain: .05 + .13 * near, q: 1.5, pan: .2 * side, swing: side, wet: .7 });
    if (near > .35) this.shot({ from: 88, to: 41, time: time * .9, rise: time * .3, gain: .16 * near, pan: .3 * side, swing: .8 * side, wet: .2 });
  }

  update(voyage, paused) {
    const { glow = 0, rush = 0, surge = 0, pace = 0, deep = 0, clench = 0, released = false } = voyage || {}, now = this.ctx.currentTime;
    const set = (p, v, tau = .10) => p.setTargetAtTime(v, now, tau);
    const wait = glow * (1 - rush);
    // The whole ship holds its breath just before it goes.
    const breath = rush < .02 ? 1 - .62 * ease(.80, .93, glow) : 1;
    set(this.bus.gain, paused ? 0 : (.30 * min(1, 4 * glow) * (1 - rush) + .42 * rush * (1 - .58 * deep) + .10 * surge) * breath * (1 + .5 * clench), breath < .6 || released ? .025 : .06);
    set(this.low.frequency, 190 + 260 * wait + 170 * rush * pace + 520 * surge);
    const pitch = (74 + 34 * wait + 12 * rush * pace + 10 * surge) * (1 - .34 * clench);
    set(this.a.frequency, pitch);
    set(this.b.frequency, pitch * 1.011 + .35);
    set(this.growl.frequency, pitch * .502);
    set(this.sub.frequency, 34 + 7 * wait + 7 * pace - 9 * deep);
    for (const { osc, frequency } of this.hums) set(osc.frequency, frequency * (.90 + .16 * wait + .10 * rush * pace + .10 * surge), .2);

    const top = 150 + 760 * wait * wait + 240 * wait;
    for (const { ratio, osc } of this.whine) set(osc.frequency, top * ratio, .05);
    set(this.beat.frequency, 3.5 + 23 * wait * wait, .05);
    set(this.spool.gain, .20 * wait * (.35 + .65 * wait));
    set(this.snapGain.gain, 1.5 * wait * wait + .10 * rush + .5 * surge);
    set(this.snapTone.frequency, 1500 + 2100 * wait + 1400 * surge);

    // Outside is loud and far away: the hull keeps the top of it.
    for (const { level, band } of this.air) {
      set(level.gain, .06 * wait + rush * (.07 + .08 * pace) * (1 - .5 * deep) + .22 * surge);
      set(band.frequency, 210 + 250 * pace + 1500 * surge, .16);
    }
    set(this.roarGain.gain, .20 * wait + 1.5 * rush * (.55 + .45 * pace) * (1 - .72 * deep));
    set(this.roar.frequency, 105 + 60 * pace + 260 * surge, .16);
    set(this.dustGain.gain, rush * (.10 + .16 * pace) * (1 - .7 * deep) + .3 * surge);
    set(this.hissGain.gain, rush * (.010 + .012 * pace) + .10 * surge);

    if (!paused && rush > .8 && !released && now > this.nextPass) {
      if (this.nextPass && now - this.nextPass < 1) this.pass(pace);
      this.nextPass = now + (.7 + 2.1 * this.random()) * (1 - .55 * deep);
    }
  }

  dispose() {
    for (const node of this.nodes) { node.stop(); node.disconnect(); }
    for (const node of [this.bus, this.dry, this.room, this.back]) node.disconnect();
  }
}
