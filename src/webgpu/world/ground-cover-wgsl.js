import { COVER_WAVES } from '../../terrain-detail-frame.js';

// The same low-frequency pattern at the soil sample and at each nearby
// patch root. Small values favour runners, large ones expose roots and straw.
export const GROUND_COVER_WGSL = /* wgsl */`
fn groundWear(p: vec3f, phase: vec4f) -> f32 {
  let a = phase + vec4f(${COVER_WAVES.map(v => 'dot(p, vec3f(' + v.join(', ') + '))').join(',\n    ')});
  let wave = sin(a);
  return 0.5 + dot(wave, vec4f(0.19, 0.135, 0.105, 0.07)) + 0.08 * wave.x * wave.w;
}`;
