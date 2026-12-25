// Line-for-line WGSL translation of makeBlackHoleVolumeMaterial in
// src/black-hole-webgl.js. Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/black-hole-volume-257.active.*).
// Reuses blackHoleRelativisticWGSL from src/webgpu/post/black-hole/black-hole-wgsl.js
// (the verbatim WGSL port of BLACK_HOLE_RELATIVISTIC_GLSL).
//
// Translation notes:
// - `pxRad = length(fwidth(rayDir))` is evaluated before the bounding-sphere
//   early return because WGSL requires `fwidth` to be in uniform control flow
//   (`rayDir` is already computed and unchanged across the branch).
// - `CustomBlending` with `blendSrc = OneFactor`, `blendDst = OneMinusSrcAlphaFactor`
//   maps to `premultiplied` (`one`, `one-minus-src-alpha` for both colour and alpha).
import { webglWindowFragmentWGSL } from '../webgl-window-depth.js';
import { blackHoleRelativisticWGSL } from '../../post/black-hole/black-hole-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const VOLUME_LAYOUT = [
  ['uTime', 'f32'],
  ['uRs', 'f32'],
  ['uOuter', 'f32'],
  ['uBoundRadius', 'f32'],
  ['uSpin', 'f32'],
  ['uTempK', 'f32'],
  ['uIntensity', 'f32'],
  ['uCenterWorld', 'vec3f'],
  ['uDiscRight', 'vec3f'],
  ['uDiscNormal', 'vec3f'],
  ['uDiscForward', 'vec3f'],
];

export const blackHoleVolumeWGSL = /* wgsl */`
${struct('BlackHoleVolumeUniforms', VOLUME_LAYOUT)}
@group(2) @binding(0) var<uniform> U: BlackHoleVolumeUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vWorldPos: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let world = object.modelMatrix * vec4f(position, 1.0);
  out.vWorldPos = world.xyz;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}

${blackHoleRelativisticWGSL}

fn fragmentColor(in: VOut) -> vec4f {
  let p0 = frame.cameraPosition - U.uCenterWorld;
  let rayDir = normalize(in.vWorldPos - frame.cameraPosition);
  let pxRad = length(fwidth(rayDir));
  // (nothing averages the frames of the chart, so only as much as hides the steps)
  let jitter = 0.25 + 0.5 * fract(52.9829189 * fract(dot(in.position.xy, vec2f(0.06711056, 0.00583715))));

  let tCa = -dot(p0, rayDir);
  let r0Sq = dot(p0, p0);
  let bSq = max(0.0, r0Sq - tCa * tCa);
  if (bSq >= U.uBoundRadius * U.uBoundRadius) {
    return vec4f(0.0);
  }

  let tr = bhTraceGeodesic(
    p0, rayDir, U.uRs, U.uOuter, U.uSpin, U.uTempK, U.uTime, U.uIntensity,
    U.uDiscRight, U.uDiscNormal, U.uDiscForward, pxRad, jitter
  );

  let bNorm = sqrt(bSq) / U.uBoundRadius;
  let edgeFade = 1.0 - smoothstep(0.84, 1.0, bNorm);
  var alpha = select((1.0 - tr.transmittance) * edgeFade, 1.0, tr.captured);
  // Kept under what the chart blooms at, or the glare fills the shadow.
  let lit = tr.radiance / (1.0 + max(tr.radiance.r, max(tr.radiance.g, tr.radiance.b)) / 1.5);
  let rgb = lit * select(edgeFade, 1.0, tr.captured);

  if (!tr.captured) {
    let shadowGrip = exp(-max(sqrt(bSq) / U.uRs - 2.6, 0.0) * 1.6) * 0.48 * edgeFade;
    alpha = clamp(alpha + shadowGrip * tr.transmittance, 0.0, 1.0);
  }

  return vec4f(rgb, clamp(alpha, 0.0, 1.0));
}
${webglWindowFragmentWGSL()}
`;

/** Black-hole volume sphere: BackSide, premultiplied alpha, depth-tested, no depth write. */
export function portBlackHoleVolume(material) {
  material.userData.wgslWorld = {
    code: blackHoleVolumeWGSL,
    layout: VOLUME_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
  };
}
