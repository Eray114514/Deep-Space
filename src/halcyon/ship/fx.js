// Ship effects that are shader, not geometry: the cargo-ramp containment field.
// The drive exhaust lives in exhaust.js.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';

/* ------------------------------------------------------------------ *
 *  CONTAINMENT FIELD
 *
 *  The previous version was a faint hex grid plus a scan line at alpha
 *  0.28, and it read as a sheet of graph paper taped over the doorway.
 *  Four things are wrong with that and all four are fixed here:
 *
 *  1  NO VIEW DEPENDENCE.  A real field is a volume you look THROUGH, so it
 *     brightens at grazing incidence — the same reason a soap film shows its
 *     colours at the edges.  Without it the field looks equally thin from
 *     every angle, which is what makes it read as a decal.  vN/vV give a
 *     Fresnel-ish term here.
 *  2  ONE FREQUENCY.  A single hex lattice at one scale is a texture.  Two
 *     lattices at 3.2x with the fine one modulated by the coarse one reads
 *     as structure inside a volume.
 *  3  NO EVENT.  A static pattern is dead.  There is a travelling pulse up
 *     the rake, a slow lattice drift, and a per-cell flicker, so the field
 *     is never twice the same.
 *  4  NO BOUNDARY.  It bled to nothing at the frame.  A real field is
 *     BRIGHTEST where it meets its emitters, so the rim is a hard bright
 *     band that ties it to the rail geometry around the aperture.
 *
 *  Everything stays additive and clamped: an unbounded additive surface
 *  that the walk camera can straddle is exactly how the plume blacked out
 *  whole frames, and the clamp on vUv is the same guard for the same reason.
 * ------------------------------------------------------------------ */
export function barrierMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpen: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  webgpuPort('ship-barrier')?.(mat);
  return mat;
}
