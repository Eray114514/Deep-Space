// Scanned bark the tree field wraps round trunks and limbs (./bark-library.js).
//
// Most are Quixel Megascans surfaces from Fab. They are not in this repository:
// Megascans may not be redistributed on their own. tools/import-megascans-bark.mjs
// turns each download (assets-src/megascans/bark/) into the game's own bundle in
// assets/fab/bark/, tools/publish-megascans.mjs uploads those to the asset site,
// and a game that cannot fetch them paints its own bark instead (./tree-atlas.js).
// Those marked `cc0` come from Poly Haven (assets-src/polyhaven/bark/) and are
// in the repository, in assets/surfaces/bark/.
//
// The order is the layer index in the bark texture arrays. `width` and `length`
// are the metres of stem one repeat of the scan covers around and along; the
// tree mesher wraps a stem a whole number of repeats. `relief` is the depth in
// metres its height map stands for, `fallback` the painted style that stands in.
export const BARKS = [
  { id: 'oak', source: 'oak_bark_thqpeg2s', width: 1, length: 2, relief: 0.049, fallback: 'oak',
    name: 'Oak Bark', url: 'https://www.fab.com/listings/68025ac3-ac2f-4166-b045-2e9e18a64038' },
  { id: 'ash', source: 'ash_bark_vmgkdjxg', width: 2, length: 2, relief: 0.06, fallback: 'oak',
    name: 'Ash Bark', url: 'https://www.fab.com/listings/b91f6291-b129-49da-be4f-9a1ffa8ac84f' },
  { id: 'beech', source: 'beech_bark_wmohcgfn', width: 1, length: 2, relief: 0.015, fallback: 'beech',
    name: 'Beech Bark', url: 'https://www.fab.com/listings/830313f9-4aee-45b4-ac4f-e0caa88f1d0f' },
  { id: 'birch', source: 'birch_bark_sginfjhb', width: 1, length: 2, relief: 0.045, fallback: 'birch',
    name: 'Birch Bark', url: 'https://www.fab.com/listings/0c11136e-9556-476d-8bc4-8f09d0ae4c78' },
  { id: 'pine', source: 'pine_bark_tfdmafdu', width: 1, length: 2, relief: 0.124, fallback: 'pine',
    name: 'Pine Bark', url: 'https://www.fab.com/listings/c4a8438d-57d9-45bc-8df4-9cea3d40eaea' },
  { id: 'palm', source: 'palm_tree_bark', width: 0.65, length: 1.3, relief: 0.02, fallback: 'ringed', cc0: true,
    name: 'Palm Tree Bark', url: 'https://polyhaven.com/a/palm_tree_bark' },
];

// Which scan each bark style of a habit (./procgen/species.js) wears.
const STYLE_BARK = {
  oak: 'oak', furrowed: 'oak', willow: 'oak', ash: 'ash', beech: 'beech', smooth: 'beech',
  birch: 'birch', ringed: 'birch', pine: 'pine', fir: 'pine', palm: 'palm',
};
export function barkLayer(style) {
  const index = BARKS.findIndex((bark) => bark.id === (STYLE_BARK[style] || 'oak'));
  return Math.max(0, index);
}

// One layer more lies after the barks: the earth a tree blown over tears up
// with its roots, a scan of bare ground that ships with the game
// (../terrain-scan-manifest.js). `luma` is its mean luminance.
export const EARTH_SCAN = { layer: BARKS.length, scan: '/assets/surfaces/scan/forest_ground_04', luma: 0.115 };

export const BARK_SIZE = 1024;      // edge of a layer in texels
export const BARK_PUBLISHED = 'https://dp-assets.eray.top/bark/';
export const BARK_LOCAL = '/assets/fab/bark/';
export const BARK_OPEN = '/assets/surfaces/bark/';
