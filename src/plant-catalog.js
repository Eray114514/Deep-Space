// The packages of the plants on the ground (src/plant-field.js).
//
// Most are grown, not scanned: tools/grow-ground-plants.mjs writes them to
// assets/plants/, in the repository.
export const PLANTS_GROWN = '/assets/plants/';

// The scans: ferns and broad-leaved weeds, flowers and tussocks. The game still
// draws those the plant field marks as scans (the poppy and the philodendron);
// the others were what stood there before, and are kept to compare with.
//
// All are Quixel Megascans from Fab. They are not in this repository: Megascans
// may not be redistributed on their own. tools/import-megascans-plant.mjs turns
// each download (assets-src/megascans/plants/) into the game's own package in
// assets/fab/plant/, tools/publish-megascans.mjs uploads those to the asset
// site.
//
// A scan comes as several plants (variants), each at several levels of detail.
// `variants` is how many of them the package keeps (an even pick through the
// scan, or the ones `pick` names by their letters), `near` and `mid` the most
// triangles a plant may have at arm's length and across a clearing (no `mid`:
// the plant goes straight from its near mesh to two crossed pictures of
// itself), `texture` the edge of its leaf atlas in the package: a leaf as
// long as a forearm, met at eye level, wants the scan's full two thousand.
// Where each grows is the plant field's business.
export const PLANTS = [
  { id: 'lady_fern', source: 'lady_fern_wdvlditia', variants: 5, near: 800, mid: 200, texture: 1024,
    name: 'Lady Fern', url: 'https://www.fab.com/listings/3eead001-af7f-4b65-afcc-89c368f089bc' },
  { id: 'bracken_fern', source: 'bracken_fern_seeow', variants: 4, near: 200, texture: 1024,
    name: 'Bracken Fern', url: 'https://www.fab.com/listings/b4bf4ef7-f341-48ee-b851-c3297909485d' },
  { id: 'leather_fern', source: 'leather_fern_tkytbjdia', variants: 4, near: 800, mid: 230, texture: 1024,
    name: 'Leather Fern', url: 'https://www.fab.com/listings/9b548af1-d8f2-4287-877a-b2d9195b4140' },
  { id: 'leafy_weeds', source: 'leafy_weeds_rbpir', variants: 3, near: 320, texture: 1024,
    name: 'Leafy Weeds', url: 'https://www.fab.com/listings/850cd660-4a20-4a96-ae4d-837d0d3cb14d' },
  { id: 'grass_clumps', source: 'grass_clumps_rbdoo', variants: 3, near: 900, texture: 1024,
    name: 'Grass Clumps', url: 'https://www.fab.com/listings/d22b2fc3-9389-4d39-894c-5369a7e49ddf' },
  { id: 'tundra_grass', source: 'tundra_grass_wk2oaeyqx', variants: 4, near: 800, texture: 1024,
    name: 'Tundra Grass', url: 'https://www.fab.com/listings/3d87458a-9492-4098-94e9-e45cc593f00f' },
  { id: 'field_poppy', source: 'field_poppy_vmcobd0ja', variants: 5, near: 800, texture: 1024,
    name: 'Field Poppy', url: 'https://www.fab.com/listings/66cb2706-bc30-4f26-92ec-cad48723bd4a' },
  { id: 'white_windflower', source: 'white_windflower_sktln', variants: 4, near: 1100, texture: 1024,
    name: 'White Windflower', url: 'https://www.fab.com/listings/c424145b-871b-4053-8fc2-d8e635f8a6a4' },
  // broad leaves of the wet tropics, for the rainforest floor
  { id: 'money_plant', source: 'money_plant_uchmfdyia', variants: 4, near: 200, texture: 1024,
    name: 'Money Plant', url: 'https://www.fab.com/listings/ace17ad9-84af-4eea-ba72-c207ab1746d7' },
  { id: 'xanadu', source: 'xanadu_siroz', variants: 6, pick: 'ABCDEF', near: 800, mid: 150, texture: 2048,
    name: 'Xanadu', url: 'https://www.fab.com/listings/088ff3a1-c25e-46a3-8d16-b1260c468212' },
];

export const PLANTS_PUBLISHED = 'https://dp-assets.eray.top/plant/';
export const PLANTS_LOCAL = '/assets/fab/plant/';
