// How far out a stone is drawn, and by whom. Its `sight` is half its diagonal,
// less for what is flat or thin. Within HAND times that, it is one of the
// stones about the walker (rock-field.js): they are stood on, throw shadows
// and come in four levels. From there out to LOST times it, where the last of
// it is under a pixel tall, the same stone is one of the far ones, which a
// worker places by the same rule (rock-horizon.js) and the graphics card
// draws in their simplest mesh.
export const HAND = 240, LOST = 1200;

const SIGHT = { rubble: 0.6, pebbles: 0.6 };
export const sightOf = (role) => SIGHT[role] ?? 1;

export const SEEN = 300;       // without far ones (WebGL), and for wood: out to this many times its reach
export const SEEN_FLAT = 110;  // and what lies flat on the ground less far

// The grids stones are laid on, with how far about the walker they are kept.
// `kin` tells the shader which of them a far stone belongs to.
export const TIERS = [
  { kin: 0, cell: 32, lanes: 6, radius: 340, batch: 48, salt: 0x51ed270b },
  { kin: 1, cell: 256, lanes: 2, radius: 3200, batch: 16, salt: 0x2f6b1d93 },
  { kin: 2, cell: 16, lanes: 3, radius: 180, batch: 40, salt: 0x6d2b79f5, litter: true },
];
// Stable detached blocks between individual stones and the sparse crags.
// The last tier owns separate seeds and is appended after the near tiers.
export const EJECTA = { kin: 4, cell: 96, lanes: 4, radius: 1150, batch: 24, salt: 0x7f6a1539, blocks: true };
// The boulders of the first tier's own cells. A stone is lost to the eye at
// the edge of that tier; a boulder is still a dozen pixels tall there, and has
// to have been standing long before. It keeps to its cell, seed and place.
export const BOULDERS = { ...TIERS[0], kin: 3, radius: 700, batch: 224, least: true };
/** The largest stone of the first tier: the boulders are the rest. */
export const splitAt = (reach) => TIERS[0].radius * reach / SEEN;

/** How near one of the walker's own tiers has to have it before the far one goes. */
export const handAt = (sight, radius) => Math.min(HAND * sight, 0.9 * radius);

// The far stones: the same cells, in rings by size. Each ring reaches as far as
// its largest can be seen, and is worked out `chunk` cells square at a time.
const RINGS = [
  [TIERS[0], [[0, 0.28, 4], [0.28, 0.56, 8], [0.56, 1.13, 8], [1.13, 2.3, 8], [2.3, Infinity, 8]]],
  [TIERS[1], [[0, 2.3, 1], [2.3, 4.6, 2], [4.6, Infinity, 2]]],
  [TIERS[2], [[0, 0.28, 8], [0.28, Infinity, 16]]],
  [EJECTA, [[0, 2.6, 3], [2.6, Infinity, 3]]],
];
/** The furthest that any of a kin is drawn, by `kin`: few are so large that they could be seen from further. */
export const FURTHEST = [4000, 12000, 1100, 4000, 5600];
export function farRings(barren) {
  return RINGS.filter(([tier]) => barren || !tier.blocks).flatMap(([{ kin, cell, lanes, salt, litter, blocks }, rings]) =>
    rings.map(([least, most, chunk]) =>
      ({ kin, cell, lanes, salt, litter, blocks, least, most, chunk, radius: Math.min(LOST * most, FURTHEST[kin]), ring: true })));
}
