// A tree the ship has struck, as its own shader sees it: a row of the table
// that src/vegetation/tree-strikes.js keeps, reached by the number the
// placement shader left in the instance's last lane. Trees nothing has
// happened to carry a positive number there and pay for one comparison.
import { HULL_LOFT, HULL_WING, RAMP_HALF, RAMP_HINGE } from '../../../vegetation/ship-hull-shape.js';
import { CAR_BOXES, CAR_ROOM } from '../../../vegetation/car-hull-shape.js';

const num = (x) => x.toFixed(3), vec = (v) => `vec4f(${v.map(num).join(', ')})`;
// a corner of one of the car's boxes, low or high
const vec3 = ([w, low, high, front, back], k) => `vec3f(${(k ? [w, high, back] : [-w, low, front]).map(num).join(', ')})`;

// for the uniforms of whoever includes this
export const STRIKE_LAYOUT = [
  // which of its two poses each row was last given
  ['uStrikeTurn', 'f32'],
  // where the hull is (w: 1 if there is one, and the metres its ramp lies out behind it) and how it is turned
  ['uHullAt', 'vec4f'],
  ['uHullTurn', 'vec4f'],
  // and the same of the car
  ['uCarAt', 'vec4f'],
  ['uCarTurn', 'vec4f'],
  // the wind it stands on: the place under it and how far that reaches, and how hard it blows
  ['uDownwash', 'vec4f'],
  ['uDownwashPush', 'f32'],
];

// whether a place in the car's own frame is inside her cab
export const CAR_ROOM_WGSL = /* wgsl */`
fn carRoom(p: vec3f) -> bool {
  return abs(p.x) < ${num(CAR_ROOM.half)} && p.y > ${num(CAR_ROOM.floor)} && p.y < ${num(CAR_ROOM.roof)} && p.z < ${num(CAR_ROOM.back)}
    && p.z > ${num(CAR_ROOM.foot)} + ${num(CAR_ROOM.rake)} * max(p.y - ${num(CAR_ROOM.sill)}, 0.0);
}
`;

