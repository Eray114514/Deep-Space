// Fixed geometry of the HALCYON VII drive exits, measured off the Blender hull
// (tools/blender/halcyon/isobath.py, nozzle_insert), and the state mapping that
// turns flight state into exhaust shape numbers.  No imports: the GLSL material
// (exhaust.js) and its WGSL port (webgpu/world/materials/ship-exhaust-wgsl.js)
// both read these, so the two backends cannot drift apart.
//
// Emitter-local frame, metres: +z downstream (aft), +y up, +x outboard on the
// starboard nacelle (the port mesh is mirrored). The origin is at mid-span,
// level with the middle slit at the aft-most point of the chevron.
export const EXHAUST_SHAPE = Object.freeze({
  // emitter origin in ship space, starboard side
  origin: Object.freeze([6.45, 1.24, 18.55]),
  halfWidth: 0.95,      // half length of one slit inside the thermal collar
  rowPitch: 0.48,       // vertical distance between the three slits
  rowRake: 0.16,        // the upper slit sits further aft: dz/dy
  inboardDrop: 0.078,   // the inboard end of every slit dips: dy/dx past x = -0.68
  outboardDrop: 0.30,   // the outer facets fall away from the crown
  sheetSigma: 0.054,    // half thickness of a sheet as it leaves its slit
  nearZ: -0.95,         // upstream end of the bounding frustum
  nearHalfX: 1.12,      // bay opening, half width
  nearHalfY: 0.86,      // bay opening, half height
  capInset: 0.08,       // proxy cap sits this far behind the slit faces
  capBias: 0.45,        // depth pull toward an axial camera, see the vertex stage
  taper: 0.62,          // past this fraction of the length the bounds close in again
  steps: 10,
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
 * Flight state -> exhaust numbers.  Everything art-directed lives here.
 *   thrust  0 idle .. ~0.45 cruise .. 1 full boost
 *   boost   0..1 boost / warp
 *   air     0 vacuum .. 1 dense atmosphere
 * Writes into `out` and returns it; allocates nothing.
 */
export function exhaustLook(thrust, boost, air, out) {
  const t = clamp01(thrust), b = clamp01(boost), a = clamp01(air);
  // Vacuum: nothing confines the gas, so it fans out wide, thins and reaches far.
  // Atmosphere: ambient pressure pinches it into a blade with standing shocks.
  out.length = mix(8 + 28 * t ** 0.8 + b * 5, 4 + 12 * t ** 0.9 + b * 8, a);
  out.spreadSheet = mix(0.032, 0.012, a);
  out.spreadBody = mix(0.058 + 0.018 * b, 0.030 - 0.008 * t, a);
  out.spreadSide = mix(0.050, 0.018, a);
  out.bodySigma = 0.21;
  out.coreLength = mix(0.6 + 2.0 * t, 0.6 + 1.8 * t, a) + b * 0.35;
  out.bodyLength = out.length * mix(0.42, 0.17 + .13 * b, a);
  out.coreGain = 2 + 6 * t ** 0.6 + 1 * b;
  // a vacuum plume is mostly seen from the chase camera, across its thin axis
  // and over a sunlit planet: it needs the extra light to read at all
  out.bodyGain = (0.3 + 1.9 * t ** 0.7 + 0.6 * b) * mix(1.8, 1 + .55 * b, a);
  out.turbulence = mix(0, 0.28 + 0.5 * t, a);
  out.striation = mix(0.9, 0.6, a);
  out.shock = a * smooth(0.28, 0.72, t);
  out.cellLength = 1.5 + 1.3 * t;
  out.flowCoarse = 14 + 34 * t;   // m/s, pattern drift
  out.flowFine = 7 + 13 * t;
  out.ceiling = 1.6 + 0.4 * t + 0.2 * b;
  out.coolCeiling = mix(1.0 + 0.9 * t + 0.3 * b, 0.75 + 0.5 * t + 0.15 * b, a);
  out.sheetCool = mix(0.20, 0.10, a);
  out.veil = mix(1.3, 0.3, a);
  out.faceGain = mix(4.4 - 1.8 * t, 0, a);   // most at low thrust, where there is least light
  out.light = 1.5 + 7 * t ** 1.2 + 3 * b;
  out.slitGlow = 1.5 + 1.6 * t + 0.6 * b;
  return out;
}

/**
 * Bounds of the plume volume for a look.  farX / farY: half width and half
 * height the opening frustum would reach at z = look.length; the envelope
 * envelope is held to three sigma (the shader fades its skirt out over the last
 * third of that, so the bound never shows), `swell` is the extra thickness of
 * a passing ignition front (0 when there is none).  The glow dies out toward the far end, so from
 * EXHAUST_SHAPE.taper on the top and bottom close in again, to endY at the end:
 * that is the part a chase camera looks along, and the fewer pixels the better.
 * bendX / bendY are the lateral drift of the far end in metres.
 */
export function exhaustBounds(look, bendX, bendY, swell, out) {
  const length = look.length;
  out.farX = Math.max(EXHAUST_SHAPE.nearHalfX,
    EXHAUST_SHAPE.halfWidth + 1.7 * (0.10 + look.spreadSide * length) + 0.1 + Math.abs(bendX));
  const sigma = look.bodySigma + look.spreadBody * length;
  out.farY = Math.max(EXHAUST_SHAPE.nearHalfY, 2.7 * sigma * (1.12 + swell) + Math.abs(bendY));
  out.endY = Math.min(out.farY, 0.25 * sigma * (1.12 + swell) + 0.1 + Math.abs(bendY));
  return out;
}
