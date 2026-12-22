// The outside camera of a landing: somebody standing in the field.
//
// A camera bolted to the ship hides every movement the hull makes. This one
// leaves the chase position while the ship brakes, comes to rest at one spot in
// the world and from then on only turns its head. It is chosen before the
// descent starts, clear of the ground, of rocks and of standing trees.

import * as THREE from 'three';
import { hullDistance } from './vegetation/ship-hull-shape.js';

// Degrees off the base field of view: a longer lens, so that the hull keeps its
// size and the ground behind it does not run away.
export const OBSERVER_LENS = -21;
export const CHASE_LENS = -10;

const DEG = Math.PI / 180;
// Along the hull: what the camera turns round once it is parked.
const PIVOT_Z = -1.5;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smoother = (x) => { const t = clamp(x, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };

// Bearings round the pad, degrees from astern, and how much each is worth less
// than a rear quarter view.
const BEARINGS = [[48, 0], [32, 0.25], [66, 0.1], [112, 0.4], [130, 0.35], [147, 0.6]]
  .flatMap(([a, cost]) => [[a, cost], [-a, cost]]);
// Distance, height and what it costs to fall back on them.
// The second list counts from the tree tops: into the hole a landing breaks in a wood.
const STANDS = [[44, 2.7, 0], [38, 4.6, 0.55], [50, 6.0, 0.7], [30, 3.0, 1.5], [27, 7.5, 2.2]];
const OVER = [[46, 13, 1.6], [37, 18, 1.7], [28, 22, 1.9], [20, 25, 2.2], [13, 27, 2.6]];
// What has to be in sight: bow and stern on the ground, the hull on its way down.
const SIGHTS = [[0, 2.6, -17], [0, 2.6, 17], [0, 24, 0]];
// Points of the hull that ought to be seen, and heights it passes on the way down.
const HULL = [[0, -17], [0, -6], [0, 6], [0, 18], [11, 8], [-11, 8]];
const DESCENT = [34, 20, 10, 4, 0];

/** Half the width of the hull at a station along it, wings included. */
const halfWidth = (z) => (z < 0 ? Math.max(0, Math.min(9.2, 10.5 * (1 + z / 21))) : z < 11 ? 9.2 + 0.85 * z : 9);
/** Whether a hull coming down takes that tree with it: the stem, or half the crown. */
export const takes = (x, z, crown) => Math.max(Math.abs(x) - halfWidth(clamp(z, -21, 21)), Math.abs(z) - 21) < 1 + 0.5 * crown;

/**
 * Share of the hull that trees hide from a place, on the way down or parked
 * (`heights` [0]). Those under it go over outwards once it is down in them,
 * and lie with the crown towards whoever stands round it. The rest stay.
 */
export function hiddenShare(x, y, z, trees, heights = DESCENT) {
  let blind = 0;
  for (const height of heights) for (const [hx, hz] of HULL) {
    const dx = hx - x, dz = hz - z, dy = height + 1.5 - y, long = Math.max(1e-6, dx * dx + dz * dz);
    for (const tree of trees) {
      const lies = height < 0.25 * tree.height && takes(tree.x, tree.z, tree.crown);
      const from = Math.max(1, Math.hypot(tree.x, tree.z)), k = lies ? 1 + 0.62 * tree.height / from : 1;
      const cx = tree.x * k, cz = tree.z * k, t = ((cx - x) * dx + (cz - z) * dz) / long;
      if (t <= 0 || t >= 1) continue;
      // An egg of leaves: how far through it the line of sight passes there.
      const at = (y + dy * t - tree.foot) / tree.height, mid = lies ? 0 : 0.65, half = lies ? 0.75 * tree.crown / tree.height : 0.36;
      const girth = 1 - ((at - mid) / half) ** 2;
      if (girth > 0 && Math.hypot(x + dx * t - cx, z + dz * t - cz) < 0.92 * tree.crown * Math.sqrt(girth)) { blind++; break; }
    }
  }
  return blind / (heights.length * HULL.length);
}

/** Whether coming down from astern of the ship to a place leads through a crown. */
function throughCrowns(x, y, z, trees) {
  let n = 0;
  for (const [w, height] of [[0.62, 58], [0.72, 48], [0.82, 38], [0.92, 26], [1, 0]]) {
    const px = x * w, py = y * w + (height + 12) * (1 - w), pz = z * w + 41 * (1 - w);
    for (const tree of trees) {
      if (py > tree.foot + tree.height + 1 || py < tree.foot + 0.2 * tree.height) continue;
      if (Math.hypot(tree.x - px, tree.z - pz) < tree.crown + 1) { n++; break; }
    }
  }
  return n;
}

/** Trees with the ground they stand on, in the pad frame. */
export const rooted = (trees, floor) => trees.map((tree) => ({ ...tree, foot: floor(tree.x, tree.z) }));

/**
 * Pick the spot, in the pad frame. `floor(x, z)` is the ground there; `trees`
 * are standing trunks `{ x, z, height, crown }`; `sun` the light, same frame;
 * `from` where the camera is now. Returns null when every place is blind.
 */
export function chooseObserver({ floor, from, sun = null, trees = [], blocked = null }) {
  const bearing = Math.atan2(from.x, from.z), sunFlat = sun ? Math.hypot(sun.x, sun.z) : 0;
  const wood = rooted(trees, floor), near = wood.filter((tree) => tree.x * tree.x + tree.z * tree.z < 45 * 45);
  // As high as all but the few giants.
  const canopy = near.map((tree) => tree.foot + tree.height).sort((a, b) => a - b)[Math.floor(near.length * 0.85)];
  const stands = near.length > 5 ? [...STANDS, ...OVER.map(([far, up, cost]) => [far, Math.max(canopy, 18) + up, cost])] : STANDS;
  let best = null;
  for (const [far, tall, fallback] of stands) {
    if (best && best.score < 1.6 + fallback) break;
    for (const [deg, cost] of BEARINGS) {
      const a = deg * DEG, x = Math.sin(a) * far, z = Math.cos(a) * far, ground = floor(x, z), y = (tall > 15 ? 0 : ground) + tall;
      let score = cost + fallback;
      // It should not have to swing round the ship to get there.
      const swing = Math.abs(a - bearing - 2 * Math.PI * Math.round((a - bearing) / (2 * Math.PI)));
      score += 0.5 * swing + Math.max(0, Math.abs(ground) - 2) * 0.22 + (ground < -10 || ground > 9 ? 6 : 0);
      if (sun && sunFlat > 0.05) {
        // Light across the hull models it. Straight into a low sun only glares.
        const c = -(x * sun.x + z * sun.z) / (far * sunFlat);
        score += 0.7 * Math.abs(c - 0.2) + (c > 0.8 && sun.y < 0.42 ? 0.9 : 0);
      }
      if (best && score >= best.score) continue;
      if (tall < 15 && blocked?.(x, z)) continue;
      for (const [sx, sy, sz] of SIGHTS) {
        for (let k = 1; k < 7; k++) {
          const t = k / 7;
          if (y + (sy - y) * t < floor(x + (sx - x) * t, z + (sz - z) * t) + 0.5) { score += 2.6; break; }
        }
        if (best && score >= best.score) break;
      }
      // An outcrop in between hides the very moment the wheels touch.
      if (blocked && tall < 15) for (const t of [0.5, 0.62, 0.76]) if (blocked(x * t, z * t)) score += 0.8;
      if (wood.length) {
        score += 12 * hiddenShare(x, y, z, wood);
        if (best && score >= best.score) continue;
        if (tall < 15) score += 1.4 * throughCrowns(x, y, z, wood);
      }
      if (!best || score < best.score) best = { x, y, z, ground, score };
    }
  }
  return best && best.score < 7 ? best : null;
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _aim = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _e = new THREE.Euler();

/** Small movements of a person holding a camera, and the air and ground shaking them. */
export function handheld(t, buffet, thump, out) {
  const sway = 0.11, shake = 0.30 * buffet;
  const pitch = sway * (0.62 * Math.sin(2.1 * t + 0.4) + 0.38 * Math.sin(4.7 * t + 2.0))
    + shake * (0.55 * Math.sin(31 * t) + 0.45 * Math.sin(47.3 * t + 1.1))
    + 0.55 * thump * Math.sin(29 * t);
  const yaw = sway * (0.66 * Math.sin(1.6 * t + 1.9) + 0.34 * Math.sin(3.9 * t + 0.7))
    + shake * (0.5 * Math.sin(27.1 * t + 2.2) + 0.5 * Math.sin(41.7 * t + 0.3));
  const roll = 0.16 * Math.sin(1.13 * t + 0.8) + 0.4 * shake * Math.sin(23.9 * t);
  return out.setFromEuler(_e.set(pitch * DEG, yaw * DEG, roll * DEG, 'YXZ'));
}

/**
 * The camera of one landing, in planet-local space. `hull(t, pos, level)` gives
 * the ship's position and its level heading at a time, `place` the pad frame.
 */
export class LandingCamera {
  constructor({ post, start, hull, place, floor, touchdown }) {
    this.post = post;
    this.hull = hull;
    this.place = place;
    this.floor = floor;
    this.touchdown = touchdown;
    this.settle = clamp(touchdown * 0.62, 3.0, 8.5);
    // The chase position in the ship's heading, not in its attitude: from the
    // first moment the hull visibly noses up and rolls against the view.
    hull(0, _p, _q);
    _q.invert();
    this.offset = start.pos.clone().sub(_p).applyQuaternion(_q);
    this.look = _q.multiply(start.quat).normalize().clone();
    this.world = new THREE.Vector3();
    this.level = new THREE.Quaternion();
    if (post) place(post.x, post.y, post.z, this.world, this.level);
    // Over a wood it goes up and round, and is not above the pad before the
    // ship is well below.
    this.high = Boolean(post) && post.y > 20;
    if (this.high) {
      const ground = this.world.length() - post.y;
      let t = 1;
      for (; t < touchdown; t += 0.1) { hull(t, _p, null); if (_p.length() - ground < post.y - 32) break; }
      this.settle = clamp(t + 0.9, this.settle, touchdown);
    }
    this.w = 0;
  }

  /** @returns {number} lens, degrees off the base field of view */
  at(t, { buffet = 0, thump = 0 } = {}, outPos, outQuat) {
    const { post } = this;
    // The heading is followed late, so a turn is seen as a turn.
    this.hull(Math.max(0, t - 0.4), _p, _q);
    const w = this.w = post ? smoother((t - 0.25) / this.settle) : 0;
    this.hull(t, _aim, _q2);
    outPos.copy(this.offset);
    // Without a place to stand it stays astern, only further off.
    if (!post) outPos.multiplyScalar(1 + 0.22 * smoother(t / 4));
    outPos.applyQuaternion(_q).add(_aim);
    if (post) outPos.lerp(this.world, w);
    if (this.high) outPos.addScaledVector(_up.copy(outPos).normalize(), 27 * Math.sin(Math.PI * w));
    this.floor(outPos, 2.3 + 1.2 * (1 - w));

    // Eyes follow the hull a moment late, and a little below it: the ground it
    // is heading for matters as much.
    this.hull(Math.max(0, t - 0.22 * smooth(0, 1.2, t)), _aim, null);
    _up.copy(outPos).normalize();
    _aim.addScaledVector(_up, 0.9);
    _m.lookAt(outPos, _aim, _up);
    outQuat.copy(_q).multiply(this.look);
    outQuat.slerp(_q2.setFromRotationMatrix(_m), smoother(t / 1.9));
    outQuat.multiply(handheld(t, buffet * (0.35 + 0.65 * w), thump, _q2)).normalize();
    return post ? CHASE_LENS + (OBSERVER_LENS - CHASE_LENS) * w : CHASE_LENS;
  }
}

// ---- once it is down ----

/** Round the parked hull, in its own frame: where a turn of the view and its zoom lead. */
export function aroundParked(yaw, pitch, zoom, out) {
  const far = 36 * zoom, flat = Math.cos(pitch) * far;
  return out.set(Math.sin(yaw) * flat, 1.2 + 5.8 * zoom + Math.sin(pitch) * far * 0.72, PIVOT_Z + Math.cos(yaw) * flat);
}

/** The turn and the zoom that lead to a place: the way back from `aroundParked`. */
export function turnTo(p) {
  const flat = Math.max(0.1, Math.hypot(p.x, p.z - PIVOT_Z)), m = 36 * (p.y - 1.2) / flat;
  const pitch = Math.acos(clamp(5.8 / Math.hypot(m, 25.92), -1, 1)) - Math.atan2(25.92, m);
  return { yaw: Math.atan2(p.x, p.z - PIVOT_Z), pitch, zoom: flat / (36 * Math.max(0.05, Math.cos(pitch))) };
}

/**
 * Whether a tree is in the way between two points of the hull's frame: its
 * crown, an egg of leaves along the stem whichever way that runs, or the stem.
 * `more` metres round it count as well.
 */
function between(px, py, pz, qx, qy, qz, tree, more = 0) {
  const dx = qx - px, dy = qy - py, dz = qz - pz, { u, v, w, height } = tree;
  const ex = px - tree.x, ey = py - tree.y, ez = pz - tree.z, up = 0.66 * height;
  const cx = ex - u * up, cy = ey - v * up, cz = ez - w * up;
  const flat = (0.92 * tree.crown + more) ** -2, k = (0.36 * height + more) ** -2 - flat;
  const du = dx * u + dy * v + dz * w, cu = cx * u + cy * v + cz * w;
  const C = (cx * cx + cy * cy + cz * cz) * flat + k * cu * cu - 1;
  if (C <= 0) return true;
  const A = (dx * dx + dy * dy + dz * dz) * flat + k * du * du, B = (dx * cx + dy * cy + dz * cz) * flat + k * du * cu, D = B * B - A * C;
  if (B < 0 && D > 0 && -B - Math.sqrt(D) < A) return true;
  // the stem: how near the two lines pass, and whether they do so within both
  const nx = dy * w - dz * v, ny = dz * u - dx * w, nz = dx * v - dy * u, n = nx * nx + ny * ny + nz * nz;
  if (n < 1e-6 || Math.abs(ex * nx + ey * ny + ez * nz) > (tree.radius + more) * Math.sqrt(n)) return false;
  const dd = dx * dx + dy * dy + dz * dz, de = dx * ex + dy * ey + dz * ez, eu = ex * u + ey * v + ez * w, t = (du * eu - de) / (dd - du * du);
  const s = eu + t * du;
  return t > 0 && t < 1 && s > 0 && s < 0.8 * height;
}

// What there is to see of it from the ground, all round.
const PARKED = [[0, 1.4, -18], [0, 2, -12], [0, 2.4, -6], [0, 2.8, 0], [0, 2.8, 6], [0, 2.6, 12], [0, 2.4, 19], [6, 0.8, -3], [-6, 0.8, -3],
  [11, 0.6, 4], [-11, 0.6, 4], [16, 0.6, 9], [-16, 0.6, 9], [7, 4, 17], [-7, 4, 17]];

/**
 * Where to look at a parked hull from. Astern as ever in the open: null. In a
 * wood that place is among the leaves, so the view is from under the crowns,
 * between the stems, no further round than it takes; failing that from above.
 * `trees` as they stand or lie, in planet space: { root, axis, height, crown,
 * radius }. `from` is where the camera is now, in the hull's frame.
 */
export function viewOfParked(planet, ship, trees, { zoom = 1, from = null } = {}) {
  const { parkedLocal: pad, parkedLocalQuat: turn } = ship;
  if (!pad || !turn || !trees.length) return null;
  _q.copy(turn).invert();
  const wood = trees.map(({ root, axis, height, crown, radius }) => {
    const { x, y, z } = _p.copy(root).sub(pad).applyQuaternion(_q), way = _aim.copy(axis).applyQuaternion(_q);
    return { x, y, z, u: way.x, v: way.y, w: way.z, height, crown, radius };
  });
  const seat = new THREE.Vector3(), ground = (p) => {
    _p.copy(p).applyQuaternion(turn).add(pad);
    const r = _p.length();
    return r - planet.surfaceRadius(_p.multiplyScalar(1 / r));
  };
  const hidden = (p, most) => {
    let blind = 0;
    for (const [x, y, z] of PARKED) if (wood.some((tree) => between(p.x, p.y, p.z, x, y, z, tree)) && ++blind > most * PARKED.length) break;
    return blind / PARKED.length;
  };
  const usual = hidden(seat.set(0, 7.9, 41.6).multiplyScalar(zoom), 1);
  if (usual <= 0.2) return null;
  const was = from ? Math.atan2(from.x, from.z - PIVOT_Z) : 0;
  let best = { yaw: 0, pitch: 0, reach: 1, hidden: usual, score: 10 * usual + 1 };
  for (const reach of [1, 0.86, 0.74]) for (const pitch of [-0.21, -0.16, -0.24, -0.1, 0.9, 1.15]) for (let k = 0; k < 29; k++) {
    const yaw = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 5 * DEG, high = pitch > 0;
    let score = 0.5 * Math.abs(yaw) + 0.2 * Math.abs(yaw - was) + 1.5 * (1 - reach) + (high ? 1.6 : 0);
    if (score >= best.score) continue;
    aroundParked(yaw, pitch, zoom * reach, seat);
    if (hullDistance(seat.x, seat.y, seat.z, null) < 10) continue;
    if (!high) { const over = ground(seat); if (over < 2.3 || over > 6) continue; }
    // Not with the nose in the leaves, nor against a stem.
    if (wood.some((tree) => between(seat.x, seat.y, seat.z, seat.x * 0.97, seat.y, seat.z * 0.97, tree, 1.1))) continue;
    const share = hidden(seat, (best.score - score) / 10);
    score += 10 * share;
    if (score < best.score) best = { yaw, pitch, reach, hidden: share, score };
  }
  return best.pitch || best.yaw ? best : null;
}

/** From above a wood down the hole the ship has made, and out again under the crowns. */
export function comeDown(from, to, e, outP, outQ) {
  const r0 = Math.hypot(from.p.x, from.p.z - PIVOT_Z), r1 = Math.hypot(to.p.x, to.p.z - PIVOT_Z);
  const a0 = Math.atan2(from.p.x, from.p.z - PIVOT_Z), a1 = Math.atan2(to.p.x, to.p.z - PIVOT_Z);
  const turn = a1 - a0 - 2 * Math.PI * Math.round((a1 - a0) / (2 * Math.PI));
  const f = 1 - e, w0 = f * f * f, w1 = 3 * f * f * e, w2 = 3 * f * e * e, w3 = e * e * e, inside = Math.min(r0, 13);
  const r = w0 * r0 + (w1 + w2) * inside + w3 * r1, y = w0 * from.p.y + w1 * 0.45 * from.p.y + w2 * (to.p.y + 6) + w3 * to.p.y;
  const a = a0 + turn * smooth(0, 0.85, e);
  _a.copy(facing(from.p, _q)).invert().multiply(from.q);
  _b.copy(facing(to.p, _q)).invert().multiply(to.q);
  outP.set(Math.sin(a) * r, y, Math.cos(a) * r + PIVOT_Z);
  facing(outP, outQ).multiply(_a.slerp(_b, e)).normalize();
}

/** Raise a ship-local camera position until it clears the ground by `least`. */
export function liftOverGround(planet, ship, p, least) {
  if (!ship.parkedPosUniv) return;
  _p.copy(p).applyQuaternion(ship.parkedQuat).add(ship.parkedPosUniv);
  planet.worldPositionToLocal(_p, _aim);
  const r = _aim.length(), ground = planet.surfaceRadius(_aim.multiplyScalar(1 / Math.max(r, 1)));
  if (r < ground + least) p.y += ground + least - r;
}

const _a = new THREE.Quaternion(), _b = new THREE.Quaternion();
function facing(p, out) {
  _m.lookAt(p, _aim.set(0, 1.2, PIVOT_Z - 2), _up.set(0, 1, 0));
  return out.setFromRotationMatrix(_m);
}

/** Between two views of the parked hull, round it and never through it. */
export function swingAround(from, to, e, outP, outQ) {
  const r0 = Math.hypot(from.p.x, from.p.z - PIVOT_Z), r1 = Math.hypot(to.p.x, to.p.z - PIVOT_Z);
  const a0 = Math.atan2(from.p.x, from.p.z - PIVOT_Z), a1 = Math.atan2(to.p.x, to.p.z - PIVOT_Z);
  const turn = a1 - a0 - 2 * Math.PI * Math.round((a1 - a0) / (2 * Math.PI));
  const a = a0 + turn * e, r = r0 + (r1 - r0) * e, rise = Math.min(4.5, Math.abs(turn) * 1.8) * Math.sin(Math.PI * e);
  // How each end was framed is kept, relative to looking straight at the hull.
  _a.copy(facing(from.p, _q)).invert().multiply(from.q);
  _b.copy(facing(to.p, _q)).invert().multiply(to.q);
  outP.set(Math.sin(a) * r, from.p.y + (to.p.y - from.p.y) * e + rise, Math.cos(a) * r + PIVOT_Z);
  facing(outP, outQ).multiply(_a.slerp(_b, e)).normalize();
}
