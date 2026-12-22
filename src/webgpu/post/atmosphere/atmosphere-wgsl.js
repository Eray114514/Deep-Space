// Full-resolution aerial perspective and sky.
import { gtaoApplyWGSL } from '../gtao/gtao-wgsl.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from './atmosphere-transport-wgsl.js';
import { cloudLiftWGSL, surfaceLightingLayout, surfaceShadowWGSL, weatherAtlasWGSL } from '../cloud/cloud-field-wgsl.js';

export const atmospherePassUniformLayout = [...atmosphereTransportUniformLayout, ...surfaceLightingLayout,
  ['uShadowTint', 'vec3f'], ['uAoStrength', 'f32'],
  ['uLandMatrix', 'mat4x4f'], ['uLandLayer', 'i32'], ['uLandBias', 'f32'], ['uLandShade', 'f32'], ['uLandPhase', 'f32']];

export const atmospherePassTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  6: { uniform: 'tSkyLight', kind: '2d', sampler: true },
  8: { uniform: 'tShadow', kind: '2d', sampler: true },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
  11: { uniform: 'tAo', kind: '2d', sampler: true },
  13: { uniform: 'tLand', kind: 'depth', viewDescriptor: { dimension: '2d-array' } },
  14: { kind: 'sampler', sampler: { compare: 'less-equal' } },
};

export const atmospherePassWGSL = /* wgsl */`
${wgslStructFromLayout('AtmosphereUniforms', atmospherePassUniformLayout)}

@group(0) @binding(0) var<uniform> U: AtmosphereUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(5) var sOpticalDepth: sampler;
@group(0) @binding(6) var tSkyLight: texture_2d<f32>;
@group(0) @binding(7) var sSkyLight: sampler;
@group(0) @binding(8) var tShadow: texture_2d<f32>;
@group(0) @binding(9) var sShadow: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(11) var tAo: texture_2d<f32>;
@group(0) @binding(12) var sAo: sampler;
@group(0) @binding(13) var tLand: texture_depth_2d_array;
@group(0) @binding(14) var sLand: sampler_comparison;

${weatherAtlasWGSL}
${cloudLiftWGSL}
${surfaceShadowWGSL}

${fullscreenVsWGSL}
${depthHelpersWGSL}
${makeAtmosphereTransportWGSL({ airLit: 'airPastHills' })}

// Hills keep the sun from the air behind them as from the ground there. Without
// that a sun that has gone behind a ridge goes on glowing in front of it. The ray
// is followed through the outermost shadow map, which holds the lie of the land alone.
var<private> gLandEye: vec3f = vec3f(0.0);
var<private> gLandRay: vec3f = vec3f(0.0);
var<private> gLandDither: f32 = 0.5;
var<private> gLandLit: vec2f = vec2f(0.0);   // metres of the air ahead: in the sun, in all
fn airPastHills(t0: f32, t1: f32) -> f32 {
  if (U.uLandShade <= 0.0 || t0 > 34000.0) { return 1.0; }
  let taps = clamp(ceil((t1 - t0) / 600.0), 1.0, 6.0);
  let stride = (t1 - t0) / taps;
  var dark = 0.0;
  for (var i = 0.0; i < taps; i += 1.0) {
    let at = gLandEye + gLandRay * (t0 + (i + gLandDither) * stride);
    if (any(at < vec3f(0.0)) || any(at > vec3f(1.0))) { continue; }
    let rim = abs(at.xy * 2.0 - 1.0);
    dark += (1.0 - smoothstep(0.86, 1.0, max(rim.x, rim.y)))
      * (1.0 - textureSampleCompareLevel(tLand, sLand, vec2f(at.x, 1.0 - at.y), U.uLandLayer, at.z - U.uLandBias));
  }
  let lit = 1.0 - U.uLandShade * dark / taps;
  gLandLit += vec2f(lit, 1.0) * max(0.0, min(t1, 24000.0) - t0);
  return lit;
}

fn isNonFinite3(v: vec3f) -> bool {
  let bits = bitcast<vec3u>(v);
  return any((bits & vec3u(0x7f800000u)) == vec3u(0x7f800000u));
}

${gtaoApplyWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  var base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  if (isNonFinite3(base.rgb)) { base = vec4f(0.0, 0.0, 0.0, base.a); }
  base = vec4f(max(base.rgb, vec3f(0.0)), base.a);
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv);
  if (U.uAoStrength > 0.001) { base = applyGtao(base, vUv, sceneDepth); }
  if (U.uEnabled < 0.5) {
    return base;
  }
  let clip = vec4f(uvToNdc(vUv), 1.0, 1.0);
  let view = U.uInvProjection * clip;
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let direction = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let outer = sphereHits(U.uCameraLocal, U.uTopR, direction);
  if (outer.y <= 0.0) {
    return base;
  }
  let t0 = max(outer.x, 0.0);
  var t1 = outer.y;
  // (a station or a moon beyond the air is seen through all of it, as the sky is)
  var hasSurface = false;
  if (!isSkyDepth(sceneDepth)) {
    let forwardDistance = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar);
    let forwardCosine = max(-directionView.z, 0.0005);
    let distance = unliftedDistance(U.uCameraLocal, direction, forwardDistance / forwardCosine, U.uGroundR);
    hasSurface = distance < outer.y; t1 = min(t1, distance);
    // Shadow the surface before air transport. Projecting the shadow
    // onto the final colour would also darken all the sky light between
    // the camera and a distant ocean, revealing the edge of the atlas.
    if (hasSurface && U.uShadowOn > 0.5) {
      let shade = cloudSurfaceLight(U.uCameraLocal + direction * distance, direction, distance, 0.20);
      base = vec4f(base.rgb * shade, base.a);
    }
  }
  if (t1 <= t0) {
    return base;
  }

  var radiance: vec3f;
  var transmittance: vec3f;
  gAirOpen = select(1.0, 0.0, hasSurface);
  gLandEye = (U.uLandMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  gLandRay = (U.uLandMatrix * vec4f(directionView, 0.0)).xyz;
  gLandDither = fract(52.9829189 * fract(dot(floor(in.pos.xy), vec2f(0.06711056, 0.00583715))) + U.uLandPhase);
  airIntegrateSteps(U.uCameraLocal, direction, t0, t1, airCells(t1 - t0, !hasSurface), &radiance, &transmittance);
  var behind = base.rgb * transmittance;
  if (hasSurface) {
    radiance *= veilSeen(U.uCameraLocal, transmittance);
  } else {
    // In the glare around a star the eye loses all that is fainter than the sky
    // in front of it, such as the backlit air of a moon that passes by.
    let luma = vec3f(0.2126, 0.7152, 0.0722);
    let near = max(dot(direction, normalize(U.uSunDirection0)),
      select(-1.0, dot(direction, normalize(U.uSunDirection1)), U.uSunEnergy1 > 0.0));
    let faint = 1.0 - smoothstep(1.0, 5.0, dot(behind, luma) / max(dot(radiance, luma), 1e-6));
    behind *= 1.0 - smoothstep(0.90, 0.985, near) * faint;
  }
  // The clouds come next and take their shadows out of this air. Alpha tells them
  // how much of it had sun to take: none where a hill had already shaded it.
  return vec4f(radiance + behind, select(1.0, gLandLit.x / gLandLit.y, gLandLit.y > 0.0));
}
`;
