// The page of a world in the survey: what there is on it to be photographed. It is drawn up
// from what that world has and nothing else, so no line on it is out of reach.
import { inOrder } from './subjects.js';

const STATED = 5, MOST = 10;     // lines that say what they are, and lines in all; the rest of them wait to be come upon
const ENOUGH = 0.6, LEAST = 4;

// A line is filled by any one of these.
const LINES = { lowsun: ['sunset', 'sunrise'], falling: ['rain', 'snow', 'storm'], moon: ['moon', 'moons'], birds: ['birds', 'geese'] };
export const fills = (line) => LINES[line] ?? [line];

/**
 * world: { giant, kinds: what is marked on its map, air, wet, alive, rings, moons, parent, suns }
 * Returns [{ line, stated }]: what is said outright comes first.
 */
export function sheetOf({ giant = false, kinds = [], air = false, wet = false, alive = false, rings = false, moons = 0, parent = false, suns = 1 }) {
  if (giant) {
    const lines = ['whole', 'deck', 'lowsun', ...(rings ? ['rings'] : []), ...(moons ? ['moon'] : [])];
    return lines.map((line, i) => ({ line, stated: i < 2 || line === 'rings' }));
  }
  const places = inOrder(new Set(kinds)), told = ['whole', ...places.slice(0, 2)], kept = places.slice(2);
  // The one thing in its sky that no other world has
  const sky = rings ? 'rings' : parent ? 'parent' : suns > 1 ? 'suns' : null;
  if (sky) told.push(sky);
  told.push('lowsun');
  while (told.length < STATED && kept.length) told.splice(3, 0, kept.shift());
  const over = [['parent', parent], ['suns', suns > 1], ['moon', moons > 0], ['falling', air && wet], ['birds', alive], ['stars', true]].filter(([line, there]) => there && !told.includes(line)).map(([line]) => line);
  // A place and something over it, by turns, until the page is full. (What there is no room for still counts, beyond the page.)
  const rest = []; while (told.length + rest.length < MOST && (kept.length || over.length)) for (const list of [kept, over]) if (list.length && told.length + rest.length < MOST) rest.push(list.shift());
  return [...told.map((line) => ({ line, stated: true })), ...rest.map((line) => ({ line, stated: false }))];
}

/** How far a page has come: { lines: [{ line, stated, by }], got, all, need, done }. `got` is a set of kinds. */
export function progress(sheet, got) {
  const lines = sheet.map(({ line, stated }) => ({ line, stated, by: fills(line).find((kind) => got.has(kind)) ?? null }));
  const n = lines.filter(({ by }) => by).length, need = Math.min(sheet.length, Math.max(LEAST, Math.ceil(ENOUGH * sheet.length)));
  return { lines, got: n, all: sheet.length, need, done: sheet.length > 0 && n >= need };
}
