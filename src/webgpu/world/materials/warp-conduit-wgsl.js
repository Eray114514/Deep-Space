// Mirrors the gas and dust passes in src/warp-conduit.js, using reversed
// depth. Low quality marches 16 steps directly into the foreground target.
// Only WebGL uses a separate half-resolution pass for that quality tier.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const FORMATION_WGSL = /* wgsl */`
// A soft front travelling equal ratios of depth per unit time. This gives
// both the distant opening and the last passing banks time on screen.
fn formation(d: f32) -> f32{
  let depth = clamp(d / U.uDMax, 0.0, 1.0);
  let phase = .83 - .68 * log2(1.0 + 48.0 * depth) / log2(49.0);
  return smoothstep(phase - .145, phase + .145, U.uEnter)
    * (1.0 - smoothstep(phase - .145, phase + .145, U.uExit));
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
  ['uBend', 'vec2f'],
];

const volumeShader = steps => /* wgsl */`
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

const FOG_STEPS: i32 = ${steps};
fn cloud(uv: vec3f) -> vec3f {
  return textureSampleLevel(uCloud, uCloudSampler, uv, 0.0).rgb;
}

${FORMATION_WGSL}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let ray = normalize(in.vRay);
  let aim = ray.xy - U.uBend * .63 * max(-ray.z, 0.0);
  let angle = length(aim);
  let face = smoothstep(.1, .9, -ray.z);
  // Ease into a finite integration distance. At the throat a 1/angle
  // step would skip whole cloud cells, producing concentric hard bands.
  let farZ = 2.45 * inverseSqrt(angle * angle + .125 * .125);
  let stride = farZ / f32(FOG_STEPS);
  var transmit = 1.0;
  var scatter = vec3f(.0);
  // March a ribbon of gas around a curved, hollow axis. Large masses
  // advect as a body; the boundary shears into fine illuminated filaments.
  // Fade fine structure before its footprint spans the distant throat.
  let resolve = smoothstep(.075, .32, angle);
  for (var i: i32 = 0; i < FOG_STEPS; i++) {
    let z = (f32(i) + .5) * stride;
    let depth = -ray.z * z;
    let xy = ray.xy * z - bendAt(depth * U.uR) / U.uR;
    let radius = length(xy);
    let spin = .94 * log2(1.0 + z * .47) - .42 * radius;
    let spiral = vec2f(cos(spin), sin(spin));
    let crossSection = xy * spiral.x + vec2f(-xy.y, xy.x) * spiral.y;
    let uv = vec3f(crossSection * .285, depth * .073 + U.uDrift);
    let warp = cloud(uv * .5 + vec3f(.38, .52, .11)) - vec3f(.5);
    var cell = cloud(uv + .35 * warp);
    let fine = cloud(uv * 3.0 + .81 * warp + .29 * cell);
    cell = mix(vec3f(.5), cell, .5 + .5 * resolve);
    let body = dot(cell, vec3f(.44, .42, .14)) + .30 * warp.x
      + resolve * dot(fine - vec3f(.5), vec3f(.23, .14, .09));
    let inner = .87 + .52 * warp.y + .2 * cell.b;
    let height = radius - inner + (body - .5) * .96;
    let bank = smoothstep(-.25, .48, height) * (1.0 - smoothstep(1.0, 1.7, height));
    let sheet = exp(-abs(height - .045) * 8.0);
    let gas = smoothstep(.28, .74, body);
    let density = (bank * (.24 + 1.85 * gas) + 1.15 * sheet) * formation(depth * U.uR);
    let horizon = smoothstep(.024, .106, angle);
    let opacity = 1.0 - exp(-density * min(stride, .68) * horizon);
    // Blue reflected light, black extinction lanes and a warm, backlit
    // seam coexist in the same gas. Highlights only live on exposed folds.
    let lit = smoothstep(.34, .78, cell.x + .46 * warp.z + .2 * (fine.g - .5) * resolve);
    let rim = sheet * (.105 + 2.9 * lit * lit) + .24 * gas * lit * lit;
    let heat = smoothstep(.48, .85, cell.y - .36 * warp.x);
    let ice = mix(vec3f(.039, .095, .44), vec3f(.17, .71, 1.28), lit);
    let flame = mix(ice, vec3f(1.75, .53, .16), heat * heat);
    let radiance = vec3f(.002, .004, .015) + vec3f(.007, .015, .062) * gas
      + flame * rim * (.21 + 1.36 * smoothstep(.4, 7.5, depth));
    scatter += transmit * opacity * radiance;
    transmit *= 1.0 - opacity;
  }

  // An oblique veil close to the eye. A continuous projection gives its
  // torn edges detail without increasing the volume sample count.
  let range = .79 / max(length(ray.xy), .035);
  let nearPoint = ray * range;
  let twist = .39 * log2(1.0 + range);
  let plane = nearPoint.xy * cos(twist) + vec2f(-nearPoint.y, nearPoint.x) * sin(twist);
  let uv = vec3f(plane * .59, -nearPoint.z * .16 + U.uDrift * 1.5);
  let rolls = cloud(uv);
  let shear = cloud(uv * 2.0 + rolls * .19);
  let threads = cloud(uv * 4.0 + shear * .13 + rolls * .27);
  let torn = .53 * rolls.r + .27 * shear.x + .20 * threads.g;
  let veil = smoothstep(.16, .55, angle) * formation(-nearPoint.z * U.uR);
  let wisp = exp(-abs(torn - .62) * 22.0) * smoothstep(.4, .85, rolls.r);
  scatter *= 1.0 - .88 * veil * smoothstep(.33, .71, torn);
  scatter += veil * wisp * vec3f(.046, .14, .25);
  // Opaque backing only behind the moving front. The opening's centre
  // shares the same bend and the star colour changes under full coverage.
  let backdrop = formation(min(U.uDMax, -ray.z * U.uR / max(angle, .012)));
  let light = .085 * exp(-angle * 5.5) + .73 * exp(-angle * 19.0) + 6.4 * exp(-angle * 89.0);
  let sky = vec3f(.002, .004, .018) + face * light * mix(vec3f(.39, .68, 1.15), U.uColThroat, .62);
  let alpha = 1.0 - transmit * (1.0 - backdrop);
  var color = scatter + transmit * backdrop * sky;
  color += backdrop * face * vec3f(.08, .20, .48) * exp(-angle * 12.0);
  color += backdrop * face * U.uColThroat * .75 * exp(-abs(aim.y) * 195.0 - abs(aim.x) * 13.0);
  return vec4f(color / max(alpha, .001), alpha);
}
`;

