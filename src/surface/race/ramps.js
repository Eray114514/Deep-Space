// Ramps of light: where the hill has nothing to jump off, one is set up on it. It bears
// whoever comes up it from its foot; from the side or from below one goes through it.
const { abs, cos, sin, max, min } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const SIDE = .55;                            // metres over which it falls away at its sides
/** How far behind its lip it reaches down to the snow again. */
export const tailOf = (r) => 1.2 + .5 * r.high;

/** A ramp: { x, z (its lip), yaw (the way it throws one), long, half (its width), high }. Where (x, z) is on it: along from the lip, and across. */
export function onRamp(r, x, z, out = {}) { const u = x - r.x, v = z - r.z, s = sin(r.yaw), c = cos(r.yaw); out.along = -u * s - v * c; out.across = u * c - v * s; return out; }

const _o = {};
/** How high it stands over the snow there. */
export function rampAt(r, x, z) {
  const { along, across } = onRamp(r, x, z, _o), tail = tailOf(r); if (along < -r.long || along > tail || abs(across) > r.half + SIDE) return 0;
  return r.high * rise(r, along) * (1 - smooth(r.half - .1, r.half + SIDE, abs(across)));
}
/** Its height along the middle, of 1. */
export function rise(r, along) { const t = clamp((along + r.long) / r.long, 0, 1); return along <= 0 ? t * t * (1.25 - .25 * t) : 1 - smooth(0, tailOf(r), along); }
/** How steep it is at the lip, for a height and a length. */
export const steepAtLip = (high, long) => 1.75 * high / long;

/** Which ramp somebody is on: kept from when they come onto its foot until they are off it. `was`: the one of a moment ago. */
export function rampUnder(ramps, was, x, z) {
  if (was) { const { along, across } = onRamp(was, x, z, _o); if (along > -was.long - .6 && along < tailOf(was) + .5 && abs(across) < was.half + SIDE) return was; }
  // (a little before it, so that who comes fast does not step over its foot between two looks)
  for (const r of ramps) { const { along, across } = onRamp(r, x, z, _o); if (along > -r.long - 1.2 && along < -r.long * .62 && abs(across) < r.half) return r; }
  return null;
}
