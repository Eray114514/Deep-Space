// The plants of the ground as they are seen from some thirty metres off: every
// plant a handful of cards, each the picture of a part of it
// (tools/grow-ground-cards.mjs). Beyond the meshes that the processor hands out
// the graphics card sows them itself (webgpu/world/distant-ground-plants.js),
// each the very plant that a walker finds when he comes there.
//
// In here is what the tool, the shaders and the field agree on.

// variants: how many different ones there are of it.
// size: how large one commonly is over its mesh (the pictures are drawn for that).
// full, end: metres to which all of them stand, and at which the last is gone; the tall ones carry furthest.
export const CARD_KINDS = [
  { id: 'lady_fern', variants: 5, size: 1.3, full: 62, end: 270 },
  { id: 'bracken_fern', variants: 5, size: 1.3, full: 74, end: 340 },
  { id: 'leather_fern', variants: 4, size: 1.4, full: 50, end: 190 },
  { id: 'leafy_weeds', variants: 5, size: 1.5, full: 48, end: 180 },
  { id: 'grass_clumps', variants: 4, size: 1.5, full: 58, end: 230 },
  { id: 'tundra_grass', variants: 4, size: 1.4, full: 58, end: 230 },
  { id: 'field_poppy', variants: 5, size: 1.0, full: 70, end: 340 },
  { id: 'white_windflower', variants: 4, size: 0.7, full: 60, end: 260 },
  { id: 'xanadu', variants: 5, size: 1.8, full: 74, end: 340 },
  { id: 'hill_lupin', variants: 5, size: 1.2, full: 84, end: 340 },
  { id: 'rosebay', variants: 5, size: 1.1, full: 84, end: 340 },
];
// cards to a plant, and texels to a metre of it; the finer gives way to the coarser between these
export const CARD_TIERS = [{ cards: 16, texels: 84 }, { cards: 6, texels: 30 }];
export const CARD_SPLIT = [74, 96];
// The models are numbered by kind, then by variant, then by tier.
let first = 0;
for (const kind of CARD_KINDS) { kind.first = first; first += kind.variants * CARD_TIERS.length; }
export const CARD_MODELS = first;

// The table that the shaders read a card's corners from: CARD_HEAD texels to each
// model, then two to each of the four corners of each card, so many texels to a row.
//   head    first card, how many, sway, 0 | the band it comes in over, the band it gives way over | its colour over that of the picture, 0
//   corner  place, u | normal, v
export const CARD_HEAD = 3, CARD_ROW = 256;
export const cardTexels = (cards) => CARD_MODELS * CARD_HEAD + cards * 8;
