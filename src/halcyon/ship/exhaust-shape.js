// Fixed geometry of the HALCYON VII drive exits, measured off the Blender hull
// (tools/blender/halcyon/isobath.py `throat`, stern.py `bells`), and the state
// mapping that turns flight state into the shape of the gas.  No imports.
//
// Emitter-local frame, metres: +z downstream (aft), +y up, +x outboard on the
// starboard nacelle (the port mesh is mirrored). The origin is at mid-span,
// level with the middle slit at the aft-most point of the chevron.
export const EXHAUST_SHAPE = Object.freeze({
  // emitter origin in ship space, starboard side
  origin: Object.freeze([6.45, 1.24, 18.55]),
  halfWidth: 0.98,      // half length of one slit between its end blocks
  rowPitch: 0.48,       // vertical distance between the three slits
  rowRake: 0.16,        // the upper slit sits further aft: dz/dy
  inboardDrop: 0.078,   // the inboard end of every slit dips: dy/dx past x = -0.68
  outboardDrop: 0.30,   // the outer facets fall away from the crown
  slitHalf: 0.043,      // half height of a slit
  bellDepth: 0.264,     // from the slit out to the tips of the splitters
  bellHalf: 0.185,      // half height of a bell there
  guide: -0.68,         // the innermost flow guide, and
  cell: 0.33,           // the width of the cells between them
  near: 4.2,            // as far aft as the three jets are followed one by one
  nearZ: -0.95,         // upstream end of the bounding frustum
  nearHalfX: 1.40,      // the bay and its lip, half width
  nearHalfY: 0.98,      // and half height
  taper: 0.62,          // past this fraction of the length the bounds close in again
});

// Slit face z as a function of x: the stern is a shallow chevron in plan.
// Concave, so it is the minimum of its three facets.
export const CHEVRON = Object.freeze([
  // [z at x0, slope, x0]
  Object.freeze([-0.31, 0.844, -0.68]),
  Object.freeze([0.0, 0.313, 0.31]),
  Object.freeze([0.0, -0.333, 0.31]),
]);

// Lateral stations of the proxy mesh, as fractions of nearHalfX.
const { halfWidth, nearHalfX } = EXHAUST_SHAPE;
export const PROXY_STATIONS = Object.freeze([-nearHalfX, -halfWidth, -0.68, 0.31, halfWidth, nearHalfX]
  .map(x => x / nearHalfX));

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Flight state -> the shape of the gas.  How much of it there is comes from the
 * cells (exhaust-cells.js), moment by moment; this is where it goes.
 *   thrust  0 idle .. ~0.32 cruise .. 1 full boost
 *   boost   0..1 boost / warp
 *   air     0 vacuum .. 1 dense atmosphere
 *   kick    0..1 the blow as a boost catches
 * Writes into `out` and returns it; allocates nothing.
 */
export function exhaustLook(thrust, boost, air, out, kick = 0) {
  const t = clamp01(thrust), b = clamp01(boost), a = clamp01(air), k = clamp01(kick);
  // full throttle is a third of what boost and the long jumps ask for, and
  // already a serious burn: r is how it looks
  const r = t ** .55;
  // an idling drive keeps a flame no longer than an arm
  const wake = smooth(0, .4, r);
  // This is an engine at work and not a beam: what burns is in the throat, and what shows past
  // the lips is a tongue of a metre, of three or four under boost, and for a third of a second
  // twice that as she catches. The power is seen in the light on her stern and in the hot metal.
  // Atmosphere pinches it into a blade with standing shocks; in vacuum nothing tears at it.
  out.length = mix(mix(2.0, 2.3 + 2.1 * r + 1.1 * b, wake), mix(2.0, 2.2 + 2.3 * r + 1.3 * b, wake), a) + k * mix(3.4, 4.2, a);
  out.bodyLength = out.length * mix(mix(.17, .24, wake), mix(.16, .24 + .05 * b, wake), a);
  out.jetLength = mix(.16 + .42 * r + .12 * b, .24 + .66 * r + .18 * b, a) + .55 * k;   // the three jets, while they are hot
  out.fan = mix(.10, .015, a);                  // the jets past their lips
  out.spreadBody = mix(0.012, 0.026 - 0.008 * r, a);
  out.spreadSide = mix(0.004, 0.014, a);
  out.soft = mix(.045, .060, a);                 // the edge, per metre
  out.bodyGain = mix(1.9, 2.2 + .4 * b, a);
  out.turbulence = mix(.10, 0.30 + 0.45 * r, a);
  out.lattice = mix(.45, 1, a) * mix(.6, 1, smooth(.1, .5, r));   // crossing shocks behind the slits
  out.shock = mix(.75, 1, a) * smooth(.25, .72, r);          // and the long ones of the merged stream
  out.cellLength = (1.15 + 1.45 * r) * mix(1.5, 1, a);
  out.speed = 60 + 44 * r;                      // m/s, at which changes travel aft
  out.drift = 12 + 30 * r;                      // m/s, of what the eye follows in the gas
  out.veil = mix(1.0, 0.95, a);
  out.faceGain = mix(2.0 - r, .15, a);    // most at low thrust, where there is least light
  out.light = 4 + 28 * r + 16 * b + 40 * k;
  return out;
}

/**
 * Bounds of the plume volume for a look.  farX / farY: half width and half
 * height the opening frustum reaches at z = look.length.  The glow dies out
 * toward the far end, so from EXHAUST_SHAPE.taper on the top and bottom close in
 * again, to endY at the end: that is the part a chase camera looks along, and
 * the fewer pixels the better.  `swell` is the extra thickness of a pressure
 * front; bendX / bendY are the lateral drift of the far end in metres.
 */
export function exhaustBounds(look, bendX, bendY, swell, out) {
  const { nearHalfX, nearHalfY, halfWidth, rowPitch, bellHalf, taper } = EXHAUST_SHAPE;
  const length = look.length;
  const half = (rowPitch + bellHalf + look.spreadBody * length) * (1 + swell);
  const soft = .05 + look.soft * length * .5;
  out.farX = Math.max(nearHalfX, halfWidth + look.spreadSide * length + .2 + .06 * length + Math.abs(bendX));
  out.farY = Math.max(nearHalfY, half + 1.6 * soft + Math.abs(bendY));
  out.endY = Math.min(out.farY, .5 * (half + soft) + .1 + Math.abs(bendY));
  out.taper = taper;
  return out;
}
