// Line-for-line WGSL translations of the two default-quality WarpConduit
// ShaderMaterials in src/warp-conduit.js (conduit-volume, conduit-stars).
// Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/conduit-volume-39.active.*,
// conduit-stars-40.active.*). Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - GLSL `gl_FragCoord.xy` becomes `fragCoordGL(in.position)` (bottom-up Y).
// - GLSL `mod(x, y)` becomes `glslMod(x, y) = x - y * floor(x / y)` (WGSL `%`
//   is truncated remainder).
// - GLSL `vec +/- scalar` expands to `vec +/- vecNf(scalar)`.
// - GLSL `lpx > 1e-3 ? dv / lpx : vec2(1.0, 0.0)` uses an `if` branch to avoid
//   evaluating `dv / lpx` when `lpx == 0`.
// - Low-quality `FILTERED_FOG` offscreen render target path is not ported here
//   (requires offscreen target support in WgslWorldRenderer).

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const FORMATION_WGSL = /* wgsl */`
fn frontPos(k: f32) -> f32 {
  let q = 1.0 - k;
  return mix(-U.uFrontNear * U.uScale, U.uDMax + 1500.0 * U.uScale, q * q);
}
fn formation(d: f32) -> f32 {
  let fe = frontPos(U.uEnter);
  let we = 120.0 * U.uScale + 0.22 * max(fe, 0.0);
  let fx = frontPos(U.uExit);
  let wx = 140.0 * U.uScale + 0.26 * max(fx, 0.0);
  return smoothstep(fe - we, fe + we, d) * (1.0 - smoothstep(fx - wx, fx + wx, d));
}
// The axis wanders: the far conduit curves away, the near part stays on the
// heading so it lines up with the real sky at entry and exit.
fn bendAt(d: f32) -> vec2f {
  let q = max(d, 0.0) / (1800.0 * U.uScale);
  return U.uBend * 1800.0 * U.uScale * q * q / (1.0 + q);
}
`;

/* ---- conduit-volume */

const VOLUME_LAYOUT = [
  ['uDrift', 'f32'],
  ['uR', 'f32'],
  ['uColThroat', 'vec3f'],
  ['uEnter', 'f32'],
  ['uExit', 'f32'],
  ['uDMax', 'f32'],
  ['uScale', 'f32'],
  ['uFrontNear', 'f32'],
  ['uBend', 'vec2f'],
];

