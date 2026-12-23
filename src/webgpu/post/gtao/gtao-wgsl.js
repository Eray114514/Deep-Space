// Line-for-line WGSL translation of src/gtao-pass.js:
//   1. gtaoAoWGSL        (half-res horizon-based GTAO + short-range contact shadows)
//   2. gtaoBlurWGSL      (separable depth-preserving bilateral blur)
//   3. gtaoCompositeWGSL (full-res Jimenez multi-bounce colored AO composite)
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { SKY_SHARE_WGSL } from '../common/sky-share.js';

// ---------------------------------------------------------------- 1. Half-res GTAO + Contact Shadows

export const gtaoAoUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uProjection', 'mat4x4f'],
  ['uTexelSize', 'vec2f'],
  ['uResolution', 'vec2f'],
  ['uKeyDirView', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uProjScale', 'f32'],
  ['uContactStrength', 'f32'],
];

export const gtaoAoTextures = {
  1: {
    uniform: 'tDepth',
    kind: 'depth',
    sampler: {
      minFilter: 'nearest',
      magFilter: 'nearest',
      mipmapFilter: 'nearest',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    },
  },
};

export const gtaoAoWGSL = /* wgsl */`
${wgslStructFromLayout('GtaoAoUniforms', gtaoAoUniformLayout)}

@group(0) @binding(0) var<uniform> U: GtaoAoUniforms;
@group(0) @binding(1) var tDepth: texture_depth_2d;
@group(0) @binding(2) var sDepth: sampler;

${fullscreenVsWGSL}
${depthHelpersWGSL}

fn sampleDepthGtao(uv: vec2f) -> f32 {
  if (USE_LOG_DEPTH) {
    // Hardware point sampling on X matches D3D11/D3D12 bit-for-bit;
    // on Y, mirror GL bottom-up tie-breaking against the vertically-flipped parity texture.
    let dims = vec2i(textureDimensions(tDepth, 0));
    let fdims = vec2f(dims);
    let y = dims.y - 1 - i32(floor((round((1.0 - uv.y) * fdims.y * 256.0) - 0.5) * (1.0 / 256.0)));
    let uvY = (f32(clamp(y, 0, dims.y - 1)) + 0.5) / fdims.y;
    return textureSampleLevel(tDepth, sDepth, vec2f(uv.x, uvY), 0);
  }
  return textureSampleLevel(tDepth, sDepth, uv, 0);
}

const PI: f32 = 3.14159265359;

fn linearDepth(d: f32) -> f32 {
  return decodeLinearDepth(d, U.uInvProjection, U.uCameraFar);
}

fn viewPosAt(uv: vec2f, d: f32) -> vec3f {
  return viewPosFromDepth(uv, d, U.uInvProjection, U.uCameraFar);
}

// Interleaved gradient noise (Jimenez 2014): low-discrepancy screen-space rotation
fn ign(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

// Edge-preserving view-space normal reconstruction using minimum-depth-delta neighbors
fn reconstructNormal(uv: vec2f, P: vec3f, z0: f32) -> vec3f {
  let dx = vec2f(U.uTexelSize.x, 0.0);
  let dy = vec2f(0.0, U.uTexelSize.y);
  let dL = sampleDepthGtao(uv - dx);
  let dR = sampleDepthGtao(uv + dx);
  // WebGPU UV y=0 is top: uv - dy is screen-UP (+Y in view space), uv + dy is screen-DOWN.
  let dD = sampleDepthGtao(uv + dy);
  let dU = sampleDepthGtao(uv - dy);
  let zL = select(1e9, linearDepth(dL), !isSkyDepth(dL));
  let zR = select(1e9, linearDepth(dR), !isSkyDepth(dR));
  let zD = select(1e9, linearDepth(dD), !isSkyDepth(dD));
  let zU = select(1e9, linearDepth(dU), !isSkyDepth(dU));

  let px = select(P - viewPosAt(uv - dx, dL), viewPosAt(uv + dx, dR) - P, abs(zR - z0) < abs(z0 - zL));
  let py = select(P - viewPosAt(uv + dy, dD), viewPosAt(uv - dy, dU) - P, abs(zU - z0) < abs(z0 - zD));
  let n = cross(px, py);
  let len2 = dot(n, n);
  return select(vec3f(0.0, 0.0, 1.0), n * inverseSqrt(len2), len2 > 1e-12);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let d0 = sampleDepthGtao(vUv);
  if (isSkyDepth(d0)) {
    return vec4f(1.0, 1.0, 1.0, 1.0);
  }
  let z0 = linearDepth(d0);
  if (z0 > 340.0 || z0 < 0.05) {
    return vec4f(1.0, 1.0, clamp(z0 / 340.0, 0.0, 1.0), 1.0);
  }

  let P = viewPosAt(vUv, d0);
  let V = normalize(-P);
  var N = reconstructNormal(vUv, P, z0);
  if (dot(N, V) < 0.0) { N = -N; }

  let worldRadius = clamp(0.55 + z0 * 0.042, 0.55, 2.8);
  let screenRadius = clamp((worldRadius * U.uProjScale) / max(z0, 0.25), 3.0, 42.0);
  let fragCoord = vec2f(in.pos.x, U.uResolution.y - in.pos.y);
  let noise = ign(fragCoord);
  let jitter = ign(fragCoord + vec2f(17.3, 31.7));

  var visibility: f32 = 0.0;
  const SLICES: i32 = 3;
  const STEPS: i32 = 3;

  for (var s: i32 = 0; s < SLICES; s++) {
    let angle = (f32(s) + noise) * (PI / f32(SLICES));
    let dir2D = vec2f(cos(angle), sin(angle));

    // Project normal onto the slice plane for analytic cosine-weighted horizon integration
    let sliceDir = vec3f(dir2D, 0.0);
    let orthoDir = sliceDir - V * dot(sliceDir, V);
    let axis = normalize(cross(sliceDir, V));
    let projN = N - axis * dot(N, axis);
    let projNLen = max(length(projN), 1e-4);
    let cosN = clamp(dot(projN / projNLen, V), -1.0, 1.0);
    let nSign = sign(dot(projN, orthoDir));
    let nAngle = nSign * acos(cosN);

    var maxH0: f32 = -1.0;
    var maxH1: f32 = -1.0;

    for (var i: i32 = 1; i <= STEPS; i++) {
      let frac = (f32(i) - 0.55 + jitter * 0.45) / f32(STEPS);
      // Negate dir2D.y when stepping in top-left WebGPU UV space so +Y in view
      // space (sliceDir) steps UP on screen, matching WebGL exactly.
      let off = vec2f(dir2D.x, -dir2D.y) * (screenRadius * frac) * U.uTexelSize;

      // Positive side
      let uv1 = vUv + off;
      if (uv1.x > 0.0 && uv1.x < 1.0 && uv1.y > 0.0 && uv1.y < 1.0) {
        let ds = sampleDepthGtao(uv1);
        if (!isSkyDepth(ds)) {
          let diff = viewPosAt(uv1, ds) - P;
          let dist = length(diff);
          if (dist > 0.075 && dist < worldRadius * 1.45) {
            let falloff = 1.0 - smoothstep(worldRadius * 0.32, worldRadius * 1.45, dist);
            let h = dot(diff / dist, V);
            maxH0 = max(maxH0, mix(-1.0, h, falloff));
          }
        }
      }

      // Negative side
      let uv2 = vUv - off;
      if (uv2.x > 0.0 && uv2.x < 1.0 && uv2.y > 0.0 && uv2.y < 1.0) {
        let ds = sampleDepthGtao(uv2);
        if (!isSkyDepth(ds)) {
          let diff = viewPosAt(uv2, ds) - P;
          let dist = length(diff);
          if (dist > 0.075 && dist < worldRadius * 1.45) {
            let falloff = 1.0 - smoothstep(worldRadius * 0.32, worldRadius * 1.45, dist);
            let h = dot(diff / dist, V);
            maxH1 = max(maxH1, mix(-1.0, h, falloff));
          }
        }
      }
    }

    // Exact GTAO hemisphere integral with clamped horizons [n - pi/2, n + pi/2]
    let a0 = clamp(acos(clamp(maxH0, -1.0, 1.0)), 0.0, PI);
    let a1 = clamp(-acos(clamp(maxH1, -1.0, 1.0)), -PI, 0.0);
    let h0 = nAngle + clamp(a0 - nAngle, -PI * 0.5, PI * 0.5);
    let h1 = nAngle + clamp(a1 - nAngle, -PI * 0.5, PI * 0.5);

    let i0 = 0.25 * (-cos(2.0 * h0 - nAngle) + cosN + 2.0 * h0 * sin(nAngle));
    let i1 = 0.25 * (-cos(2.0 * h1 - nAngle) + cosN + 2.0 * h1 * sin(nAngle));
    visibility += projNLen * max(i0 + i1, 0.0);
  }

  var ao = clamp(visibility / f32(SLICES), 0.0, 1.0);
  ao = pow(ao, 1.18);

  // Short-range Screen-Space Contact Shadows
  var contact: f32 = 1.0;
  let ndl = dot(N, U.uKeyDirView);
  if (U.uContactStrength > 0.01 && z0 < 58.0 && ndl > 0.05) {
    let rayLen = clamp(0.32 + z0 * 0.022, 0.32, 1.30);
    let bias = max(0.055, z0 * 0.0075);
    let thickness = max(0.22, rayLen * 0.45);
    var occ: f32 = 0.0;
    const CSTEPS: i32 = 6;
    for (var c: i32 = 1; c <= CSTEPS; c++) {
      let t = (f32(c) - 0.35 + jitter * 0.5) / f32(CSTEPS);
      let sampleP = P + U.uKeyDirView * (rayLen * t);
      let clip = U.uProjection * vec4f(sampleP, 1.0);
      if (clip.w <= 0.0) { break; }
      let suv = ndcToUv(clip.xy / clip.w);
      if (suv.x <= 0.002 || suv.x >= 0.998 || suv.y <= 0.002 || suv.y >= 0.998) { break; }
      let sd = sampleDepthGtao(suv);
      if (isSkyDepth(sd)) { continue; }
      let sz = linearDepth(sd);
      let rayZ = -sampleP.z;
      let delta = rayZ - sz;
      if (delta > bias && delta < thickness) {
        let fade = (1.0 - t * t) * (1.0 - smoothstep(thickness * 0.65, thickness, delta));
        occ = max(occ, fade);
      }
    }
    let distFade = 1.0 - smoothstep(32.0, 62.0, z0);
    contact = 1.0 - occ * U.uContactStrength * distFade * smoothstep(0.04, 0.22, ndl);
  }

  return vec4f(ao, contact, clamp(z0 / 340.0, 0.0, 1.0), 1.0);
}
`;

