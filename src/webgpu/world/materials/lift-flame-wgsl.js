// The flames that carry the ship (src/landing-wash.js), one from each lift
// nozzle, with the metal they heat.
//
//   cells   ten to a mouth, between the turning vanes (lift-shape.js): white at
//           the burners, ice blue in the slots, with the wake of every vane
//           standing in the stream until it closes half a metre down
//   stream  the one jet they become: a rounded slab with shocks across it while
//           there is air to hold it together, drawing in to a ragged end
//   metal   vanes, walls and burners seen up the mouth, that glow while hot
//
// The far faces of the box are drawn without a depth test, and the ray is
// followed from the eye to whatever solid thing is in the way, so the fire is
// cut off by the real edges of the nozzle.
import * as THREE from 'three';
import { liteCloudNoiseTexture } from '../../../cloud/lite-cloud-noise.js';
import { wetBackdrop } from '../../../weather/precipitation.js';
import { LIFT as L } from '../../../halcyon/ship/lift-shape.js';
import { sharedVolume } from './landing-wash-wgsl.js';

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const NEAR_EYE = 34;      // metres from the ship: as far as it is worked out pixel by pixel

export const LIFT_FLAME_LAYOUT = [
  ['uJet', 'vec4f'],      // thrust, length, time, air
  ['uGnd', 'vec4f'],      // ground below the mouths, daylight, heat of the metal
];

