import { wetBackdrop } from '../../../weather/precipitation.js';
import { paneWater } from '../../../weather/glazing.js';
// Line-for-line WGSL translation of makeCanopyGlass in
// src/halcyon/ship/cockpit/glass.js.
// Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/ship-glass-164.active.*). Logarithmic
// depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Attributes declare `vec3f` widths so WgslWorldRenderer fetches halcyon.glb's
//   padded snorm16x4 quantized normals zero-copy.
// - GLSL 2-arg `atan(y, x)` becomes `atan2(y, x)`, `faceforward` becomes
//   `faceForward`, and `any(lessThan/greaterThan(...))` becomes `any(suv < / > ...)`.
// - `fwidth(p)` inside `if (lobe * uSparkle > 0.002)` is hoisted with `t`/`b`/`p`
//   into uniform control flow (identical value on active pixels; satisfies WGSL
//   derivative uniformity).
// - `textureSample(uScreen, ...)` inside `screenAlong` (early returns) and
//   `if (cockpit)` carries `@diagnostic(off, derivative_uniformity)` on both
//   `screenAlong` and `fs`.
// - UV.x is the distance to the nearest gasket in metres.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const GLASS_LAYOUT = [
  ['uGlassWet', 'vec4f'], ['uRainBody', 'vec4f'], ['uRefractPane', 'f32'],
  ['uEye', 'vec3f'],
  ['uCabinLight', 'f32'],
  ['uSun', 'vec3f'],
  ['uRoomGain', 'f32'],
  ['uSunCol', 'vec3f'],
  ['uSparkle', 'f32'],
  ['uCorner', 'vec3f'],
  ['uAcross', 'vec3f'],
  ['uDown', 'vec3f'],
  ['uSky', 'vec3f'],
];

