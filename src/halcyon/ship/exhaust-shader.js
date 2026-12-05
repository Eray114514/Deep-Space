// The HALCYON VII exhaust integrand, written once.
//
// The body below is WGSL restricted to a subset that `toGLSL` can translate
// mechanically (every binding carries its type, no `select`, no ternaries), so
// the WebGPU pipeline and the WebGL 2 fallback run the same arithmetic.  The
// backends add only their own uniform declarations, vertex stage and the
// `noiseAt` texture fetch.
//
// What it draws.  Each nacelle ends in a bay with three recessed emitter slits,
// 2.6 m wide and 6 cm tall.  The drive is read as a linear plasma array: each
// slit throws a thin sheet, the three sheets thicken and merge a few metres
// downstream into one flat ribbon.  Two fields are integrated along the camera
// ray inside a frustum that hugs the plume:
//
//   sheets    three thin hot layers, one per slit: the white core
//   body      the merged cooler envelope: the coloured ribbon, where
//             turbulence, standing shocks and the ignition front live
//
// Thin layers are the hard case for a ray march: a chase camera crosses a 6 cm
// sheet in a fraction of one 2 m step.  So the profile across the thin axis is
// (1 + u^2)^(-5/2), whose antiderivative is closed form, and every step adds
// the exact integral of that profile over its own segment.  Ten steps then
// give a noise-free sheet from any angle, including edge on.
import { EXHAUST_SHAPE as S, CHEVRON } from './exhaust-shape.js';

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** Uniform block, in declaration order: [name, wgslType]. */
export const EXHAUST_LAYOUT = [
  ['uBox', 'vec4f'],      // far half width, far half height, length, half height of the tapered end
  ['uSpread', 'vec4f'],   // sheet, body, side spread (tan), body sigma at the slit
  ['uDecay', 'vec4f'],    // 1 / core length, 1 / body length, core gain, body gain
  ['uFlow', 'vec4f'],     // coarse scroll, fine scroll, turbulence, striation
  ['uShock', 'vec4f'],    // amplitude, 1 / cell length, flutter phase, ceiling
  ['uIgnite', 'vec4f'],   // front position, amplitude, front width, face-on gain
  ['uDeflect', 'vec4f'],  // bend x, bend y at the far end (m), breathing, streak scroll
  ['uColCore', 'vec4f'],  // rgb, cooled sheet brightness relative to the hot root
  ['uColBody', 'vec4f'],  // rgb, veil strength
  ['uColTail', 'vec4f'],  // rgb, envelope ceiling
];

export const EXHAUST_SHAPE_FN = /* wgsl */`
const HW: f32 = ${f(S.halfWidth)};
const ROW: f32 = ${f(S.rowPitch)};
const RAKE: f32 = ${f(S.rowRake)};
const DROP: f32 = ${f(S.inboardDrop)};
const SIG_A: f32 = ${f(S.sheetSigma)};
const Z_NEAR: f32 = ${f(S.nearZ)};
const BX0: f32 = ${f(S.nearHalfX)};
const BY0: f32 = ${f(S.nearHalfY)};
const CAP_INSET: f32 = ${f(S.capInset)};
const CAP_BIAS: f32 = ${f(S.capBias)};
const TAPER: f32 = ${f(S.taper)};
const STEPS: i32 = ${S.steps};

fn chevron(x: f32) -> f32 {
  return min(min(${f(CHEVRON[0][0])} + ${f(CHEVRON[0][1])} * (x - ${f(CHEVRON[0][2])}),
    ${f(CHEVRON[1][1])} * (x - ${f(CHEVRON[1][2])})), ${f(CHEVRON[2][1])} * (x - ${f(CHEVRON[2][2])}));
}
`;

