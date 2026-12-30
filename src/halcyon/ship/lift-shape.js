// The lift nozzles of HALCYON VII, as tools/blender/halcyon/lift_nozzle.py builds
// them: a rectangular mouth that four turning vanes and a spine divide into ten
// cells. The flame (src/webgpu/world/materials/lift-flame-wgsl.js) is cut by the
// same numbers, so it comes out between the vanes and nowhere else.
export const LIFT = Object.freeze({
  halfU: 0.478, halfV: 0.688,      // the mouth, across the ship and along her
  corner: 0.062,
  slot: 0.2752,                    // from vane to vane
  vane: 0.0175,                    // half its thickness
  spine: 0.011,
  burner: 0.348,                   // from the mouth up to the plate the burners stand on
  cup: 0.040,                      // and how far they stand out of it
  cupPitch: 0.1145, cupShift: 0.012, cupBore: 0.019,
});

/** Centre of each mouth in hull space with the nozzles run out, metres. */
export const LIFT_MOUTHS = Object.freeze([
  [4.05, -1.573, -4.75], [-4.05, -1.573, -4.75], [5.95, -1.453, 5.83], [-5.95, -1.453, 5.83],
]);
