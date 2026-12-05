// WGSL translation of makeScreenMaterial in src/halcyon/ship/cockpit/screen.js
// (flight-deck display: LCD cell under a cover glass). Keep the two in step:
// the fragment stage is the same statements in the same order.
//
// Translation notes:
// - Logarithmic depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
// - GLSL `step(edge, x)` keeps its argument order; `textureLod` becomes
//   `textureSampleLevel`; `fwidth` and the implicit-LOD samples run under
//   `@diagnostic(off, derivative_uniformity)` because the room is sampled
//   from helper functions and the crisp tap sits in a branch.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const SCREEN_LAYOUT = [
  ['uCorner', 'vec3f'],
  ['uCabinLight', 'f32'],
  ['uAcross', 'vec3f'],
  ['uSeed', 'f32'],
  ['uDown', 'vec3f'],
  ['uPeak', 'f32'],
  ['uEye', 'vec3f'],
  ['uHasProbe', 'f32'],
  ['uSun', 'vec3f'],
  ['uSunCol', 'vec3f'],
  ['uWinSky', 'vec3f'],
  ['uSize', 'vec2f'],
  ['uRes', 'vec2f'],
];

export const shipScreenWGSL = /* wgsl */`
${struct('ShipScreenUniforms', SCREEN_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipScreenUniforms;
@group(2) @binding(1) var uScreen: texture_2d<f32>;
@group(2) @binding(2) var uScreenSampler: sampler;
@group(2) @binding(3) var uCockpitProbe: texture_2d<f32>;
@group(2) @binding(4) var uCockpitProbeSampler: sampler;

const RECIPROCAL_PI: f32 = 0.3183098861837907;
const RECIPROCAL_PI2: f32 = 0.15915494309189535;
const GAP: f32 = 0.0042;
const BORDER: f32 = 0.0075;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vScreenUv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vScreenUv = uv;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn equirectUv(dir: vec3f) -> vec2f {
  let u = atan2(dir.z, dir.x) * RECIPROCAL_PI2 + 0.5;
  let v = asin(clamp(dir.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
  return vec2f(u, v);
}

fn screenHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += vec3f(dot(q, q.yzx + vec3f(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn screenNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2f(3.0) - 2.0 * f);
  return mix(mix(screenHash(i), screenHash(i + vec2f(1.0, 0.0)), f.x),
             mix(screenHash(i + vec2f(0.0, 1.0)), screenHash(i + vec2f(1.0, 1.0)), f.x), f.y);
}

fn pulseCover(x: f32, w: f32, lo: f32, hi: f32) -> f32 {
  let d = hi - lo;
  let a = x - 0.5 * w - lo;
  let b = x + 0.5 * w - lo;
  let ia = floor(a) * d + min(fract(a), d);
  let ib = floor(b) * d + min(fract(b), d);
  return (ib - ia) / max(w, 1e-4);
}

@diagnostic(off, derivative_uniformity)
fn roomAlong(origin: vec3f, ray: vec3f) -> vec3f {
  const eye = vec3f(0.0, 2.54, -7.42);
  const lo = vec3f(-3.2, 1.04, -11.7);
  const hi = vec3f(3.2, 3.95, -4.8);
  let wall = mix(lo, hi, step(vec3f(0.0), ray));
  let reach = (wall - clamp(origin, lo + vec3f(0.001), hi - vec3f(0.001))) /
    (mix(vec3f(-1.0), vec3f(1.0), step(vec3f(0.0), ray)) * max(abs(ray), vec3f(0.0001)));
  let depth = min(reach.x, min(reach.y, reach.z));
  let hit = origin + ray * depth;
  let room = min(textureSampleLevel(uCockpitProbe, uCockpitProbeSampler, equirectUv(normalize(hit - eye)), 0.0).rgb, vec3f(3.0)) * U.uHasProbe;
  let glazing = smoothstep(2.05, 2.5, hit.y) * step(hit.z, -6.2) * (1.0 - step(3.9, hit.y) * step(-8.9, hit.z));
  return room * U.uCabinLight + U.uWinSky * glazing * 1.5;
}

fn fingerprints(g: vec2f, px: f32) -> f32 {
  const cell: f32 = 0.085;
  let id = floor(g / cell);
  let h = screenHash(id + vec2f(U.uSeed));
  if (h > 0.42) { return 0.0; }
  let c = (id + vec2f(0.25) + 0.5 * vec2f(screenHash(id + vec2f(3.7)), screenHash(id + vec2f(9.1)))) * cell;
  let turn = screenHash(id + vec2f(5.3)) * 6.2832;
  var q = g - c;
  q = vec2f(q.x * cos(turn) - q.y * sin(turn), q.x * sin(turn) + q.y * cos(turn)) * vec2f(1.0, 0.72);
  let r = length(q);
  let blob = 1.0 - smoothstep(0.0055, 0.0105, r);
  let warp = screenNoise(q * 260.0 + id) * 2.4;
  let ridges = 0.5 + 0.5 * sin((r + q.x * 0.35) * 13500.0 + warp);
  let fine = 1.0 - smoothstep(0.00010, 0.00024, px);
  return blob * mix(0.55, 0.15 + 0.85 * ridges, fine) * (0.45 + 0.55 * h / 0.42);
}

fn dust(g: vec2f, px: f32, cell: f32, density: f32) -> f32 {
  let id = floor(g / cell);
  if (screenHash(id + vec2f(U.uSeed * 1.7 + cell)) > density) { return 0.0; }
  let c = (id + vec2f(0.2) + 0.6 * vec2f(screenHash(id + vec2f(2.0)), screenHash(id + vec2f(8.0)))) * cell;
  let r = cell * (0.02 + 0.05 * screenHash(id + vec2f(4.0)));
  return (1.0 - smoothstep(r, r + px, length(g - c))) * min(1.0, 2.5 * r / px);
}

@fragment @diagnostic(off, derivative_uniformity)
fn fs(in: VOut) -> @location(0) vec4f {
  let T = normalize(U.uAcross);
  let B = normalize(U.uDown);
  var N = normalize(cross(B, T));
  let P = U.uCorner + U.uAcross * in.vScreenUv.x + U.uDown * in.vScreenUv.y;
  let V = normalize(U.uEye - P);
  if (dot(N, V) < 0.0) { N = -N; }
  let NdotV = clamp(dot(N, V), 0.0, 1.0);
  let graze = 1.0 - NdotV;
  let glassM = in.vScreenUv * U.uSize;
  let pxM = max(length(fwidth(glassM)), 1e-6);

  let cosIn = sqrt(1.0 - (1.0 - NdotV * NdotV) / 2.25);
  let cellM = glassM - vec2f(dot(V, T), dot(V, B)) / (1.5 * cosIn) * GAP;
  let activeSize = U.uSize - vec2f(2.0 * BORDER);
  let a = (cellM - vec2f(BORDER)) / activeSize;
  let aw = max(fwidth(a), vec2f(1e-6));
  let inside = clamp(a / aw + vec2f(0.5), vec2f(0.0), vec2f(1.0)) * clamp((vec2f(1.0) - a) / aw + vec2f(0.5), vec2f(0.0), vec2f(1.0));
  let lit = inside.x * inside.y;

  let pix = a * U.uRes;
  let pw = max(fwidth(pix), vec2f(1e-4));
  let resolved = 1.0 - smoothstep(0.30, 0.80, max(pw.x, pw.y));
  var image = textureSample(uScreen, uScreenSampler, clamp(a, vec2f(0.0), vec2f(1.0))).rgb;
  if (resolved > 0.0) {
    let crisp = textureSampleLevel(uScreen, uScreenSampler, (floor(pix) + vec2f(0.5)) / U.uRes, 0.0).rgb;
    image = mix(image, crisp, resolved);
  }
  let stripes = vec3f(pulseCover(pix.x, pw.x, 0.03, 0.30),
                      pulseCover(pix.x, pw.x, 0.36, 0.63),
                      pulseCover(pix.x, pw.x, 0.69, 0.96));
  let rows = pulseCover(pix.y, pw.y, 0.07, 0.93);
  let aperture = mix(vec3f(1.0), stripes * rows / (0.27 * 0.86), 0.82);

  let c = a - vec2f(0.5);
  let mura = (screenNoise(a * vec2f(5.0, 3.0) + vec2f(U.uSeed)) - 0.5) * 0.07
           + (screenNoise(a * vec2f(19.0, 11.0) + vec2f(U.uSeed * 3.1)) - 0.5) * 0.025;
  let backlight = 1.0 - 0.34 * dot(c, c) - 0.05 * c.y + mura;
  let edgeM = min(a, vec2f(1.0) - a) * activeSize;
  let along = select(a.x * activeSize.x, a.y * activeSize.y, edgeM.x < edgeM.y) * 22.0;
  let leak = exp(-min(edgeM.x, edgeM.y) / 0.011) * smoothstep(0.35, 0.9, screenNoise(vec2f(along, U.uSeed * 7.0)));
  let glow = vec3f(0.62, 0.80, 1.0) * (0.0075 + 0.055 * graze * graze + 0.030 * leak);
  let dim = mix(1.0, 0.42, smoothstep(0.12, 0.92, graze));
  let warm = mix(vec3f(1.0), vec3f(1.0, 0.95, 0.86), smoothstep(0.2, 0.9, graze));
  let level = U.uPeak * (0.58 + 0.42 * smoothstep(0.1, 1.0, U.uCabinLight));
  var cell = (image * backlight * dim * warm + glow) * aperture * level * lit;
  let rim = exp(-abs(min(edgeM.x, edgeM.y)) / 0.0007) * (1.0 - lit);
  cell += vec3f(0.62, 0.80, 1.0) * rim * 0.02 * level;

  let fresnel = 0.012 + 0.988 * pow(graze, 5.0);
  let R = reflect(-V, N);
  let room = roomAlong(P, R);
  let soft = 0.25 * (roomAlong(P, normalize(R + T * 0.22)) + roomAlong(P, normalize(R - T * 0.22))
                   + roomAlong(P, normalize(R + B * 0.22)) + roomAlong(P, normalize(R - B * 0.22)));
  let prints = fingerprints(glassM, pxM) + fingerprints(glassM * 1.31 + vec2f(0.41), pxM) * 0.7;
  let wipe = smoothstep(0.55, 0.95, screenNoise(vec2f(glassM.x * 9.0 + glassM.y * 3.0, glassM.y * 150.0 - glassM.x * 40.0) + vec2f(U.uSeed)))
           * screenNoise(glassM * 14.0 + vec2f(U.uSeed * 2.0));
  let specks = dust(glassM, pxM, 0.0042, 0.035) + dust(glassM + vec2f(0.013), pxM, 0.0017, 0.02) * 0.7;
  let film = clamp(prints * 0.85 + wipe * 0.5, 0.0, 1.0);
  let sunward = pow(clamp(dot(R, normalize(U.uSun)), 0.0, 1.0), 24.0);
  let haze = soft + U.uSunCol * sunward * 0.35;
  let ambient = vec3f(0.10, 0.105, 0.115) * U.uCabinLight + U.uWinSky * 0.6;
  let glass = mix(room, soft, 0.6) * fresnel
            + haze * film * (0.022 + 0.30 * graze * graze)
            + (ambient * 0.8 + haze * 0.5 + U.uSunCol * sunward * 0.4) * specks * (0.03 + 0.6 * graze * graze);

  let color = cell * (1.0 - fresnel) * (1.0 - 0.10 * film - 0.12 * min(specks, 1.0)) + glass;
  return vec4f(color, 1.0);
}
`;

/** Flight-deck display: opaque, FrontSide, depth-tested and depth-writing. */
export function portShipScreen(material) {
  material.userData.wgslWorld = {
    code: shipScreenWGSL,
    layout: SCREEN_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    textures: [
      { binding: 1, uniform: 'uScreen', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uCockpitProbe', sampler: { binding: 4 } },
    ],
    phase: 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
    castShadow: false,
  };
}
