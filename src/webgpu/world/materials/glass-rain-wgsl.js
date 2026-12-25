// Water on the canopy, drawn behind the pane's own reflections: every bead, runner and wet track of
// src/weather/glass-drops.js is a lens over the picture outside. The ray from the eye is bent into
// the water at the flat glass and out again at the curved side, and looks up what it then points at,
// so a bead holds the view upside down, and past the critical angle it mirrors the lit cabin.
import { wetBackdrop } from '../../../weather/precipitation.js';

const LAYOUT = [
  ['uPull', 'vec3f'], ['uCabinLight', 'f32'], ['uSun', 'vec3f'], ['uFast', 'f32'], ['uSunCol', 'vec3f'], ['uMist', 'f32'],
  ['uSky', 'vec3f'], ['uTime', 'f32'], ['uSeat', 'vec3f'],
];

const shared = /* wgsl */`
struct Water {
${LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: Water;
@group(2) @binding(1) var uOutside: texture_2d<f32>;
@group(2) @binding(2) var uOutsideSampler: sampler;
@group(2) @binding(3) var uCabin: texture_2d<f32>;
@group(2) @binding(4) var uCabinSampler: sampler;

// What stands outside in that direction (view space), as wide a look as the lens takes in.
fn outside(dir: vec3f, spread: f32) -> vec3f {
  let clip = frame.projectionMatrix * vec4f(dir, 0.0);
  let w = max(clip.w, 0.12);
  let ndc = clip.xy / w;
  // beyond the picture's edge the view goes on much as it does there
  let far = max(abs(ndc.x), abs(ndc.y));
  let at = ndc / max(1.0, far) * 0.985;
  let size = vec2f(textureDimensions(uOutside));
  let level = clamp(log2(max(1.0, spread * frame.projectionMatrix[1][1] * size.y * 0.5)) + 1.4 * smoothstep(0.8, 1.6, far), 0.0, 7.0);
  return textureSampleLevel(uOutside, uOutsideSampler, at * vec2f(0.5, -0.5) + 0.5, level).rgb;
}

// The cabin as the drop mirrors it: the baked room, and the glow of the panels under the coaming.
fn cabin(dir: vec3f) -> vec3f {
  let hull = normalize(transpose(mat3x3f(object.modelViewMatrix[0].xyz, object.modelViewMatrix[1].xyz, object.modelViewMatrix[2].xyz)) * dir);
  let uv = vec2f(atan2(hull.z, hull.x) * 0.15915494 + 0.5, asin(clamp(hull.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  let room = textureSampleLevel(uCabin, uCabinSampler, uv, 4.0).rgb;
  let panel = (1.0 - smoothstep(-0.6, -0.15, hull.y)) * (1.0 - smoothstep(-0.5, 0.35, hull.z));
  // (as the pane itself shows the room: a dim cabin is next to nothing beside the night outside)
  return (0.5 * pow(min(room, vec3f(3.0)), vec3f(1.6)) + vec3f(0.013, 0.026, 0.032) * panel) * U.uCabinLight;
}

// eye ray, normal of the pane away from the eye, normal of the water's outer side; spread: of the rays in one pixel
fn lens(ray: vec3f, pane: vec3f, face: vec3f, spread: f32) -> vec3f {
  let inside = refract(ray, -pane, 0.7519);
  let away = refract(inside, -face, 1.33);
  let c = saturate(dot(inside, face));
  // Schlick on the thin side of the surface, all of it mirrored past 48.6 degrees
  let thin = 1.0 - sqrt(max(0.0, 1.0 - 1.7689 * (1.0 - c * c)));
  let mirrored = select(0.02 + 0.98 * thin * thin * thin * thin * thin, 1.0, dot(away, away) < 0.25);
  let back = reflect(inside, face);
  var seen = vec3f(0.0);
  if (mirrored < 0.999) {
    seen = outside(away, spread);
    // the sun, spread over what the pixel takes in
    let sun = normalize((object.modelViewMatrix * vec4f(U.uSun, 0.0)).xyz);
    let soft = 0.0016 + 0.10 * spread * spread;
    let off = away - sun;
    seen += U.uSunCol * min(36.0, 0.3183 / soft * exp(-dot(off, off) / soft));
  }
  // a ray turned back towards the pane may still leave past the drop's far side: some sky always gets in
  let turned = mix(cabin(back), outside(normalize(ray + pane * 0.4 - (face - pane * dot(face, pane)) * 1.1), 0.7), 0.30);
  return mix(seen, turned, mirrored);
}
`;

