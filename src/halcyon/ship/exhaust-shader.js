// The gas of the HALCYON VII drives (WGSL).
//
// Each nacelle ends in a bay with three recessed slits, 2 m wide and 9 cm tall,
// parted by thin flow guides into six cells and opening through bells into one
// mouth.  The ray is followed through that:
//
//   jets    one per slit, near the ship.  White hot in the throat, filling the
//           bell to its walls, cooling as it opens.  The guides leave wakes in
//           it; past the lips, air folds it into a lattice of crossing shocks,
//           and in vacuum the neighbours meet in bright seams.
//   body    the one stream they become a metre or two aft: the coloured ribbon.
//   metal   where the ray ends on the bay itself: the cells seen through the
//           slits, and the bells, that glow for as long as they are hot.
//
// A jet is centimetres thick where a step is decimetres long, so its profile
// across the thin axis is integrated in closed form over every step.  Along the
// flow, how much gas there is comes from what its cell did when that gas left
// the slit (exhaust-cells.js).
import { EXHAUST_SHAPE as S, CHEVRON } from './exhaust-shape.js';
import { CELLS, COUNT, DEPTH, RATE, ROWS, WIDTH } from './exhaust-cells.js';

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** Uniform block, in declaration order: [name, wgslType]. */
export const EXHAUST_LAYOUT = [
  ['uBox', 'vec4f'],      // far half width, far half height, length, half height of the tapered end
  ['uFlow', 'vec4f'],     // 1 / speed of a change, moment not yet kept, air, thrust
  ['uJet', 'vec4f'],      // 1 / length, fan, edge softness, lattice
  ['uBody', 'vec4f'],     // 1 / length, spread, side spread, gain
  ['uShock', 'vec4f'],    // amplitude, 1 / cell length, flutter, turbulence
  ['uDrift', 'vec4f'],    // three scrolls of the noise, face-on gain
  ['uBend', 'vec4f'],     // x, y at the far end; veil; brightness
  ['uMetal', 'vec4f'],    // heat of the bells, frame of the dither, haze, copy of the background per pixel
];

export const EXHAUST_SHAPE_FN = /* wgsl */`
const HW: f32 = ${f(S.halfWidth)};
const ROW: f32 = ${f(S.rowPitch)};
const RAKE: f32 = ${f(S.rowRake)};
const DROP: f32 = ${f(S.inboardDrop)};
const OUTER_DROP: f32 = ${f(S.outboardDrop)};
const SLIT: f32 = ${f(S.slitHalf)};
const BELL: f32 = ${f(S.bellDepth)};
const BELL_HALF: f32 = ${f(S.bellHalf)};
const GUIDE: f32 = ${f(S.guide)};
const CELL: f32 = ${f(S.cell)};
const NEAR: f32 = ${f(S.near)};
const Z_NEAR: f32 = ${f(S.nearZ)};
const BX0: f32 = ${f(S.nearHalfX)};
const BY0: f32 = ${f(S.nearHalfY)};
const TAPER: f32 = ${f(S.taper)};

fn chevron(x: f32) -> f32 {
  return min(min(${f(CHEVRON[0][0])} + ${f(CHEVRON[0][1])} * (x - ${f(CHEVRON[0][2])}),
    ${f(CHEVRON[1][1])} * (x - ${f(CHEVRON[1][2])})), ${f(CHEVRON[2][1])} * (x - ${f(CHEVRON[2][2])}));
}
fn dip(x: f32) -> f32 {
  return DROP * max(0.0, -x - 0.68) + OUTER_DROP * max(0.0, x - 0.31);
}
`;