export const conduitVolumeWGSL = /* wgsl */`
${struct('ConduitVolumeUniforms', VOLUME_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ConduitVolumeUniforms;
@group(2) @binding(1) var uCloud: texture_3d<f32>;
@group(2) @binding(2) var uCloudSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vRay: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.vRay = position;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

const FOG_STEPS: i32 = 18;

fn fragCoordGL(pos: vec4f) -> vec2f {
  return vec2f(pos.x, frame.viewport.w - pos.y);
}

${FORMATION_WGSL}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let ray = normalize(in.vRay);
  let vanishing = ray.xy - U.uBend * 0.65 * max(-ray.z, 0.0);
  let angle = length(vanishing);
  let reach = min(58.0, 2.85 / max(angle, 0.025));
  let stepLen = reach / f32(FOG_STEPS);
  var jitter = 0.5;
  jitter = fract(52.9829189 * fract(dot(fragCoordGL(in.position), vec2f(0.06711056, 0.00583715))));
  var transmit = 1.0;
  var scatter = vec3f(0.0);
  for (var i: i32 = 0; i < FOG_STEPS; i++) {
    var p = ray * ((f32(i) + 0.28 + 0.44 * jitter) * stepLen);
    let d = -p.z * U.uR;
    p = vec3f(p.xy - bendAt(d) / U.uR, p.z);
    // Longitudinal flow stretches the large billows, with a separate
    // shorter-scale curl folded into their boundaries.
    var uv = p * vec3f(0.22, 0.22, 0.055) - vec3f(0.0, 0.0, U.uDrift);
    let curl = textureSample(uCloud, uCloudSampler, uv * 0.5 + vec3f(0.31, 0.62, 0.17)).rgb - vec3f(0.5);
    uv += curl * 0.36;
    let field = textureSample(uCloud, uCloudSampler, uv).rgb;
    let radius = length(p.xy);
    let bank = smoothstep(0.15, 0.95, radius + (field.r - 0.5) * 2.4);
    let depth = max(0.0, -p.z);
    // Broad billows taper into the distance. Light cuts through torn
    // membranes within them and rediscovers the same edge at several depths.
    // Original GLSL subtracts 0.5 from curl.b a second time (kept verbatim).
    let body = field.g + 0.35 * (curl.b - 0.5) + 0.12 * (textureSample(uCloud, uCloudSampler, uv * 2.5 + curl * 0.14).b - 0.5);
    let fringe = exp(-abs(body - 0.52) * 13.0);
    var density = (0.36 * smoothstep(0.44, 0.76, body) + 0.62 * fringe) * bank;
    density *= smoothstep(0.004, 0.095, angle + 0.024 * (field.r - 0.5));
    let opacity = 1.0 - exp(-density * min(stepLen, 1.4) * 1.68 * formation(d));
    let shadow = textureSample(uCloud, uCloudSampler, uv + vec3f(-0.033, 0.023, -0.053)).g;
    let grazing = smoothstep(-0.12, 0.22, field.g - shadow);
    let beam = smoothstep(0.30, 0.71, textureSample(uCloud, uCloudSampler, vec3f(
      p.xy / max(radius, 0.35) * 0.31 + vec2f(depth * 0.019), U.uDrift * 0.5)).r);
    let lit = fringe * grazing * (0.10 + 1.2 * beam) * (0.57 + field.b * 0.6);
    let radiance = vec3f(0.006, 0.021, 0.047)
      + vec3f(0.19, 0.62, 1.01) * lit * (0.61 + 0.64 * smoothstep(0.5, 12.0, depth));
    scatter += transmit * opacity * radiance;
    transmit *= 1.0 - opacity;
  }
  // Behind the finite volume, the same front seals the gap during the
  // system swap and exposes the destination through the centre on exit.
  let backdrop = formation(min(U.uDMax, -ray.z * U.uR / max(angle, 0.012)));
  let forward = smoothstep(0.15, 0.9, -ray.z);
  let glow = forward * (0.24 * exp(-angle * 7.5) + 1.55 * exp(-angle * 42.0));
  let sky = vec3f(0.0025, 0.009, 0.027) + glow * mix(vec3f(0.44, 0.88, 1.12), U.uColThroat, 0.32);
  // Thin wisps peel off the inner cloud bank. At a fixed radial distance
  // their depth projects as 1 / viewing angle: a wisp approaches from the
  // throat, expands across the peripheral view, then passes the pilot.
  let nearRange = 0.86 / max(length(ray.xy), 0.025);
  let nearPoint = ray * nearRange;
  let nearDepth = -nearPoint.z;
  let nearUv = vec3f(nearPoint.xy * 0.64, nearPoint.z * 0.075 - U.uDrift * 1.5);
  let wake = textureSample(uCloud, uCloudSampler, nearUv).rgb;
  let fibres = textureSample(uCloud, uCloudSampler, nearUv * 2.0 + vec3f(0.23, 0.62, 0.49) + vec3f((wake.r - 0.5) * 0.17)).rgb;
  let wisps = smoothstep(0.42, 0.76, wake.g) * smoothstep(0.36, 0.82, fibres.b);
  let nearLight = wisps * smoothstep(0.035, 0.32, angle) * exp(-max(nearDepth, 0.0) * 0.09)
    * formation(nearDepth * U.uR);
  scatter += nearLight * vec3f(0.12, 0.35, 0.53);
  transmit *= 1.0 - 0.30 * nearLight;
  let alpha = 1.0 - transmit * (1.0 - backdrop);
  if (alpha < 0.002) { return vec4f(0.0); }
  return vec4f((scatter + transmit * backdrop * sky) / alpha, alpha);
}
`;

/* ---- conduit-stars */

const STARS_LAYOUT = [
  ['uTravel', 'f32'],
  ['uFieldNear', 'f32'],
  ['uFieldLen', 'f32'],
  ['uStreak', 'f32'],
  ['uRes', 'vec2f'],
  ['uPx', 'f32'],
  ['uR', 'f32'],
  ['uWide', 'f32'],
  ['uGain', 'f32'],
  ['uColFil', 'vec3f'],
  ['uEnter', 'f32'],
  ['uExit', 'f32'],
  ['uDMax', 'f32'],
  ['uScale', 'f32'],
  ['uFrontNear', 'f32'],
  ['uBend', 'vec2f'],
];