export const glassDropsWGSL = shared + /* wgsl */`
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) view: vec3f,
  @location(1) q: vec2f,
  @location(2) @interpolate(flat) pane: vec3f,
  @location(3) @interpolate(flat) along: vec3f,
  // tail in radii, number, kind (0 bead, 1 runner, 2 track), strength
  @location(4) @interpolate(flat) form: vec4f,
  @location(5) @interpolate(flat) radius: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) aDrop: vec4f,
  @location(2) aFace: vec4f,
  @location(3) aTail: vec4f,
) -> VOut {
  var out: VOut;
  let n = normalize(aFace.xyz);
  let eye = (object.modelViewMatrix * vec4f(aDrop.xyz, 1.0)).xyz;
  // under a pixel a bead keeps a pixel's size and loses strength instead
  let pixel = -eye.z * 2.0 / (frame.projectionMatrix[1][1] * frame.viewport.w);
  let kind = aTail.w;
  let r = max(aDrop.w, select(pixel * 0.75, 1e-5, kind > 1.5));
  let thin = aDrop.w / r;
  // lengthwise: the way a runner goes, or the way weight and air pull a bead
  let tail = length(aTail.xyz);
  var t = select(U.uPull - n * dot(U.uPull, n), aTail.xyz, tail > 1e-6 && kind > 0.5);
  t = normalize(t + vec3f(1e-5, 0.0, 0.0));
  t = normalize(t - n * dot(t, n));
  let b = cross(n, t);
  let long = select(tail / r, 0.0, kind < 0.5);
  var q: vec2f;
  if (kind > 1.5) { q = vec2f((position.x * 0.5 + 0.5) * long, position.y * (1.0 + 1.5 * pixel / r)); }
  else { q = vec2f(select(-1.32 - long, 1.32, position.x > 0.0), position.y * 1.32); }
  let flat = t * q.x + b * q.y;
  // A raked pane shows its drops as slivers. At arm's length one would look down on them more: open them up part of the way.
  let look = normalize((transpose(mat3x3f(object.modelViewMatrix[0].xyz, object.modelViewMatrix[1].xyz, object.modelViewMatrix[2].xyz))) * eye);
  let rake = look - n * dot(look, n);
  let away = rake / max(length(rake), 1e-4);
  let open = pow(clamp(1.0 / max(abs(dot(look, n)), 0.2), 1.0, 4.0), 0.72) - 1.0;
  let round = select(open, 0.0, kind > 1.5);
  // (a runner's tail keeps its length along the pane)
  let head = t * max(q.x, -1.32) + b * q.y;
  let p = aDrop.xyz + (flat + away * dot(head, away) * round) * r;
  let v = object.modelViewMatrix * vec4f(p, 1.0);
  out.view = v.xyz;
  out.q = q;
  out.pane = normalize((object.modelViewMatrix * vec4f(n, 0.0)).xyz);
  out.along = normalize((object.modelViewMatrix * vec4f(t, 0.0)).xyz);
  out.form = vec4f(long, aFace.w, kind, saturate(thin * thin) * select(1.0, aFace.w, kind > 1.5));
  out.radius = aDrop.w;
  out.position = frame.projectionMatrix * v;
  if (aDrop.w <= 0.0) { out.position = vec4f(0.0, 0.0, 0.0, -1.0); }
  return out;
}

@fragment @diagnostic(off, derivative_uniformity)
fn fs(in: VOut) -> @location(0) vec4f {
  let ray = normalize(in.view);
  let across = cross(in.pane, in.along);
  let seed = in.form.y * 6.2831853;
  let kind = in.form.z;
  let px = max(length(vec2f(length(dpdx(in.q)), length(dpdy(in.q)))) * 0.7071, 1e-4);
  var out: vec2f;                   // away from the middle, in radii: 1 at the rim
  var steep: f32;
  var cover: f32;
  if (kind > 1.5) {
    // A track: a low ridge, a pixel or two wide. What part of the pixel it fills is worked out,
    // and three looks through that part are taken: one alone would turn a thin line into dots.
    let wide = max(length(vec2f(dpdx(in.q.y), dpdy(in.q.y))), 1e-4);
    let rim = 0.88 + 0.12 * sin(in.q.x * 0.17 + in.radius * 4000.0);
    let lo = max(-rim, in.q.y - wide * 0.5);
    let hi = min(rim, in.q.y + wide * 0.5);
    let fill = (hi - lo) / wide * smoothstep(0.0, 0.35, in.form.w) * in.form.w * 0.85;
    if (fill < 0.004) { discard; }
    let ridge = 0.35 + 0.65 * in.form.w;
    var sum = vec3f(0.0);
    for (var i = 0; i < 3; i++) {
      let turn = ridge * mix(lo, hi, (f32(i) + 0.5) / 3.0) / rim;
      sum += lens(ray, in.pane, normalize(in.pane * cos(turn) + across * sin(turn)), clamp(ridge * (hi - lo) * 0.14, 0.002, 0.9));
    }
    return vec4f(sum / 3.0 * fill, fill);
  }
  var q = in.q;
  // the head is round, the tail runs out behind it
  let behind = q.x < 0.0;
  if (behind) { q.x /= 1.0 + in.form.x; }
  let width = select(1.0, 1.0 + 0.62 * smoothstep(0.1, 2.6, in.form.x) * q.x, behind);
  // no bead on glass is a circle: its edge catches here and there, and its weight hangs low
  let a = atan2(q.y, q.x);
  let big = smoothstep(0.004, 0.03, in.radius);
  let edge = 1.0 + (0.05 + 0.11 * big) * sin(2.0 * a + seed * 3.0) + (0.03 + 0.07 * big) * sin(3.0 * a + seed * 11.0) + 0.05 * big * sin(5.0 * a + seed * 23.0);
  q = vec2f(q.x * select(1.0 + 0.22 * big, 1.0 - 0.12 * big, q.x > 0.0), q.y / width);
  let l = length(q);
  let rho = l / edge;
  out = q / max(l, 1e-4) * rho;
  // small beads are round caps, big ones flatten in the middle
  steep = mix(1.18, 0.98, big);
  out = out * mix(1.0, rho, 0.55 * big);
  if (behind) { out.x /= 1.0 + 0.6 * in.form.x; }
  cover = 1.0 - smoothstep(1.0 - px * 1.1, 1.0 + px * 0.5, rho);
  cover *= in.form.w;
  if (cover < 0.004) { discard; }
  let lean = min(length(out), 1.0);
  let tilt = steep * lean;
  let side = in.along * out.x + across * out.y;
  let face = normalize(in.pane * cos(tilt) + side / max(lean, 1e-4) * sin(tilt));
  // how far apart the rays of neighbouring pixels end up
  let color = lens(ray, in.pane, face, clamp(steep * px * 0.42, 0.002, 0.9));
  return vec4f(color * cover, cover);
}
`;

