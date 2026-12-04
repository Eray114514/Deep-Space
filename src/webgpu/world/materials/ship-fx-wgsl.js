// Line-for-line WGSL translations of the three unlit transparent ShaderMaterials
// in src/halcyon/ship/fx.js (plumeMaterial, haloMaterial, barrierMaterial).
// Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/ship-plume-104.active.*,
// ship-halo-105.active.*, ship-barrier-158.active.*). Logarithmic depth lines
// are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Both plumeMaterial and haloMaterial render on THREE.InstancedMesh
//   (USE_INSTANCING active in WebGL), so WgslWorldRenderer binds instanceMatrix
//   as four vec4f columns at @location(1..4).
// - GLSL `gl_FragCoord.xy` becomes `fragCoordGL(in.position)` (bottom-up Y).
// - GLSL 2-arg `atan(y, x)` becomes `atan2(y, x)`.
// - GLSL `mix(a, b, greaterThan(...))` becomes `select(a, b, ...)`.
// - GLSL `mod(x, y)` becomes `glslMod(x, y) = x - y * floor(x / y)`.
// - GLSL `clamp(vec, scalar, scalar)` expands scalar bounds to `vecNf`.
// - GLSL `hexEdge(vec2 p)` / `hexId(vec2 p)` mutate their parameter, so WGSL
//   copies `p_in` into `var p`.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

/* ---- engine plume volume */

const PLUME_LAYOUT = [
  ['uTime', 'f32'],
  ['uPower', 'f32'],
  ['uBoost', 'f32'],
  ['uSurge', 'f32'],
  ['uDeflect', 'vec2f'],
];

