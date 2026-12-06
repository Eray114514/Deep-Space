// Seeded procedural flora: per-planet hue palette, generated tree species and
// bushes (src/vegetation/tree-species.js) and meadow patches of grass tufts,
// weeds and flowers (src/vegetation/procgen/meadow.js).

import * as THREE from 'three';
import { makeRng } from './rng.js';
import { buildTreeSpecies, disposeTreeSpecies, estimateCanopyColor, estimateRainCanopyColor } from './vegetation/tree-species.js';
import { buildMeadowPatch, estimateMeadowTint, matchMeadowColor, meadowBreed, meadowFlower } from './vegetation/procgen/meadow.js';

// planet.js caches this at construction (planet.floraPal) so the terrain
// palette can borrow the canopy colour BEFORE it gets blended — deriving it
// twice from a mutated base would drift the species colours
export function floraPalette(planet, rng) {
  const base = (planet.pal.forest || planet.pal.land[Math.min(2, planet.pal.land.length - 1)].c).clone();
  // alien hue drift: exotic/toxic worlds shift hard, lush worlds sometimes
  // drift only inside a natural green range.  Keep the two historical RNG
  // draws on ordinary worlds so later authored species remain deterministic.
  let shift;
  if (planet.type === 'exotic') shift = 0.15 + rng() * 0.5;
  else if (planet.type === 'toxic') shift = 0.1 + rng() * 0.3;
  else {
    const variant = rng();
    const hue = rng();
    shift = (hue - 0.5) * (variant < 0.12 ? 0.1 : 0.035);
  }
  const alien = planet.type === 'exotic' || planet.type === 'toxic';
  const canopy = base.clone().offsetHSL(shift, alien ? 0.18 : 0.08, alien ? 0.06 : 0.025);
  const secondHue = rng();
  const canopy2 = canopy.clone().offsetHSL(alien ? 0.3 + secondHue * 0.35 : (secondHue - 0.5) * 0.055,
    alien ? 0.05 : -0.025, (rng() - 0.5) * (alien ? 0.1 : 0.025));
  const trunk = (planet.pal.rock || base).clone()
    .lerp(new THREE.Color(0.24, 0.15, 0.1), 0.45 + rng() * 0.3);
  const accent = new THREE.Color().setHSL(rng(), 0.85, 0.58);
  const palette = { canopy, canopy2, trunk, accent };
  // a wood seen from above; the terrain paints distant woodland with it
  palette.crown = estimateCanopyColor(palette);
  // and its rainforest, where a temperate world has one
  if (planet.type === 'lush' || planet.type === 'ocean') palette.crownRain = estimateRainCanopyColor(palette);
  return palette;
}

// every geometry here is a pure function of the planet seed
export function buildFlora(planet) {
  const rng = makeRng(planet.seed + ':flora');
  const pal = planet.floraPal || floraPalette(planet, rng);
  // Trees and shrubs: grown by src/vegetation/tree-species.js, drawn by the
  // tree field (farflora.js) and near scatter (scatter.js). `dispose` lets
  // the planet's generic flora teardown release the species geometry and atlas.
  const trees = buildTreeSpecies(planet, pal);
  trees.dispose = () => disposeTreeSpecies(trees);
  // the far canopy takes the colour of the trees that were actually grown
  if (pal.crown) {
    const mean = [0, 1, 2].map((k) => trees.species.reduce((sum, s) => sum + s.crown.color[k], 0) / trees.species.length);
    pal.crown.setRGB(mean[0], mean[1], mean[2]);
  }
  // meadows lean toward the planet's canopy colour instead of bare dirt —
  // the ground tint alone made grass vanish on dark soils
  const grassTint = pal.canopy.clone().offsetHSL(0, 0.08, 0.025);
  const breed = meadowBreed(planet);
  const pick = meadowFlower(planet, breed, makeRng(planet.seed + ':meadow-v2-flower'));
  const look = { flower: pick.flower, accent: pick.alien ? pal.accent : null, tint: estimateMeadowTint(grassTint) };
  const grass = buildMeadowPatch(makeRng(planet.seed + ':meadow-v2-near'), breed, 'near', look);
  const meadowColor = grass.userData.meadowColor;
  return {
    trees,
    shrub: trees.shrub.geometries.mid,
    // The three meshes share the same deterministic placement field. Only
    // their blade complexity changes with distance: a dense meadow therefore
    // keeps its silhouette without paying near-blade cost at the far rim.
    grass,
    grassMid: matchMeadowColor(buildMeadowPatch(makeRng(planet.seed + ':meadow-v2-mid'), breed, 'mid', look), meadowColor),
    grassFar: matchMeadowColor(buildMeadowPatch(makeRng(planet.seed + ':meadow-v2-far'), breed, 'far', look), meadowColor),
    grassTint,
  };
}
