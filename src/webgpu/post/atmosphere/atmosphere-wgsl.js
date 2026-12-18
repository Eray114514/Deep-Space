// Full-resolution aerial perspective and sky.
import { gtaoApplyWGSL } from '../gtao/gtao-wgsl.js';
import { ATMOSPHERE_VIEW_STEPS } from '../../../atmosphere-quadrature.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from './atmosphere-transport-wgsl.js';
import { cloudLiftWGSL, surfaceLightingLayout, surfaceShadowWGSL, weatherAtlasWGSL } from '../cloud/cloud-field-wgsl.js';

export const atmospherePassUniformLayout = [...atmosphereTransportUniformLayout, ...surfaceLightingLayout,
  ['uBoundaryLayer', 'f32'], ['uShadowTint', 'vec3f'], ['uAoStrength', 'f32']];

export const atmospherePassTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  6: { uniform: 'tMultipleScattering', kind: '2d', sampler: true },
  8: { uniform: 'tShadow', kind: '2d', sampler: true },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
  11: { uniform: 'tAo', kind: '2d', sampler: true },
};

export const atmospherePassWGSL = /* wgsl */`
${wgslStructFromLayout('AtmosphereUniforms', atmospherePassUniformLayout)}

@group(0) @binding(0) var<uniform> U: AtmosphereUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(5) var sOpticalDepth: sampler;
@group(0) @binding(6) var tMultipleScattering: texture_2d<f32>;
@group(0) @binding(7) var sMultipleScattering: sampler;
@group(0) @binding(8) var tShadow: texture_2d<f32>;
@group(0) @binding(9) var sShadow: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(11) var tAo: texture_2d<f32>;
@group(0) @binding(12) var sAo: sampler;

${weatherAtlasWGSL}
${cloudLiftWGSL}
${surfaceShadowWGSL}

${fullscreenVsWGSL}
${depthHelpersWGSL}
${makeAtmosphereTransportWGSL({ viewSteps: ATMOSPHERE_VIEW_STEPS, boundaryLayer: true })}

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
  let hasSurface = !isSkyDepth(sceneDepth);
  if (hasSurface) {
    let forwardDistance = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar);
    let forwardCosine = max(-directionView.z, 0.0005);
    let distance = forwardDistance / forwardCosine;
    t1 = min(t1, distance);
    // Shadow the surface before air transport. Projecting the shadow
    // onto the final colour would also darken all the sky light between
    // the camera and a distant ocean, revealing the edge of the atlas.
    if (U.uShadowOn > 0.5) {
      let shade = cloudSurfaceLight(U.uCameraLocal + direction * distance, direction, distance, 0.20);
      base = vec4f(base.rgb * shade, base.a);
    }
  }
  if (t1 <= t0) {
    return base;
  }

  let span = t1 - t0;
  var steps: i32 = VIEW_STEPS;
  if (VIEW_STEPS > 8) {
    let needed = select(
      clamp(16.0 + span / 6500.0, 16.0, f32(VIEW_STEPS)),
      clamp(4.0 + sqrt(span) * 0.11, 4.0, f32(VIEW_STEPS)),
      hasSurface
    );
    steps = min(VIEW_STEPS, i32(needed + 0.5));
  }
  // Homogeneous short segments have an analytic Beer integral. Bound the
  // relative density change to 1% and keep the original quadrature around
  // sunset, in eclipses, and for secondary lights and long rays.
  let shortSpan = min(20.0, 0.01 * min(U.uMieScaleHeight, U.uRayleighScaleHeight));
  if (hasSurface && span < 16000.0 && t0 == 0.0 && U.uEclipseEnabled < 0.5
      && U.uLocalOccluderCount == 0 && U.uSunEnergy1 <= 0.00001
      && dot(U.uCameraLocal, U.uSunDirection0) > 0.12 * length(U.uCameraLocal) + span) {
    // For a grazing view the optical path can be long even when the
    // density barely changes. Bound the total vertical excursion with
    // radial velocity and curvature, keeping the full limb integration.
    let vertical = span * (abs(dot(normalize(U.uCameraLocal),direction)) + span/(2.0*U.uGroundR));
    let scale = min(U.uMieScaleHeight,U.uRayleighScaleHeight);
    let slices = 3.0 + 2.8*vertical/scale + span/4800.0;
    steps = select(min(steps,i32(ceil(slices))),1,span <= shortSpan);
  }
  var radiance: vec3f;
  var transmittance: vec3f;
  airIntegrateSteps(U.uCameraLocal, direction, t0, t1, steps, &radiance, &transmittance);
  return vec4f(radiance + base.rgb * transmittance, base.a);
}
`;
