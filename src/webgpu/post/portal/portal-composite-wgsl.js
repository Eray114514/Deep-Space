// Line-for-line WGSL translation of src/portal/portal-composite-pass.js.
// Preserves all function names, constants, evaluation order, and comments.
//
// Coordinate note:
// - `uCenterUv` keeps WebGL bottom-left UV convention (`_center.y * 0.5 + 0.5`)
//   to stay compatible with PortalCompositePass CPU code; WGSL converts
//   `centerUv = vec2f(U.uCenterUv.x, 1.0 - U.uCenterUv.y)` into WebGPU top-left UV.
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';

export const portalCompositeUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uHarmK', 'vec4f'],
  ['uHarmA', 'vec4f'],
  ['uHarmP', 'vec4f'],
  ['uHarmS', 'vec4f'],
  ['uCenter', 'vec3f'],
  ['uPortalReady', 'f32'],
  ['uRight', 'vec3f'],
  ['uEyeAcross', 'f32'],
  ['uUp', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uNormal', 'vec3f'],
  ['uAspect', 'f32'],
  ['uRimColor', 'vec3f'],
  ['uTime', 'f32'],
  ['uFarLight', 'vec3f'],
  ['uLiving', 'f32'],
  ['uHalf', 'vec2f'],
  ['uOpen', 'vec2f'],
  ['uCenterUv', 'vec2f'],
  ['uShape', 'f32'],
  ['uRadius', 'f32'],
  ['uScreenRadius', 'f32'],
  ['uRimWidth', 'f32'],
  ['uRimIntensity', 'f32'],
  ['uLensing', 'f32'],
  ['uLensWidth', 'f32'],
  ['uTension', 'f32'],
  ['uFlash', 'f32'],
  ['uCleft', 'f32'],
];

export const portalCompositeTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tPortal', kind: '2d', sampler: true },
};

