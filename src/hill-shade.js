// Whether the sun gets to a place, or a hill stands before it: for what is lit without the shadows
// the ground is drawn with, such as dust and snow in the air.
import * as THREE from 'three';
const _at = new THREE.Vector3(), _dir = new THREE.Vector3();

/** 0 in the shade of a hill, 1 in the sun. local: planet-local, metres; sun: planet-local, toward it; over: metres above that place. */
export function sunOver(planet, local, sun, over = 4) {
  if (!planet?.surfaceRadius || planet.isGasGiant) return 1;
  const r0 = local.length(), high = sun.dot(local) / r0; if (high < -.02) return 0; if (high > .9) return 1;
  const from = 1 + over / r0; let least = Infinity;
  // (as far as anything on it can stand in the way, in coarser and coarser steps, and no finer than they are)
  for (let s = 14; s < 60000; s *= 1.32) {
    _at.copy(local).multiplyScalar(from).addScaledVector(sun, s); const r = _at.length(); if (r - r0 > 14000) break;
    const fine = Math.min(planet.fullMaxFreq, planet.R / (s * .12)); least = Math.min(least, (r - planet.surfaceRadius(_dir.copy(_at).multiplyScalar(1 / r), fine)) / s);
    if (least < -.012) return 0;
  }
  return THREE.MathUtils.smoothstep(least, -.012, .012);
}
