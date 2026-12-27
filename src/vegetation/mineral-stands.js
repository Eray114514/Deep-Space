// Where trees stand together on a strange world: along narrow colonies at its
// mineral outcrops, and in those in stands some paces to some tens of paces
// across with open ground between. The trees go by it, the scrub under them,
// and the wood that has fallen there (rock-placement.js).
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How near a place is to the line of a colony, 0 to 1; `bloom` is planet.mineralBloom about there. */
export function colonyAt(p, { x, y, z }, bloom) {
  const f = p.R / (p.type === 'toxic' ? 209 : 127), band = p.nC.noise(x * f + 4, y * f - 17, z * f), branches = p.nD.noise(x * f * 3.1, y * f * 3.1, z * f * 3.1);
  return 1 - ramp(0.025, 0.31, Math.abs(band + 0.25 * branches + 0.32 * (bloom - 0.46)));
}

/** How far a place lies inside a stand, 0 to 1. */
export function standAt(p, dir, bloom, colony = colonyAt(p, dir, bloom)) {
  // the country first: groves some hundreds of metres long, and plains with next to nothing
  const { x, y, z } = dir, at = (noise, metres, a, b) => { const f = p.R / metres; return noise.noise(x * f + a, y * f + b, z * f - a); };
  // (on a world without rivers they stand in its meadows)
  const soil = p.bare?.turf ? p.soilAt(dir, p.fullMaxFreq) : null; if (soil?.salt > 0.2) return 0;
  const land = soil ? 0.75 * (soil.grass - 0.35) : 0.62 * at(p.nD, 1150, 3, 8) + 0.38 * at(p.nA, 390, 21, 2), clump = 0.7 * at(p.nA, 74, 9, 0) + 0.45 * at(p.nB, 27, 0, 3);
  return ramp(0.10, 0.52, 0.95 * land + 0.30 * colony - 0.21 + 0.62 * clump);
}