export const shipPlumeWGSL = /* wgsl */`
${struct('ShipPlumeUniforms', PLUME_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipPlumeUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vLocalSurface: vec3f,
  @location(1) vCameraLocal: vec3f,
  @location(2) vLengthScale: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) im0: vec4f,
  @location(2) im1: vec4f,
  @location(3) im2: vec4f,
  @location(4) im3: vec4f,
) -> VOut {
  let drive = smoothstep(0.06, 1.7, U.uPower);
  let response = pow(drive, 0.74);
  var lengthScale = mix(0.28, 0.96, response) + U.uBoost * 0.18 + U.uSurge * 0.08;
  let instance = mat4x4f(im0, im1, im2, im3);
  let authoredRadius = length(instance[0].xyz);
  lengthScale *= mix(1.24, 1.0, smoothstep(0.34, 0.92, authoredRadius));
  var localPosition = position;
  localPosition.y *= lengthScale;
  let rootWorld = (object.modelMatrix * instance * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  let basisX = (object.modelMatrix * instance * vec4f(1.0, 0.0, 0.0, 0.0)).xyz;
  let basisY = (object.modelMatrix * instance * vec4f(0.0, 1.0, 0.0, 0.0)).xyz;
  let basisZ = (object.modelMatrix * instance * vec4f(0.0, 0.0, 1.0, 0.0)).xyz;
  let cameraDelta = frame.cameraPosition - rootWorld;
  var out: VOut;
  out.vCameraLocal = vec3f(dot(cameraDelta, basisX),
    dot(cameraDelta, basisY), dot(cameraDelta, basisZ))
    / max(vec3f(dot(basisX, basisX), dot(basisY, basisY), dot(basisZ, basisZ)), vec3f(1e-8));
  out.vLocalSurface = localPosition;
  out.vLengthScale = lengthScale;
  let wp = object.modelMatrix * instance * vec4f(localPosition, 1.0);
  out.position = frame.projectionMatrix * frame.viewMatrix * wp;
  return out;
}

fn fragCoordGL(pos: vec4f) -> vec2f {
  return vec2f(pos.x, frame.viewport.w - pos.y);
}

fn plumeStreak(p: vec3f, t: f32) -> f32 {
  let a = atan2(p.z, p.x);
  let r = length(p.xz);
  let y = p.y;
  let s1 = sin(y * 2.0 - t * 18.0 + a * 3.0) * cos(y * 1.0 - t * 13.0 - a * 5.0 + r * 5.0);
  let s2 = sin(y * 4.0 - t * 31.0 - a * 7.0 + r * 8.5) * cos(y * 3.0 - t * 23.0 + a * 4.0);
  let s3 = sin(y * 9.0 - t * 43.0 + a * 9.0);
  return 0.50 * s1 + 0.34 * s2 + 0.16 * s3;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let drive = smoothstep(0.05, 1.7, U.uPower);
  let thrust = smoothstep(0.14, 0.68, drive);
  let boostMix = clamp(U.uBoost + smoothstep(0.68, 1.0, drive) * 0.60, 0.0, 1.0);

  let rayVector = in.vLocalSurface - in.vCameraLocal;
  let rayVectorLength = length(rayVector);
  if (rayVectorLength < 0.0001) { discard; }
  let dir = rayVector / rayVectorLength;
  let sgn = select(vec3f(1.0), sign(dir), abs(dir) > vec3f(0.0001));
  let inv = sgn / max(abs(dir), vec3f(0.0001));
  let L = 9.6 * in.vLengthScale;
  let hitA = (vec3f(-1.22, 0.0, -1.22) - in.vCameraLocal) * inv;
  let hitB = (vec3f(1.22, L, 1.22) - in.vCameraLocal) * inv;
  let nearHit = min(hitA, hitB);
  let farHit = max(hitA, hitB);
  let enter = max(max(nearHit.x, nearHit.y), max(nearHit.z, 0.0));
  let exit = min(min(farHit.x, farHit.y), farHit.z);
  if (exit <= enter) { discard; }

  const STEPS: i32 = 44;
  let stepLength = (exit - enter) / f32(STEPS);
  let jitter = fract(52.9829189 * fract(dot(fragCoordGL(in.position), vec2f(0.06711056, 0.00583715))));

  let cellLen = mix(1.05, 1.18, drive) * (1.0 + U.uBoost * 0.14);
  let shockVis = smoothstep(0.12, 0.52, drive);
  let coreLen = mix(0.85, 3.30, drive) * (1.0 + U.uBoost * 0.22);
  let sheathLen = L * mix(0.38, 0.62, drive);
  let axial = smoothstep(0.56, 0.95, abs(dir.y));

  let colRoot   = mix(vec3f(0.49, 0.82, 0.92), vec3f(0.85, 0.94, 1.0), thrust * 0.72);
  let colCore   = mix(vec3f(0.54, 0.80, 0.91), mix(vec3f(0.42, 0.86, 1.0), vec3f(0.55, 0.80, 1.0), boostMix * 0.5), thrust);
  let colShock  = mix(vec3f(0.55, 0.85, 0.96), vec3f(0.26, 0.82, 1.0), thrust);
  let colDisc   = mix(vec3f(0.78, 0.93, 1.0), vec3f(0.88, 0.97, 1.0), thrust);
  let colSheath = mix(vec3f(0.20, 0.48, 0.63), mix(vec3f(0.05, 0.34, 1.0), vec3f(0.18, 0.28, 1.0), boostMix * 0.55), thrust);
  let colOuter  = mix(vec3f(0.12, 0.32, 0.46), vec3f(0.04, 0.20, 0.92), thrust);

  var light = vec3f(0.0);
  var veil = 0.0;

  for (var i: i32 = 0; i < STEPS; i++) {
    let q = in.vCameraLocal + dir * (enter + (f32(i) + jitter) * stepLength);
    let y = q.y;
    let t = clamp(y / L, 0.0, 1.0);

    let qxz = q.xz - U.uDeflect * (y * y * 0.015);
    let rCirc = length(qxz);
    let aq = abs(qxz);
    let rOct = pow(pow(aq.x, 2.8) + pow(aq.y, 2.8) + 1e-6, 1.0 / 2.8);
    let r = mix(rOct, rCirc, smoothstep(0.12, 0.95, y));
    let rr = r * r;

    let birth = smoothstep(0.0, 0.22, y) * (1.0 - smoothstep(0.68, 1.0, t));
    let axialFade = mix(1.0, 0.32, axial * smoothstep(0.32, 1.75, y));
    let env = birth * axialFade;
    if (env < 0.001) { continue; }

    let cellCoord = max(0.0, y - 0.18) / cellLen;
    let cellIdx = floor(cellCoord);
    let ph = fract(cellCoord);
    let cellDecay = exp(-cellIdx * mix(0.62, 0.38, drive)) * step(0.18, y) * (1.0 - smoothstep(0.60, 0.94, t));

    let taper = mix(1.0, 0.18, pow(t, 1.15));
    let pinch = 1.0 - 0.23 * shockVis * cos(6.2832 * ph) * cellDecay;
    let jetR = max(0.07, mix(0.56, 0.64, drive) * taper * (1.0 + 0.07 * U.uBoost) * pinch);
    let rNorm = r / jetR;

    let streak = plumeStreak(vec3f(qxz, y), U.uTime);
    let ang = atan2(qxz.y, qxz.x);
    let vaneWake = 1.0 + 0.18 * cos(ang * 16.0) * (1.0 - smoothstep(0.20, 1.35, y));
    let flicker = 0.94 + 0.06 * sin(U.uTime * 36.0 + y * 5.0);
    let filament = clamp(0.68 + 0.45 * streak, 0.18, 1.32);

    let rootGlow = exp(-rr / (0.50 * 0.50)) * exp(-y / mix(0.55, 0.90, drive)) * vaneWake;

    let cr = jetR * mix(0.36, 0.26, smoothstep(0.0, 0.65, t));
    let core = exp(-rr / (cr * cr + 0.004)) * exp(-max(y - 0.12, 0.0) / coreLen) * (0.86 + 0.20 * streak);

    let vCone = abs(ph - 0.5) * 2.0;
    let rCone = mix(0.06, 0.86, vCone) * jetR;
    let shockCone = exp(-pow((r - rCone) / (0.062 * jetR + 0.018), 2.0))
      * smoothstep(0.05, 0.20, vCone) * (1.0 - smoothstep(0.86, 1.0, vCone)) * cellDecay * shockVis;
    let machDisc = exp(-pow((ph - 0.5) / 0.085, 2.0))
      * exp(-rr / (0.13 * jetR * jetR + 0.008)) * cellDecay * shockVis;

    let sheathWall = exp(-pow((rNorm - 0.82) / 0.19, 2.0)) * filament;
    let sheathFill = exp(-rNorm * rNorm * 2.4) * (0.34 + 0.26 * filament);
    let sheath = (sheathWall * 0.92 + sheathFill * 0.36) * exp(-y / sheathLen);

    let outerHalo = exp(-rNorm * rNorm * 1.15) * (1.0 - exp(-rNorm * rNorm * 3.0))
      * smoothstep(0.06, 0.35, t) * (1.0 - t) * (0.65 + 0.45 * streak);

    let emit = colRoot * rootGlow * 2.1
      + colCore * core * (2.3 + U.uBoost * 1.2 + U.uSurge * 0.9)
      + colShock * shockCone * (2.6 + U.uBoost * 1.5)
      + colDisc * machDisc * (4.2 + U.uBoost * 2.2 + U.uSurge * 1.6)
      + colSheath * sheath * (1.45 + thrust * 0.85 + U.uBoost * 0.55)
      + colOuter * outerHalo * (0.65 + thrust * 0.55);

    light += emit * env * flicker * stepLength;
    veil += (rootGlow * 0.32 + core * 0.18 + machDisc * 0.22 + sheath * 0.07) * env * stepLength;
  }

  let gain = mix(0.82, 1.22, drive) + U.uBoost * 0.24 + U.uSurge * 0.22;
  let scaled = light * gain;
  let peak = max(scaled.r, max(scaled.g, scaled.b));
  let ceiling = mix(1.08, 1.26, 1.0 - axial * 0.45) + U.uBoost * 0.18;
  let col = scaled / (1.0 + peak / ceiling);
  let alpha = min(0.76, 1.0 - exp(-veil * gain * 1.15));
  if (peak < 0.0001) { discard; }
  return vec4f(col, alpha);
}
`;