export const EXHAUST_CORE = /* wgsl */`
fn sq(x: f32) -> f32 {
  return x * x;
}

// Mean of (1 + u^2)^(-5/2) between a and b.
fn sheetMean(a: f32, b: f32) -> f32 {
  let d: f32 = b - a;
  if (abs(d) < 0.02) {
    let m: f32 = 0.5 * (a + b);
    let r: f32 = inverseSqrt(1.0 + m * m);
    let r2: f32 = r * r;
    return r2 * r2 * r;
  }
  let va: f32 = a * inverseSqrt(1.0 + a * a);
  let vb: f32 = b * inverseSqrt(1.0 + b * b);
  return (vb * (3.0 - vb * vb) - va * (3.0 - va * va)) / (3.0 * d);
}

// Clip the interval against one face of the frustum: A + B t <= 0.
fn clipFace(range: vec2f, a: f32, b: f32) -> vec2f {
  var result: vec2f = range;
  if (b > 1e-6) {
    result.y = min(result.y, -a / b);
  } else if (b < -1e-6) {
    result.x = max(result.x, -a / b);
  } else if (a > 0.0) {
    result.y = -1.0;
  }
  return result;
}

// inner is 1 on a face of the frustum seen from inside it.  Outside the volume
// every ray is shaded once, on the face it enters through; the inner faces only
// take over for a camera that is itself in the plume.
fn exhaustRadiance(ro: vec3f, rd: vec3f, pixel: vec2f, lod: f32, side: f32, inner: f32) -> vec4f {
  let len: f32 = U.uBox.z;
  let kx: f32 = (U.uBox.x - BX0) / (len - Z_NEAR);
  let ky: f32 = (U.uBox.y - BY0) / (len - Z_NEAR);
  var range: vec2f = vec2f(0.0, 1e5);
  range = clipFace(range, Z_NEAR - ro.z, -rd.z);
  range = clipFace(range, ro.z - len, rd.z);
  let cx: f32 = BX0 + kx * (ro.z - Z_NEAR);
  let cy: f32 = BY0 + ky * (ro.z - Z_NEAR);
  range = clipFace(range, ro.x - cx, rd.x - kx * rd.z);
  range = clipFace(range, -ro.x - cx, -rd.x - kx * rd.z);
  range = clipFace(range, ro.y - cy, rd.y - ky * rd.z);
  range = clipFace(range, -ro.y - cy, -rd.y - ky * rd.z);
  // past TAPER the top and bottom close in again, toward the end the glow fades to
  let zm: f32 = TAPER * len;
  let kt: f32 = (BY0 + ky * (zm - Z_NEAR) - U.uBox.w) / (len - zm);
  let ct: f32 = U.uBox.w + kt * (len - ro.z);
  range = clipFace(range, ro.y - ct, rd.y + kt * rd.z);
  range = clipFace(range, -ro.y - ct, -rd.y + kt * rd.z);
  let span: f32 = range.y - range.x;
  if (span < 1e-3) {
    return vec4f(0.0);
  }
  if (inner > 0.5 && range.x > 1e-3) {
    return vec4f(0.0);
  }

  let jitter: f32 = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  // Spend the steps where the light is: along an axial ray, toward the slits.
  let bias: f32 = mix(1.0, 2.4, sq(rd.z));
  let crossing: f32 = step(1e-3, abs(rd.y));
  var safeY: f32 = rd.y;
  if (crossing < 0.5) {
    safeY = 1.0;
  }
  let invLen: f32 = 1.0 / len;
  // Seen across its thin axis the ribbon is only centimetres to a metre deep and
  // all but vanishes over a sunlit planet, which is exactly the chase camera's
  // view of it.  The cool gas is lifted there; edge on, and the white-hot
  // sheets from any side, are left alone.
  let breath: f32 = U.uDeflect.z;
  let face: f32 = 1.0 + U.uIgnite.w * smoothstep(0.04, 0.5, abs(rd.y));

  var hot: vec3f = vec3f(0.0);
  var cool: vec3f = vec3f(0.0);
  var tb: f32 = range.x;
  // The step count is the same for every ray: a count that follows the length
  // of the crossing shows its changes as contour lines in the glow.
  for (var i: i32 = 0; i < STEPS; i++) {
    let u: f32 = f32(i + 1) / f32(STEPS);
    var w: f32 = pow(u, bias);
    // the guard matters: (i + 1) / STEPS can land a hair above 1, and pow of a
    // negative base is NaN
    if (rd.z < 0.0) {
      w = 1.0 - pow(max(1.0 - u, 0.0), bias);
    }
    let ta: f32 = tb;
    tb = range.x + span * w;
    let dt: f32 = tb - ta;
    // a little dither hides the stepping without turning into visible grain
    let tj: f32 = ta + dt * (0.32 + 0.36 * jitter);
    let pj: vec3f = ro + rd * tj;
    let sj: f32 = pj.z - chevron(pj.x);
    if (sj < -0.35) {
      continue;
    }
    let sb: f32 = max(sj, 0.0);
    let q: f32 = min(sb * invLen, 1.0);
    let bend: vec2f = vec2f(U.uDeflect.x * side, U.uDeflect.y) * (q * q);
    let x: f32 = pj.x - bend.x;
    let yoff: f32 = bend.y - DROP * max(0.0, -x - 0.68);
    let ya: f32 = ro.y + rd.y * ta - yoff;
    let yb: f32 = ro.y + rd.y * tb - yoff;

    // What can this step add at most?  Much of the frustum is the faint skirt
    // of the envelope: those steps leave before any texture is read.
    let ylo: f32 = min(ya, yb);
    let yhi: f32 = max(ya, yb);
    let sig0: f32 = (U.uSpread.w + U.uSpread.y * sb) * (1.3 + 0.8 * U.uIgnite.y);
    let u0: f32 = max(max(ylo, -yhi), 0.0) / sig0;
    let r0: f32 = 1.0 / (1.0 + u0 * u0);
    let fade: f32 = 1.0 - smoothstep(0.62, 1.0, q);
    // The envelope has a long skirt, and a grazing ray adds it up over many
    // metres: it is faded out toward the top and bottom of the volume, so the
    // bounds never show as an edge.
    let bound: f32 = min(BY0 + ky * (pj.z - Z_NEAR), U.uBox.w + kt * (len - pj.z));
    let skirt: f32 = 1.0 - smoothstep(0.7, 1.0, abs(pj.y) / max(bound, 1e-3));
    let axial: f32 = exp(-sb * U.uDecay.y) * fade * skirt;
    let bodyOn: f32 = step(0.0008, axial * r0 * r0 * sqrt(r0));
    let sheetGap: f32 = max(max(ylo - ROW, -ROW - yhi), 0.0);
    let sheetOn: f32 = step(sj * U.uDecay.x, 13.0) * step(sheetGap, 4.4 * (SIG_A + U.uSpread.x * sb));
    if (bodyOn + sheetOn < 0.5) {
      continue;
    }

    // Injector streaks stay with the slit; the turbulence rides the flow.
    // The streamlines fan out with the plume, so the streaks are laid out in
    // the coordinate that follows them.  Vacuum flow is laminar and reads the
    // streaks only.
    let xs: f32 = x * HW / (HW + U.uSpread.z * sb);
    let n1: vec4f = noiseAt(vec2f(xs * 0.21, sb * 0.012 - U.uDeflect.w), lod);
    let rough: f32 = smoothstep(0.02, 0.5, q) * U.uFlow.z;
    var n2: vec4f = vec4f(0.5);
    var n3: vec4f = vec4f(0.5);
    if (rough > 0.004) {
      n2 = noiseAt(vec2f(xs * 0.13 + n1.b * 0.08, sb * 0.045 - U.uFlow.x), lod);
      n3 = noiseAt(vec2f(xs * 0.37 - n2.g * 0.10, sb * 0.13 - U.uFlow.y), lod);
    }

    // Standing shock cells and the ignition front both squeeze and brighten.
    // (neither exists in a steady vacuum burn)
    var cellFade: f32 = 0.0;
    var wave: f32 = 0.0;
    var node: f32 = 0.0;
    var front: f32 = 0.0;
    if (U.uShock.x + U.uIgnite.y > 0.003) {
      let cells: f32 = sb * U.uShock.y;
      cellFade = U.uShock.x * exp(-cells * 0.58);
      wave = -cos(6.2832 * cells + U.uShock.z);
      node = sq(0.5 + 0.5 * wave);
      front = U.uIgnite.y * exp(-sq((sb - U.uIgnite.x) / U.uIgnite.z));
    }
    let squeeze: f32 = (1.0 - 0.26 * cellFade * wave) * (1.0 + 0.7 * front);
    let surge: f32 = (1.0 + cellFade * (1.7 * node - 0.4)) * (1.0 + 2.5 * front);
    let eddy: f32 = mix(1.0, 0.18 + 3.3 * n2.g * n3.r, rough);
    let ray: f32 = smoothstep(0.35, 0.95, n1.r);
    let streak: f32 = 0.35 + 2.6 * ray * ray;

    // ---- body: the merged envelope
    if (bodyOn > 0.5) {
      let sigB: f32 = (U.uSpread.w + U.uSpread.y * sb) * squeeze * (1.0 + rough * (n2.g - 0.5));
      let edgeB: f32 = 0.10 + U.uSpread.z * sb;
      // in air the shear layer at the two ends of the slit ruffles
      let ax: f32 = abs(x) + rough * (n3.g - 0.5) * 3.0 * edgeB;
      // flat across the slit near the exit, rounding off as the edges diffuse
      let shoulder: f32 = 1.0 - smoothstep(HW - 2.2 * edgeB, HW + 1.7 * edgeB, ax);
      let insideB: f32 = shoulder * mix(1.0, 0.55 + 0.45 * shoulder, smoothstep(0.0, 0.5, q));
      let streakB: f32 = mix(1.0, streak, U.uFlow.w * (1.0 - 0.4 * smoothstep(0.2, 0.9, q)));
      let amountB: f32 = (U.uSpread.w / sigB) * insideB * smoothstep(-0.05, 0.12, sj)
        * axial * (1.0 + 1.8 * exp(-sb * U.uDecay.x * 0.6)) * eddy * streakB * surge * breath;
      let rim: f32 = smoothstep(HW - 2.5 * edgeB - 0.25, HW + edgeB, ax);
      let aged: f32 = clamp(smoothstep(0.04, 0.62, q) + 0.45 * rim, 0.0, 1.0);
      let colB: vec3f = mix(U.uColBody.rgb, U.uColTail.rgb, aged);
      cool += colB * (amountB * face * sheetMean(ya / sigB, yb / sigB) * dt * U.uDecay.w);
      // each standing shock reheats the middle of the ribbon: the white beads
      if (cellFade > 0.02) {
        let sigN: f32 = 0.55 * sigB;
        hot += U.uColCore.rgb * (amountB * cellFade * sq(node * node) * shoulder * 0.8
          * sheetMean(ya / sigN, yb / sigN) * dt * U.uDecay.w);
      }
    }

    // ---- sheets: one hot layer per slit, shaded where the ray meets it
    if (sheetOn > 0.5) {
      // Downstream the three sheets have run into one another: the outer two
      // hand their light to the middle one, which widens to cover all three.
      let merge: f32 = smoothstep(0.8, 1.6, (SIG_A + U.uSpread.x * sb) / ROW);
      for (var r: i32 = -1; r <= 1; r++) {
        var share: f32 = 1.0 - merge;
        var widen: f32 = 0.0;
        if (r == 0) {
          share = 1.0 + 2.0 * merge;
          widen = 0.667 * merge * ROW * ROW;
        }
        if (share < 0.002) {
          continue;
        }
        let yk: f32 = f32(r) * ROW;
        var tk: f32 = tj;
        if (crossing > 0.5) {
          tk = clamp((yk + yoff - ro.y) / safeY, ta, tb);
        }
        let pk: vec3f = ro + rd * tk;
        let sk: f32 = pk.z - chevron(pk.x) - RAKE * yk;
        let sa: f32 = max(sk, 0.0);
        let sigA: f32 = sqrt(sq((SIG_A + U.uSpread.x * sa) * squeeze) + widen);
        let edgeA: f32 = 0.02 + 0.6 * U.uSpread.z * sa;
        let xk: f32 = abs(pk.x - bend.x);
        let insideA: f32 = 1.0 - smoothstep(HW - edgeA, HW + edgeA, xk);
        // The gas stops glowing white long before the sheet itself is gone.
        let heat: f32 = exp(-sa * U.uDecay.x * 2.0);
        let dense: f32 = exp(-sa * U.uDecay.x * 0.4);
        let streakA: f32 = mix(1.0, streak, U.uFlow.w);
        let amountA: f32 = share * (SIG_A / sigA) * insideA * smoothstep(0.0, 0.06, sk) * streakA * surge * breath
          * sheetMean((ya - yk) / sigA, (yb - yk) / sigA) * dt * U.uDecay.z;
        hot += U.uColCore.rgb * (amountA * heat);
        // once cooled, a sheet is torn up by the same eddies as the envelope
        cool += U.uColBody.rgb * (amountA * (dense - heat) * U.uColCore.a * eddy * face);
      }
    }
  }

  // Thick columns saturate instead of clipping: the envelope keeps its hue, the
  // core runs out of colour and goes white.
  let ceiling: f32 = U.uShock.w;
  let coolPeak: f32 = max(cool.r, max(cool.g, cool.b));
  let coolShaped: vec3f = cool / (1.0 + coolPeak / U.uColTail.a);
  let hotShaped: vec3f = hot / (vec3f(1.0) + hot / ceiling);
  let shaped: vec3f = coolShaped + hotShaped;
  // Glowing gas also veils what is behind it, so the plume keeps its colour
  // over bright cloud instead of adding up to white.
  let veil: f32 = max(coolShaped.r, max(coolShaped.g, coolShaped.b)) / U.uColTail.a
    + max(hotShaped.r, max(hotShaped.g, hotShaped.b)) / ceiling;
  let alpha: f32 = min(0.82, 1.0 - exp(-veil * U.uColBody.a));
  return vec4f(shaped, alpha);
}
`;

