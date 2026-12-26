import * as THREE from 'three';
import { buildHand } from '../../weapons/viewmodel-kit.js';
import { KIND } from './suit-finish.js';

// The gloves are the ones the first-person tools are held in, so a hand looks
// the same from inside the helmet and from across the clearing.
export function glove(side, closed) {
  return buildHand({
    mirror: side < 0, gloveOnly: true, forearm: [0, 0, 1],
    fingers: closed
      ? [[.66, 1.36, .76, .03], [.82, 1.51, .88, 0], [.89, 1.49, .9, -.03], [.95, 1.42, .94, -.05]]
      : [[.08, .14, .08, .06], [.12, .17, .11, 0], [.15, .22, .15, -.04], [.2, .26, .17, -.11]],
    thumb: closed
      ? [[-.54, -.42, -.74], [.25, -.53, -.85], [.83, -.23, -.46]]
      : [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]],
  }).fabric;
}

/** The open glove with the closed one as its morph, dressed for the suit's material. */
export function gloveGeometry(side) {
  const open = glove(side, false), closed = glove(side, true);
  const { position, normal, color } = open.attributes, n = position.count;
  const g = new THREE.BufferGeometry();
  g.setIndex(open.index);
  g.setAttribute('position', position);
  g.setAttribute('normal', normal);
  g.morphAttributes.position = [closed.attributes.position];
  g.morphAttributes.normal = [closed.attributes.normal];
  const kind = new Uint8Array(n * 4), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const tone = color.getX(i), leather = position.getZ(i) < .008;
    kind[i * 4] = tone >= 17 ? KIND.petrol : leather ? KIND.leather : KIND.weave;
    // the builder's shades are its seams, creases and pads
    kind[i * 4 + 1] = Math.min(255, Math.max(0, (tone - 5.6) * 62));
    kind[i * 4 + 2] = Math.min(255, Math.max(0, (4.2 - tone) * 52));
    kind[i * 4 + 3] = Math.min(255, 120 + tone * 26);
    uv[i * 2] = 1; uv[i * 2 + 1] = 300;       // no sewn line, and never on the ground
  }
  g.setAttribute('kind', new THREE.BufferAttribute(kind, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
