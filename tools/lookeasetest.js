// Mouse look: nothing a hand moves is lost, a slow turn goes in fine steps, a quick one waits for nothing.
import assert from 'node:assert/strict';
import { LookEase, QUICK, setMovement } from '../src/look-ease.js';

const frame = 1 / 60;
/** Moves of the mouse, one for each frame: how far the view turns in each. */
function turn(moves, after = 60) {
  const ease = new LookEase(), out = [];
  for (const dx of [...moves, ...Array(after).fill(0)]) {
    let step = ease.settle(frame)[0];
    if (dx) step += ease.add(dx, 0)[0];
    out.push(step);
  }
  assert.equal(ease.waiting, false, 'what waits runs out');
  return out;
}
const sum = (list) => list.reduce((a, b) => a + b, 0);

// One count of the mouse in every fourth frame: a slow pan.
const slow = turn(Array.from({ length: 240 }, (_, i) => (i % 4 ? 0 : 1)));
assert.ok(Math.abs(sum(slow) - 60) < 1e-9, 'a slow pan arrives where the hand went');
const steady = slow.slice(40, 200);
assert.ok(Math.max(...steady) < 0.45, `no frame of a slow pan takes a whole step (${Math.max(...steady).toFixed(2)})`);
assert.ok(Math.min(...steady) > 0.05, 'nor does one stand still');

// A low sensitivity makes the steps finer, it does not only make them rarer.
const fine = turn(Array(240).fill(0.25));
assert.ok(Math.max(...fine.slice(60, 200)) < 0.26, 'a quarter of a count turns the view by a quarter');
assert.ok(Math.abs(sum(fine) - 60) < 1e-9);

// A flick is there in the frame that it is made in.
const flick = turn([40, 80, 60, 30]);
assert.deepEqual(flick.slice(0, 4), [40, 80, 60, 30]);
assert.deepEqual(turn([QUICK]).slice(0, 1), [QUICK]);

// Half of a single step is out within three frames, all but a trace within twelve.
const one = turn([1]);
assert.ok(sum(one.slice(0, 3)) > 0.5 && sum(one.slice(0, 12)) > 0.97, 'a single step does not lag');

// Back and forth ends where it began.
assert.ok(Math.abs(sum(turn([3, -2, 9, -10, 1, -1]))) < 1e-9);

const event = setMovement(new Event('mousemove'), 0.4, -1.7);
assert.equal(event.movementX, 0.4);
assert.equal(event.movementY, -1.7);
console.log('look ease: slow pans run in fine steps, quick turns at once, nothing is lost');
