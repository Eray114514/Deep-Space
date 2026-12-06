import { treeEntries } from './tree-species.js';

// The trees the field draws on this planet: every individual of every species
// and stage (./tree-species.js), each with its geometry chain and the atlas
// its leaves are in. A low-end machine (`variants` of 2) gets the short list.
export function fieldSpecies(planet,variants) {
  return treeEntries(planet.flora.trees,variants>2 ? 'full' : 'lean');
}
