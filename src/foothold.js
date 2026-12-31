// How steep the ground is under whoever walks on it, and what that leaves to the legs:
// up to some forty degrees they go where they like, a little slower uphill; from there on
// it is a scramble; past fifty-five they get no further up, and it lets go of them.
import * as THREE from 'three';

const { clamp, smoothstep } = THREE.MathUtils;
const { hypot, max, min } = Math;

// metres up to a metre along: where it begins to cost, where it ends, and where nothing holds at all
export const HOLD = Object.freeze({ eases: .9, ends: 1.45, bare: 2.6, span: .45, knee: .5 });

const _at = new THREE.Vector3(), _way = new THREE.Vector3();

export class Foothold {
  constructor() { this.up = new THREE.Vector3(); this.reset(); }
  reset() { this.up.set(0, 0, 0); this.steep = 0; this.slips = false; this.top = NaN; }

  /** The ground about `at` (planet-local), a stride across, along two level axes; near: whether the feet are at it. */
  read(dt, at, ahead, aside, height, near) {
    if (!near) { this.steep = 0; this.slips = false; return; }
    const high = (axis, by) => height(_at.copy(at).addScaledVector(axis, by).normalize()), wide = 2 * HOLD.span;
    const a = (high(ahead, HOLD.span) - high(ahead, -HOLD.span)) / wide, b = (high(aside, HOLD.span) - high(aside, -HOLD.span)) / wide, steep = hypot(a, b);
    // (a wall is felt at once; that it ends, a moment later)
    this.steep = steep > this.steep ? steep : this.steep + (steep - this.steep) * (1 - Math.exp(-dt * 14));
    if (steep > 1e-4) this.up.set(0, 0, 0).addScaledVector(ahead, a / steep).addScaledVector(aside, b / steep);
    this.slips = this.steep > (this.slips ? .9 : 1) * HOLD.ends;
  }

  /** What of a pace over the ground the slope allows, and where it takes them; pull: gravity. */
  bend(pace, pull) {
    const { steep, up } = this; if (steep < .05) return pace;
    const fast = pace.length(), climb = pace.dot(up);
    if (climb > 0) {
      pace.multiplyScalar(1 / hypot(1, steep * climb / fast));
      pace.addScaledVector(up, -pace.dot(up) * smoothstep(steep, HOLD.eases, HOLD.ends));
    }
    if (!this.slips) return pace;
    const gone = smoothstep(steep, HOLD.ends * .9, HOLD.bare), down = (2.4 + 6 * gone) * clamp(Math.sqrt(pull / 9.8), .45, 1.3) / hypot(1, steep);
    return pace.multiplyScalar(1 - .7 * gone).addScaledVector(up, -down);
  }

  /** A face higher than the knee is not walked into, nor flown into: `to` is left at the foot of it, `speed` along it. True if so. */
  stops(from, to, speed, dt, feet, ahead, aside, height) {
    const over = (p) => height(_way.copy(p).normalize()) - max(feet, Number.isFinite(this.top) ? this.top : -Infinity), most = () => HOLD.knee + HOLD.ends * speed.length() * dt;
    if (over(to) <= most()) return false;
    this.read(dt, from, ahead, aside, height, true); const into = speed.dot(this.up);
    if (into > 0) speed.addScaledVector(this.up, -into);
    to.copy(from).addScaledVector(speed, dt);
    if (over(to) > most()) { speed.set(0, 0, 0); to.copy(from); }
    return true;
  }

  /** How far down the ground may fall away in a step and still be underfoot. */
  reach(speed, dt) { return this.slips ? max(.24, 1.4 * min(this.steep, 6) * speed * dt + .08) : .24; }
}