// ---------------------------------------------------------------- 2. Bilateral Blur

export const gtaoBlurUniformLayout = [
  ['uStep', 'vec2f'],
];

export const gtaoBlurTextures = {
  1: { uniform: 'tInput', kind: '2d', sampler: true },
};

export const gtaoBlurWGSL = /* wgsl */`
${wgslStructFromLayout('GtaoBlurUniforms', gtaoBlurUniformLayout)}

@group(0) @binding(0) var<uniform> U: GtaoBlurUniforms;
@group(0) @binding(1) var tInput: texture_2d<f32>;
@group(0) @binding(2) var sInput: sampler;

${fullscreenVsWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let center = textureSampleLevel(tInput, sInput, vUv, 0.0);
  let z0 = center.b;
  if (z0 >= 0.995) {
    return center;
  }
  let invSigmaZ = 1.0 / max(0.0022, z0 * 0.032);
  var sum = center.rg * 0.28;
  var wSum: f32 = 0.28;

  var weights = array<f32, 3>(0.22, 0.10, 0.04);
  for (var i: i32 = 1; i <= 3; i++) {
    let wSpatial = weights[i - 1];
    let off = U.uStep * f32(i);

    let s1 = textureSampleLevel(tInput, sInput, clamp(vUv + off, vec2f(0.0), vec2f(1.0)), 0.0);
    let w1 = wSpatial * exp(-abs(s1.b - z0) * invSigmaZ);
    sum += s1.rg * w1;
    wSum += w1;

    let s2 = textureSampleLevel(tInput, sInput, clamp(vUv - off, vec2f(0.0), vec2f(1.0)), 0.0);
    let w2 = wSpatial * exp(-abs(s2.b - z0) * invSigmaZ);
    sum += s2.rg * w2;
    wSum += w2;
  }

  return vec4f(sum / max(wSum, 1e-5), z0, 1.0);
}
`;

