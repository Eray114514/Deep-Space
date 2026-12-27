// What trees a strange world has. No two have the same: one kind gives a world its look,
// being most of what stands there, and one or two others have stands of their own among it,
// or its edges, or its heights. On some there is hardly anything but the one.
//
// `shares` is as tree-species.js wants it: how much of the trees each kind is in the heart of
// a stand, at its edge and by itself in open country, and high up. No renderer imports.
import { makeRng } from '../rng.js';
import { SNAG, SNAGS } from './tree-country.js';

// How often a kind gives a world its look, how often it comes along, and where it does best.
const KINDS_OF = {
  dragon:  { look: 1.3,  aside: 0.8, at: [1.0, 0.75, 1.35] },
  bottle:  { look: 1.0,  aside: 0.7, at: [1.0, 1.0, 0.45] },
  quiver:  { look: 0.95, aside: 1.0, at: [0.6, 1.25, 1.5] },
  groundsel: { look: 0.6, aside: 0.6, at: [0.8, 0.8, 2.2] },
  chalice: { look: 0.8,  aside: 1.0, at: [1.15, 0.6, 1.0] },
  veil:    { look: 0.45, aside: 0.5, at: [0.6, 1.1, 0.3] },
  frond:   { look: 0.35, aside: 0.7, at: [0.5, 1.2, 1.3] },
};

const draw = (rng, names, much) => {
  let roll = rng() * names.reduce((sum, name) => sum + KINDS_OF[name][much], 0);
  return names.find((name) => (roll -= KINDS_OF[name][much]) < 0) ?? names[names.length - 1];
};

/**
 * @param planet  its seed; `tuning.trees` names the kinds of one whose trees were chosen, the first the commonest
 * @returns names, the commonest first, and shares by name
 */
export function strangeWoods(planet) {
  const rng = makeRng(planet.seed + ':flora:kinds'), names = [], all = Object.keys(KINDS_OF);
  // (all rolls are made whatever is chosen, so a choice changes nothing else)
  const first = draw(rng, all, 'look'), second = draw(rng, all.filter((name) => name !== first), 'aside');
  const third = draw(rng, all.filter((name) => name !== first && name !== second), 'aside');
  const alone = rng(), more = rng(), much = rng(), chosen = planet.tuning?.trees;
  if (chosen) names.push(...chosen); else { names.push(first, second); if (more < 0.45) names.push(third); }
  // from a world of one tree, with now and then another, to one where every third is something else
  const rest = alone < 0.3 ? 0.05 : 0.14 + 0.22 * much, parts = names.length > 2 ? [1 - rest, 0.62 * rest, 0.38 * rest] : [1 - rest, rest];
  const shares = Object.fromEntries(names.map((name) => [name, [0, 0, 0]]));
  for (let where = 0; where < 3; where++) {
    const sizes = names.map((name, k) => parts[k] * KINDS_OF[name].at[where]), sum = sizes.reduce((a, b) => a + b, 0);
    names.forEach((name, k) => { shares[name][where] = sizes[k] / sum; });
  }
  return { names, shares: { ...shares, [SNAG]: [SNAGS, SNAGS, SNAGS] } };
}

/**
 * How close they stand: `close` of the places in a stand that have a tree, and how many there
 * are by themselves outside of one. A closed wood on one world is a park on the next, and on
 * another each of them has the plain to itself. 1 is as close as a stand can be.
 */
export function strangeRoom(planet) {
  const rng = makeRng(planet.seed + ':flora:room'), sort = rng(), t = rng();
  if (planet.type !== 'exotic' || planet.tuning?.trees || sort < 0.32) return { close: 1, lone: 1 };
  return sort < 0.74 ? { close: 0.42 + 0.26 * t, lone: 1.1 } : { close: 0.12 + 0.12 * t, lone: 1.5 };
}