/** Expects U, noiseAt(vec3f, lod) and flowAt(uv) from the pipeline. */
export const EXHAUST_CORE = /* wgsl */`
// The mip of the noise that one step of a ray averages over (its grain is 64 to the unit).
fn stepLod(step: vec3f) -> f32 { return clamp(log2(max(length(step) * 64.0, 0.01)) - 1.0, -2.0, 5.0); }
const JET_STEPS = 26;
const BODY_STEPS = 24;
fn sq(x: f32) -> f32 { return x * x; }

// Clip the interval against one face of the frustum: a + b t <= 0.
fn clipFace(range: vec2f, a: f32, b: f32) -> vec2f {
  var r = range;
  if (b > 1e-6) { r.y = min(r.y, -a / b); }
  else if (b < -1e-6) { r.x = max(r.x, -a / b); }
  else if (a > 0.0) { r.y = -1.0; }
  return r;
}

// A slab of gas from -half to half with an edge this soft, along a step that
// climbs from ya to yb: the exact integral, however thin the slab.
fn slab(half: f32, soft: f32, ya: f32, yb: f32, dt: f32) -> f32 {
  let k = 1.0 / soft;
  let climb = yb - ya;
  if (abs(climb) < 0.004) {
    let y = 0.5 * (ya + yb);
    let a = (y + half) * k; let b = (y - half) * k;
    return 0.5 * dt * (a * inverseSqrt(1.0 + a * a) - b * inverseSqrt(1.0 + b * b));
  }
  let r = sqrt(1.0 + sq4((vec4f(yb, yb, ya, ya) + vec4f(half, -half, half, -half)) * k));
  return 0.5 * soft * dt / climb * (r.x - r.y - r.z + r.w);
}
fn sq4(x: vec4f) -> vec4f { return x * x; }

// What the cell at this place did when the gas now s metres aft left it:
// flow, richness, spark.  Past the guides the cells run into one another.
fn cellFlow(first: f32, x: f32, s: f32) -> vec3f {
  let place = clamp((x - GUIDE) / CELL + 1.0, 0.0, 5.999);
  let blur = clamp(s * 0.8, 0.12, 1.0);
  let whole = floor(place); let part = place - whole;
  let across = clamp(whole + 0.5 + (smoothstep(0.5 - 0.5 * blur, 0.5 + 0.5 * blur, abs(part - 0.5)) * 0.5) * sign(part - 0.5), 0.5, 5.5);
  let then = (max(s, 0.0) * U.uFlow.x + U.uFlow.y) * ${f(RATE)};
  return flowAt(vec2f((first + across) / ${f(WIDTH)}, (then + 0.5) / ${f(DEPTH)})).xyz;
}
fn rowFirst(row: f32, side: f32) -> f32 { return (select(0.0, 1.0, side < 0.0) * ${f(ROWS)} + row + 1.0) * ${f(CELLS)}; }

// A line at every whole number.
fn ridge(q: f32, wide: f32) -> f32 {
  let d = abs(fract(q + 0.5) - 0.5) / wide;
  return exp(-d * d);
}

// A front at every whole number: it stands sharp against the stream and trails off after.
fn front(q: f32, sharp: f32, trail: f32) -> f32 {
  let d = fract(q + 0.5) - 0.5;
  return select(exp(-d / trail), exp(-sq(d / sharp)), d < 0.0);
}

// Colour of metal at a heat of 0..1: nothing, dull red, orange, straw.
fn incandescence(heat: f32) -> vec3f {
  let h = clamp(heat, 0.0, 1.2);
  return vec3f(3.2, 1.55, 0.50) * vec3f(pow(h, 3.2), pow(h, 4.5), pow(h, 8.0));
}

struct Gas {
  light: vec3f,
  veil: f32,
  heat: f32,       // hot gas along the ray, lit or not
  at: f32,         // and how far off, on the mean
}

fn exhaustGas(ro: vec3f, rd: vec3f, solid: f32, pixel: vec2f, detail: f32, side: f32) -> Gas {
  var out: Gas;
  let len = U.uBox.z;
  let kx = (U.uBox.x - BX0) / (len - Z_NEAR);
  let ky = (U.uBox.y - BY0) / (len - Z_NEAR);
  let zm = TAPER * len;
  let kt = (BY0 + ky * (zm - Z_NEAR) - U.uBox.w) / (len - zm);
  let cx = BX0 + kx * (ro.z - Z_NEAR);
  let cy = BY0 + ky * (ro.z - Z_NEAR);
  let ct = U.uBox.w + kt * (len - ro.z);
  var range = vec2f(0.0, 1e5);
  range = clipFace(range, Z_NEAR - ro.z, -rd.z);
  range = clipFace(range, ro.z - len, rd.z);
  range = clipFace(range, ro.x - cx, rd.x - kx * rd.z);
  range = clipFace(range, -ro.x - cx, -rd.x - kx * rd.z);
  range = clipFace(range, ro.y - cy, rd.y - ky * rd.z);
  range = clipFace(range, -ro.y - cy, -rd.y - ky * rd.z);
  range = clipFace(range, ro.y - ct, rd.y + kt * rd.z);
  range = clipFace(range, -ro.y - ct, -rd.y + kt * rd.z);
  let onMetal = solid < range.y;
  range.y = min(range.y, solid);
  if (range.y - range.x < 1e-3) { return out; }

  let air = U.uFlow.z;
  let jitter = fract(52.9829189 * fract(dot(pixel + 5.588238 * U.uMetal.y, vec2f(0.06711056, 0.00583715)))) - 0.5;
  // Seen across its thin axis the ribbon all but vanishes over a sunlit planet,
  // which is exactly the chase camera's view of it.
  // Up close there is nothing to make up for: it is thin gas.
  let axial = sq(rd.z);
  let along = (1.0 - air) * axial * smoothstep(12.0, 22.0, length(ro));
  let face = (1.0 + U.uDrift.w * smoothstep(0.04, 0.5, abs(rd.y)) * smoothstep(9.0, 26.0, length(ro))) * (1.0 + 0.9 * along);
  // Nor is it light in the eye that hangs in it.
  let thin = mix(mix(0.95, 0.42, air), 1.0, smoothstep(5.0, 20.0, length(ro)));
  let first = f32(select(${COUNT}, ${COUNT + CELLS}, side < 0.0));
  var hot = vec3f(0.0); var young = 0.0; var aged = 0.0; var burnt = 0.0; var weight = 1e-5;

  // The part near the ship, where there are jets to be seen, and the rest.
  let toNear = (NEAR - ro.z) / select(rd.z, 1e-6, abs(rd.z) < 1e-6);
  let inNear = ro.z + rd.z * range.x < NEAR;
  var split = range.y;
  if (toNear > range.x && toNear < range.y) { split = toNear; }
  for (var leg = 0; leg < 2; leg++) {
    let t0 = select(range.x, split, leg == 1);
    let t1 = select(split, range.y, leg == 1);
    if (t1 - t0 < 1e-4) { continue; }
    let close = (leg == 0) == inNear;
    // a look down the stream crosses all of it: more of them, or the dither shows
    let steps = i32(f32(select(BODY_STEPS, JET_STEPS, close)) * (1.0 + 0.7 * axial));
    var tb = t0;
    for (var i = 1; i <= steps; i++) {
      // Along the stream, spend the steps where the light is: toward the slits.
      var u = f32(i) / f32(steps);
      if (rd.z < 0.0) { u = 1.0 - mix(1.0 - u, pow(1.0 - u, 2.3), axial); }
      else { u = mix(u, pow(u, 2.3), axial); }
      let ta = tb;
      tb = t0 + (t1 - t0) * u;
      let dt = tb - ta;
      let t = ta + dt * (0.5 + jitter);
      let p = ro + rd * t;
      let within = clamp(p.x, -1.2, 1.2);
      let s = p.z - chevron(within);
      if (s < -0.16) { continue; }
      let q = clamp(s / len, 0.0, 1.0);
      let bend = vec2f(U.uBend.x * side, U.uBend.y) * (q * q);
      let x = p.x - bend.x; let ax = abs(x);
      let rise = dip(within) * (1.0 - smoothstep(0.0, 6.0, s)) - bend.y;
      let ya = ro.y + rd.y * ta + rise; let yb = ro.y + rd.y * tb + rise; let y = 0.5 * (ya + yb);
      let edge = 1.0 - smoothstep(0.80, 1.0, max(ax / (BX0 + kx * (p.z - Z_NEAR)), abs(p.y) / min(BY0 + ky * (p.z - Z_NEAR), U.uBox.w + kt * (len - p.z))));
      if (edge <= 0.0) { continue; }
      let bound = 0.92 + s * (0.11 + 1.3 * U.uBody.y + 0.8 * U.uJet.z);
      if (min(abs(ya), abs(yb)) > bound && ya * yb > 0.0) { continue; }

      // Eddies.  They grow with the distance from the lips and are stretched
      // along the flow, as an eye that cannot follow them sees them.
      let lod = clamp(log2(max(detail * t, 0.004) * 90.0), 0.0, 5.0);
      // Nor finer than one step of the ray can tell apart, or the dither shows as a net.
      let n = noiseAt(vec3f(p.x * 0.42 + 0.31 * side, p.y * 0.42, p.z * 0.115 - U.uDrift.x), max(lod - 1.5, stepLod(rd * dt * vec3f(0.42, 0.42, 0.115))));
      let m = noiseAt(vec3f(p.x * 1.35 + n.b * 0.20, p.y * 1.35, p.z * 0.30 - U.uDrift.y + 0.4 * side), max(lod, stepLod(rd * dt * vec3f(1.35, 1.35, 0.30))));
      let rough = U.uShock.w * smoothstep(0.10, 2.6 + 3.0 * (1.0 - air), s);
      let lump = (n.g - 0.5) * 1.7 + (m.r - 0.5) * 1.1;

      // ---- body
      // A core of burning gas, that shocks stand in while there is air to hold it, and
      // round it the layer where it tears at that air: sharp at first, then in rags.
      let grow = smoothstep(0.05, mix(3.2, 1.1, air), s);
      let bodyFlow = cellFlow(first, x, s);
      let level = bodyFlow.x;
      if (grow > 0.0 && level > 1e-4) {
        let burn = pow(min(level, 1.6), 1.35);
        let cells = s * U.uShock.y;
        let shocked = U.uShock.x * exp(-cells * 0.30) * smoothstep(0.25, 0.8, s);
        let beat = cells + U.uShock.z * 0.16;
        // standing shocks squeeze the stream as they cross it
        let squeeze = 1.0 - 0.20 * shocked * cos(6.2832 * beat);
        // a blade, that draws in to its end
        let draw = 1.0 - mix(0.80, 0.46, air) * pow(q, mix(0.85, 1.4, air));
        let heart = (mix(0.58, 0.30, smoothstep(0.0, 7.0, s)) + 0.25 * U.uBody.y * s) * squeeze * draw;
        let skin = (ROW + 0.5 * BELL_HALF + U.uBody.y * s) * mix(1.0, squeeze, 0.6) * draw * (1.0 + rough * 0.45 * lump);
        let wide = (HW + 0.03 + U.uBody.z * s) * draw;
        let ex = 0.04 + 0.034 * s;
        let ragged = ax + rough * lump * (0.12 + 0.09 * s);
        let across = 1.0 - smoothstep(wide - ex, wide + 1.2 * ex, ragged);
        let inside = slab(heart, 0.035 + 0.30 * U.uJet.z * s, ya, yb, dt) / (2.0 * heart);
        let whole = slab(skin, 0.04 + 0.42 * U.uJet.z * s, ya, yb, dt) / (2.0 * skin);
        let close1 = 1.0 - smoothstep(0.70, 1.0, q);
        let fade = exp(-s * U.uBody.x) * close1;                 // the core burns out first
        let last = exp(-s * U.uBody.x * mix(0.72, 0.50, air)) * close1;
        if (across > 1e-3 && across * whole * last * U.uBody.w > 1e-4 * dt) {
          let xs = x * HW / wide;
          // threads drawn out by the guides, kept by the flow
          let strand = noiseAt(vec3f(xs * 2.3, y / skin * 0.35, p.z * 0.02 - U.uDrift.z), max(lod - 1.0, stepLod(rd * dt * vec3f(2.3, 0.35 / skin, 0.02))));
          let thread = clamp(4.6 * (strand.b * 0.65 + strand.a * 0.55 - 0.40), 0.04, 3.2);
          // and close by, the hair of it: far finer than any eddy
          let nigh = 1.0 - smoothstep(7.0, 30.0, t);
          var hair = 1.0;
          if (nigh > 0.0) {
            let stride = stepLod(rd * dt * vec3f(6.1, 1.15 / skin, 0.06));
            let w = noiseAt(vec3f(xs * 6.1 + n.b * 0.12, y / skin * 1.15 + m.b * 0.05, p.z * 0.06 - U.uDrift.z * 3.0), max(lod - 0.5, stride));
            hair = mix(1.0, clamp(0.10 + 3.6 * (w.b * 0.65 + w.a * 0.55 - 0.32), 0.05, 3.0), nigh * (1.0 - smoothstep(2.5, 4.5, stride)));
          }
          // what the air has torn out of it: less and less is left whole
          let torn = m.r * 0.55 + n.g * 0.30 + m.g * 0.25;
          let bite = U.uShock.w * smoothstep(0.02, 0.75, q);
          let rags = mix(1.0, smoothstep(0.10 + 0.62 * bite, 0.34 + 0.62 * bite, torn) * 1.7, min(1.0, rough * 1.5));
          // and no fire burns evenly: surges run down it
          let surge = 0.62 + 0.95 * noiseAt(vec3f(0.21 * side, x * 0.05, p.z * 0.085 - U.uDrift.y * 2.0), 0.0).r;
          let shown = grow * edge * U.uBody.w * burn * face * thin * surge * smoothstep(0.1, 3.0, t);
          // the shocks cross on the axis and heat it there: a chain of lenses, white in the middle
          var knot = 0.0; var hush = 1.0;
          if (shocked > 0.01) {
            let v = abs(y) / heart;
            let a = beat + (0.05 + 0.13 * smoothstep(3.0, 14.0, s)) * lump * rough;
            let blurred = (dt * abs(rd.z) * 0.6 + detail * t * 1.5) * U.uShock.y;
            let sharp = max(0.020 + 0.03 * v, blurred);
            let trail = 0.050 + 0.06 * v + sharp;
            let cross1 = front(a + 0.42 * v, sharp, trail); let cross2 = front(a - 0.42 * v, sharp, trail);
            let lens = 1.25 * exp(-3.6 * fract(a)) * smoothstep(0.0, 0.10 + 0.012 * s + sharp, fract(a)) * exp(-3.0 * v * v);
            let lateral = 1.0 - smoothstep(0.50 * wide, 0.96 * wide, ax);
            knot = shocked * lateral * (0.55 * (cross1 + cross2) + 2.2 * cross1 * cross2 + 1.6 * lens);
            // between them it has run cold
            hush = 1.0 - 0.62 * shocked * smoothstep(0.25, 0.75, fract(a)) * (1.0 - smoothstep(0.90, 1.0, fract(a)));
          }
          // With nothing to mix with it keeps the grain it left the slits with: three sheets, each of threads.
          let sheet = mix(0.18 + 1.75 * exp(-sq((abs(fract(y / (ROW * (1.0 + 0.10 * s)) + 0.5) - 0.5)) / 0.20)), 1.0, max(air, smoothstep(2.0, 9.0, s) * 0.6));
          let grain = mix(thread * thread * 0.75, mix(thread, 1.0, 0.22), air);
          let core = shown * across * inside * fade * grain * sheet * hair;
          let fresh = exp(-s / mix(3.4, 1.6, air));
          hot += (mix(vec3f(0.06, 0.24, 1.0), vec3f(0.40, 0.66, 1.0), fresh) * hush * (0.75 + 1.2 * fresh) + vec3f(0.72, 0.84, 1.0) * knot * 2.6) * core * mix(1.0, rags, 0.35);
          let rim = max(whole - 0.55 * inside, 0.0);
          let gas = shown * across * rim * last * rags * mix(grain, 1.0, 0.12) * mix(hair, 1.0, 0.4) * mix(0.55, 1.3, air);
          let old = clamp(smoothstep(0.02, 0.50, q) + 0.4 * smoothstep(wide - 2.4 * ex - 0.2, wide + ex, ragged), 0.0, 1.0);
          young += gas * (1.0 - old); aged += gas * old; burnt += gas * bodyFlow.y;
          let warm = across * whole * grow * level * 2.0;
          out.heat += warm; weight += warm; out.at += warm * t;
        }
      }
      // heat outlives the light, and swells
      if (air > 0.05) {
        let half = 0.75 + 0.05 * s;
        let warm = slab(half, 0.25 + 0.05 * s, ya, yb, dt) * (1.0 - smoothstep(HW, HW + 0.35 + 0.08 * s, ax)) * smoothstep(0.0, 0.3, s) * exp(-1.6 * q) * min(1.0, level * 4.0) * 0.45;
        out.heat += warm; weight += warm; out.at += warm * t;
      }
      if (!close || ax > HW + 0.5) { continue; }

      // ---- jets
      for (var k = -1; k <= 1; k++) {
        let row = f32(k);
        let r = s - RAKE * row * ROW;
        if (r < -0.02 || r > NEAR) { continue; }
        // the gas fills its bell and leaves along the walls
        let open = clamp(r / BELL, 0.0, 1.0);
        let out1 = max(0.0, r - BELL);
        let half = (SLIT + (BELL_HALF - SLIT) * open * (1.5 - 0.5 * open)) + U.uJet.y * out1 + rough * lump * 0.10;
        let soft = 0.010 + U.uJet.z * (0.10 * open + out1);
        let y0 = ya - row * ROW; let y1 = yb - row * ROW;
        // (a soft edge never quite ends, but this far out no more than a thousandth of it is left)
        if (y0 * y1 > 0.0 && min(abs(y0), abs(y1)) > half + 14.0 * soft) { continue; }
        let filled = slab(max(half, 0.01), soft, y0, y1, dt);
        if (filled < 1e-5 + 0.0015 * dt) { continue; }
        let flow = cellFlow(rowFirst(row, side), x, r);
        if (flow.x < 1e-4) { continue; }
        let core = slab(half * 0.42, soft * 0.6 + 0.006, y0, y1, dt);
        // the guides: a gap behind each, that closes; then the seam where the two sides meet
        let off = abs(fract((x - GUIDE) / CELL + 0.5) - 0.5) * CELL;
        let inner = 1.0 - smoothstep(HW - 0.20, HW - 0.12, ax);
        let gap = 1.0 - 0.88 * inner * exp(-r / 0.30) * (1.0 - smoothstep(0.004 + 0.012 * r, 0.020 + 0.10 * r, off));
        let seam = inner * exp(-sq(off / (0.008 + 0.020 * r))) * smoothstep(0.08, 0.5, r) * exp(-r / 1.7);
        let ex = 0.012 + 0.07 * r;
        let ends = 1.0 - smoothstep(HW + U.uBody.z * r - ex, HW + U.uBody.z * r + ex, ax + rough * lump * 0.15);
        // crossing shocks, from the guides and from the lips of the bells
        var mesh = 0.0;
        if (U.uJet.w > 0.01) {
          let run = r * 0.62;
          let wide = 0.045 + 0.075 * min(r, 1.0);
          let g = (x - GUIDE) / CELL; let v = y / ROW - 0.5;
          let gx = vec2f(ridge(g + run / CELL * 0.62, wide), ridge(g - run / CELL * 0.62, wide));
          let gy = vec2f(ridge(v + run / ROW, wide), ridge(v - run / ROW, wide));
          mesh = U.uJet.w * exp(-r / (0.85 + 1.3 * U.uFlow.w)) * smoothstep(0.10, 0.30, r)
            * (0.55 * (gx.x + gx.y) * inner + 1.0 * (gy.x + gy.y) + 1.6 * gx.x * gx.y * inner + 3.4 * gy.x * gy.y - 0.55);
        }
        // in vacuum the rows meet midway, in flat bright seams of their own
        let between = (1.0 - air) * exp(-sq((abs(fract(y / ROW) - 0.5) * ROW) / (0.012 + 0.03 * r))) * smoothstep(0.35, 1.0, r) * exp(-r / 2.0);
        let throat = exp(-r / 0.045); let bell = exp(-r / 0.21);
        let tail = exp(-r * U.uJet.x) * sq(1.0 - r / NEAR) * (1.0 + 2.0 * r / NEAR);
        // threads: what each hole of the injector sends down the stream
        let fine = noiseAt(vec3f(x * 2.9 / (1.0 + U.uJet.y * out1), (y0 + y1) * 0.55 + row * 0.37, p.z * 0.045 - U.uDrift.z * 3.0), lod - 1.0);
        let thread = clamp(0.30 + 2.6 * (fine.b * 0.65 + fine.a * 0.55 - 0.32), 0.12, 2.4);
        let grain = mix(1.0, thread * (0.62 + 0.76 * m.r), smoothstep(0.02, 0.35, r));
        let dense = SLIT / max(half, SLIT);
        let amount = pow(min(flow.x, 1.6), 1.25) * gap * ends * edge * grain;
        // white in the throat, ice in the bell, blue beyond
        let bright = vec3f(1.0, 0.94, 0.86) * (throat * 20.0 * filled)
          + vec3f(0.48, 0.76, 1.0) * (bell * 4.2 * core)
          + vec3f(0.16, 0.50, 1.0) * (bell * 1.0 * filled + tail * dense * 15.0 * core)
          + vec3f(0.05, 0.27, 1.0) * (tail * dense * 13.0 * filled);
        let lines = vec3f(0.40, 0.72, 1.0) * tail * dense * filled * (max(0.0, mesh) * 17.0 + seam * mix(14.0, 4.0, air) + between * 12.0);
        // a cell that has just caught burns rich: pale straw into violet
        let tint = mix(vec3f(1.0), vec3f(1.55, 0.92, 0.62), flow.y * 0.8);
        hot += (bright * max(0.25, 1.0 + 0.5 * mesh) + lines) * tint * amount;
        let warm = filled * tail * flow.x * 2.0;
        out.heat += warm; weight += warm; out.at += warm * t;
      }
    }
  }
  out.at = select(range.x, out.at / weight, weight > 2e-5);
  // Looked at from behind, a whole stream lies in every ray. It thickens in
  // colour rather than burning out to a white slab.
  hot *= mix(vec3f(1.0), vec3f(0.50, 0.76, 1.08), 0.85 * axial);
  hot /= 1.0 + max(hot.r, max(hot.g, hot.b)) / mix(60.0, 3.6, axial);

  // ---- where the ray ends in the bay
  if (!onMetal && rd.z < 0.0) {
    // past the ends of the bells one looks between them, into the hot frame behind
    let p = ro + rd * range.y;
    if (p.z < Z_NEAR + 0.02 && abs(p.x) < 1.38 && abs(p.y) < 0.96) {
      let ribs = 0.35 + 0.65 * smoothstep(0.25, 0.45, abs(fract(p.y * 7.0) - 0.5));
      hot += (incandescence(U.uMetal.x * 0.78) * 0.4 + vec3f(0.03, 0.08, 0.18) * min(cellFlow(first, p.x, 0.0).x, 1.2)) * ribs;
    }
  }
  if (onMetal) {
    let p = ro + rd * solid;
    let within = clamp(p.x, -1.2, 1.2);
    let s = p.z - chevron(within);
    let y = p.y + dip(within);
    let row = clamp(round(y / ROW), -1.0, 1.0);
    let r = s - RAKE * row * ROW;
    let up = y - row * ROW;
    let inBay = (1.0 - smoothstep(1.06, 1.30, abs(p.x))) * (1.0 - smoothstep(0.72, 0.92, abs(y))) * (1.0 - smoothstep(0.24, 0.60, r)) * smoothstep(-0.20, -0.05, r);
    if (inBay > 0.0) {
      let flow = cellFlow(rowFirst(row, side), p.x, 0.0);
      let near = cellFlow(rowFirst(row, side), p.x, 0.9).x;     // walls see the cells beside theirs
      let far = length(vec2f(max(0.0, abs(up) - SLIT), max(r, 0.0)));
      let depth = exp(-far / 0.10);
      var glow = incandescence(U.uMetal.x * (0.46 + 0.72 * depth)) * (0.75 + 0.5 * noiseAt(p * vec3f(1.7, 1.7, 1.7), 0.0).r);
      // the light of the gas on its own walls
      glow += (vec3f(0.12, 0.34, 1.0) * exp(-far / 0.10) * 1.5 + vec3f(0.018, 0.05, 0.13)) * pow(min(near, 1.3), 1.3);
      // an igniter lights only what is round it
      let cellX = (p.x - GUIDE) / CELL;
      let arc = sq((fract(cellX) - 0.5) * CELL / 0.07);
      glow += vec3f(0.42, 0.55, 1.0) * flow.z * exp(-arc * 0.5 - sq(far / 0.07)) * 0.9;
      // through the slit: the chamber behind it, and the plate of injectors at its back
      let slot = (1.0 - smoothstep(0.012, 0.030, abs(r))) * (1.0 - smoothstep(SLIT - 0.004, SLIT + 0.002, abs(up))) * (1.0 - smoothstep(HW - 0.004, HW + 0.004, abs(p.x)));
      if (slot > 0.0) {
        let deep = 0.09 / max(-rd.z, 0.30);
        let back = p + rd * deep;
        let bu = clamp(back.y + dip(within) - row * ROW, -SLIT, SLIT);
        // vanes across it, and the fire behind them, hottest along the middle
        let vane = smoothstep(0.10, 0.22, abs(fract(back.x / 0.055) - 0.5));
        let boil = noiseAt(vec3f(back.x * 1.9, row * 0.37 + U.uDrift.y * 2.0, U.uDrift.x), 0.0);
        let inlet = vane * exp(-sq(bu / (0.55 * SLIT))) * (0.55 + 0.9 * boil.r);
        let fire = min(flow.x, 1.4);
        let chamber = mix(vec3f(0.42, 0.52, 1.0), vec3f(1.0, 0.95, 0.90), smoothstep(0.15, 0.7, fire)) * (pow(fire, 1.2) * 11.0 * (0.10 + 1.25 * inlet))
          + vec3f(0.50, 0.62, 1.0) * flow.z * (0.5 * exp(-arc * 0.5) + 16.0 * exp(-arc * 5.0 - sq((up - 0.07 * (noiseAt(vec3f(p.x * 2.1, row * 0.37 + floor(flow.z * 9.0) * 0.17, floor(cellX) * 0.23), 0.0).r - 0.5)) / 0.006)));
        glow = mix(glow, chamber + incandescence(U.uMetal.x * 1.05) * (0.3 + 0.7 * inlet), slot);
      }
      hot += glow * inBay;
    }
  }

  // Blue where it burns, violet where it cools, and at the ragged end in air a breath of rose.
  let cooled = mix(vec3f(0.23, 0.11, 0.95), vec3f(0.34, 0.15, 0.92), air);
  var cool = vec3f(0.025, 0.16, 1.0) * young + cooled * aged;
  cool = mix(cool, vec3f(0.95, 0.55, 0.42) * (young + aged), clamp(burnt / max(young + aged, 1e-4), 0.0, 1.0) * 0.55);
  // Thick columns saturate instead of clipping, so the envelope keeps its hue.
  let peak = max(cool.r, max(cool.g, cool.b));
  cool /= 1.0 + peak / ((2.2 + 1.6 * U.uFlow.w) * (1.0 + 0.8 * along));
  hot /= 1.0 + max(hot.r, max(hot.g, hot.b)) / 22.0;
  hot *= mix(vec3f(0.55, 0.82, 1.10), vec3f(1.0), smoothstep(0.6, 8.0, hot.b));
  out.light = (cool + hot) * U.uBend.w;
  // Glowing gas also veils what is behind it, so the plume keeps its colour
  // over bright cloud instead of adding up to white.
  out.veil = min(0.55, 1.0 - exp(-(max(cool.r, max(cool.g, cool.b)) * 0.30 + min(1.2, max(hot.r, hot.b) * 0.10)) * U.uBend.z));
  return out;
}
`;
