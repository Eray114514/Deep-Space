// A mouse that comes to an end, and one that does not (src/mouse-edge.js). No browser.
import assert from 'node:assert/strict';
import { Wall, edgeAt } from '../src/mouse-edge.js';
import { mulberry32 } from '../src/rng.js';

// A hand that wants to look about: strokes of any length, each in a handful of moves, to whichever side it likes
function* strokes(rand, many, lean = 0) { for (let i = 0; i < many; i++) { const far = (rand() - .5 + lean) * 2400, n = 4 + Math.floor(rand() * 20); for (let k = 0; k < n; k++) yield Math.round(far / n + (rand() - .5) * 6); } }

// What a remote desktop tells: places on a screen, so that nothing goes beyond its sides
for (const seed of [1, 2, 3, 4, 5]) {
  const rand = mulberry32(seed), wall = new Wall(), wide = 1920; let x = 900, moves = 0, found = 0, truly = 0;
  for (const by of strokes(rand, 400)) { const to = Math.max(0, Math.min(wide - 1, x + by)); wall.add(to - x); x = to; moves++; if (wall.found && !found) found = moves; if (found) { const side = x <= 2 ? -1 : x >= wide - 3 ? 1 : 0; if (wall.side && wall.side !== side) assert.fail(`${seed}: at ${x} it stands at no side`); if (side && wall.side === side) truly++; } }
  assert.ok(found > 0 && found < 700, `${seed}: found after ${found} moves`); assert.ok(truly > 100, 'and known again each time');
}
// A mouse proper has no end, however long it is played with, leaning to one side or to none
let wrong = 0; for (let seed = 1; seed <= 60; seed++) { const wall = new Wall(); for (const by of strokes(mulberry32(1000 + seed), 1500, seed % 3 ? 0 : .04)) wall.add(by); wrong += wall.found; }
assert.ok(wrong <= 1, `${wrong} of 60 long sessions taken for a remote desktop`);

assert.deepEqual([0, 3, 4, 800, 1595, 1596, 1599].map((x) => edgeAt(x, 1600)), [-1, -1, 0, 0, 0, 1, 1]);
assert.deepEqual([-20, 60, 1590, 1700, 800].map((x) => edgeAt(x, 1600, true)), [-1, -1, 1, 1, 0], 'out of the window by the side it went');
console.log('mouse edge: ok');
