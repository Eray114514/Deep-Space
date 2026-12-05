// Scanned ground the terrain shader lays over the procedural palette.
//
// Two sets, each one texture array: `near` are close-range scans a couple of
// metres across (what is under your boots); `aerial` are drone scans tens of
// metres across (what a hillside looks like from the air). The order is the
// array layer index and is what the shader's NEAR_* / AERIAL_* constants name.
//
// All are CC0, from Poly Haven unless `ambientcg` names an ambientCG asset: see assets/surfaces/scan/SOURCES.md, written by
// tools/fetch-ground-scans.mjs, which also downloads and converts them.
//
// A near scan is laid NEAR_TILE metres across, or a whole fraction of that:
// `tile` is how many times it repeats in one such square, for scans of a
// smaller patch of ground. `relief` is the depth in metres its height map
// stands for, `bump` scales its normal map.
export const NEAR_TILE = 2.4;
export const NEAR_SCANS = [
  { id: 'lawn_grass', ambientcg: 'Grass004', use: 'meadow floor: short grass', tile: 1, relief: 0.05, bump: 1.4 },
  { id: 'forest_leaves_03', use: 'woodland floor: leaf litter', tile: 1, relief: 0.04, bump: 1.3 },
  { id: 'forest_ground_04', use: 'bare soil with roots and pebbles', tile: 1, relief: 0.06, bump: 1.3 },
  { id: 'withered_grass', use: 'dry grassland', tile: 1, relief: 0.05, bump: 1.4 },
  { id: 'rock_face_03', use: 'bedrock on steep ground', tile: 1, relief: 0.14, bump: 1.3 },
  { id: 'rocks_ground_02', use: 'scree and stony soil', tile: 1, relief: 0.09, bump: 1.3 },
  { id: 'coast_sand_03', use: 'beach sand', tile: 1, relief: 0.025, bump: 1.2 },
  { id: 'snow_02', use: 'snow', tile: 1, relief: 0.04, bump: 1.2 },
];

export const AERIAL_SCANS = [
  { id: 'aerial_grass_rock', use: 'grassland seen from the air' },
  { id: 'aerial_ground_rock', use: 'bare ground seen from the air' },
  { id: 'rocky_terrain_02', use: 'turf broken by outcrops, 90 m across' },
  { id: 'aerial_rocks_02', use: 'crags and gullies, 50 m across' },
];

export const SCAN_DIRECTORY = '/assets/surfaces/scan/';
// Layers replaced by Megascans surfaces. They are not in this repository: a
// published game takes them from the asset site, the development server from
// assets/fab/scan/ on this machine (tools/import-megascans-scan.mjs writes
// them, tools/publish-megascans.mjs uploads them).
export const SCAN_OVERRIDES_PUBLISHED = 'https://deep-space-assets.pages.dev/scan/';
export const SCAN_OVERRIDES_LOCAL = '/assets/fab/scan/';
export const NEAR_SIZE = 1024;
export const AERIAL_SIZE = 1024;
