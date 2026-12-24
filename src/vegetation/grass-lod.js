// Endpoints of the three continuous reductions, in metres at reference scale:
// leaves (procgen/hand-blades.js), then blades of ever fewer strips (procgen/meadow.js).
// Within `palm` the leaves are the same ones in more parts, by less than a pixel.
// The cell prefix must include the last patch even at full zoom and jitter.
export const GRASS_LOD = Object.freeze({
  palm: 2, hand: 5, near: 12, mid: 30, band: 0.62, min: 0.82, max: 1.35, jitter: 0.15,
  // metres over which the last leaves go, and over which the strips of the sward come (procgen/sward-band.js)
  end: Object.freeze([34, 52]), strips: Object.freeze([20, 34]),
});

export function grassReach(distance) {
  return distance * GRASS_LOD.max * (1 + GRASS_LOD.jitter);
}