export const TREE_STRIKE_WGSL = CAR_ROOM_WGSL + /* wgsl */`
struct Struck {
  row: i32,          // -1: nothing has happened to it
  part: i32,         // 0 what stands or went over whole, 1 the top that broke off
  kind: i32,         // 0 it stands, 1 bent, 2 over with its roots, 3 broken
  broke: f32,        // metres up its stem
  loss: f32,         // share of its leaves gone
  radius: f32,
  climb: f32,        // the ground at its foot, packed
  tall: f32,
  turn: vec4f,
  shift: vec3f,
  settle: f32,       // 1 when its crown lies on the ground, up to 2 when that was driven over
  lag: vec3f,        // where its limbs are behind the stem, metres
  thrash: f32,
  rigid: f32,        // 0 it bends from the foot, 1 it turns as a log
  whip: f32,         // thin wood bends low down
  fell: f32,         // how far over, for its roots
}
struct TreeDeform {
  at: vec3f,         // from the root, in the axes of the world
  normal: vec3f,
  cut: f32,          // metres inside what is left of it; below 0 it is gone
}

fn strikeTexel(s: Struck, k: i32) -> vec4f { return textureLoad(uStrikes, vec2i(k, s.row), 0); }

// lane: -(1 + 2 row + part)
fn struckTree(lane: f32) -> Struck {
  var s: Struck;
  s.row = -1;
  s.climb = lane;
  if (lane >= 0.0) { return s; }
  let code = i32(round(-lane)) - 1;
  s.row = code >> 1u;
  s.part = code & 1;
  let what = strikeTexel(s, 0);
  let size = strikeTexel(s, 7);
  let at = 8 + 8 * i32(U.uStrikeTurn + 0.5) + 4 * s.part;
  s.turn = strikeTexel(s, at);
  let shift = strikeTexel(s, at + 1);
  let lag = strikeTexel(s, at + 2);
  let how = strikeTexel(s, at + 3);
  s.kind = i32(what.x + 0.5); s.broke = what.y; s.loss = what.z; s.radius = what.w;
  s.climb = size.x; s.tall = size.y;
  s.shift = shift.xyz; s.settle = shift.w;
  s.lag = lag.xyz; s.thrash = lag.w;
  s.rigid = how.x; s.whip = how.y; s.fell = how.z;
  return s;
}

fn turnBy(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn axisTurn(axis: vec3f, angle: f32) -> vec4f { return vec4f(axis * sin(angle * 0.5), cos(angle * 0.5)); }

// the ground it falls on: sixteen heights along two lines, above its root
fn struckGround(s: Struck, up: vec3f, at: vec3f) -> f32 {
  let start = strikeTexel(s, 1);
  let way = strikeTexel(s, 2);
  let off = at - start.xyz;
  let across = clamp(dot(off, cross(up, way.xyz)) / way.w * 0.5 + 0.5, 0.0, 1.0);
  let along = clamp(dot(off, way.xyz) / start.w, 0.0, 1.0) * 7.0;
  let i = min(i32(along), 6);
  let a0 = strikeTexel(s, 3 + i / 4)[i % 4];
  let a1 = strikeTexel(s, 3 + (i + 1) / 4)[(i + 1) % 4];
  let b0 = strikeTexel(s, 5 + i / 4)[i % 4];
  let b1 = strikeTexel(s, 5 + (i + 1) / 4)[(i + 1) % 4];
  return mix(mix(a0, a1, along - f32(i)), mix(b0, b1, along - f32(i)), across);
}

// How far a place is outside the hull (ship-hull-shape.js), and which way out.
const LOFT = array<vec4f, ${HULL_LOFT.length}>(${HULL_LOFT.map((l) => vec(l.slice(0, 4))).join(', ')});
const CHINE = array<f32, ${HULL_LOFT.length}>(${HULL_LOFT.map((l) => l[4].toFixed(2)).join(', ')});
fn hullOut(p: vec3f) -> vec4f {
  let z = clamp(p.z, LOFT[0].x, LOFT[${HULL_LOFT.length - 1}].x);
  var i = 0;
  while (i < ${HULL_LOFT.length - 2} && z > LOFT[i + 1].x) { i++; }
  let t = (z - LOFT[i].x) / (LOFT[i + 1].x - LOFT[i].x);
  let l = mix(LOFT[i], LOFT[i + 1], t);
  let high = p.y - mix(CHINE[i], CHINE[i + 1], t);
  let tall = select(l.w, l.z, high > 0.0);
  let q = vec2f(p.x / l.y, high / tall);
  let r = max(length(q), 1e-4);
  let g = vec2f(q.x / l.y, q.y / tall) / r;
  let steep = max(length(g), 0.05);
  var d = (r - 1.0) / steep;
  var out = vec3f(g / steep, 0.0);
  if (abs(p.z - z) > 0.0) {
    let away = vec3f(out.xy * max(d, 0.0), p.z - z);
    d = length(away); out = away / max(d, 1e-5);
  }
  let side = abs(p.x);
  let flat = max(${num(HULL_WING.low)} - p.y, p.y - ${num(HULL_WING.high)});
  let plan = max(max(side - ${num(HULL_WING.half)}, p.z - ${num(HULL_WING.end)}),
    (${num(HULL_WING.lead)} + ${num(HULL_WING.sweep)} * (side - ${num(HULL_WING.root)}) - p.z) * ${num(1 / Math.hypot(1, HULL_WING.sweep))});
  let wing = length(max(vec2f(plan, flat), vec2f(0.0))) + min(max(plan, flat), 0.0);
  if (wing < d) { d = wing; out = vec3f(0.0, sign(p.y - ${num((HULL_WING.low + HULL_WING.high) / 2)}), 0.0); }
  return vec4f(out, d);
}

// Nothing of a tree is inside the ship, nor in the way over her ramp: twigs are pushed along the
// hull, and what would have to be pushed further is torn off. at: a place \`core\` under the bark,
// from where the trees are; what comes back is how far it goes, and the metres that leaves of it.
// Wood gives by a metre and a half. The corners of a leaf (or of the picture of a twig) would each
// be sent their own way by that, and drawn out into a ribbon: they give little, and are cut off.
fn offShip(at: vec3f, core: f32, leaf: f32) -> vec4f {
  var out = vec4f(0.0, 0.0, 0.0, 1000.0);
  let off = at - U.uHullAt.xyz;
  if (U.uHullAt.w < 0.5 || dot(off, off) > 800.0) { return out; }
  let place = turnBy(vec4f(-U.uHullTurn.xyz, U.uHullTurn.w), off);
  let hull = hullOut(place);
  let inside = 0.12 + core - hull.w;
  let gives = mix(1.5, 0.4, leaf);
  if (inside > 0.0) { out = vec4f(hull.xyz * min(inside, gives), gives - inside); }
  let long = U.uHullAt.w - 1.0;
  if (long > 0.5) {
    let side = ${num(RAMP_HALF + 0.35)} + core - abs(place.x);
    let deep = min(side, min(min(place.z - ${num(RAMP_HINGE[1])}, ${num(RAMP_HINGE[1] + 1.2)} + long - place.z), 2.9 + core - place.y));
    // (over the ramp nothing is pushed: it would be parted to both sides, and pulled in two)
    if (deep > -1.0) { out.w = min(out.w, 0.2 - deep); }
  }
  return vec4f(turnBy(U.uHullTurn, out.xyz), out.w);
}

// The car, a box on a box: how far off her skin a place is, below 0 inside.
fn carOut(p: vec3f) -> f32 {
  var best = 1e3;
  for (var i = 0; i < 2; i++) {
    let low = select(${vec3(CAR_BOXES[1], 0)}, ${vec3(CAR_BOXES[0], 0)}, i == 0);
    let high = select(${vec3(CAR_BOXES[1], 1)}, ${vec3(CAR_BOXES[0], 1)}, i == 0);
    let d = abs(p - 0.5 * (low + high)) - 0.5 * (high - low);
    best = min(best, max(d.x, max(d.y, d.z)));
  }
  return best;
}

// Where a point of a struck tree is now: p from the root and n, as the tree was
// grown, high along its stem and arm out from it, in metres.
fn struckVertex(s: Struck, base: vec3f, up: vec3f, p: vec3f, n: vec3f, high: f32, arm: f32, leaf: f32, flutter: f32, rand: f32) -> TreeDeform {
  var at = turnBy(s.turn, p) + s.shift;
  var stem = turnBy(s.turn, up * high) + s.shift;
  var normal = turnBy(s.turn, n);
  if (s.rigid < 1.0 && high > 0.0) {
    let half = length(s.turn.xyz);
    let lean = 2.0 * atan2(half, s.turn.w);
    let axis = s.turn.xyz / max(half, 1e-6);
    // the stem points along its lean 0.58 of the way up; below that less, above more
    var chord = 1.0 - exp(-high / (0.11 * s.tall));
    var slant = chord;
    if (s.whip < 0.5) { chord = pow(high / (0.58 * s.tall), 0.7); slant = 1.7 * chord; }
    let bent = turnBy(axisTurn(axis, lean * chord), up * high);
    let over = axisTurn(axis, min(lean * slant, 2.4));
    stem = mix(bent, stem, s.rigid);
    at = mix(bent + turnBy(over, p - up * high), at, s.rigid);
    normal = mix(turnBy(over, n), normal, s.rigid);
  }
  // limbs come after the stem that carries them, the longer the more
  let share = high / max(s.tall, 1.0);
  let limb = smoothstep(0.25, 3.2, arm) * min(arm * 0.27, 1.5) * smoothstep(0.6, 3.0, high) + 0.2 * share * share * share;
  var give = s.lag * limb;
  let beat = U.uTreeTime * (6.4 + 3.0 * fract(rand * 7.1)) + dot(p, vec3f(1.3, 1.9, 1.6));
  give += vec3f(sin(beat), sin(beat * 1.37 + 1.9), cos(beat * 0.83)) * (s.thrash * flutter * (0.05 + 0.13 * leaf) * min(limb, 1.0));
  let reach = at - stem;
  at += give - reach * min(dot(give, give) / max(2.0 * dot(reach, reach), 0.5), 0.6);
  var cut = 1000.0;
  if (s.kind == 3) {
    // Limbs that left the stem near the break went with it. (Cut at one height
    // they were sliced along their length, and what lay beyond hung in the air.)
    let near = select(0.55, 0.12, leaf > 0.5 && s.part == 1);
    cut = select(s.broke - high, high - s.broke, s.part == 1) - near * max(arm - 1.5 * s.radius, 0.0);
  }
  // What it lies on. The rod keeps the stem out of the ground; limbs and
  // leaves cannot go into it either: they are crushed to a heap beside the stem,
  // each part of the crown to a height of its own, and what stands high on the
  // other side settles. A limb is moved as a whole, by about its middle: point
  // by point its round was pressed as flat as a plank.
  let core = (1.0 - leaf) * clamp(0.3 * s.radius * (1.0 - arm / (0.36 * s.tall)), 0.03, 0.3);
  let falls = (s.kind == 3 && s.part == 1) || s.kind == 1 || s.kind == 2;
  let wood = smoothstep(1.4, 2.8, arm / max(s.radius, 0.05)) * smoothstep(0.7, 2.2, high);
  if (falls && wood > 0.0) {
    let mid = at - normal * core;
    let above = dot(mid, up) - struckGround(s, up, mid) - core;
    let deep = max(0.08 - above, 0.0);
    let grew = p - n * core;
    let heap = 0.5 + 0.5 * sin(grew.x * 1.5 + 1.4 * sin(grew.y * 0.8 + rand * 6.0)) * cos(grew.z * 1.3 + 1.2 * sin(grew.x * 0.7 - grew.y * 0.5));
    let trod = saturate(s.settle - 1.0);
    let tall = max(above - mix(1.2, 0.45, trod), 0.0);
    at += up * (((deep + (0.2 + 2.2 * heap) * (1.0 - exp(-0.4 * deep))) - tall * mix(0.24 * min(s.settle, 1.0), 0.8, trod)) * wood);
    let away = at - stem;
    let flat = away - up * dot(away, up);
    at += flat * (min(deep * 0.26, 1.2) * wood / max(length(flat), 1.0));
  }
  let aside = offShip(base + at - normal * core, core, leaf);
  at += aside.xyz; cut = min(cut, aside.w);
  if (U.uCarAt.w > 0.5) {
    let q = vec4f(-U.uCarTurn.xyz, U.uCarTurn.w);
    let thick = (1.0 - leaf) * clamp(0.5 * s.radius * (1.0 - arm / (0.36 * s.tall)), 0.02, 0.25);
    let place = turnBy(q, base + at - normal * thick - U.uCarAt.xyz);
    if (dot(place, place) < 22.0) {
      let inside = 0.05 + thick - carOut(place);
      // Wood does not fold over an edge: it begins to give before she touches it, and which way
      // it goes turns gradually from one side of her to the next. What that leaves inside her is
      // hidden by her own skin (and by inCab). Its leaves go the same way with it.
      let soft = clamp(inside + 0.35, 0.0, 0.7);
      if (soft > 0.0 && place.y > 0.2) {
        let ends = 1.5 * sign(place.z) * smoothstep(2.0, 3.2, abs(place.z)) * (1.0 - smoothstep(1.2, 1.9, place.y));
        let way = normalize(vec3f(place.x / 1.4, max(place.y - 1.1, 0.0) + 0.12, ends));
        let far = min(soft * soft / 1.4 + max(inside - 0.35, 0.0), 0.8) * smoothstep(0.2, 0.6, place.y);
        at += turnBy(U.uCarTurn, way) * (far * mix(0.75, 1.0, leaf));
        cut = min(cut, 0.8 - inside);
      }
    }
  }
  return TreeDeform(at, normalize(normal), cut);
}

// Air driven down by a hull low overhead. It rolls outward over the crowns in
// gusts, so a wood under it boils: the stems lean from it and come back, the
// limbs stream, and no two do it together.
fn washVertex(base: vec3f, up: vec3f, p: vec3f, n: vec3f, high: f32, arm: f32, leaf: f32, flutter: f32, rand: f32, tall: f32, radius: f32) -> TreeDeform {
  var out = TreeDeform(p, n, 1000.0);
  if (U.uDownwashPush < 1e-4) { return out; }
  var off = base - U.uDownwash.xyz;
  off -= up * dot(off, up);
  let d = length(off);
  let blow = U.uDownwashPush * (1.0 - smoothstep(0.25 * U.uDownwash.w, U.uDownwash.w, d));
  if (blow < 1e-3) { return out; }
  let way = select(vec3f(1.0, 0.0, 0.0), off / max(d, 1e-4), d > 1e-3);
  let roll = U.uTreeTime * 3.4 - d * 0.27 + rand * 2.1;
  let gust = 0.5 + 0.3 * sin(roll) + 0.2 * sin(roll * 2.3 + rand * 6.0);
  let slender = clamp(0.012 * tall / max(radius, 0.03), 0.5, 2.6);
  let share = clamp(high / max(tall, 1.0), 0.0, 1.2);
  let lean = blow * (0.045 + 0.1 * gust) * slender;
  let axis = normalize(cross(up, way));
  if (high > 0.0) {
    let bent = turnBy(axisTurn(axis, lean * pow(share, 0.7)), up * high);
    let over = axisTurn(axis, lean * 1.7 * pow(share, 0.7));
    out.at = bent + turnBy(over, p - up * high);
    out.normal = turnBy(over, n);
  }
  let limb = smoothstep(0.3, 3.0, arm) * min(arm * 0.26, 1.4) * smoothstep(0.6, 3.0, high);
  let beat = roll * 1.9 + dot(p, vec3f(0.9, 1.3, 1.1));
  out.at += (way * (0.5 + 0.5 * sin(beat)) - up * (0.35 + 0.45 * sin(beat * 1.3 + 1.1)) + cross(up, way) * (0.4 * sin(beat * 0.77 + 2.0)))
    * (blow * limb * 0.62);
  out.at += vec3f(sin(beat * 5.1), cos(beat * 4.3), sin(beat * 6.7)) * (blow * leaf * flutter * 0.07);
  return out;
}
`;

