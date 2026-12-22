// WebGPU port of src/atmosphere-multiple-scattering.js: Hillaire's isotropic
// closure for light scattered more than once, over sun height and altitude.
import * as THREE from 'three';
import { atmosphereUniforms } from '../../../atmosphere-uniforms.js';
import { WgslPass } from '../wgsl-pass.js';
import { wgslStructFromLayout, fullscreenVsWGSL } from '../common/depth-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from './atmosphere-transport-wgsl.js';

const FIXED_BAKE_UNIFORMS = new Set([
  'uEnabled', 'uMultipleEnabled', 'uMultipleDirections', 'uMultipleSteps',
  'uLocalOccluderCount', 'uEclipseEnabled', 'uRadianceScale',
  'uSunDirection0', 'uSunEnergy0', 'uSunColor0', 'uSunEnergy1',
  'uMoonEnergy', 'uNightSkyEnergy', 'uSunShadowPreTransmitted',
]);

export const multipleScatteringUniformLayout = [
  ...atmosphereTransportUniformLayout,
  ['uMultipleDirections', 'i32'],
  ['uMultipleSteps', 'i32'],
  ['uGrid', 'vec3f'], // width, height, 1 where the sun axis is a signed square root
];

export const multipleScatteringTextures = {
  1: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  3: { uniform: 'tSkyLight', kind: '2d', sampler: true },
};

export function makeMultipleScatteringWGSL({ directions = 128, steps = 48 } = {}) {
  return /* wgsl */`
${wgslStructFromLayout('MultipleScatteringUniforms', multipleScatteringUniformLayout)}

@group(0) @binding(0) var<uniform> U: MultipleScatteringUniforms;
@group(0) @binding(1) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(2) var sOpticalDepth: sampler;
@group(0) @binding(3) var tSkyLight: texture_2d<f32>;
@group(0) @binding(4) var sSkyLight: sampler;

${fullscreenVsWGSL}
${makeAtmosphereTransportWGSL({ viewSteps: steps })}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  // Row 0 is the ground and the last row the top, as multipleRadiance() reads it.
  let cell = (in.pos.xy - 0.5) / (U.uGrid.xy - 1.0);
  let altitude = cell.y * cell.y * U.uTopAltitude;
  let origin = vec3f(0.0, U.uGroundR + max(altitude, 1.0), 0.0);
  let turn = cell.x * 2.0 - 1.0;
  let sunMu = select(turn, turn * abs(turn), U.uGrid.z > 0.5);
  let sun = vec3f(sqrt(max(0.0, 1.0 - sunMu * sunMu)), sunMu, 0.0);
  var meanL = vec3f(0.0);
  var meanReturn = vec3f(0.0);
  let invSteps = 1.0 / f32(U.uMultipleSteps);
  for (var j: i32 = 0; j < U.uMultipleDirections; j++) {
    let y = 1.0 - 2.0 * (f32(j) + 0.5) / f32(${directions});
    let phi = f32(j) * 2.399963229728653;
    let dir = vec3f(sqrt(1.0 - y * y) * cos(phi), y, sqrt(1.0 - y * y) * sin(phi));
    let outer = sphereHits(origin, U.uTopR, dir);
    let ground = sphereHits(origin, U.uGroundR, dir);
    var end = outer.y;
    let groundHit = ground.x > 0.0;
    if (groundHit) { end = min(end, ground.x); }
    var L = vec3f(0.0);
    var T = vec3f(1.0);
    var returned = vec3f(0.0);
    var previous: f32 = 0.0;
    for (var i: i32 = 0; i < U.uMultipleSteps; i++) {
      let next = atmosphereSampleBoundary(0.0, end, -dot(origin, dir), f32(i + 1) * invSteps);
      let ds = next - previous;
      let pos = origin + dir * (previous + next) * 0.5;
      let h = max(0.0, length(pos) - U.uGroundR);
      let density = U.uDensityScale * levelAir(dot(pos, dir) / length(pos));
      let r = exp(-h / U.uRayleighScaleHeight) * density;
      let m = exp(-h / U.uMieScaleHeight) * density;
      let scatter = U.uBetaRayleigh * r + U.uBetaMieScatter * m;
      let ext = U.uBetaRayleigh * r + U.uBetaMieExtinction * m + U.uBetaOzone * ozoneDensity(h) * density;
      let source = starScatter(pos, dir, ds, r, m, sun, vec3f(1.0), 1.0);
      returned += T * scatter * mediumIntegral(ext, ds);
      mediumStep(&L, &T, ext, source, ds);
      previous = next;
    }
    if (groundHit) {
      let pos = origin + dir * end;
      let radial = normalize(pos);
      let mu = dot(radial, sun);
      let depth = sunlightOpticalDepth(0.0, mu).rgb
        * vec3f(U.uRayleighScaleHeight, U.uMieScaleHeight, U.uOzoneHalfWidth) * U.uDensityScale;
      let sunT = exp(-(U.uBetaRayleigh * depth.r + U.uBetaMieExtinction * depth.g + U.uBetaOzone * depth.b));
      L += T * U.uGroundAlbedo * sunT * max(mu, 0.0) / PI;
      returned += T * U.uGroundAlbedo;
    }
    meanL += L / f32(${directions});
    meanReturn += returned / f32(${directions});
  }
  // Cap geometric multiple-return closure below 0.70 so high-albedo snow/ice
  // planets do not diverge into whiteout fog through isotropic bounce feedback.
  let clampedReturn = min(meanReturn, vec3f(0.68));
  return vec4f(meanL / max(vec3f(0.32), vec3f(1.0) - clampedReturn), 1.0);
}
`;
}

