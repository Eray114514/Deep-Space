// How stars are rendered on the WebGPU backend.
//
// Default ("light"): the photosphere is a true light source. It emits a large
// radiance relative to the scene, so far away it tone-maps to a near-white
// disc; the halo comes from the glare pass in the post chain (a response to
// that radiance, occluded with it), and the exposure adapts when the star
// fills a large part of the view. Corona and prominences fade in only close.
//
// ?star=legacy keeps the layered look the WebGL reference renders (textured
// disc, painted corona glare and streak, threshold bloom only). The WGSL
// parity tests run against it. WebGL always renders the legacy look.
const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;

export const STAR_LOOK_LEGACY = params?.get('star') === 'legacy';
// The glare pass follows the post toggle (?post=0 also turns it off).
export const STAR_GLARE_ENABLED = !STAR_LOOK_LEGACY && params?.get('post') !== '0';

// Photosphere radiance of a Sun-like star, in scene radiance units (a sunlit
// diffuse surface sits near 0.3-1). Far from the Sun-scale realism (about
// 1e5), but high enough that the whole disc, limb included, tone-maps to
// white at the scene exposure while staying finite in half-float targets.
export const STAR_RADIANCE = 56;

/**
 * Relative surface brightness by effective temperature. Stefan-Boltzmann
 * gives T^4; a cube keeps the ordering (a binary's hotter star reads brighter
 * and casts the bigger glare) without letting an O star or an M dwarf leave
 * the range the exposure model handles.
 */
export function starRadianceScale(temperatureK) {
  const t = Math.max(1000, Number(temperatureK) || 5778) / 5778;
  return Math.min(6, Math.max(0.2, t * t * t));
}