export const shipGlassWGSL = /* wgsl */`
${struct('ShipGlassUniforms', GLASS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipGlassUniforms;
@group(2) @binding(1) var uCockpitProbe: texture_2d<f32>;
@group(2) @binding(2) var uCockpitProbeSampler: sampler;
@group(2) @binding(3) var uCabinProbe: texture_2d<f32>;
@group(2) @binding(4) var uCabinProbeSampler: sampler;
@group(2) @binding(5) var uScreen: texture_2d<f32>;
@group(2) @binding(6) var uScreenSampler: sampler;

const RECIPROCAL_PI: f32 = 0.3183098861837907;
const RECIPROCAL_PI2: f32 = 0.15915494309189535;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vSeal: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vPosition = position;
  out.vNormal = normal;
  out.vSeal = uv.x;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn equirectUv(dir: vec3f) -> vec2f {
  let u = atan2(dir.z, dir.x) * RECIPROCAL_PI2 + 0.5;
  let v = asin(clamp(dir.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
  return vec2f(u, v);
}

@group(2) @binding(7) var uOutside: texture_2d<f32>;
${paneWater}
fn glassHash(p_in: vec2f) -> f32 {
  var p = fract(p_in * vec2f(443.897, 441.423));
  p += vec2f(dot(p, p.yx + vec2f(19.19)));
  return fract((p.x + p.y) * p.x);
}

fn quiet(c: vec3f) -> vec3f {
  return mix(c, vec3f(dot(c, vec3f(0.24, 0.68, 0.08))), 0.58) / (1.0 + 3.8 * max(c.r, max(c.g, c.b)));
}

@diagnostic(off, derivative_uniformity)
fn screenAlong(origin: vec3f, rayDir: vec3f) -> vec3f {
  let n = cross(U.uAcross, U.uDown);
  let incidence = dot(rayDir, n);
  if (abs(incidence) <= 0.0001) { return vec3f(0.0); }
  let d = dot(U.uCorner - origin, n) / incidence;
  if (d <= 0.0 || d >= 9.0) { return vec3f(0.0); }
  let off = origin + rayDir * d - U.uCorner;
  let suv = vec2f(dot(off, U.uAcross) / max(dot(U.uAcross, U.uAcross), 1e-6),
                  dot(off, U.uDown) / max(dot(U.uDown, U.uDown), 1e-6));
  if (any(suv < vec2f(0.0)) || any(suv > vec2f(1.0))) { return vec3f(0.0); }
  let soft = smoothstep(vec2f(0.0), vec2f(0.02), suv) * (1.0 - smoothstep(vec2f(0.98), vec2f(1.0), suv));
  return textureSample(uScreen, uScreenSampler, suv).rgb * (soft.x * soft.y);
}

fn scratchLayer(p: vec2f, cell: f32, density: f32, toSun: vec2f, px: f32) -> f32 {
  let id = floor(p / cell);
  if (glassHash(id) > density) { return 0.0; }
  let local = p - (id + vec2f(0.5)) * cell;
  let a = glassHash(id + vec2f(17.3)) * 3.14159;
  let dir = vec2f(cos(a), sin(a));
  let q = local - (vec2f(glassHash(id + vec2f(3.1)), glassHash(id + vec2f(7.7))) - vec2f(0.5)) * cell * 0.2;
  let halfLen = cell * (0.22 + 0.24 * glassHash(id + vec2f(11.9)));
  let along = dot(q, dir);
  let across = abs(dot(q, vec2f(-dir.y, dir.x)));
  const width: f32 = 0.00005;
  var line = (1.0 - smoothstep(0.0, width + px, across)) * min(1.0, 2.0 * width / px);
  line *= 1.0 - smoothstep(halfLen * 0.7, halfLen, abs(along));
  let facing = 1.0 - smoothstep(0.0, 0.16, abs(dot(dir, toSun)));
  return line * facing * (0.3 + 0.7 * glassHash(id + vec2f(5.3)));
}

fn dustLayer(p: vec2f, cell: f32, density: f32, px: f32) -> f32 {
  let id = floor(p / cell);
  if (glassHash(id + vec2f(41.0)) > density) { return 0.0; }
  let c = (id + vec2f(0.25) + 0.5 * vec2f(glassHash(id + vec2f(2.0)), glassHash(id + vec2f(9.0)))) * cell;
  let r = cell * (0.012 + 0.03 * glassHash(id + vec2f(4.0)));
  return (1.0 - smoothstep(r, r + px, length(p - c))) * min(1.0, 3.0 * r / px);
}

@fragment @diagnostic(off, derivative_uniformity)
fn fs(in: VOut) -> @location(0) vec4f {
  let view = normalize(U.uEye - in.vPosition);
  let vn = normalize(in.vNormal);
  let normal = faceForward(vn, -view, vn);
  let NdotV = saturate(dot(normal, view));
  let ray = reflect(-view, normal);
  let cockpit = in.vPosition.z < -4.8;

  let f = 0.012 + 0.988 * pow(1.0 - NdotV, 5.0);
  var reflectance = 2.0 * f / (1.0 + f);

  let eye = select(vec3f(0.5, 1.52, 0.25), vec3f(0.0, 2.54, -7.42), cockpit);
  let lo = select(vec3f(-4.2, 0.0, -3.4), vec3f(-3.65, 1.04, -14.1), cockpit);
  let hi = select(vec3f(4.2, 3.1, 5.45), vec3f(3.65, 4.25, -4.8), cockpit);
  let wall = mix(lo, hi, step(vec3f(0.0), ray));
  let distToWall = (wall - clamp(in.vPosition, lo + vec3f(0.001), hi - vec3f(0.001))) /
    (mix(vec3f(-1.0), vec3f(1.0), step(vec3f(0.0), ray)) * max(abs(ray), vec3f(0.0001)));
  let depth = min(distToWall.x, min(distToWall.y, distToWall.z));
  let uv = equirectUv(normalize(in.vPosition + ray * depth - eye));
  var room: vec3f;
  var reflected: vec3f;
  if (cockpit) {
    room = textureSampleLevel(uCockpitProbe, uCockpitProbeSampler, uv, 5.6).rgb;
    let border = 1.0 - smoothstep(0.0, 0.21, in.vSeal);
    let edge = 1.0 - smoothstep(0.002, 0.064, in.vSeal);
    let rake = 1.0 - NdotV;
    // an even veil, clear shapes only along the border (glass.js)
    let veil = quiet(textureSampleLevel(uCockpitProbe, uCockpitProbeSampler, vec2f(0.5, 0.42), 9.0).rgb);
    room = quiet(room);
    let fresnel = min(reflectance, 0.18);
    reflected = (veil * 0.030 + mix(veil, room, 0.2) * (fresnel - 0.0237) * 0.16 + room * border * 0.045)
              * vec3f(0.82, 0.96, 1.0) * U.uCabinLight * U.uRoomGain;
    let fill = vec3f(0.053, 0.076, 0.09) * U.uCabinLight + min(U.uSky, vec3f(0.38)) * 0.24;
    let line = 1.0 - smoothstep(0.0, 0.016 + fwidth(in.vSeal), abs(in.vSeal - 0.032));
    reflected += fill * (0.009 + 0.021 * rake * rake + 0.026 * border + 0.057 * edge + 0.056 * line);
    reflectance = 0.012 + (fresnel - 0.0237) * 0.22 + 0.055 * border + 0.22 * edge;
    let shift = -normal * 0.028 + (view - normal * NdotV) * 0.012;
    reflected += (screenAlong(in.vPosition, ray) + screenAlong(in.vPosition + shift, ray) * 0.24)
               * min(f, 0.033) * 0.72;
  } else {
    room = textureSample(uCabinProbe, uCabinProbeSampler, uv).rgb;
    room = pow(min(room, vec3f(3.0)), vec3f(1.6)) * (U.uRoomGain * U.uCabinLight);
    reflected = room * reflectance;
  }

  let t = normalize(cross(normal, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(normal.y) < 0.9)));
  let b = cross(normal, t);
  let p = vec2f(dot(in.vPosition, t), dot(in.vPosition, b));
  let px = max(length(fwidth(p)), 1e-5);
  let sunDir = normalize(U.uSun);
  let toward = saturate(dot(-view, sunDir));
  let lobe = 0.3 * pow(toward, 50.0) + pow(toward, 400.0);
  if (lobe * U.uSparkle > 0.002) {
    let offset = sunDir + view;
    var toSun = vec2f(dot(offset, t), dot(offset, b));
    if (length(toSun) > 1e-4) {
      toSun = normalize(toSun);
    } else {
      toSun = vec2f(1.0, 0.0);
    }
    let scratches = scratchLayer(p, 0.09, 0.5, toSun, px)
                  + scratchLayer(p + vec2f(0.37), 0.16, 0.45, toSun, px)
                  + scratchLayer(vec2f(p.y, -p.x) * 1.3 + vec2f(1.9), 0.12, 0.4, toSun, px) * 0.8;
    let dust = dustLayer(p, 0.035, 0.05, px) + dustLayer(p + vec2f(0.11), 0.015, 0.025, px) * 0.6;
    reflected += U.uSunCol * (lobe * U.uSparkle) * (scratches * 0.72 + dust * 0.19 + 0.006);
  }

  // @lighting exportMaterial(normalize(object.normalMatrix * normal), 0.065, 0.0, vec3f(0));
  // @lighting lightingEnvironment = packRadiance(room * reflectance);
  let film = U.uGlassWet;
  if (film.x > 0.001 || film.w < -0.001) {
    let bead = paneFilm(in.vPosition,normal,length(fwidth(in.vPosition)),film,U.uRainBody.xyz);
    let rimFilm = smoothstep(0.0,0.28,0.28 - in.vSeal);
    let frost = max(film.w,0.0) * (0.25 + 0.75 * rimFilm);
    let grit = max(-film.w,0.0) * paneHash(floor(in.vPosition.xy * 270.0));
    let wet = min(0.88,0.71 * bead.z + 0.13 * bead.w + frost * 0.35 + grit);
    var refracted = U.uSky * 0.28;
    if (U.uRefractPane > 0.5 && wet > 0.001) {
      let size = vec2i(textureDimensions(uOutside));
      let q = vec2i(in.position.xy + bead.xy * vec2f(11.0, -13.0));
      refracted = textureLoad(uOutside,clamp(q,vec2i(0),size - vec2i(1)),0).rgb;
    }
    let spec = pow(clamp(0.46 - 0.75 * bead.y + 0.27 * bead.x,0.0,1.0),5.0);
    let glint = min(U.uSky + U.uSunCol * 0.11,vec3f(2.5)) + vec3f(0.13);
    let lens = refracted * clamp(0.59 + bead.y * 1.12,0.13,1.42) + glint * spec * 1.45;
    reflected += (1.0 - reflectance) * wet * (lens + frost * vec3f(0.52,0.62,0.74) + grit * vec3f(0.54,0.32,0.17));
    reflectance = mix(reflectance,1.0,wet);
  }
  return vec4f(reflected, reflectance);
}
`;

/** Cockpit canopy & cabin window inner glass: BackSide, premultiplied NormalBlending, depth-tested, no depth write. */
export function portShipGlass(material) {
  material.userData.wgslWorld = {
    code: shipGlassWGSL,
    layout: GLASS_LAYOUT,
    uniforms: {
      ...material.uniforms,
      uRefractPane: { get value() { return wetBackdrop.enabled && wetBackdrop.value ? 1 : 0; } },
      uOutside: { get value() { return wetBackdrop.value ?? material.uniforms.uCockpitProbe.value; } },
    },
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']],
    textures: [
      { binding: 7, uniform: 'uOutside' },
      { binding: 1, uniform: 'uCockpitProbe', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uCabinProbe', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uScreen', sampler: { binding: 6 } },
    ],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
  };
}
