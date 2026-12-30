// No two worlds of a type had the same history. What a type has in common is in bare.js; here a world is
// given a make of its own within it: how much was flooded, struck, blown over or torn open, and when.
// A make sets what one sees from space; around it every number is drawn anew for each world.
import { makeRng } from '../rng.js';

const TYPES = {
  craters: [
    // as it was left: a few seas of lava on the side where the crust is thin
    { share: 1.0 },
    // struck until every crater lies in another, with no lava but in the floors of the great basins
    { share: 0.8, mare: [0.03, 0.09], density: [0.95, 1], old: [0.93, 0.97], basins: [2.0, 3.2], heroes: [5, 9], dark: [0.34, 0.44] },
    // drowned: old rims stand out of the lava like atolls
    { share: 0.9, mare: [0.44, 0.62], mareAge: [0.45, 0.65], old: [0.86, 0.92], basins: [1.0, 1.7], swell: [0.6, 0.9], heroes: [3, 8] },
    // struck again of late, and streaked with rays from pole to pole
    { share: 0.8, mare: [0.05, 0.2], density: [0.62, 0.8], heroes: [12, 17], rayed: [1.6, 2.4], old: [0.78, 0.88], basins: [0.4, 0.9] },
    // lopsided: one half high, the other low
    { share: 0.8, mare: [0.20, 0.36], swell: [1.6, 2.4], basins: [0.2, 0.7], density: [0.8, 0.95], heroes: [4, 9] },
  ],
  desert: [
    { share: 1.0 },
    { share: 0.9, sand: [0.68, 0.86], floods: [0.1, 0.5], craters: [0.04, 0.12], dark: [0.1, 0.3] },                              // one sea of sand
    { share: 0.9, sand: [0.06, 0.18], floods: [1.1, 1.8], canyons: [1.3, 2.0], buttes: [0.4, 0.6], craters: [0.08, 0.2] },       // cut to pieces by floods
    { share: 0.9, sand: [0.10, 0.28], floods: [0, 0.4], craters: [0.45, 0.75], domes: [0.5, 0.9], dust: [0.2, 0.45], canyons: [0.3, 0.7] },   // old and struck, with cones and domes on it
    { share: 0.7, sand: [0.20, 0.40], floods: [0.5, 1.0], dust: [0.72, 0.95], ridges: [0.4, 0.7], craters: [0.1, 0.3], dark: [0.05, 0.2] },   // under a mantle of dust
  ],
  strata: [
    { share: 1.0 },
    { share: 0.9, dark: [0.05, 0.16], canyons: [1.4, 2.1], craters: [0.04, 0.10], buttes: [0.45, 0.65], domes: [0.3, 0.6] },     // pale tables between great canyons
    { share: 0.9, dark: [0.62, 0.80], dust: [0.1, 0.2], necks: [0.65, 0.9], canyons: [0.4, 0.8], craters: [0.08, 0.2] },         // under black sand, with the throats of volcanoes
    { share: 0.8, dark: [0.18, 0.38], domes: [0.95, 1], ridges: [1.3, 1.7], canyons: [0.2, 0.6], buttes: [0, 0.12], craters: [0.2, 0.45], thick: [500, 800] },   // domes worn down to rings
    { share: 0.8, dark: [0.2, 0.5], dust: [0.6, 0.85], ridges: [0.5, 0.8], craters: [0.3, 0.6], canyons: [0.6, 1.1] },           // old, and half buried
  ],
  lava: [
    { share: 1.0, reach: [0.8, 1.5], faded: [0.1, 0.4], vented: [0.2, 0.6], fields: [4, 8], pits: [30, 60], massifs: [0, 3] },
    { share: 0.9, shields: [3, 6], tall: [1.5, 1.9], melt: [0.02, 0.08], rifts: [0, 0.3], swell: [0.7, 1.1], craters: [0.08, 0.2], reach: [1.8, 2.8], faded: [0.5, 0.8], vented: [0.85, 1], fields: [2, 4], pits: [10, 24], massifs: [2, 4] },      // a few great volcanoes, and wide plains between
    { share: 0.9, shields: [6, 12], melt: [1.3, 1.9], rifts: [0.6, 1.2], swell: [1.4, 2.0], craters: [0, 0.02], reach: [0.7, 1.2], faded: [-0.1, 0.2], fields: [3, 6], pits: [16, 40], massifs: [4, 7], high: [3000, 4600] },               // seas of melt, with land standing in them
    { share: 0.9, shields: [22, 34], tall: [0.35, 0.6], melt: [0, 0.10], rifts: [0, 0.4], cones: [0.7, 1], craters: [0, 0.03], swell: [0.4, 0.8], reach: [2, 3], faded: [0.7, 0.95], vented: [0.9, 1], fields: [6, 12], pits: [90, 150], massifs: [2, 5], high: [4200, 6500] },   // low pits by the dozen
    { share: 0.8, shields: [5, 10], rifts: [1.8, 2.6], melt: [0.1, 0.3], swell: [1.3, 1.9], cracks: [0.6, 0.9], craters: [0.02, 0.08], reach: [1.2, 2.0], faded: [0.2, 0.5], vented: [0.3, 0.6], fields: [3, 6], pits: [20, 40], massifs: [0, 2] },  // torn open
    { share: 0.7, shields: [8, 16], tall: [0.7, 1.0], melt: [0, 0], rifts: [0.4, 0.9], flows: [0.35, 0.55], craters: [0.35, 0.6], swell: [1.2, 1.6], reach: [2.2, 3.4], faded: [0.4, 0.7], vented: [0.5, 0.8], fields: [2, 5], pits: [20, 50], massifs: [4, 8], high: [2600, 4200] },   // going cold
  ],
  ranges: [
    { share: 1.0 },
    { share: 0.8, caps: [0.62, 0.85], rifts: [1, 2], chains: [3, 6], tongues: [0.7, 0.95] },                  // caps halfway to the equator
    { share: 0.8, plains: [0.18, 0.34], caps: [0.2, 0.4], swell: [1.4, 2.0], chains: [6, 10], peaks: [2200, 2800] },             // low country under level ice
    { share: 0.7, rifts: [4, 6], riftDeep: [2600, 4200], caps: [0.1, 0.35], chains: [3, 5], stain: [0.3, 0.6] },                 // pulled apart
    { share: 0.7, craters: [0.2, 0.4], age: [0.4, 0.55], stain: [0.05, 0.2], chains: [9, 12], peaks: [1700, 2300], caps: [0.2, 0.45] },   // old and struck
  ],
  lines: [
    { share: 1.0, arcs: [260, 420], stain: [0.7, 1.1] },
    { share: 0.8, arcs: [70, 130], stain: [1.3, 1.7], chaos: [0.12, 0.3], dusk: [0.2, 0.5] },                                   // few lines, but dark ones
    { share: 0.8, arcs: [380, 520], stain: [0.35, 0.6], dusk: [0, 0.25], swell: [1.2, 1.8] },                                   // white, and scored all over
    { share: 0.6, arcs: [160, 260], stain: [0.9, 1.3], dusk: [0.9, 1.2], order: [0.6, 0.85], chaos: [0, 0.08] },                 // one face stained
  ],
  grooves: [
    { share: 1.0, renewed: [0.5, 0.68] },
    { share: 0.9, renewed: [0.78, 0.92], order: [0.3, 0.6], stain: [0.5, 0.9], frost: [0, 0.4] },                                // hardly a block of the old country left
    { share: 0.9, renewed: [0.22, 0.38], frost: [0.6, 1], craters: [0.8, 1], sided: [0, 0.4], rayed: [5, 8] },                                 // little but the old country
    { share: 0.7, renewed: [0.45, 0.65], sided: [0.7, 0.95], rifts: [2, 4], frost: [0, 0.3], dirt: [0.4, 0.55] },
  ],
  chaos: [
    { share: 1.0, chaos: [0.35, 0.55] },
    { share: 0.8, chaos: [0.8, 1.0], arcs: [20, 60], stain: [0.7, 1.1], dusk: [0.5, 0.9] },                                    // nothing left whole
    { share: 0.8, chaos: [0.14, 0.24], arcs: [160, 260], stain: [1.3, 1.8], craters: [0, 0.05] },
    { share: 0.7, chaos: [0.3, 0.5], arcs: [10, 40], stain: [0.2, 0.5], plains: [0.15, 0.32], dusk: [0, 0.2] },                  // with lakes that froze over
  ],
  stripes: [
    { share: 1.0, renewed: [0.45, 0.65], stripes: [4, 6], loose: [0.3, 0.6] },
    { share: 0.8, renewed: [0.78, 0.95], stripes: [8, 11], loose: [0.7, 1], arcs: [80, 150], craters: [0.2, 0.4] },
    { share: 0.8, renewed: [0.18, 0.32], stripes: [3, 4], loose: [0.6, 1], arcs: [0, 25], dirt: [0.45, 0.6], rifts: [1, 3] },
  ],
  dusty: [
    { share: 1.0, sided: [0.7, 0.95] },
    { share: 0.8, sided: [0, 0.2], laid: [0.02, 0.14], rayed: [6, 9], craters: [0.7, 0.9] },                                     // grey, and starred with rays
    { share: 0.8, sided: [0, 0.35], laid: [0.34, 0.5], rayed: [1, 3], craters: [0.95, 1], rifts: [1, 2] },                       // black all over
    { share: 0.6, sided: [0.3, 0.6], frost: [0.7, 1], rayed: [2, 5], plains: [0.04, 0.12] },
  ],
  plains: [
    { share: 1.0, basin: [0.38, 0.5], tilt: [0.05, 0.35], frayed: [0.16, 0.28] },
    { share: 0.8, basin: [0.56, 0.68], belt: [0.4, 0.8], plains: [0.10, 0.14], peaks: [3000, 3800], tilt: [0.5, 1.3], frayed: [0.3, 0.55], renewed: [0.8, 0.9] },
    { share: 0.8, basin: [0.24, 0.32], belt: [1.3, 1.7], renewed: [0.42, 0.58], rifts: [2, 3], plains: [0.03, 0.05], tilt: [0.2, 0.9], frayed: [0.35, 0.6] },
  ],
};
// Ground, rock and the rest for lava that is not simply black (BURNT in bare.js has the usual two).
const LAVAS = [
  { ground: '#3a352b', rock: '#211d1a', first: '#c0b476', second: '#ff6a24', old: '#6f6950', rust: '#6b4330' },    // yellow with sulphur
  { ground: '#343437', rock: '#232224', first: '#b9ac84', second: '#ff5a1c', old: '#5a5857', rust: '#57453d' },    // grey under ash
  { ground: '#2c2120', rock: '#1d1716', first: '#c09a58', second: '#ff5a1c', old: '#57382e', rust: '#6d2f1b' },    // red with rust
];

/** The same recipe with this world's own make in it. */
export function made(spec) {
  const list = TYPES[spec.kind ?? spec.form]; if (!list) return spec;
  const rng = makeRng(spec.seed + ':bare:make'), all = list.reduce((n, m) => n + m.share, 0); let at = rng() * all, i = 0; while (i < list.length - 1 && (at -= list[i].share) > 0) i++;
  const options = { ...spec.options }, whole = new Set(spec.form === 'ice' ? ['chains', 'rifts', 'stripes', 'arcs'] : ['shields', 'fields', 'pits', 'massifs']);
  for (const [name, range] of Object.entries(list[i])) {
    if (name === 'share') continue; const v = range[0] + (range[1] - range[0]) * rng();
    if (name === 'tall') options.tall = (3600 / options.gravity) * v; else if (name === 'melt') options.melt = 0.3 * options.activity * v; else options[name] = whole.has(name) ? Math.round(v) : v;
  }
  if (options.tall) options.tall = Math.min(16000, Math.max(1500, options.tall));
  let { look } = spec; if (spec.form === 'lava' && rng() < 0.62) look = LAVAS[Math.floor(rng() * LAVAS.length)];
  return { ...spec, options, look };
}
