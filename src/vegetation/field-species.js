import { floraPalette } from '../flora.js';
import { makeRng } from '../rng.js';
import { buildTreeSpecies, disposeTreeSpecies } from './tree-species.js';

// Each generator returns its own matching geometry chain and baked atlas.
// The field consumes this list without knowing how any species was grown.
export function fieldSpecies(planet,variants) {
  const flora=planet.flora;
  const sets=[flora.trees];
  if (variants>2) {
    if (!flora.fieldTrees) {
      const start=performance.now();
      const input={type:planet.type,seed:planet.seed+':field-variants-v1',intSeed:planet.intSeed^0xe21c};
      const palette=planet.floraPal || floraPalette(planet,makeRng(planet.seed+':flora'));
      const set=buildTreeSpecies(input,palette);
      set.buildMs=performance.now()-start;
      set.dispose=()=>disposeTreeSpecies(set);
      flora.fieldTrees=set;
    }
    sets.push(flora.fieldTrees);
  }
  return sets.flatMap(set=>set.species.map(s=>({...s,atlas:set.atlas})));
}
