// Who is told on the title that the game begins otherwise now (src/saves-page.js): only somebody whose own
// game would not begin with it anyway. No browser: what is kept is made up, and so is the line.
import assert from 'node:assert/strict';
import { KEPT, outline } from '../src/account/keys.js';
import { Record, firstMorning } from '../src/farshore/record.js';
import { OpeningHint } from '../src/saves-page.js';
import { Saves } from '../src/saves.js';

const SEEN = 'deepspace.opening.v1', survey = { standing: 340, shots: 12 }, places = { worlds: { a: { been: true }, b: { been: true } } };
/** games: { slot: { survey, places, farshore } } as they were left; what the title makes of them. */
function title(games, { active = 1, seen = false } = {}) {
  const disk = new Map(), store = { getItem: (key) => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, String(value)), removeItem: (key) => disk.delete(key) }, saves = new Saves(store);
  for (const [slot, parts] of Object.entries(games)) for (const [name, kept] of Object.entries(parts)) saves.of(Number(slot)).setItem(KEPT[name], JSON.stringify(kept));
  saves.use(active); if (seen) store.setItem(SEEN, '1');
  const box = { hidden: true, querySelectorAll: () => [{ addEventListener() {} }, { addEventListener() {} }] };
  new OpeningHint(box, { saves, about: (slot) => outline(saves.of(slot)) }, store);
  const who = new Record(saves);
  return { told: !box.hidden, opens: firstMorning(who), been: outline(saves.of(active))?.worlds ?? 0, noted: store.getItem(SEEN) != null };
}
const old = { name: '小满', signed: 1, hours: 58 };

assert.deepEqual(title({}), { told: false, opens: true, been: 0, noted: true }, 'nobody has been here');
assert.deepEqual(title({ 1: { survey, places } }), { told: false, opens: true, been: 2, noted: true }, 'from before there was any opening: it simply begins, and what was seen is kept');
assert.deepEqual(title({ 1: { survey, places, farshore: { name: '2291', signed: 0, hours: 0 } } }), { told: false, opens: true, been: 2, noted: true }, 'the same, once the title has been looked at');
assert.deepEqual(title({ 1: { survey, places, farshore: old } }), { told: true, opens: false, been: 2, noted: false }, 'has been through the one of before');
assert.deepEqual(title({ 1: { farshore: { name: '2291', signed: 0, hours: 9 } } }), { told: true, opens: false, been: 0, noted: false }, 'the same, and never gave a name');
assert.equal(title({ 1: { farshore: old } }, { seen: true }).told, false, 'told once');
assert.deepEqual(title({ 1: { farshore: old } }, { active: 2 }), { told: false, opens: true, been: 0, noted: true }, 'an empty one is next, and begins with it');
assert.equal(title({ 1: {}, 2: { farshore: old } }, { active: 2 }).told, true);
console.log('Opening hint: only whoever would not see it anyway. All right.');
