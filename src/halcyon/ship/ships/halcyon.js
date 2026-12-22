// Expedition layout in metres, cabin deck at y=0 and bow toward -Z.
// Authoring counterparts: isobath.py, expedition_decks.py and expedition_fitout.py.
// Neutral chase eye relative to the ship origin. Keep the optical axis parallel
// to flight so that the heading stays centred as more of the deck comes into view.
export const CHASE_MOUNT_Y = 7.9;
export const CHASE_MOUNT_Z = 41.6;
export const VACUUM_SWEEP_DEG = 35;

const dims = {
  noseZ: -20.75, tailZ: 20.01, canopyFront: -12.7, canopyRear: -4.5,
  rampHingeZ: 15.15, rampHingeY: -0.06, rampTopZ: 18.25, rampTopY: 2.22,
  rampToeZ: 18.588, rampToeY: 2.469, rampToeDy: 2.529, rampToeDz: 3.438,
  rampToeLen: 0.42, rampBulge: 0.32, rampThickness: 0.036,
  rampHalfW: 2.18, rampTipHalfW: 2.38, rampControlZ: 12.4,
  // half outline of the ramp-bay portal, sill to apex (tools/blender/halcyon/ramp_bay.py PORTAL)
  rampPortal: [[1.92, 0.0], [1.92, 2.03], [1.34, 2.40], [0, 2.45]],
  deckY: 0, cockpitFrontZ: -10.4, bulkheadZ: -4.85, holdStartZ: 5.4, holdEndZ: 15.15,
  stairBaseZ: -3.34, stairTopZ: -4.96,
  seatZ: -7.10, seatY: 1.04, eyeY: 2.54, eyeZ: -7.42, nacX: 6.56,
};

const rooms = [
  { name: 'flight-deck', x0: -2.04, x1: 2.04, z0: -9.95, z1: -4.57 },
  { name: 'steps', x0: -0.79, x1: 0.79, z0: -5.45, z1: -2.85 },
  { name: 'hab', x0: -3.25, x1: 3.25, z0: -3.45, z1: 5.34 },
  { name: 'pressure-door', x0: -0.93, x1: 0.93, z0: 4.52, z1: 6.24 },
  { name: 'field-bay', x0: -2.60, x1: 2.60, z0: 5.50, z1: 15.48 },
];

const blocks = [
  { x0: -0.36, x1: 0.36, z0: -7.42, z1: -6.23 },
  { x0: -1.25, x1: -0.64, z0: -8.75, z1: -7.08 },
  { x0: 0.64, x1: 1.25, z0: -8.75, z1: -7.08 },
  // the bow is closed off below the coaming either side of the pedals (binnacle.py apron)
  { x0: -2.05, x1: -0.64, z0: -9.96, z1: -8.33 },
  { x0: 0.64, x1: 2.05, z0: -9.96, z1: -8.33 },
  { x0: -3.30, x1: -0.80, z0: -2.00, z1: -1.84 },
  { x0: -3.31, x1: -1.69, z0: 1.56, z1: 1.72 },
  { x0: -3.05, x1: -1.85, z0: -1.40, z1: 0.80 },
  { x0: 1.10, x1: 3.02, z0: -0.88, z1: 1.47 },
  { x0: 2.10, x1: 3.14, z0: 2.27, z1: 4.35 },
  { x0: -2.84, x1: -1.42, z0: 4.82, z1: 5.34 },
  ...[-1, 1].map(s => ({ x0: s * 2.03 - 0.53, x1: s * 2.03 + 0.53, z0: 6.06, z1: 8.54 })),
  // The port restraint rack extends beyond the cases on all four sides.
  { x0: -2.65, x1: -1.55, z0: 9.23, z1: 11.45 },
  { x0: 1.59, x1: 2.53, z0: 9.40, z1: 11.24 },
  // Hold-liner grab handles protrude 15 cm beyond the restraint track.
  { x0: -2.61, x1: -2.44, z0: 13.97, z1: 14.19 },
  { x0: 2.44, x1: 2.61, z0: 12.62, z1: 12.84 },
  // the ramp-bay portal bulkhead either side of the opening (ramp_bay.py Z_FACE, PORTAL)
  ...[-1, 1].map(s => ({ x0: Math.min(s * 1.92, s * 2.80), x1: Math.max(s * 1.92, s * 2.80), z0: 14.82, z1: 15.60 })),
  { gate: true, x0: -2.65, x1: 2.65, z0: 15.01, z1: 15.69 },
];

export const HALCYON = {
  id: 'halcyon', name: 'HALCYON VII', klass: 'EXPEDITION SURVEYOR',
  reg: 'REG HX-2291', dims, rooms, blocks,
};
