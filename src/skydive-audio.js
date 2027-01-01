import { makeRng } from './rng.js';
import { BEAT_AT } from './skydive/opening.js';

// A helmet hears two different things: turbulent low pressure at the ears
// and broadband wind past the suit. After line stretch the loudest nearby
// source is the fabric overhead. All three paths share one stereo recording.
function windBuffer(ctx) {
  const rate = 24000, length = rate * 4;
  const out = ctx.createBuffer(2, length, rate);
  const random = makeRng('audio:jump:air');
  for (let ear = 0; ear < 2; ear++) {
    const data = out.getChannelData(ear);
    let drift = 0, pink = 0;
    for (let i = 0; i < length; i++) {
      const white = random() * 2 - 1;
      drift = .982 * drift + .093 * white;
      pink = .76 * pink + .34 * white;
      data[i] = .46 * white + .72 * pink + drift;
    }
    // Bridge the loop seam with the preceding phase, retaining the same RMS.
    let tail = data[length - 1];
    for (let i = 0; i < 320; i++) {
      const k = i / 320;
      tail = tail * .93 + data[length - 321 + i] * .07;
      data[i] = tail * (1 - k) + data[i] * k;
    }
  }
  return out;
}

export class SkydiveAudio {
  constructor(ctx, output) {
    this.ctx = ctx;
    this.output = output;
    this.buffer = windBuffer(ctx);
    this.source = null;
  }

  start() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = true;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, ctx.currentTime);
    bus.connect(this.output);
    const band = (type, q) => {
      const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      filter.type = type;
      filter.Q.value = q;
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(bus);
      return { filter, gain };
    };
    this.body = band('lowpass', .55);
    this.air = band('bandpass', .64);
    this.cloth = band('bandpass', 1.75);
    const nodes = [this.body, this.air, this.cloth];
    src.onended = () => {
      src.disconnect();
      for (const { filter, gain } of nodes) { filter.disconnect(); gain.disconnect(); }
      bus.disconnect();
    };
    src.start();
    this.bus = bus;
    this.source = src;
  }

  update(speed, canopy, cloud, brake, paused, sampled = false, air = 1) {
    if (!this.source) this.start();
    const now = this.ctx.currentTime;
    const pressure = Math.min(1, Math.sqrt(Math.max(0, speed) / 195));
    // Nothing but wind till the lines are tight; then the cloth overhead, louder as it fills.
    const [, , last] = BEAT_AT.slips, open = Math.min(1, Math.max(0, (canopy - BEAT_AT.stretch) / (last - BEAT_AT.stretch)));
    // The faster, the rougher: the stream beats on the helmet some seven times a second.
    const beat = pressure * pressure * (1 - open), gust = .86 + .095 * Math.sin(now * 2.81) + .045 * Math.sin(now * 5.27 + 1.8)
      + .20 * beat * Math.sin(now * 43 + 1.4 * Math.sin(now * 9.1)) * (.5 + .5 * Math.sin(now * 3.7));
    const flutter = Math.pow(.5 + .5 * Math.sin(now * 21 + 2.7 * Math.sin(now * 3.3)), 2);
    const set = (param, value, time = .1) => param.setTargetAtTime(value, now, time);
    // Leave room for the lines snapping taut before the canopy fills.
    const wind = sampled ? .20 - .09 * open : 1;
    set(this.bus.gain, paused ? 0 : air * wind * (.80 + .55 * pressure * pressure), .045);
    set(this.source.playbackRate, .75 + pressure * .55 + open * .18);
    set(this.body.filter.frequency, 145 + pressure * 390 + cloud * 150);
    set(this.body.gain.gain, pressure * gust * (1.55 - open * 1.19) * (1 + cloud * .23));
    set(this.air.filter.frequency, (680 + pressure * 1940) * (1 - cloud * .49));
    set(this.air.gain.gain, (.10 + pressure * .94) * (1 - open * .81) * (1 - .30 * cloud));
    set(this.cloth.filter.frequency, 940 + 620 * brake + 120 * gust);
    set(this.cloth.gain.gain, open * (.11 + .26 * flutter + .17 * brake), .025);
  }

  // What is heard of an opening, each on its beat (src/skydive/opening.js), and of the wing on the ground.
  beat(name, loud = 1) {
    const { ctx } = this, now = ctx.currentTime;
    const puff = (at, last, much, from, to, q = .8, type = 'bandpass') => {
      const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), t = now + at;
      src.buffer = this.buffer; src.loop = true;
      filter.type = type; filter.Q.value = q;
      filter.frequency.setValueAtTime(from, t); filter.frequency.exponentialRampToValueAtTime(to, t + last);
      gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(much * loud, t + Math.min(.012, last * .2)); gain.gain.exponentialRampToValueAtTime(.0004, t + last);
      src.connect(filter).connect(gain).connect(this.output);
      src.onended = () => { src.disconnect(); filter.disconnect(); gain.disconnect(); };
      src.start(t, (now * 1.37) % 3); src.stop(t + last + .02);
    };
    const thump = (from, to, last, much, at = 0) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain(), t = now + at;
      osc.frequency.setValueAtTime(from, t); osc.frequency.exponentialRampToValueAtTime(to, t + last);
      gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(much * loud, t + .008); gain.gain.exponentialRampToValueAtTime(.0004, t + last);
      osc.connect(gain).connect(this.output);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
      osc.start(t); osc.stop(t + last + .02);
    };
    if (name === 'throw') puff(0, .20, .30, 700, 2300);
    else if (name === 'pin') { puff(0, .05, .34, 3300, 1500, 1.2); thump(150, 70, .09, .18); puff(.05, .34, .22, 900, 3000, .6); }
    else if (name === 'load') {
      // the lines come tight and all of one's weight is on them
      thump(92, 33, .36, .52); puff(0, .10, .75, 2700, 520, .7); puff(.015, .30, .20, 3600, 1500, 7);
      puff(.06, .48, .34, 420, 1300, .5);
    } else if (name === 'slip') { puff(0, .13, .42, 1300, 2600, 1.6); thump(84, 46, .15, .24, .05); puff(.07, .22, .26, 780, 420); }
    else if (name === 'tip') { puff(0, .07, .60, 1900, 600, .7); thump(120, 58, .12, .22); }
    else if (name === 'down') { puff(0, 1.1, .15, 1500, 520, .6); for (let k = 0; k < 5; k++) puff(.10 + k * .17 + .05 * (k % 2), .13, .13 - .018 * k, 1700 - 160 * k, 800, 1.1); }
    else if (name === 'billow') { puff(0, .9, .13, 480, 1150, .7); puff(.35, .16, .12, 1500, 900, 1.2); puff(.62, .12, .09, 1700, 1000, 1.2); }
    else if (name === 'loops') { puff(0, .035, .20, 4200, 2600, 3); puff(.05, .05, .14, 3000, 1700, 2); }
  }

  release() {
    if (!this.source) return;
    const now = this.ctx.currentTime;
    this.bus.gain.setTargetAtTime(0, now, .045);
    this.source.stop(now + .25);
    this.source = null;
  }
}