export const liftFlameWGSL = /* wgsl */`
struct JetUniforms {
${LIFT_FLAME_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: JetUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(2) @binding(3) var uBack: texture_2d<f32>;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;

const HU: f32 = ${f(L.halfU)};
const HV: f32 = ${f(L.halfV)};
const CORNER: f32 = ${f(L.corner)};
const SLOT: f32 = ${f(L.slot)};
const VANE: f32 = ${f(L.vane)};
const SPINE: f32 = ${f(L.spine)};
const BURNER: f32 = ${f(L.burner)};
const CUP: f32 = ${f(L.burner - L.cup)};
const TOP: f32 = ${f(-L.burner - 0.02)};
const NEAR: f32 = 0.95;
const NEAR_STEPS = 24;
const FAR_STEPS = 18;

struct JOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) @interpolate(flat) eye: vec3f,
  @location(2) @interpolate(flat) seed: f32,
}

// Half width and length of the box at the far end, and how deep it goes.
fn room() -> vec3f {
  let deep = max(0.4, min(U.uJet.y, U.uGnd.x + 0.25));
  let washed = 1.0 - smoothstep(1.4, 2.6, U.uGnd.x);
  return vec3f(vec2f(HU, HV) + 0.24 + deep * mix(0.42, 0.10, U.uJet.w) + 0.7 * washed, deep);
}

@vertex fn vs(@location(0) position: vec3f, @location(1) aNozzle: vec4f) -> JOut {
  let box = room();
  let y = mix(-box.z, -TOP, position.y + 0.5);
  let world = object.modelMatrix * vec4f(vec3f(position.x * 2.0 * box.x, y, position.z * 2.0 * box.y) + aNozzle.xyz, 1.0);
  let delta = frame.cameraPosition - object.modelMatrix[3].xyz;
  let M = object.modelMatrix;
  let eye = vec3f(dot(delta, M[0].xyz), dot(delta, M[1].xyz), dot(delta, M[2].xyz)) - aNozzle.xyz;
  var out: JOut;
  out.eye = vec3f(eye.x, eye.z, -eye.y);
  out.world = world.xyz;
  out.seed = aNozzle.w;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}

fn noiseAt(p: vec3f, lod: f32) -> vec4f { return textureSampleLevel(uNoise, uWrap, p, max(lod, 0.0)); }
fn sq(x: f32) -> f32 { return x * x; }

// Distance to the outline of the stream, below nothing inside.
fn outline(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

// How much of the stretch from a to b lies within w of one of the four vanes.
fn vanes(a: f32, b: f32, w: f32) -> f32 {
  let lo = min(a, b); let hi = max(a, b);
  var sum = 0.0;
  for (var k = -1.5; k < 2.0; k += 1.0) { sum += max(0.0, min(hi, k * SLOT + w) - max(lo, k * SLOT - w)); }
  return sum / max(hi - lo, 1e-5);
}
fn spine(a: f32, b: f32, w: f32) -> f32 {
  let lo = min(a, b); let hi = max(a, b);
  return max(0.0, min(hi, w) - max(lo, -w)) / max(hi - lo, 1e-5);
}

// A front at every whole number: sharp against the stream, trailing off after.
fn front(q: f32, sharp: f32, trail: f32) -> f32 {
  let d = fract(q + 0.5) - 0.5;
  return select(exp(-d / trail), exp(-sq(d / sharp)), d < 0.0);
}

// Colour of metal at a heat of 0..1: nothing, dull red, orange, straw.
fn incandescence(heat: f32) -> vec3f {
  let h = clamp(heat, 0.0, 1.2);
  return vec3f(3.2, 1.55, 0.50) * vec3f(pow(h, 3.2), pow(h, 4.5), pow(h, 8.0));
}

// What one cell burns at this moment. They do not breathe together.
fn cellFire(p: vec2f, seed: f32, time: f32) -> f32 {
  let cell = vec2f(floor(p.x / HU + 1.0), floor(p.y / SLOT + 0.5));
  let beat = noiseAt(vec3f(cell.x * 0.31 + cell.y * 0.173 + seed, time * 1.7, cell.y * 0.27), 0.0);
  return 0.80 + 0.42 * beat.r;
}

struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }

fn flame(in: JOut, opaque: f32) -> HalfOut {
  let ray = normalize(in.world - frame.cameraPosition);
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let along = max(dot(ray, forward), 1e-3);
  let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let M = object.modelMatrix;
  // across the ship, along her, and down the stream from the mouth
  let ro = in.eye;
  let rd = vec3f(dot(ray, M[0].xyz), dot(ray, M[2].xyz), -dot(ray, M[1].xyz));
  let pixel = 2.0 / (P[1].y * frame.viewport.w);

  let thrust = U.uJet.x; let len = U.uJet.y; let time = U.uJet.z; let air = U.uJet.w;
  let ground = U.uGnd.x; let day = U.uGnd.y; let heat = U.uGnd.z;
  let seed = in.seed * 0.37;
  let box = room();
  let safe = select(rd, vec3f(1e-5), abs(rd) < vec3f(1e-5));
  let ta0 = (vec3f(-box.xy, TOP) - ro) / safe; let tb0 = (vec3f(box.xy, box.z) - ro) / safe;
  let tn = min(ta0, tb0); let tf = max(ta0, tb0);
  let enter = max(0.0, max(tn.x, max(tn.y, tn.z)));
  var leave = min(tf.x, min(tf.y, tf.z));
  let onMetal = solid < leave;
  leave = min(leave, solid);
  if (leave - enter < 1e-4 && !onMetal) { discard; }

  let jitter = fract(52.9829189 * fract(dot(in.position.xy + 5.588238 * floor(fract(time * 7.5) * 16.0), vec2f(0.06711056, 0.00583715)))) - 0.5;
  let fire = min(1.35, thrust);
  let far = clamp(ground / len, 0.0, 1.0);                // how much of the fire gets as far as the ground
  let left = exp(-ground * mix(1.9, 1.05, air)) * sq(1.0 - far) * (1.0 + 2.0 * far);
  let rich = 1.0 - smoothstep(0.12, 0.55, thrust);       // just lit, it burns with too little air
  var hot = vec3f(0.0); var warmth = 0.0; var weight = 1e-5; var at = 0.0;

  let toNear = (NEAR - ro.z) / safe.z;
  let startsNear = ro.z + rd.z * enter < NEAR;
  var split = leave;
  if (toNear > enter && toNear < leave) { split = toNear; }
  for (var leg = 0; leg < 2; leg++) {
    let t0 = select(enter, split, leg == 1);
    let t1 = select(split, leave, leg == 1);
    if (t1 - t0 < 1e-4) { continue; }
    let steps = select(FAR_STEPS, NEAR_STEPS, (leg == 0) == startsNear);
    let dt = (t1 - t0) / f32(steps);
    for (var i = 0; i < steps; i++) {
      let ta = t0 + dt * f32(i); let tb = ta + dt;
      let t = ta + dt * (0.5 + jitter);
      let p = ro + rd * t;
      let d = p.z; let below = max(d, 0.0);
      let q = clamp(d / len, 0.0, 1.0);

      // Eddies: drawn out along the stream, as an eye that cannot follow them sees them.
      let lod = clamp(log2(max(max(pixel * t, dt * 0.35), 0.004) * 90.0), 0.0, 5.0);
      let n = noiseAt(vec3f(p.x * 0.62 + seed, p.y * 0.62, d * 0.20 - time * 1.9), lod - 1.5);
      let m = noiseAt(vec3f(p.x * 2.1 + n.b * 0.2, p.y * 2.1 - seed, d * 0.52 - time * 5.3), lod);
      let lump = (n.g - 0.5) * 1.7 + (m.r - 0.5) * 1.1;
      let rough = smoothstep(0.05, 1.5, d) * mix(0.35, 1.0, air);

      // ---- where there is gas
      let cells = below / (0.44 + 0.22 * fire);                     // one shock to the next
      let shocked = air * smoothstep(0.45, 0.95, fire) * exp(-cells * 0.30) * smoothstep(0.06, 0.40, d);
      let squeeze = 1.0 - 0.10 * shocked * cos(6.2832 * cells);
      let draw = mix(1.0, 1.0 - 0.62 * pow(q, 0.9), air) * squeeze;
      let half = (vec2f(HU, HV) - 0.012) * draw + (1.0 - air) * below * vec2f(0.40, 0.34);
      let edge = outline(p.xy, half, CORNER + (0.22 * smoothstep(0.0, 1.0, d) * min(half.x, half.y)));
      let soft = 0.010 + 0.13 * below * mix(1.8, 1.0, air);
      let gas = 1.0 - smoothstep(-1.7 * soft, 0.6 * soft, edge + rough * lump * (0.03 + 0.075 * below));

      // hot air round it, long after the light has gone
      let haze = (1.0 - smoothstep(0.0, 0.26 + 0.20 * below, edge)) * smoothstep(-0.05, 0.25, d) * (1.0 - smoothstep(0.55, 1.0, q)) * dt;
      warmth += haze; weight += haze * 0.3; at += haze * 0.3 * t;

      // What still burns where it strikes the ground runs out along it in tongues.
      if (left > 0.01) {
        let past = max(edge, 0.0);
        let away = p.xy / max(length(p.xy), 0.05);
        let s = noiseAt(vec3f(away.x * 1.5 + seed, away.y * 1.5, past * 0.30 - time * 2.4), max(lod - 1.0, 0.0));
        let tongue = clamp(3.2 * (s.r * 0.55 + s.g * 0.40 + m.g * 0.25 - 0.42 - 0.42 * past), 0.0, 1.5);
        let rim = 1.0 - smoothstep(0.55, 1.0, max(abs(p.x) / box.x, abs(p.y) / box.y));
        let thin = 0.05 + 0.10 * past;
        let lit = exp(-sq((ground - d) / thin)) * exp(-past * 2.2) * tongue * rim * left * dt * fire;
        hot += mix(vec3f(0.42, 0.66, 1.0), vec3f(0.10, 0.32, 0.95), smoothstep(0.0, 0.5, past)) * lit * mix(5.0, 2.6, day);
        weight += lit; at += lit * t;
      }
      if (gas < 1e-3 || d < -CUP - 0.012) { continue; }

      // ---- how brightly it burns
      // The wakes: a gap behind every vane, that closes as the streams run together.
      let shut = exp(-below / 0.26);
      let blur = max(pixel * t, 0.0015);
      let va = p.y - 0.5 * dt * abs(rd.y) - blur; let vb = p.y + 0.5 * dt * abs(rd.y) + blur;
      let ua = p.x - 0.5 * dt * abs(rd.x) - blur; let ub = p.x + 0.5 * dt * abs(rd.x) + blur;
      let gap = (1.0 - 0.94 * shut * vanes(va, vb, VANE + 0.034 * smoothstep(-0.10, 0.02, d) + 0.02 * below))
        * (1.0 - 0.80 * shut * spine(ua, ub, SPINE + 0.014 + 0.02 * below));
      // and where two sheets meet, a bright seam for a hand or two
      let meet = smoothstep(0.05, 0.22, d) * exp(-below / 0.28) * vanes(va, vb, 0.012 + 0.03 * below);

      let breath = mix(cellFire(p.xy, seed, time), 1.0, smoothstep(0.1, 0.9, d));
      let strand = noiseAt(vec3f(p.x * 3.3 / draw + seed, p.y * 3.3 / draw, d * 0.10 - time * 2.6), max(lod - 0.5, 0.0));
      let thread = clamp(0.25 + 2.7 * (strand.b * 0.65 + strand.a * 0.55 - 0.32), 0.10, 2.3);
      let grain = mix(1.0, thread, smoothstep(-0.1, 0.35, d) * 0.75);
      let torn = m.r * 0.55 + n.g * 0.30 + m.g * 0.25;
      let bite = smoothstep(0.10, 0.95, q) * mix(0.4, 1.0, air);
      let rags = mix(1.0, smoothstep(0.10 + 0.58 * bite, 0.36 + 0.58 * bite, torn) * 1.7, min(1.0, rough * 1.2));
      let close1 = sq(1.0 - q) * (1.0 + 2.0 * q);

      let throat = exp(-max(d + CUP, 0.0) / 0.075);
      let bell = exp(-max(d + 0.16, 0.0) / 0.26);
      let tail = exp(-below * mix(1.9, 1.05, air)) * close1;
      let heart = 1.0 - smoothstep(-min(half.x, half.y), -0.02, edge);          // 1 on the axis
      let core = mix(1.0, 0.25 + 1.5 * heart, smoothstep(0.15, 0.9, d));

      // crossing shocks, and the hot lens behind each crossing
      var knot = 0.0; var hush = 1.0;
      if (shocked > 0.01) {
        let v = length(p.xy / half);
        let a = cells - 0.10 + 0.10 * lump * rough;
        let sharp = max(0.035 + 0.03 * v, (dt * abs(rd.z) * 0.6 + pixel * t * 1.5) / (0.44 + 0.22 * fire));
        let trail = 0.07 + 0.06 * v + sharp;
        let c1 = front(a + 0.40 * v, sharp, trail); let c2 = front(a - 0.40 * v, sharp, trail);
        let lens = 1.3 * exp(-3.4 * fract(a)) * smoothstep(0.0, 0.10 + sharp, fract(a)) * exp(-2.6 * v * v);
        knot = shocked * (1.0 - smoothstep(0.55, 1.0, v)) * (0.40 * (c1 + c2) + 2.0 * c1 * c2 + 1.4 * lens);
        hush = 1.0 - 0.55 * shocked * smoothstep(0.25, 0.75, fract(a)) * (1.0 - smoothstep(0.90, 1.0, fract(a)));
      }
      let amount = gas * gap * breath * fire * dt;
      let blue = mix(vec3f(0.10, 0.36, 1.0), vec3f(0.20, 0.17, 0.95), smoothstep(0.25, 0.9, q + 0.25 * (1.0 - heart)));
      var glow = vec3f(1.0, 0.95, 0.88) * throat * 5.0
        + vec3f(0.40, 0.72, 1.0) * bell * 1.1
        + (blue * 1.75 * hush + vec3f(0.62, 0.82, 1.0) * knot * 2.6) * tail * core * grain * rags
        + vec3f(0.45, 0.76, 1.0) * meet * 1.1;
      glow *= mix(vec3f(1.0), vec3f(1.5, 0.80, 0.42), rich * 0.8);
      let lit = amount * (throat + bell + tail);
      hot += glow * amount; weight += lit; at += lit * t;
    }
  }
  at = select(enter, at / weight, weight > 2e-5);
  hot /= 1.0 + max(hot.r, max(hot.g, hot.b)) / 14.0;

  // ---- the metal the ray ends on
  if (onMetal) {
    let p = ro + rd * solid; let up = -p.z;
    let out1 = outline(p.xy, vec2f(HU, HV), CORNER);
    if (up > -0.06 && up < BURNER + 0.05 && out1 < 0.30) {
      let burns = cellFire(p.xy, seed, time) * fire;
      let mottle = 0.7 + 0.6 * noiseAt(p * 1.9 + seed, 0.0).r;
      var glow = vec3f(0.0);
      if (out1 < 0.006) {
        // thin tails and the walls round the burners run hottest
        let tails = exp(-abs(up - 0.014) / 0.035); let root = smoothstep(0.10, BURNER, up);
        glow = incandescence(heat * (0.50 + 0.16 * tails + 0.34 * root * root)) * mottle * 0.85
          + vec3f(0.05, 0.16, 0.42) * burns * (0.05 + 0.8 * root * root);
        if (up > CUP - 0.02) {
          glow *= 0.45;            // the plate between the burners: the fire is in them
          let s = select(-1.0, 1.0, p.x > 0.0);
          let k = clamp(round((p.x - s * ${f(L.cupShift)}) / ${f(L.cupPitch)} - 0.5), -4.0, 3.0) + 0.5;
          let away = length(vec2f(p.x - (k * ${f(L.cupPitch)} + s * ${f(L.cupShift)}), p.y - round(p.y / SLOT) * SLOT));
          let bore = 1.0 - smoothstep(${f(L.cupBore - 0.004)}, ${f(L.cupBore + 0.002)}, away);
          glow += incandescence(heat) * exp(-max(away - 0.03, 0.0) / 0.02) * 0.8
            + (vec3f(5.5, 6.6, 8.5) * bore + vec3f(0.5, 1.0, 1.9) * exp(-sq(away / 0.045))) * burns;
        }
      } else {
        // the frame round the mouth: warm at the lip, and a little of the fire's own light on it
        let near = exp(-out1 / 0.035);
        glow = incandescence(heat * 0.52 * near) * mottle
          + vec3f(0.030, 0.085, 0.20) * sq(1.0 - smoothstep(0.0, 0.22, out1)) * (1.0 - smoothstep(0.0, 0.10, up)) * burns * (0.6 + 0.4 * mottle);
      }
      hot += glow; weight += 1e-4;
      at = min(at, solid);
    }
  }

  let peak = max(hot.r, max(hot.g, hot.b));
  var alpha = min(0.5, 1.0 - exp(-peak * mix(0.10, 0.17, day)));
  var color = hot;

  // Hot air bends what is seen through it. The copy behind is a frame old and
  // has no ship in it: it is used for what it changes, and not over the hull.
  let size = textureDimensions(uBack);
  if (air > 0.5 && warmth > 0.004 && thrust > 0.05 && size.x > 1u && (rd.z > 0.02 || solid > 60.0)
    && distance(M[3].xyz, frame.cameraPosition) < ${f(NEAR_EYE - 0.05)}) {
    let p = ro + rd * at;
    let a = noiseAt(vec3f(p.x * 0.8 + seed, p.y * 0.8, p.z * 0.45 - time * 2.6), 0.0);
    let b = noiseAt(vec3f(p.x * 2.2 + 0.4, p.y * 2.2, p.z * 1.1 - time * 6.0), 0.0);
    let push = (vec2f(a.g, a.b) - 0.5) * 1.2 + (vec2f(b.r, b.g) - 0.5) * 0.7;
    let reach = fire * (1.0 - exp(-warmth * 1.6)) * 0.045 / (pixel * max(at, 2.0));
    let lim = vec2i(size) - 1;
    let here = clamp(vec2i(in.position.xy), vec2i(0), lim);
    let there = clamp(vec2i(in.position.xy + push * reach), vec2i(0), lim);
    color += (textureLoad(uBack, there, 0).rgb - textureLoad(uBack, here, 0).rgb) * smoothstep(0.004, 0.08, warmth) * (1.0 - alpha);
  }
  let much = abs(color);
  if (max(alpha, max(much.r, max(much.g, much.b))) < 3e-4) { discard; }
  let zv = max(at, 0.02) * along;
  return HalfOut(vec4f(color, alpha), max(P[3].z / zv - P[2].z, opaque * 1.0001));
}
@fragment fn fs(in: JOut) -> @location(0) vec4f { return flame(in, 0.0).color; }
@fragment fn fs_half(in: JOut) -> HalfOut {
  return flame(in, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r);
}
`;

export function portLiftJets(material) {
  material.uniforms.uNoise = { value: liteCloudNoiseTexture() };
  material.userData.wgslWorld = {
    code: liftFlameWGSL, layout: LIFT_FLAME_LAYOUT, uniforms: material.uniforms, attributes: [['position'], ['aNozzle']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }, { binding: 3, uniform: 'uBack' }],
    phase: 'transparent', halfRes: true, fullResWithin: NEAR_EYE,
    state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' }, castShadow: false,
    onCompile(mat, renderer) {
      const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true;
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) },
        uBack: { get value() { return wetBackdrop.value ?? none; } } };
    },
  };
}