// What a cloud leaves: beads too fine to follow one by one, laid out over the whole pane as seen from the seat.
export const glassMistWGSL = shared + /* wgsl */`
struct VOut { @builtin(position) position: vec4f, @location(0) hull: vec3f, @location(1) view: vec3f, @location(2) normal: vec3f, @location(3) seal: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f) -> VOut {
  var out: VOut;
  let v = object.modelViewMatrix * vec4f(position, 1.0);
  out.hull = position; out.view = v.xyz; out.normal = (object.modelViewMatrix * vec4f(normal, 0.0)).xyz; out.seal = uv.x;
  out.position = frame.projectionMatrix * v;
  return out;
}
fn hash3(p: vec2f) -> vec3f {
  let a = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  let b = a + vec3f(dot(a, a.yxz + 33.33));
  return fract((b.xxy + b.yzz) * b.zyx);
}
fn grains(at: vec2f, turn: vec2f, px: f32, amount: f32) -> vec3f {
  let p = vec2f(at.x * turn.x - at.y * turn.y, at.x * turn.y + at.y * turn.x);
  let id = floor(p);
  let h = hash3(id);
  let r = (0.10 + 0.27 * h.z * h.z * h.z) * smoothstep(h.x * 0.9, h.x * 0.9 + 0.15, amount);
  let q = fract(p) - 0.5 - (hash3(id + 91.7).xy - 0.5) * (1.0 - 2.0 * r);
  let d = length(q) / max(r, 1e-3);
  return vec3f(q / max(r, 1e-3), (1.0 - smoothstep(1.0 - px / max(r, 0.05), 1.0 + px / max(r, 0.05), d)) * step(0.02, r));
}
@fragment @diagnostic(off, derivative_uniformity)
fn fs(in: VOut) -> @location(0) vec4f {
  let d = normalize(in.hull - U.uSeat);
  let p = d.xy * sqrt(2.0 / max(1e-3, 1.0 - d.z));
  let px = length(fwidth(p)) * 0.7071;
  let ray = normalize(in.view);
  var pane = normalize(in.normal); pane = select(-pane, pane, dot(pane, ray) > 0.0);
  let one = grains(p * 235.0, vec2f(0.848, 0.530), px * 235.0, U.uMist);
  let two = grains(p * 171.0 + 7.3, vec2f(0.342, -0.940), px * 171.0, U.uMist * 0.8);
  let g = select(one, two, two.z > one.z);
  let side = normalize(cross(pane, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4, 0.0, 0.0));
  let up = cross(side, pane);
  let q = clamp(g.xy, vec2f(-1.0), vec2f(1.0));
  let tilt = 0.95 * min(length(q), 1.0);
  let face = normalize(pane * cos(tilt) + (side * q.x + up * q.y) * sin(tilt));
  let color = lens(ray, pane, face, 0.35);
  // between the beads the glass is dull with what is finer still
  let haze = 0.30 * U.uMist * smoothstep(0.0, 0.03, in.seal);
  let bead = g.z * 0.62 * smoothstep(0.0, 0.02, in.seal);
  let film = outside(normalize(ray + (vec3f(hash3(floor(p * 260.0)).xy, 0.0) - vec3f(0.5, 0.5, 0.0)) * 0.05), 0.05);
  let a = haze + bead * (1.0 - haze);
  return vec4f(film * haze * (1.0 - bead) + color * bead, a);
}
`;

const describe = (code, attributes) => (material) => {
  const none = { get value() { return wetBackdrop.value ?? material.uniforms.uCabin.value; } };
  material.userData.wgslWorld = {
    code, layout: LAYOUT, attributes,
    uniforms: { ...material.uniforms, uOutside: none },
    textures: [
      { binding: 1, uniform: 'uOutside', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uCabin', sampler: { binding: 4 } },
    ],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
    castShadow: false,
  };
};
export const portGlassDrops = describe(glassDropsWGSL, [['position', 'vec3f'], ['aDrop', 'vec4f'], ['aFace', 'vec4f'], ['aTail', 'vec4f']]);
export const portGlassMist = describe(glassMistWGSL, [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']]);