export const conduitVolumeWGSL = volumeShader(24);
const lowVolumeWGSL = volumeShader(16);

/* ---- conduit-stars */

const STARS_LAYOUT = [
  ['uTravel', 'f32'],
  ['uFieldNear', 'f32'],
  ['uFieldLen', 'f32'],
  ['uStreak', 'f32'],
  ['uRes', 'vec2f'],
  ['uPx', 'f32'],
  ['uR', 'f32'],
  ['uGain', 'f32'],
  ['uColFil', 'vec3f'],
  ['uEnter', 'f32'],
  ['uExit', 'f32'],
  ['uDMax', 'f32'],
  ['uScale', 'f32'],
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
  // Only dust embedded in the luminous medium, never in front of a
  // planet or open sky. Keep the particles moving through full enclosure.
  let F = formation(d);
  let r = U.uR * (.54 + .46 * r0);
  let axis = bendAt(d);
  let head = vec3f(cos(th) * r + axis.x, sin(th) * r + axis.y, z);
  let exposure = mix(.13, .8, mag);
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
  let hw = (0.51 + .49 * mag) * U.uPx;
  let ext = hw * 2.0;
  let along = position.x;
  let side = position.y;
  let p = mix(st, sh, along) + dir * (along * 2.0 - 1.0) * ext + nrm * side * ext;
  out.vQ = vec2f(along * lpx + (along * 2.0 - 1.0) * ext, side * ext);
  out.vLen = lpx;
  out.vHW = hw;
  let energy = pow(hw * 3.0 / (lpx + hw * 3.0), mix(0.35, 0.75, 1.0 - mag));
  let farFade = smoothstep(U.uFieldNear - U.uFieldLen, U.uFieldNear - U.uFieldLen + 150.0 * U.uScale, z);
  let fade = farFade * smoothstep(.08, .68, d / U.uR) * (1.0 - smoothstep(3.0, 10.0, d / U.uR));
  out.vAlpha = (.035 + 1.65 * mag * mag) * energy * fade * F * U.uGain;
  out.vColor = mix(aColor, U.uColFil, .66);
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

/** Warp conduit volume: BackSide, NormalBlending, depth-tested, no depth write. */
export function portConduitVolume(material) {
  material.userData.wgslWorld = {
    code: material.defines.FOG_STEPS === 16 ? lowVolumeWGSL : conduitVolumeWGSL,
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
