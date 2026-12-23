import { floodLine } from '../landform/channel.js';

// What a river lays beside itself, in the ground shader's words
// (landCover in webgpu/world/materials/land-cover-wgsl.js) short of its
// smallest breaks: stones wherever its floods reach, which on the inside of a
// bend is a whole beach and under a steep bank not a step.
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bank = { bar: 0, bank: 0 };

/**
 * @param river metres from the water's edge
 * @param rel metres over the water
 * @returns {{bar: number, bank: number}} 1 on the stones, and 1 beside them:
 *   the strip of damp soil whose plants are the river's own. Shared, not kept.
 */
export function riverBank(river, rel) {
  bank.bar = bank.bank = 0;
  if (!(river < 60)) return bank;
  const top = floodLine(river);
  bank.bar = (1 - ramp(top - 0.10, top + 0.16, rel)) * (1 - ramp(0.15, 0.31, (rel + 0.018) / (Math.max(river, 0) + 0.15)));
  bank.bank = (1 - bank.bar) * (1 - ramp(5, 20, river) * ramp(top + 0.3, top + 0.9, rel)) * (1 - ramp(35, 60, river));
  return bank;
}

// Trees of a marsh stand in its water, up to so many metres of it. Whatever of them
// does is rooted so far under its surface: so every one of a kind meets it at the
// same height of its bole.
export const WADES = [0.88, 0.70], WATERLINE = 0.55;
/** How far below the ground, or the water, a tree is set that stands so high over the water. */
export const rootedAt = (marsh, rel) => marsh > 0.5 ? WATERLINE + (0.25 - WATERLINE) * ramp(-0.15, 0.2, rel) : 0.25;

// How thick trees may stand beside a river, 0 to 1: at the very edge where its
// bank is high, and well back from it where it floods. `marshy` is how much of its
// water is that of a marsh, which rises by inches: they come right down to that.
export const treesBeside = (river, rel, marshy = 0) => { if (river > 60) return 1; const dry = ramp(0.7, 1.4, rel); return ramp(0.3, 1.3, river) * (marshy ? dry + (ramp(0, 0.3, rel) - dry) * marshy : dry); };
