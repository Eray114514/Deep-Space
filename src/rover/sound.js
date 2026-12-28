// Puts the sounds of the machine and of its hoist where they are, for whoever listens.
import * as THREE from 'three';
const { clamp, smoothstep } = THREE.MathUtils;
const LOOPS = ['rover_motor', 'rover_whine', 'rover_roll', 'rover_gravel', 'rover_wash', 'rover_winch'];
const ALL = [...LOOPS, 'rover_thump', 'rover_creak', 'rover_door', 'rover_shut', 'rover_hook'];

export class RoverSound {
  constructor(audio) { this.audio = audio; this.voices = {}; this.warm = false; this.thumped = 0; this.q = new Float32Array(6); }

  prepare() { if (!this.warm && this.audio.sfx?.ctx) { this.warm = true; this.audio.sfx.prewarm(ALL); } }

  /** at: from the listener's eye in its own axes (x right), metres; air: 0..1 */
  place(at, air, within) {
    const far = at.length(), near = within ? 1 : 1 / (1 + (Math.max(0, far - 3) / 9) ** 1.6);
    this.near = near * (within ? .55 : 1) * (.12 + .88 * Math.min(1, air * 1.6)); this.pan = within ? 0 : clamp(at.x / Math.max(4, far), -.8, .8); this.dull = within ? 1500 : 9000 / (1 + far / 40);
  }

  once(name, gain = 1, pitch = 1) { this.prepare(); if (this.near > .01) this.audio.sfx?.play(name, { gain: gain * this.near, pitch, pan: this.pan, lowpass: this.dull }); }

  #loop(name, gain, pitch) {
    const { voices } = this;
    if (!voices[name]) { if (gain < .004 || !this.audio.sfx?.ctx) return; voices[name] = this.audio.sfx.voice(name); if (!voices[name]) return; }
    const v = voices[name];
    v.quiet = gain < .003 ? (v.quiet ?? 0) + 1 : 0;
    if (v.quiet > 240) { v.stop(); delete voices[name]; return; }
    v.setGain(gain); v.setPitch(pitch); v.setPan(this.pan);
  }

  update(dt, { chassis, ground, winch = 0, quiet = false }) {
    if (quiet || !chassis) { for (const k of Object.keys(this.voices)) this.#loop(k, 0, 1); return; }
    this.prepare();
    let spin = 0, slip = 0, load = 0, on = 0, hit = 0;
    chassis.wheels.forEach((w, i) => {
      spin += Math.abs(w.omega * .62) / 6; slip += w.slip / 6; if (w.contact) on += 1 / 6; load += w.load;
      hit = Math.max(hit, Math.abs(w.q - this.q[i]) / Math.max(dt, 1e-3)); this.q[i] = w.q;
    });
    const drive = Math.abs(chassis.input.throttle), n = this.near, awake = chassis.asleep ? 0 : 1;
    this.effort = (this.effort ?? 0) + ((awake * (.25 + .75 * drive)) * smoothstep(spin + drive * 2, .05, 1.2) - (this.effort ?? 0)) * Math.min(1, dt * 7);
    const hard = ground === 'rock' || ground === 'dry' ? 1 : ground === 'snow' ? .35 : .55;
    // The rolling take already carries the motor under the stones.
    const gravel = this.audio.sfx?.samples?.variant('rover_gravel', 0) ? hard : 0;
    this.#loop('rover_motor', n * .30 * this.effort * (1 - .8 * gravel), .55 + spin * .062 + drive * .10);
    this.#loop('rover_whine', n * .035 * this.effort * (1 - .7 * gravel) * smoothstep(spin, 1, 9), .45 + spin * .058);
    // (under water the lugs are not heard: what they and the hull push aside is)
    const { wading = 0 } = chassis, v = Math.abs(chassis.speed), under = smoothstep(wading, .12, .6), rolls = on * smoothstep(spin, .3, 9) * (1 - .8 * under);
    this.#loop('rover_wash', n * smoothstep(wading, .04, .45) * (.10 * smoothstep(spin, .4, 5) + .62 * smoothstep(v, .4, 8)) * awake, .78 + Math.min(.42, v * .035));
    if (wading > .14 && (this.waded ?? 0) < .04 && v > 2.5) this.audio.sfx?.samples?.play?.('splash', n * .55 * smoothstep(v, 2.5, 11));
    if (wading > .14 || wading < .04) this.waded = wading;
    this.#loop('rover_roll', n * (.42 - .39 * gravel) * rolls, .72 + Math.min(.5, spin * .022));
    this.#loop('rover_gravel', n * ((.22 + .48 * gravel) * rolls + .5 * slip * on * smoothstep(spin, .2, 3)) * hard, .8 + Math.min(.45, spin * .02));
    this.#loop('rover_winch', winch * .30 * n, .9 + .25 * winch);
    this.thumped -= dt;
    const knock = chassis.takeHit();
    if (knock > .7 && this.thumped <= 0) { this.thumped = .16; this.once('rover_thump', clamp(knock / 5, .12, 1), .85 + .3 * clamp(1 - knock / 6, 0, 1)); }
    else if (hit > 1.5 && this.thumped <= 0) { this.thumped = .22; this.once('rover_creak', clamp(hit / 7, .08, .5), .9 + .25 * ((hit * 7.3) % 1)); }
  }
}