export const portalCompositeWGSL = /* wgsl */`
${wgslStructFromLayout('PortalCompositeUniforms', portalCompositeUniformLayout)}

@group(0) @binding(0) var<uniform> U: PortalCompositeUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tPortal: texture_2d<f32>;
@group(0) @binding(5) var sPortal: sampler;

${fullscreenVsWGSL}
${depthHelpersWGSL}

fn contour(a: f32) -> f32 {
  let phase = U.uHarmK * a + U.uHarmP + U.uHarmS * U.uTime * U.uLiving;
  let diagonal = abs(sin(2.0 * a));
  return 1.0 + dot(U.uHarmA, sin(phase)) - U.uTension * 0.20 * diagonal
    - U.uCleft * 0.25 * pow(diagonal, 1.35);
}

fn sampleBase(uv: vec2f) -> vec3f {
  return textureSampleLevel(tBase, sBase, clamp(uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

fn sampleFar(uv: vec2f) -> vec3f {
  return textureSampleLevel(tPortal, sPortal, clamp(uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

// ---- wormhole mouth --------------------------------------------------
fn sphereMouth(vUv: vec2f, centerUv: vec2f, base: vec4f, depth: f32, dirView: vec3f, dir: vec3f, origin: vec3f, sceneDist: f32) -> vec4f {
  let R = U.uRadius * U.uOpen.y;
  let oc = origin - U.uCenter;
  let b = dot(oc, dir);
  let c = dot(oc, oc) - R * R;
  let disc = b * b - c;
  let tHit = select(-1.0, -b - sqrt(disc), disc > 0.0);
  let centerDist = length(oc);
  let occluded = sceneDist < centerDist - R;

  // Screen-space lens geometry in +Y-up screen coordinates so swirl handedness
  // and photon-ring atan2 phase match WebGL bit-for-bit.
  let d = vec2f(vUv.x - centerUv.x, centerUv.y - vUv.y) * vec2f(U.uAspect, 1.0);
  let r = length(d);
  let dhat = select(vec2f(0.0), d / r, r > 1e-6);
  let rs = max(U.uScreenRadius * U.uOpen.y, 1e-5);
  let rho = r / rs;
  let toUv = vec2f(1.0 / U.uAspect, -1.0);

  let thetaE = rs * (0.82 + 0.18 * U.uTension) * U.uLensing;
  let beta = r - thetaE * thetaE / max(r, rs * 0.98);
  let outside = smoothstep(0.985, 1.015, rho);
  let lensFade = 1.0 - smoothstep(2.0, 6.0, rho);
  let lensUv = centerUv + dhat * mix(r, beta, lensFade) * toUv;
  var bent = select(sampleBase(lensUv), base.rgb, occluded);
  // Original GLSL writes pow(x, 2.0) on signed x (undefined in WGSL/HLSL for x < 0).
  let sRho = (rho - 1.06) / 0.05;
  let secondary = exp(-(sRho * sRho)) * 0.5;
  bent += sampleBase(centerUv - dhat * max(thetaE * thetaE / max(r, rs) - r * 0.2, 0.0) * toUv) * secondary * select(1.0, 0.0, occluded);

  let fisheye = 1.15 * (1.0 - smoothstep(0.22, 0.55, rs));
  let swirl = 0.35 * pow(clamp(rho, 0.0, 1.0), 4.0) * sin(U.uTime * 0.4) * U.uLiving;
  let lr = rho * (1.0 + fisheye * rho * rho);
  let ca = cos(swirl);
  let sa = sin(swirl);
  let rot = vec2f(dhat.x * ca - dhat.y * sa, dhat.x * sa + dhat.y * ca);
  let farUv = centerUv + rot * lr * rs * toUv;
  let disp = 0.004 * pow(clamp(rho, 0.0, 1.0), 3.0);
  let rotDispUv = vec2f(rot.x, -rot.y) * disp;
  var far = vec3f(sampleFar(farUv + rotDispUv).r, sampleFar(farUv).g, sampleFar(farUv - rotDispUv).b);
  let bubble = sampleBase(centerUv - dhat * r * 0.6 * toUv) * 0.35 + U.uFarLight * 0.06;
  far = mix(bubble, far, U.uPortalReady);
  let limb = 1.0 - 0.35 * pow(clamp(rho, 0.0, 1.0), 6.0);
  far *= limb;

  let inside = select(0.0, 1.0 - outside, !occluded && tHit > 0.0);
  var col = mix(select(bent, base.rgb, occluded), far, inside);
  let ringW = 0.012 + 0.02 * U.uTension;
  let rRing = (rho - 1.0) / ringW;
  let ring = exp(-(rRing * rRing));
  let angle = atan2(dhat.y, dhat.x);
  let flow = 0.55 + 0.45 * sin(angle * 7.0 - U.uTime * 1.3) * sin(angle * 3.0 + U.uTime * 0.7);
  let ringCol = mix(vec3f(1.0, 0.78, 0.55), U.uRimColor, smoothstep(0.97, 1.03, rho));
  col += ringCol * ring * flow * U.uRimIntensity * 0.35 * (1.0 + 3.0 * U.uFlash) * select(1.0, 0.0, occluded);
  col += U.uFarLight * exp(-max(rho - 1.0, 0.0) * 6.0) * outside * 0.04 * U.uPortalReady * select(1.0, 0.0, occluded);
  return vec4f(col, base.a);
}

// ---- planar fold seam ------------------------------------------------
fn planeSeam(vUv: vec2f, centerUv: vec2f, base: vec4f, depth: f32, dirView: vec3f, dir: vec3f, origin: vec3f, sceneDist: f32) -> vec4f {
  let denom = dot(dir, U.uNormal);
  let t = select(-1.0, dot(U.uCenter - origin, U.uNormal) / denom, abs(denom) > 1e-6);
  let hit = t > 0.0 && t < sceneDist;
  let p = origin + dir * max(t, 0.0);
  let halfOpen = max(U.uHalf * U.uOpen, vec2f(1e-3));
  let q = vec2f(dot(p - U.uCenter, U.uRight), dot(p - U.uCenter, U.uUp)) / halfOpen;
  let rho = length(q);
  let a = atan2(q.y, q.x);
  let unit = max(min(U.uHalf.x, U.uHalf.y), 1e-3);
  var edge = (rho - contour(a)) * min(halfOpen.x, halfOpen.y) / unit;
  edge = max(edge, (abs(q.x) - (1.04 + dot(abs(U.uHarmA), vec4f(1.0)))) * halfOpen.x / unit);
  let aa = clamp(fwidth(edge), 0.0003, 0.04);
  let margin = abs(q * halfOpen) - 1.4 * halfOpen;
  let charge = U.uCleft * U.uTension * (1.0 - smoothstep(0.08, 0.64, U.uOpen.y));
  let plumeReach = 1.35 * charge * U.uHalf.y;
  if (!hit || margin.x > unit * 0.30 || margin.y > unit * 0.30 + plumeReach
      || edge > 0.32 + plumeReach / unit) {
    return vec4f(select(base.rgb, sampleFar(vUv), U.uEyeAcross > 0.5), base.a);
  }
  let inside = 1.0 - smoothstep(-aa, aa, edge);
  let away = (vUv - centerUv) * vec2f(U.uAspect, 1.0);
  let awayLen = length(away);
  let awayUv = select(vec2f(0.0), away / awayLen, awayLen > 1e-5) / vec2f(U.uAspect, 1.0);
  let lens = U.uLensing * exp(-abs(edge) / max(U.uLensWidth, 1e-3)) * select(0.0, 1.0, hit);
  let source = select(base.rgb, sampleBase(vUv - awayUv * lens * (0.012 + 0.025 * U.uTension)), lens > 1e-5);
  let innerFall = exp(min(edge, 0.0) / max(U.uLensWidth * 0.6, 1e-3));
  let farUv = vUv + awayUv * U.uLensing * innerFall * 0.05;
  let disp = innerFall * U.uLensing * 0.006;
  var far = vec3f(sampleFar(farUv + awayUv * disp).r, sampleFar(farUv).g, sampleFar(farUv - awayUv * disp).b);
  far = mix(source, far, U.uPortalReady * smoothstep(0.015, 0.44, U.uOpen.y));
  var col = mix(source, far, inside);
  if (U.uEyeAcross > 0.5) { col = mix(sampleFar(vUv), base.rgb, inside); }
  let w = max(0.0025, U.uRimWidth);
  let hotWidth = max(w, aa * 0.85);
  let arcCoord = q.x + 0.038 * sin(11.0 * q.x + U.uTime * 1.2);
  let side = select(-1.0, 1.0, q.y >= 0.0);
  let pulse = 0.5 + 0.5 * cos(5.0 * arcCoord - U.uTime * 2.7 + side);
  let splitting = smoothstep(0.013, 0.17, U.uOpen.y) * (1.0 - smoothstep(0.56, 1.0, U.uOpen.y));
  let bank = smoothstep(0.06, 0.65, abs(sin(a)));
  let strength = bank * (0.26 + 0.74 * splitting);
  let bandWidth = 0.016 + 0.047 * strength + 0.012 * pulse;
  let phase = edge / bandWidth + 0.25 * arcCoord + 0.09 * sin(9.0 * arcCoord - U.uTime) + side * 0.12;
  var prism = 0.53 + 0.47 * cos(6.28318 * (phase * 0.65 + vec3f(0.05, 0.38, 0.67)));
  prism *= prism;
  let curtain = exp(-abs(edge - 0.018 * strength) / bandWidth * 1.1);
  let eHot = edge / hotWidth;
  let white = exp(-(eHot * eHot)) * min(1.0, w / hotWidth);
  let run = pow(pulse, 3.0);
  let jag = abs(fract(arcCoord * 10.0 - side * U.uTime * 0.62) * 2.0 - 1.0);
  let fork = (0.014 + 0.037 * jag + 0.011 * sin(46.0 * arcCoord + side * U.uTime * 3.0)) * run;
  let fHot = (edge - fork) / hotWidth;
  let thread = run * exp(-(fHot * fHot)) * min(1.0, w / hotWidth);
  col *= 1.0 - 0.54 * curtain * bank * (0.6 + 0.4 * splitting);
  var rim = prism * curtain * (0.10 + strength * 0.90) * (0.66 + 0.34 * pulse)
    + U.uRimColor * (white * (0.22 + 0.44 * pulse) + 0.50 * thread);
  if (U.uCleft > 0.0) {
    let x = q.x;
    let y = abs(q.y) * halfOpen.y / U.uHalf.y;
    let peakX = 0.075 * side + 0.026 * sin(U.uTime * 1.4 + side);
    let tent = max(0.0, 1.0 - abs(x - peakX) * 1.12);
    let rayX = x / (1.0 + y * 0.67) + 0.018 * sin(7.0 * y - U.uTime * 2.0 + side);
    let rays = 0.5 + 0.5 * sin(34.0 * rayX + 2.3 * sin(13.0 * rayX + side + U.uTime * 0.74));
    let height = 1.06 * charge * tent * (0.84 + 0.16 * rays) * (1.0 + 0.08 * side);
    let climb = y / max(height, 0.002);
    let veil = charge * tent * (1.0 - smoothstep(0.12, 1.15, climb))
      * (0.27 + 0.73 * rays * rays);
    let spectrum = 0.5 + 0.5 * cos(6.28318 * (climb * 0.68 + 0.19 * x + 0.09 * side + vec3f(0.04, 0.37, 0.69)));
    let knots = smoothstep(0.42, 0.93, pulse) * (0.45 + 0.55 * bank);
    rim *= mix(1.0, 0.025 + 0.95 * knots, min(1.0, 1.5 * U.uCleft) * smoothstep(0.04, 0.62, U.uOpen.y));
    col *= 1.0 - 0.70 * veil;
    rim += veil * (0.025 + spectrum * spectrum) * 0.95;
  }
  col += rim * U.uRimIntensity * (1.0 + 0.48 * U.uTension + 0.60 * U.uFlash) * smoothstep(0.0, 0.08, U.uOpen.x);
  return vec4f(col, base.a);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  let depth = sampleDepthNearest(tSceneDepth, vUv);
  if (U.uOpen.x <= 0.0005) { return base; }
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let dirView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let dir = normalize((U.uCameraWorld * vec4f(dirView, 0.0)).xyz);
  let origin = U.uCameraWorld[3].xyz;
  var sceneDist: f32 = 1e30;
  if (!isSkyDepth(depth)) {
    sceneDist = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-dirView.z, 5e-4);
  }
  let centerUv = vec2f(U.uCenterUv.x, 1.0 - U.uCenterUv.y);
  if (U.uShape > 0.5) {
    return sphereMouth(vUv, centerUv, base, depth, dirView, dir, origin, sceneDist);
  }
  return planeSeam(vUv, centerUv, base, depth, dirView, dir, origin, sceneDist);
}
`;