export const conduitStarsWGSL = /* wgsl */`
${struct('ConduitStarsUniforms', STARS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ConduitStarsUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vColor: vec3f,
  @location(1) vAlpha: f32,
  @location(2) vQ: vec2f,
  @location(3) vLen: f32,
  @location(4) vHW: f32,
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

${FORMATION_WGSL}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) aSeed: vec4f,
  @location(2) aColor: vec3f,
) -> VOut {
  let r0 = aSeed.x;
  var th = aSeed.y;
  let mag = aSeed.w;
  let z = U.uFieldNear - U.uFieldLen + glslMod(aSeed.z * U.uFieldLen + U.uTravel, U.uFieldLen);
  let d = -z;
  let F = formation(max(d, -60.0 * U.uScale));
  let h = fract(mag * 17.13 + aSeed.z * 5.7);
  let rt = U.uR * mix(U.uWide, 1.0, F) * (0.9 + 0.2 * h);
  let r = mix(r0, rt, F);
  th += F * (h - 0.5) * 0.18;
  let axis = bendAt(d) * F;
  let head = vec3f(cos(th) * r + axis.x, sin(th) * r + axis.y, z);
  let exposure = mix(1.0, mix(0.22, 1.18, mag), smoothstep(0.0, 0.12, U.uEnter));
  var tail = head - vec3f(0.0, 0.0, U.uStreak * exposure);
  tail.z = max(tail.z, U.uFieldNear - U.uFieldLen);

  var hv = object.modelViewMatrix * vec4f(head, 1.0);
  var tv = object.modelViewMatrix * vec4f(tail, 1.0);
  const NZ: f32 = -0.5;
  var out: VOut;
  out.vAlpha = 0.0;
  out.vQ = vec2f(0.0);
  out.vLen = 0.0;
  out.vHW = 1.0;
  out.vColor = vec3f(0.0);
  if (hv.z > NZ && tv.z > NZ) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
    return out;
  }
  if (hv.z > NZ) {
    hv = mix(tv, hv, (NZ - tv.z) / (hv.z - tv.z));
  } else if (tv.z > NZ) {
    tv = mix(hv, tv, (NZ - hv.z) / (tv.z - tv.z));
  }
  let ch = frame.projectionMatrix * hv;
  let ct = frame.projectionMatrix * tv;
  let sh = (ch.xy / ch.w * 0.5 + vec2f(0.5)) * U.uRes;
  let st = (ct.xy / ct.w * 0.5 + vec2f(0.5)) * U.uRes;
  let dv = sh - st;
  let lpx = length(dv);
  var dir = vec2f(1.0, 0.0);
  if (lpx > 1e-3) {
    dir = dv / lpx;
  }
  let nrm = vec2f(-dir.y, dir.x);
  let hw = (0.55 + 1.35 * mag) * U.uPx;
  let ext = hw * 2.0;
  let along = position.x;
  let side = position.y;
  let p = mix(st, sh, along) + dir * (along * 2.0 - 1.0) * ext + nrm * side * ext;
  out.vQ = vec2f(along * lpx + (along * 2.0 - 1.0) * ext, side * ext);
  out.vLen = lpx;
  out.vHW = hw;
  let energy = pow(hw * 3.0 / (lpx + hw * 3.0), mix(0.35, 0.75, 1.0 - mag));
  let farFade = smoothstep(U.uFieldNear - U.uFieldLen, U.uFieldNear - U.uFieldLen + 700.0 * U.uScale, z);
  let absorb = 1.0 - smoothstep(0.5, 0.95, F);
  let flare = 1.0 + 1.1 * F * (1.0 - F) * 4.0;
  out.vAlpha = (0.05 + 1.1 * mag * mag) * energy * farFade * absorb * flare * U.uGain;
  out.vColor = mix(aColor, U.uColFil, smoothstep(0.1, 0.8, F));
  let cc = mix(ct, ch, along);
  out.position = vec4f((p / U.uRes) * 2.0 - vec2f(1.0), cc.z / cc.w, 1.0);
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  if (in.vAlpha < 0.001) { discard; }
  let dx = max(0.0, max(-in.vQ.x, in.vQ.x - in.vLen));
  let dist2 = dx * dx + in.vQ.y * in.vQ.y;
  let prof = exp(-dist2 / (in.vHW * in.vHW) * 1.1);
  let t = clamp(in.vQ.x / max(in.vLen, 1e-3), 0.0, 1.0);
  var grad = mix(0.12, 1.0, pow(t, 1.3));
  grad = mix(1.0, grad, smoothstep(in.vHW * 1.5, in.vHW * 8.0, in.vLen));
  let a = prof * grad * in.vAlpha;
  if (a < 0.002) { discard; }
  return vec4f(in.vColor * a, a);
}
`;

// three's CustomBlending with blendSrc = OneFactor, blendDst = OneFactor
// (WebGLState falls back blendSrcAlpha/blendDstAlpha to blendSrc/blendDst).
const PREMUL_ADDITIVE = {
  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Default-quality warp conduit volume: BackSide, NormalBlending, depth-tested, no depth write. */
export function portConduitVolume(material) {
  material.userData.wgslWorld = {
    code: conduitVolumeWGSL,
    layout: VOLUME_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uCloud', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'alpha' },
    castShadow: false,
  };
}

/** Warp conduit near-field star streaks: DoubleSide, premultiplied additive, depth-tested, no depth write. */
export function portConduitStars(material) {
  material.userData.wgslWorld = {
    code: conduitStarsWGSL,
    layout: STARS_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aSeed'], ['aColor']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: PREMUL_ADDITIVE },
    castShadow: false,
  };
}