const rendererBakeCache = new WeakMap();

function getBakeEntry(renderer, directions, steps) {
  let cache = rendererBakeCache.get(renderer);
  if (!cache) {
    cache = new Map();
    rendererBakeCache.set(renderer, cache);
  }
  const key = `${directions}:${steps}`;
  let entry = cache.get(key);
  if (entry) return entry;

  const baseUniforms = atmosphereUniforms();
  const uniforms = {
    ...baseUniforms,
    uEnabled: { value: 1 },
    uMultipleEnabled: { value: 0 },
    uMultipleDirections: { value: directions },
    uMultipleSteps: { value: steps },
    uGrid: { value: new THREE.Vector3() },
    uLocalOccluderCount: { value: 0 },
    uEclipseEnabled: { value: 0 },
    uRadianceScale: { value: 1 },
    uSunDirection0: { value: new THREE.Vector3() },
    uSunEnergy0: { value: 1 },
    uSunColor0: { value: new THREE.Color(1, 1, 1) },
    uSunEnergy1: { value: 0 },
  };
  const pass = new WgslPass(renderer, {
    label: `AtmosphereMultipleScatteringLUT(${directions}x${steps})`,
    code: makeMultipleScatteringWGSL({ directions, steps }),
    uniforms,
    layout: multipleScatteringUniformLayout,
    textures: multipleScatteringTextures,
    constants: { STELLAR_UNION_OCCLUSION: 0 },
  });
  entry = { uniforms, pass };
  cache.set(key, entry);
  return entry;
}

// Without a grid: the 32 by 32 table over a linear sun height that the
// materials of ground and sea read.
export function createMultipleScatteringLutWebGPU(
  renderer,
  uniforms,
  { directions = 128, steps = 48, type = THREE.HalfFloatType, grid = null } = {},
) {
  const { width, height } = grid || { width: 32, height: 32 };
  const target = new THREE.RenderTarget(width, height, {
    type,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = 'atmosphere.multiple-scattering';
  const { uniforms: dst, pass } = getBakeEntry(renderer, directions, steps);
  for (const [name, src] of Object.entries(uniforms || {})) {
    if (FIXED_BAKE_UNIFORMS.has(name) || !(name in dst)) continue;
    const cur = dst[name].value;
    const val = src?.value;
    if (cur?.copy && val && typeof cur.copy === 'function' && cur.constructor === val.constructor) {
      cur.copy(val);
    } else {
      dst[name].value = val;
    }
  }
  dst.uMultipleDirections.value = directions;
  dst.uMultipleSteps.value = steps;
  dst.uGrid.value.set(width, height, grid ? 1 : 0);
  try {
    pass.render(target);
  } catch (error) {
    target.dispose();
    throw error;
  } finally {
    dst.tOpticalDepth.value = null;
  }
  return target;
}

export function disposeMultipleScatteringBakeCache(renderer) {
  const cache = rendererBakeCache.get(renderer);
  if (!cache) return;
  for (const entry of cache.values()) entry.pass.dispose();
  cache.clear();
  rendererBakeCache.delete(renderer);
}