/* ---- engine throat halo */

const HALO_LAYOUT = [
  ['uPower', 'f32'],
  ['uTime', 'f32'],
  ['uBoost', 'f32'],
];

export const shipHaloWGSL = /* wgsl */`
${struct('ShipHaloUniforms', HALO_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipHaloUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vRadius: f32,
  @location(1) vDisc: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) im0: vec4f,
  @location(2) im1: vec4f,
  @location(3) im2: vec4f,
  @location(4) im3: vec4f,
) -> VOut {
  let instance = mat4x4f(im0, im1, im2, im3);
  let wp = object.modelMatrix * instance * vec4f(position, 1.0);
  var out: VOut;
  out.vRadius = length(position.xy);
  out.vDisc = position.xy;
  out.position = frame.projectionMatrix * frame.viewMatrix * wp;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let drive = smoothstep(0.06, 1.7, U.uPower);
  let thrust = smoothstep(0.18, 0.72, drive);
  let boostMix = clamp(U.uBoost + smoothstep(0.68, 1.0, drive) * 0.55, 0.0, 1.0);
  let rNorm = clamp(in.vRadius / 0.88, 0.0, 1.0);
  let g = 1.0 - smoothstep(0.0, 1.0, rNorm);
  let ang = atan2(in.vDisc.y, in.vDisc.x);
  let turb = 0.5 + 0.5 * sin(ang * 7.0 - U.uTime * 19.0 + rNorm * 8.0) * cos(ang * 11.0 + U.uTime * 13.0);
  let flameRing = exp(-pow((rNorm - 0.54) / 0.20, 2.0)) * (0.72 + 0.28 * turb);
  let outerIdle = vec3f(0.23, 0.50, 0.67);
  let outerDrive = mix(vec3f(0.18, 0.62, 1.0), vec3f(0.28, 0.52, 1.0), boostMix * 0.5);
  let outerCol = mix(outerIdle, outerDrive, thrust * 0.82);
  let coreCol = mix(vec3f(0.68, 0.85, 0.94), vec3f(0.84, 0.96, 1.0), thrust * 0.72);
  let color = mix(outerCol, coreCol, clamp(g * g * 1.1 + flameRing * 0.40, 0.0, 1.0));
  let flicker = 0.94 + 0.06 * sin(U.uTime * 29.0 + in.vDisc.x * 4.0) + 0.04 * (turb - 0.5);
  let alpha = clamp((0.50 + drive * 0.36) * (0.28 + 0.72 * g) * (1.0 - smoothstep(0.84, 1.0, rNorm)), 0.0, 0.88);
  let radiance = (1.35 + drive * 0.72 + boostMix * 0.28) * (0.86 + 0.24 * flameRing) * flicker;
  if (alpha < 0.002) { discard; }
  return clamp(vec4f(color * radiance * alpha, alpha), vec4f(0.0), vec4f(2.2));
}
`;

