// The hole a landing ship blows in a wood.
//
// A hundred and forty tonnes that stand on their jets drive more air over the
// ground than any storm. What has leaves close round the pad goes over before
// the hull is down among it, away from it, and the place the landing is watched
// from lies at the edge of the same hole. Those who fell the trees
// (tree-strikes.js) and those who look for that place (landing-camera.js) ask
// here what will be down, and which way it lies.
//
// Pad frame: x starboard, z aft of the parked heading, metres.

// Round the outline of the hull nothing within this stays up, but for stems no wind breaks.
const ROOM = 8, GREAT = 1.2;
// The hull as it is seen from the side: what has to be in sight between the trees.
const OUTLINE = [[0, -20], [17.9, 10], [9, 20], [-9, 20], [-17.9, 10]];

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Half the width of the hull at a station along it, wings included. */
const halfWidth = (z) => (z < 0 ? Math.max(0, Math.min(9.2, 10.5 * (1 + z / 21))) : z < 11 ? 9.2 + 0.85 * z : 9);
/** Metres from a stem to the outline of the hull over it, negative under it. */
export const beyondHull = (x, z) => Math.max(Math.abs(x) - halfWidth(clamp(z, -21, 21)), Math.abs(z) - 21);
/** Whether a hull coming down takes that tree with it: the stem, or half the crown. */
export const takes = (x, z, crown) => beyondHull(x, z) < 1 + 0.5 * crown;

/** Whether a crown stands between `post` and the hull, or round the post itself. */
function inView(x, z, crown, post) {
  const dx = x - post.x, dz = z - post.z, far = Math.hypot(dx, dz);
  if (far < crown + 2.5) return true;
  if (far > Math.hypot(post.x, post.z)) return false;
  const axis = Math.atan2(-post.x, -post.z), at = wrap(Math.atan2(dx, dz) - axis), wide = Math.asin(Math.min(1, 0.8 * crown / far));
  let least = 0, most = 0;
  for (const [hx, hz] of OUTLINE) { const a = wrap(Math.atan2(hx - post.x, hz - post.z) - axis); least = Math.min(least, a); most = Math.max(most, a); }
  return at > least - wide && at < most + wide;
}

/**
 * Whether the jets lay a tree `{ x, z, crown, radius }` flat. `post` is where
 * the camera watches from, `{ x, z }`: the hole reaches as far as that. Of the
 * trees beside somebody on foot, a post with `stands`, it takes only what the
 * hull would.
 */
export function laidFlat({ x, z, crown, radius = 0.3 }, post = null) {
  if (radius > GREAT || (post?.stands && Math.hypot(x - post.x, z - post.z) < 6 + 0.3 * crown)) return takes(x, z, crown);
  return beyondHull(x, z) < ROOM + 0.5 * crown || (post !== null && !post.stands && inView(x, z, crown, post));
}

/** Which way it goes over: away from the hull, and past whoever watches. Unit `[x, z]`; `lot` is the tree's own 0..1. */
export function wayOver({ x, z }, post = null, lot = 0) {
  let dx = x, dz = z - clamp(z, -14, 14), far = Math.hypot(dx, dz);
  if (far < 0.5) { dx = lot < 0.5 ? -1 : 1; dz = 0; far = 1; }
  dx /= far; dz /= far;
  if (post) {
    const long = Math.hypot(post.x, post.z) || 1, px = post.x / long, pz = post.z / long;
    // (one under the hull goes the way it is out from there soonest)
    const aside = x * pz - z * px, turn = beyondHull(x, z) < 2 && Math.abs(z) < 15 ? 9 * (dx * pz - dz * px) : aside, side = Math.abs(turn) < 1 ? (lot < 0.5 ? -1 : 1) : Math.sign(turn);
    const k = 1.2 * smooth(0.1, 0.8, dx * px + dz * pz) * smooth(18, 7, Math.abs(aside));
    dx += side * pz * k; dz -= side * px * k; far = Math.hypot(dx, dz);
    dx /= far; dz /= far;
  }
  return [dx, dz];
}

/** How hard the jets blow on the ground, 0..1: the hull `high` metres over its pad and `aside` metres from it. */
export const galeAt = (high, aside) => smooth(62, 28, high) * smooth(50, 16, aside);
