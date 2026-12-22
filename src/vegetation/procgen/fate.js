// What a tree has been through. Two of a kind that have led the same life look
// alike however their twigs fall, and a wood of them looks stamped: so each has
// its own, and the growers build it in from the start.
//
//   whole    as its kind grows
//   leaning  all to one side: a neighbour had the light on the other
//   gapped   a great limb came down: its stub, and a gap to the bole
//   broken   the top went in a storm, and what is left spreads round the stump
//   spread   lower and broader: it has had room
const LIVES = ['whole', 'leaning', 'gapped', 'spread', 'broken'];
const COMMON = [0, 0, 0, 1, 1, 2, 2, 3, 3, 4];

/** Whether the individual `variant` of a kind has grown with room all round it. */
export const grownOpen = (variant) => variant !== undefined && LIVES[variant % LIVES.length] === 'spread';

/** `variant` numbers the individuals of a kind that are grown together: each gets a life the others have not. */
export function fateOf(rng, variant) {
  const life = LIVES[variant === undefined ? COMMON[Math.floor(rng() * COMMON.length)] : variant % LIVES.length];
  const at = rng() * Math.PI * 2, wide = 0.5 + 0.25 * rng();
  const from = (a) => Math.abs(((a - at) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  return {
    life, at,
    // how far the crown goes out towards `a`, over what is usual
    reach: life === 'leaning' ? (a) => 0.92 + 0.36 * Math.cos(a - at) : life === 'spread' ? () => 1.12 : () => 1,
    // whether what grew towards `a` is gone
    lost: life === 'gapped' ? (a) => from(a) < wide : () => false,
    // how much of the height is left
    tall: life === 'broken' ? 0.86 : life === 'spread' ? 0.9 : 1,
  };
}
