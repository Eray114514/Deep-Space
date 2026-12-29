// Full-resolution aerial perspective and sky.
import { gtaoApplyWGSL } from '../gtao/gtao-wgsl.js';
import { HAZE_WGSL } from '../common/haze-in-air.js';
import { SKY_SHARE_WGSL } from '../common/sky-share.js';
import { LAND_SKY_WGSL, landSkyLayout } from '../../world/land-sky.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from './atmosphere-transport-wgsl.js';
import { airLutUniformLayout, atmosphereLutLookupWGSL } from './atmosphere-lut.js';
import { chartedLightingLayout, cloudLiftWGSL, surfaceShadow, weatherAtlasWGSL } from '../cloud/cloud-field-wgsl.js';

export const atmospherePassUniformLayout = [...atmosphereTransportUniformLayout, ...chartedLightingLayout,
  ['uShadowTint', 'vec3f'], ['uAoStrength', 'f32'], ['uWhiten', 'f32'],
  ['uLandMatrix', 'mat4x4f'], ['uLandLayer', 'i32'], ['uLandBias', 'f32'], ['uLandShade', 'f32'], ['uLandPhase', 'f32'],
  ...landSkyLayout, ['uPlume', 'f32'], ...airLutUniformLayout];

export const atmospherePassTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  6: { uniform: 'tSkyLight', kind: '2d', sampler: true },
  8: { uniform: 'tShade', kind: '2d', sampler: true, viewDescriptor: { dimension: '2d-array' } },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
  11: { uniform: 'tAo', kind: '2d', sampler: true },
  13: { uniform: 'tLand', kind: 'depth', viewDescriptor: { dimension: '2d-array' } },
  14: { kind: 'sampler', sampler: { compare: 'less-equal' } },
  15: { uniform: 'tSurface', kind: '2d' },
  16: { uniform: 'tSurfaceDepth', kind: '2d' },
  17: { uniform: 'lights', kind: 'buffer' },
  18: { uniform: 'tLandSky', kind: '2d', viewDescriptor: { dimension: '2d-array' } },
  19: { kind: 'sampler', sampler: {} },
  20: { uniform: 'tPlume', kind: '2d' },
  21: { kind: 'sampler', sampler: {} },
  22: { uniform: 'tPlumeDepth', kind: '2d' },
  23: { uniform: 'tAirSky', kind: '2d', viewDescriptor: { dimension: '2d-array' },
    sampler: { addressModeU: 'repeat', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' } },
  25: { uniform: 'tAirFrustum', kind: '3d',
    sampler: { addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' } },
  27: { uniform: 'tHillAir', kind: '2d', viewDescriptor: { dimension: '2d-array' } },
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
@group(0) @binding(8) var tShade: texture_2d_array<f32>;
@group(0) @binding(9) var sShade: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(11) var tAo: texture_2d<f32>;
@group(0) @binding(12) var sAo: sampler;
@group(0) @binding(13) var tLand: texture_depth_2d_array;
@group(0) @binding(14) var sLand: sampler_comparison;
@group(0) @binding(15) var tSurface: texture_2d<u32>;
@group(0) @binding(16) var tSurfaceDepth: texture_2d<f32>;
@group(0) @binding(17) var<uniform> lights: Lights;
@group(0) @binding(18) var tLandSky: texture_2d_array<f32>;
@group(0) @binding(19) var sLandSky: sampler;
@group(0) @binding(20) var tPlume: texture_2d<f32>;
@group(0) @binding(21) var sPlume: sampler;
@group(0) @binding(22) var tPlumeDepth: texture_2d<f32>;
@group(0) @binding(23) var tAirSky: texture_2d_array<f32>;
@group(0) @binding(24) var sAirSky: sampler;
@group(0) @binding(25) var tAirFrustum: texture_3d<f32>;
@group(0) @binding(26) var sAirFrustum: sampler;
@group(0) @binding(27) var tHillAir: texture_2d_array<f32>;

${weatherAtlasWGSL}
${cloudLiftWGSL}
${surfaceShadow(true)}

${fullscreenVsWGSL}
${depthHelpersWGSL}
override AIR_SAMPLE_SHARE: f32 = 1.0;
${makeAtmosphereTransportWGSL({ airLit: 'airPastHills', sampleShare: 'AIR_SAMPLE_SHARE' })}
${atmosphereLutLookupWGSL}

// Hills keep the sun from the air behind them as from the ground there. Without
// that a sun that has gone behind a ridge goes on glowing in front of it. The ray
// is followed through the outermost shadow map, which holds the lie of the land alone.
var<private> gLandEye: vec3f = vec3f(0.0);
var<private> gLandRay: vec3f = vec3f(0.0);
var<private> gLandDither: f32 = 0.5;
var<private> gLandLit: vec2f = vec2f(0.0);   // metres of the air ahead: in the sun, in all
fn airPastHills(t0: f32, t1: f32) -> f32 {
  if (U.uLandShade <= 0.0 || t0 > 34000.0) { return 1.0; }
  let taps = clamp(ceil((t1 - t0) / 600.0), 1.0, ceil(6.0 * AIR_SAMPLE_SHARE));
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

${SKY_SHARE_WGSL}
${gtaoApplyWGSL}
${LAND_SKY_WGSL}

// The clouds' share is of all the light on open ground (cloudSurfaceLight), where
// the sky goes on shining. This is what it leaves of the sun alone, so that the
// shade of a tree is no darker for a cloud that passes over it.
fn sunThroughClouds(p: vec3f, share: f32) -> f32 {
  let up = normalize(p);
  let high = max(vec2f(dot(up, normalize(U.uSunDirection0)), dot(up, normalize(U.uSunDirection1))), vec2f(0.0));
  let energy = vec2f(U.uSunEnergy0, U.uSunEnergy1);
  let beam = energy * high * exp(-0.1 / (high + 0.06));
  let sky = (energy.x + energy.y) * (0.08 + 0.12 * max(high.x, high.y));
  return saturate(1.0 - (1.0 - share) * (1.0 + sky / max(beam.x + beam.y, 1e-4)));
}

// A cloud gives a part of the light that it takes from a place back to it, from all of
// its base: on level ground about this share of the sun. lights.deckLight holds what the
// clouds of the whole region add; right under one there is more than that.
const CLOUD_GLOW: f32 = 0.27;
fn glowUnderCloud(taken: f32, n: vec3f) -> vec3f {
  let up = lights.hemisphereLights[0].direction;
  var level = vec3f(0.0);
  for (var i = 0u; i < min(lights.numDirectionalLights, 2u); i++) {
    level += lights.directionalLights[i].color * max(0.0, dot(up, lights.directionalLights[i].direction));
  }
  return taken * max(vec3f(0.0), CLOUD_GLOW * level - lights.deckLight.rgb) * (0.6 + 0.4 * dot(n, up));
}

// Over land hang grains of every size, more than the profile of the air tells of,
// and take the deepest blue out of a far ridge. The air behind which nothing
// shows any more is left alone: there the land ends in the sky.
fn whitened(air: vec3f, through: vec3f) -> vec3f {
  let blue = smoothstep(1.2, 2.6, air.b / max(air.r, 1e-9));
  let grey = dot(air, vec3f(0.2126, 0.7152, 0.0722)) * vec3f(0.96, 1.0, 1.1);
  return mix(air, grey, U.uWhiten * blue * smoothstep(0.0, 0.5, through.b));
}

${HAZE_WGSL}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  var base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  if (isNonFinite3(base.rgb)) { base = vec4f(0.0, 0.0, 0.0, base.a); }
  base = vec4f(max(base.rgb, vec3f(0.0)), base.a);
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv);
  // (smoke and steam are taken out, and laid over what is behind them again once there is air before both)
  var haze = Haze(vec4f(0.0), 0.0); if (U.uEnabled >= 0.5) { haze = hazeAt(in.pos.xy, sceneDepth); }
  base = vec4f(max(base.rgb - haze.light.rgb, vec3f(0.0)), base.a);
  // Of the sky and of the sun, what is left by all that stands near.
  var open = vec2f(1.0);
  let part = skyPart(base.rgb, vec2i(in.pos.xy), sceneDepth);
  if (!isSkyDepth(sceneDepth)) { open = gtaoAt(vUv, decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar)); }
  let unknown = dimmed(base.rgb, open);
  let clip = vec4f(uvToNdc(vUv), 1.0, 1.0);
  let view = U.uInvProjection * clip;
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  if (U.uEnabled < 0.5) {
    return vec4f(mix(unknown, relight(base.rgb, part, open, -directionView), part.known), base.a);
  }
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let direction = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let outer = sphereHits(U.uCameraLocal, U.uTopR, direction);
  if (outer.y <= 0.0) {
    return vec4f(mix(unknown, relight(base.rgb, part, open, -directionView), part.known) + haze.light.rgb, base.a);
  }
  let t0 = max(outer.x, 0.0);
  var t1 = outer.y;
  // (a station or a moon beyond the air is seen through all of it, as the sky is)
  var hasSurface = false;
  var surfaceForwardDepth = -1.0;
  if (!isSkyDepth(sceneDepth)) {
    let forwardDistance = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar);
    surfaceForwardDepth = forwardDistance;
    let forwardCosine = max(-directionView.z, 0.0005);
    let distance = unliftedDistance(U.uCameraLocal, direction, forwardDistance / forwardCosine, U.uGroundR);
    hasSurface = distance < outer.y; t1 = min(t1, distance);
    // Shadow the surface before air transport. Projecting the shadow
    // onto the final colour would also darken all the sky light between
    // the camera and a distant ocean, revealing the edge of the atlas.
    var shade = 1.0;
    var taken = 0.0;
    if (hasSurface && U.uShadowOn > 0.5) {
      let at = U.uCameraLocal + direction * distance;
      shade = cloudSurfaceLight(at, direction, distance, 0.20);
      let through = sunThroughClouds(at, shade);
      taken = 1.0 - through;
      open.y *= through;
    }
    var lit = relight(base.rgb, part, open, -directionView);
    if (taken > 0.0 && part.known > 0.0) {
      lit += gtaoMultiBounce(open.x, part.albedo) * part.albedo * (0.3183098862 * glowUnderCloud(taken, part.normal));
    }
    if (U.uLandSky > 0.0 && part.known > 0.0) {
      let sun = (transpose(U.uCameraWorld) * (transpose(U.uWorldToLocal) * vec4f(normalize(U.uSunDirection0), 0.0))).xyz;
      let land = mix(vec2f(1.0, 0.0), landSky(directionView * (forwardDistance / forwardCosine), part.normal, sun), U.uLandSky);
      lit += gtaoMultiBounce(open.x, part.albedo) * (part.light * (land.x - 1.0)
        + lights.hemisphereLights[0].groundColor * part.albedo * (0.3183098862 * land.y));
    }
    base = vec4f(mix(unknown * shade, lit, part.known), base.a);
  }
  if (t1 <= t0) {
    return base + vec4f(haze.light.rgb, 0.0);
  }

  var radiance: vec3f;
  var transmittance: vec3f;
  var sunny = 1.0;
  gAirOpen = select(1.0, 0.0, hasSurface);
  if (U.uAirLutOn > 0.5) {
    if (hasSurface) {
      sampleAirFrustumLut(vUv, t1, direction, in.pos.xy, &radiance, &transmittance);
    } else {
      sampleAirSkyLut(direction, in.pos.xy, &radiance, &transmittance);
    }
    if (U.uAirHillOn > 0.5) {
      let hillLoss = sampleHillAirBilateral(in.pos.xy, !hasSurface, surfaceForwardDepth, direction, &sunny);
      radiance = max(radiance - hillLoss, vec3f(0.0));
    }
  } else {
    gLandEye = (U.uLandMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
    gLandRay = (U.uLandMatrix * vec4f(directionView, 0.0)).xyz;
    gLandDither = fract(52.9829189 * fract(dot(floor(in.pos.xy), vec2f(0.06711056, 0.00583715))) + U.uLandPhase);
    airIntegrateSteps(U.uCameraLocal, direction, t0, t1, airPathCells(direction, t0, t1, !hasSurface, U.uAirClearTo), &radiance, &transmittance);
    sunny = select(1.0, gLandLit.x / gLandLit.y, gLandLit.y > 0.0);
  }
  var behind = base.rgb * transmittance;
  if (hasSurface) {
    radiance = whitened(radiance * veilSeen(U.uCameraLocal, transmittance), transmittance);
  } else {
    // In the glare around a star the eye loses all that is fainter than the sky
    // in front of it, such as the backlit air of a moon that passes by.
    let luma = vec3f(0.2126, 0.7152, 0.0722);
    let near = max(dot(direction, normalize(U.uSunDirection0)),
      select(-1.0, dot(direction, normalize(U.uSunDirection1)), U.uSunEnergy1 > 0.0));
    let faint = 1.0 - smoothstep(1.0, 5.0, dot(behind, luma) / max(dot(radiance, luma), 1e-6));
    behind *= 1.0 - smoothstep(0.90, 0.985, near) * faint;
  }
  if (haze.light.a > 0.0) {
    let ahead = clamp(unliftedDistance(U.uCameraLocal, direction, haze.ahead / max(-directionView.z, 0.0005), U.uGroundR), t0, t1);
    var before: vec3f; var clear: vec3f; gAirOpen = 0.0;
    if (U.uAirLutOn > 0.5) {
      sampleAirFrustumLut(vUv, ahead, direction, in.pos.xy, &before, &clear);
    } else {
      airIntegrateSteps(U.uCameraLocal, direction, t0, ahead, airPathCells(direction, t0, ahead, false, U.uAirClearTo), &before, &clear);
    }
    before = whitened(before * veilSeen(U.uCameraLocal, clear), clear);
    radiance = mix(radiance, before, haze.light.a) + haze.light.rgb * clear;
  }
  return vec4f(radiance + behind, sunny);
}
`;