/* ---- cargo-ramp containment field */

const BARRIER_LAYOUT = [
  ['uTime', 'f32'],
  ['uOpen', 'f32'],
];

export const shipBarrierWGSL = /* wgsl */`
${struct('ShipBarrierUniforms', BARRIER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipBarrierUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vN: vec3f,
  @location(2) vV: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vN = normalize(m3 * normal);
  let wp = object.modelMatrix * vec4f(position, 1.0);
  out.vV = normalize(frame.cameraPosition - wp.xyz);
  out.position = frame.projectionMatrix * frame.viewMatrix * wp;
  return out;
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn hexEdge(p_in: vec2f) -> f32 {
  var p = p_in;
  p.x *= 1.1547;
  p.y += glslMod(floor(p.x), 2.0) * 0.5;
  let f = fract(p) - vec2f(0.5);
  return 0.5 - max(abs(f.x) * 1.2, abs(f.y));
}

fn hexId(p_in: vec2f) -> f32 {
  var p = p_in;
  p.x *= 1.1547;
  p.y += glslMod(floor(p.x), 2.0) * 0.5;
  let i = floor(p);
  return fract(sin(i.x * 12.9898 + i.y * 78.233) * 43758.5453);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let uv = clamp(in.vUv, vec2f(0.0), vec2f(1.0));
  let t = glslMod(U.uTime, 64.0);

  let pc = uv * vec2f(5.0, 6.0) + vec2f(0.0, t * 0.03);
  let pf = uv * vec2f(16.0, 19.0) - vec2f(0.0, t * 0.11);
  let ec = smoothstep(0.10, 0.0, hexEdge(pc));
  let ef = smoothstep(0.06, 0.0, hexEdge(pf));
  let cellC = hexId(pc);
  let cellF = hexId(pf);
  let flick = 0.55 + 0.45 * sin(t * (1.7 + cellF * 3.1) + cellF * 31.0);
  let lattice = ec * 0.85 + ef * (0.30 + 0.45 * step(0.72, cellC)) * flick;

  let pulse = exp(-pow((fract(uv.y - t * 0.22) - 0.5) / 0.10, 2.0));
  let wash = 0.5 + 0.5 * sin(uv.y * 22.0 + uv.x * 7.0 - t * 2.1);

  let bx = min(uv.x, 1.0 - uv.x);
  let by = min(uv.y, 1.0 - uv.y);
  let rim = smoothstep(0.085, 0.0, bx) * 0.85 + smoothstep(0.05, 0.0, by) * 0.4;
  let inner = smoothstep(0.0, 0.10, bx) * smoothstep(0.0, 0.06, by);

  let f = 1.0 - clamp(abs(dot(normalize(in.vN), normalize(in.vV))), 0.0, 1.0);
  let fres = 0.28 + 0.72 * (f * f);

  var a = (lattice * 0.20 + pulse * 0.30 + wash * 0.035 + 0.022) * inner * fres
          + rim * 0.20;
  a *= U.uOpen;

  let col = mix(vec3f(0.20, 0.55, 1.0), vec3f(0.62, 0.92, 1.0), clamp(rim + pulse * 0.7, 0.0, 1.0));
  return clamp(vec4f(col * a * 2.6, a * 0.9), vec4f(0.0), vec4f(32.0));
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Engine exhaust volume: BackSide, premultiplied NormalBlending, depth-tested, no depth write. */
export function portShipPlume(material) {
  material.userData.wgslWorld = {
    code: shipPlumeWGSL,
    layout: PLUME_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
  };
}

/** Engine nozzle throat halo: DoubleSide, premultiplied NormalBlending, depth-tested, no depth write. */
export function portShipHalo(material) {
  material.userData.wgslWorld = {
    code: shipHaloWGSL,
    layout: HALO_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
    castShadow: false,
  };
}

/** Cargo-ramp containment field: DoubleSide, AdditiveBlending, depth-tested, no depth write. */
export function portShipBarrier(material) {
  material.userData.wgslWorld = {
    code: shipBarrierWGSL,
    layout: BARRIER_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['normal'], ['uv']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
}
