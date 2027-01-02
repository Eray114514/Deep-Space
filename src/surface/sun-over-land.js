// Whether the sun gets to somebody over the land. What flies up behind them is no part of any
// shadow map: in the shade of a mountain it would shine as if it had a sun to itself.
import * as THREE from 'three';

const RAYS = 15, _way = new THREE.Vector3(), _at = new THREE.Vector3(), _q = new THREE.Quaternion();
const { clamp, smoothstep, damp } = THREE.MathUtils;

export class SunOverLand {
  constructor() { this.forget(); }
  forget() { this.ray = -1; this.least = 9; this.clear = 1; this.share = undefined; }

  /** One place on its way there a frame, all of them where nobody has looked yet. at: planet-local; sun: the way to it in the world. Returns 0..1. */
  update(dt, planet, at, sun, afresh = false) {
    const all = afresh || this.share === undefined; _way.copy(sun).applyQuaternion(_q.copy(planet.frameOrientation).invert());
    for (let k = all ? RAYS : 1; k > 0; k--) {
      const step = this.ray = (this.ray + 1) % RAYS, far = 2.5 * 1.6 ** step, r = _at.copy(at).addScaledVector(_way, far).length();
      this.least = Math.min(step ? this.least : 9, (r + .7 - planet.R - planet.height(_at.divideScalar(r), planet.fullMaxFreq)) / far);
      if (step === RAYS - 1) this.clear = smoothstep(this.least, -.02, .03);
    }
    return this.share = clamp(all ? this.clear : damp(this.share, this.clear, 4, dt), 0, 1);
  }
}
