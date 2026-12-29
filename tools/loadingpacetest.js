// The bar of the loading card (deepSpacePace in index.html): whatever the steps
// behind it do, it never stands, never goes back, and is nearly there at the end.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replaceAll('\r', '');
const window = {};
vm.runInNewContext(html.match(/window\.deepSpacePace = [\s\S]*?\n    };\n/)[0], { window, Math, Array });

// An opening of `whole` ms on a machine whose last one took `usual`.
function opening(usual, whole, steps) {
  const pace = window.deepSpacePace(usual), seen = [];
  for (let now = 0; now <= whole; now += 250) {
    seen.push(pace.at(now));
    pace.step(now, steps(now / whole));
  }
  return { pace, seen, end: seen.at(-1) };
}
const stairs = x => x < 0.1 ? 0.1 : x < 0.6 ? 0.42 : x < 0.9 ? 0.7 : 0.9;

for (const [name, usual, whole, steps, least] of [
  ['as last time', 45000, 45000, x => x, 0.8],
  ['twice as long', 45000, 90000, x => x, 0.8],
  ['half as long', 45000, 22000, x => x, 0.4],
  ['in steps', 55000, 60000, stairs, 0.7],
]) {
  const { seen, end } = opening(usual, whole, steps);
  const moves = seen.slice(1).map((y, i) => y - seen[i]);
  assert.ok(moves.every(d => d > 0), `${name}: the bar stood or went back`);
  assert.ok(Math.min(...moves.slice(4)) * whole / 250 > 0.25, `${name}: it all but stood: ${Math.min(...moves.slice(4)) * whole / 250}`);
  assert.ok(end > least && end < 0.99, `${name}: the bar stood at ${end.toFixed(2)} when the game opened`);
}

// An opening that hangs: the bar slows down and does not say that it is there.
const hung = opening(45000, 300000, x => Math.min(0.5, x * 6));
assert.ok(hung.end < 0.95, `it hangs and the bar says ${hung.end.toFixed(2)}`);

// What the compositor is told goes on from where the bar is, and only forward.
const path = hung.pace.path(300000);
assert.ok(Math.abs(path[0] - hung.pace.at(300000)) < 1e-9);
assert.ok(path.every((y, i) => !i || y >= path[i - 1]) && path.at(-1) <= 1);
console.log('PASS: the bar of the loading card goes by time, never stands and never goes back.');