// The edge of a break: long splinters that follow the grain round the stem.
// (Not for the pictures of far trees, which know no bark.)
export const SPLINTER_WGSL = /* wgsl */`
fn splinter(around: f32) -> f32 {
  let coarse = barkNoise(vec2f(around * 5.0, 3.7));
  let fine = barkNoise(vec2f(around * 17.0, 9.1));
  return (coarse * coarse * 1.5 + fine * 0.55 - 0.75) * clamp(U.uTreeSize.z * 2.6, 0.22, 1.0);
}
fn tornOff(cut: f32, around: f32) -> bool { return cut < select(0.0, splinter(around), around < 0.0); }
`;

// for the pixels of what TREE_STRIKE_WGSL has placed
export const IN_CAB_WGSL = /* wgsl */`
// A limb between two points that are both outside the car can still go through her cab, or through the ship: what
// is in there is left out, pixel by pixel. view is the way from the point to the eye.
fn inCab(view: vec3f) -> bool {
  if (max(U.uCarAt.w, U.uHullAt.w) < 0.5 || dot(view, view) > 400.0) { return false; }
  let m = object.modelViewMatrix;
  let d = -view - m[3].xyz;
  return withinRooms(vec3f(dot(m[0].xyz, d), dot(m[1].xyz, d), dot(m[2].xyz, d)));
}
// the same of a place from where the trees are
fn withinRooms(p: vec3f) -> bool {
  // (the rooms of the ship are as good as all of her)
  let off = p - U.uHullAt.xyz;
  if (U.uHullAt.w > 0.5 && dot(off, off) < 600.0 && hullOut(turnBy(vec4f(-U.uHullTurn.xyz, U.uHullTurn.w), off)).w < -0.3) { return true; }
  return U.uCarAt.w > 0.5 && carRoom(turnBy(vec4f(-U.uCarTurn.xyz, U.uCarTurn.w), p - U.uCarAt.xyz));
}
`;