// ---------------------------------------------------------------- 3. Full-res Multi-Bounce Composite

export const gtaoCompositeUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uShadowTint', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uAoStrength', 'f32'],
];

export const gtaoCompositeTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tAo', kind: '2d', sampler: true },
  6: { uniform: 'tSurface', kind: '2d' },
  7: { uniform: 'tSurfaceDepth', kind: '2d' },
  8: { uniform: 'lights', kind: 'buffer' },
};

export const gtaoApplyWGSL = /* wgsl */`
// Jimenez et al. (2016) Multi-Bounce Ambient Occlusion
fn gtaoMultiBounce(visibility: f32, albedo: vec3f) -> vec3f {
  let a = 2.0404 * albedo - 0.3324;
  let b = -4.7951 * albedo + 0.6417;
  let c = 2.7552 * albedo + 0.6903;
  return max(vec3f(visibility), ((visibility * a + b) * visibility + c) * visibility);
}

// Of what stands within a few metres: the share of the sky it leaves (x), and of
// the sun (y).
fn gtaoAt(vUv: vec2f, z: f32) -> vec2f {
  let near = select(0.0, 1.0 - smoothstep(140.0, 320.0, z), U.uAoStrength > 0.001);
  if (near <= 0.001) { return vec2f(1.0); }
  return mix(vec2f(1.0), textureSampleLevel(tAo, sAo, vUv, 0.0).rg, near);
}

// A hollow keeps the sky out, and what stands close keeps the sun out. Neither
// takes anything from the other's light. The part of the suns goes by how bright
// it is, not colour by colour: white light taken off a sky mirrored in a river
// left patches of ink.
fn relight(light: vec3f, part: SkyPart, open: vec2f, toEye: vec3f) -> vec3f {
  let rest = light - part.light;
  let bright = vec3f(0.2126, 0.7152, 0.0722);
  let share = min(1.0, dot(mostOfSun(part, toEye), bright) / max(dot(rest, bright), 1e-6));
  return part.light * gtaoMultiBounce(open.x, part.albedo) + rest * (1.0 - share * (1.0 - open.y));
}

// Where nothing is known of the surface, by its colour alone.
fn dimmed(light: vec3f, open: vec2f) -> vec3f {
  let ao = mix(1.0, open.x, U.uAoStrength);

  // Protect bright emissive elements (engine bells, lamps, lava, specular glints)
  let luma = dot(light, vec3f(0.2126, 0.7152, 0.0722));
  let emissiveProtect = 1.0 - smoothstep(0.85, 2.1, luma);
  let effAo = mix(1.0, ao, emissiveProtect);
  let effContact = mix(1.0, open.y, emissiveProtect);

  // Approximate normalized chromaticity for Jimenez multi-bounce colored crevices
  let approxAlbedo = clamp(light / max(luma * 1.15 + 0.14, 0.14) * 0.56, vec3f(0.08), vec3f(0.80));
  let safeAo = mix(0.42, 1.0, effAo);
  let mbAo = gtaoMultiBounce(safeAo, approxAlbedo);

  // Subtle cool sky-shadow hue shift inside deep crevices & contact shadows
  let occAmt = clamp(1.0 - safeAo * effContact, 0.0, 1.0);
  let tintNorm = U.uShadowTint / max(max(U.uShadowTint.r, max(U.uShadowTint.g, U.uShadowTint.b)), 0.08);
  let coloredOcc = mbAo * mix(vec3f(1.0), mix(vec3f(1.0), tintNorm, 0.26), occAmt);
  return light * coloredOcc * mix(0.58, 1.0, effContact);
}
`;

export const gtaoCompositeWGSL = /* wgsl */`
${wgslStructFromLayout('GtaoCompositeUniforms', gtaoCompositeUniformLayout)}

@group(0) @binding(0) var<uniform> U: GtaoCompositeUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tAo: texture_2d<f32>;
@group(0) @binding(5) var sAo: sampler;
@group(0) @binding(6) var tSurface: texture_2d<u32>;
@group(0) @binding(7) var tSurfaceDepth: texture_2d<f32>;
@group(0) @binding(8) var<uniform> lights: Lights;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${SKY_SHARE_WGSL}
${gtaoApplyWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  let d = sampleDepthNearest(tSceneDepth, vUv);
  if (isSkyDepth(d)) { return base; }
  let light = max(base.rgb, vec3f(0.0));
  let open = gtaoAt(vUv, decodeLinearDepth(d, U.uInvProjection, U.uCameraFar));
  let part = skyPart(light, vec2i(in.pos.xy), d);
  let toEye = -normalize(viewPosFromDepth(vUv, d, U.uInvProjection, U.uCameraFar));
  return vec4f(mix(dimmed(light, open), relight(light, part, open, toEye), part.known), base.a);
}
`;
