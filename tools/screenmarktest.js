// The mark of where one is bound: on the place while it is in the picture, and otherwise at the
// edge on the side one has to turn to.   node tools/screenmarktest.js
import assert from 'node:assert/strict';
import { screenMark, wordSide } from '../src/screen-mark.js';

const tan = Math.tan(30 * Math.PI / 180), aspect = 1.6, DEG = Math.PI / 180;
// az: to the right of where one looks, el: above it
const at = (az, el) => screenMark({ x: Math.sin(az * DEG) * Math.cos(el * DEG), y: Math.sin(el * DEG), z: -Math.cos(az * DEG) * Math.cos(el * DEG) }, tan, aspect);
const edge = (m) => Math.abs(Math.abs(m.x) - .82) < 1e-9 || Math.abs(m.y - .72) < 1e-9 || m.y <= -.56 + 1e-9;

assert.deepEqual([at(0, 0).out, Math.abs(at(0, 0).x), Math.abs(at(0, 0).y)], [false, 0, 0]);
{ const m = at(20, 10); assert.equal(m.out, false); assert.ok(Math.abs(m.x - Math.tan(20 * DEG) / (tan * aspect)) < 1e-9); assert.ok(m.y > 0); }
let behind = 0;
for (let az = -180; az <= 180; az += 3) for (let el = -87; el <= 87; el += 3) {
  const m = at(az, el), what = `${az}, ${el}: ${m.x.toFixed(2)}, ${m.y.toFixed(2)}`; assert.ok(Number.isFinite(m.x + m.y + m.turn), what); assert.ok(Math.abs(m.x) <= .82 + 1e-9 && Math.abs(m.y) <= .72 + 1e-9, what);
  if (Math.abs(az) > 90) { behind++; assert.ok(m.out, `behind, and drawn as if it were ahead: ${what}`); }
  if (!m.out) continue; assert.ok(edge(m), `not at the edge: ${what}`);
  if (Math.abs(az) > 2 && Math.abs(az) < 178) { assert.equal(Math.sign(m.x), Math.sign(az), `the wrong side: ${what}`); assert.equal(Math.sign(Math.cos(m.turn)), Math.sign(az), `points the wrong way: ${what}`); }
}
// turning round towards it from straight behind it comes in from that side without a leap
for (const el of [-20, 0, 8, 35]) for (const side of [-1, 1]) { let last = at(side * 179, el); for (let az = 178.5; az >= 0; az -= .5) { const m = at(side * az, el), leap = Math.hypot(m.x - last.x, m.y - last.y); assert.ok(leap < .2, `a leap of ${leap.toFixed(2)} at ${side * az}, ${el}`); last = m; } }
assert.ok(Number.isFinite(screenMark({ x: 0, y: 0, z: 1 }, tan, aspect).x));
// The words of a mark keep off what else is written there, and do not go to and fro at its edge.
{
  const at = { x: 800, y: 170, w: 180, h: 38 }, crown = [{ left: 700, right: 900, top: 157, bottom: 181 }], beside = [{ left: 820, right: 900, top: 157, bottom: 181 }];
  assert.equal(wordSide(at, []), ''); assert.equal(wordSide(at, beside), 'left'); assert.equal(wordSide(at, crown), 'bare'); assert.equal(wordSide({ ...at, y: 260 }, crown, 'bare'), '');
  let was = '', changes = 0; for (let t = 0; t < 200; t++) { const next = wordSide({ ...at, y: 201 + 1.5 * Math.sin(t) }, crown, was); if (next !== was) changes++; was = next; } assert.ok(changes <= 1, `${changes} changes`);
}
console.log(`screen mark: ok   (${behind} ways behind, all at the edge)`);
