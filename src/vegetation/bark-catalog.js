// Scanned bark the tree field wraps round trunks and limbs (./bark-library.js).
//
// Most are Quixel Megascans surfaces from Fab. They are not in this repository:
// Megascans may not be redistributed on their own. tools/import-megascans-bark.mjs
// turns each download (assets-src/megascans/bark/) into the game's own bundle in
// assets/fab/bark/, tools/publish-megascans.mjs uploads those to the asset site,
// and a game that cannot fetch them paints its own bark instead (./tree-atlas.js).
// Those marked `cc0` come from Poly Haven (assets-src/polyhaven/bark/) and are
// in the repository, in assets/surfaces/bark/. Those marked `grown` are of no scan:
// tools/grow-bark.mjs grows them, into assets/surfaces/bark-grown/.
//
// The order is the layer index in the bark texture arrays. `width` and `length`
// are the metres of stem one repeat of the scan covers around and along; the
// tree mesher wraps a stem a whole number of repeats. `relief` is the depth in
// metres its height map stands for, `span` how much of that map's range the bark
// takes up (all but its fiftieth part at either end), `open` how much of the sky its
// cracks leave it on the whole (barkSky in the material of the trees), `dye` what
// takes the cast of the day it was scanned on, or of that one tree, out of its hue (an oak of these is as orange as a fox), `fallback` the painted style that stands in.
export const BARKS = [
  { id: 'oak', source: 'oak_bark_thqpeg2s', width: 1, length: 2, relief: 0.049, span: [0.067, 0.714], open: 0.56, dye: [0.828, 1.035, 1.787], fallback: 'oak',
    name: 'Oak Bark', url: 'https://www.fab.com/listings/68025ac3-ac2f-4166-b045-2e9e18a64038' },
  { id: 'ash', source: 'ash_bark_vmgkdjxg', width: 2, length: 2, relief: 0.06, span: [0.30, 0.87], open: 0.89, dye: [0.986, 1.004, 1.037], fallback: 'oak',
    name: 'Ash Bark', url: 'https://www.fab.com/listings/b91f6291-b129-49da-be4f-9a1ffa8ac84f' },
  { id: 'beech', source: 'beech_bark_wmohcgfn', width: 1, length: 2, relief: 0.015, span: [0.23, 0.42], open: 0.53, dye: [0.969, 1.002, 1.069], fallback: 'beech',
    name: 'Beech Bark', url: 'https://www.fab.com/listings/830313f9-4aee-45b4-ac4f-e0caa88f1d0f' },
  { id: 'birch', source: 'birch_bark_sginfjhb', width: 1, length: 2, relief: 0.045, span: [0.45, 0.55], open: 0.767, dye: [0.901, 1.024, 1.226], fallback: 'birch',
    name: 'Birch Bark', url: 'https://www.fab.com/listings/0c11136e-9556-476d-8bc4-8f09d0ae4c78' },
  { id: 'pine', source: 'pine_bark_tfdmafdu', width: 1, length: 2, relief: 0.124, span: [0.16, 0.81], open: 0.679, dye: [0.931, 1.022, 1.089], fallback: 'pine',
    name: 'Pine Bark', url: 'https://www.fab.com/listings/c4a8438d-57d9-45bc-8df4-9cea3d40eaea' },
  { id: 'palm', source: 'palm_tree_bark', width: 0.65, length: 1.3, relief: 0.02, span: [0.35, 0.79], open: 0.702, fallback: 'ringed', cc0: true,
    name: 'Palm Tree Bark', url: 'https://polyhaven.com/a/palm_tree_bark' },
  { id: 'kapok', width: 1.2, length: 1.2, relief: 0.012, span: [0, 1], open: 0.87, fallback: 'beech', grown: true, name: 'Kapok Bark' },
  { id: 'fig', width: 1.2, length: 1.2, relief: 0.011, span: [0, 1], open: 0.81, fallback: 'beech', grown: true, name: 'Fig Bark' },
  // (two of stranger worlds: the hide of a dragon tree, and the peeling gold of a tree aloe)
  { id: 'hide', width: 1.1, length: 1.1, relief: 0.0042, span: [0, 1], open: 0.9, fallback: 'beech', grown: true, name: 'Dragon Tree Bark' },
  { id: 'flake', width: 1, length: 1, relief: 0.0094, span: [0, 1], open: 0.88, fallback: 'birch', grown: true, name: 'Tree Aloe Bark' },
];

// Which of them each bark style of a habit (./procgen/species.js) wears, and for those of the
// rainforest at what share of its own size: the scales of a pine at two thirds are those of a
// rain tree, and an ash's furrows at three quarters a dipterocarp's.
// (a third number: how deep its cracks are beside the scan's, when the size alone is not all)
const STYLE_BARK = {
  oak: 'oak', furrowed: 'oak', willow: 'oak', ash: 'ash', beech: 'beech', smooth: 'beech',
  birch: 'birch', ringed: 'birch', pine: 'pine', fir: 'pine', palm: 'palm',
  kapok: 'kapok', fig: 'fig', furrows: ['ash', 0.75], scales: ['pine', 0.62, 0.55], cracks: ['oak', 0.8], hide: 'hide', skin: ['hide', 2.1], flake: 'flake',
};
const worn = Object.fromEntries(Object.entries(STYLE_BARK).map(([style, bark]) => {
  const [id, size, deep = 1] = Array.isArray(bark) ? bark : [bark, 1], layer = Math.max(0, BARKS.findIndex((b) => b.id === id)), { width, length, dye = [1, 1, 1] } = BARKS[layer];
  return [style, { layer, width: width * size, length: length * size, deep: size * deep, dye }];
}));
/** The bark a style wears: its layer in the arrays, the metres one repeat of it covers, how `deep` it is beside the scan, and its `dye`. */
export const barkOf = (style) => worn[style] || worn.oak;
export const barkLayer = (style) => barkOf(style).layer;

// One layer more lies after the barks: the earth a tree blown over tears up
// with its roots, a scan of bare ground that ships with the game
// (../terrain-scan-manifest.js). `luma` is its mean luminance.
export const EARTH_SCAN = { layer: BARKS.length, scan: '/assets/surfaces/scan/forest_ground_04', luma: 0.115 };

export const BARK_SIZE = 1024;      // edge of a layer in texels
export const BARK_PUBLISHED = 'https://dp-assets.eray.top/bark/';
export const BARK_LOCAL = '/assets/fab/bark/';
export const BARK_OPEN = '/assets/surfaces/bark/';
export const BARK_GROWN = '/assets/surfaces/bark-grown/';