const TYPES = { f32: 'float', i32: 'int', bool: 'bool', vec2f: 'vec2', vec3f: 'vec3', vec4f: 'vec4' };

/** Translate the restricted WGSL above to GLSL ES 3.00. */
export function toGLSL(source) {
  const type = (name) => {
    if (!TYPES[name]) throw new Error(`exhaust shader: no GLSL type for ${name}`);
    return TYPES[name];
  };
  const code = source
    .replace(/\bconst\s+(\w+)\s*:\s*(\w+)\s*=/g, (_, name, t) => `const ${type(t)} ${name} =`)
    .replace(/\bfn\s+(\w+)\s*\(([^)]*)\)\s*->\s*(\w+)\s*\{/g, (_, name, params, result) => {
      const list = params.split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
        const [n, t] = p.split(':').map((part) => part.trim());
        return `${type(t)} ${n}`;
      });
      return `${type(result)} ${name}(${list.join(', ')}) {`;
    })
    .replace(/\b(?:let|var)\s+(\w+)\s*:\s*(\w+)\s*=/g, (_, name, t) => `${type(t)} ${name} =`)
    .replace(/\bvec([234])f\(/g, 'vec$1(')
    .replace(/\bf32\(/g, 'float(')
    .replace(/\bi32\(/g, 'int(')
    .replace(/\binverseSqrt\(/g, 'inversesqrt(')
    .replace(/\bU\./g, '');
  const stray = /\b(?:let|var|fn)\b|\bselect\(|:\s*(?:f32|i32|vec[234]f)\b/.exec(code);
  if (stray) throw new Error(`exhaust shader: untranslated WGSL near "${code.slice(stray.index, stray.index + 40)}"`);
  return code;
}
