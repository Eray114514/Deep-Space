// The marks on the maps, and what the map on the wrist says about them. No browser.
import assert from 'node:assert/strict';
import { Places, angleTo } from '../src/atlas/places.js';
import { hourAt, wayTo, whereabouts } from '../src/atlas/wrist.js';
import { HoloScene } from '../src/atlas/holo-scene.js';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { reached } from '../src/atlas/in-game.js';
import { Shelves } from '../src/atlas/shelves.js';
import { KINDS } from '../src/atlas/notable.js';
import { compass, sheetDirection, faceDirection, faceOf } from '../src/atlas/chart-tiles.js';
import zh from '../src/i18n/zh-CN.js';
import en from '../src/i18n/en.js';

const unit = (x, y, z) => { const k = 1 / Math.hypot(x, y, z); return { x: x * k, y: y * k, z: z * k }; };
const store = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }; };

// ---- places are kept, and are news only once
{
  const disk = store(), places = new Places(disk), home = Places.key(undefined, 'planet-0'), other = Places.key('MW-0010', 'planet-1');
  assert.equal(home, '0,0,0/planet-0');
  assert.ok(places.of(home).length >= 5 && places.of(home).every((p) => p.sort === 'first'), 'the home world begins with a few places');
  assert.equal(places.needsSurvey(home), false); assert.equal(places.needsSurvey(other), true);
  places.begin(other, [{ kind: 'peak', figure: 5123.4, dir: [0, 1, 0] }]);
  assert.equal(places.needsSurvey(other), false); assert.equal(places.of(other)[0].figure, 5123);

  const falls = unit(0.3, 0.2, 0.9), near = unit(0.3005, 0.2, 0.9), far = unit(-0.3, 0.2, 0.9);
  assert.equal(places.meet(other, { kind: 'falls', figure: 40 }, falls), true);
  assert.equal(places.meet(other, { kind: 'falls', figure: 40 }, near), false, 'the same falls are not found twice');
  assert.equal(places.meet(other, { kind: 'falls', figure: 40 }, far), true);
  assert.equal(places.meet(other, { kind: 'marsh' }, near), true, 'another kind of place may lie beside it');

  assert.equal(places.toggle(other, null, null, near), true); assert.equal(places.isKept(other, near), true);
  places.setGoal({ key: other, kind: 'falls', dir: falls }); places.visit(other);
  const again = new Places(disk);
  assert.equal(again.of(other).length, 5); assert.equal(again.isKept(other, near), true); assert.equal(again.been(other), true);
  assert.ok(angleTo(again.goalOn(other), falls) < 1e-4); assert.equal(again.goalOn(home), null);
  assert.equal(again.toggle(other, null, null, near), false); assert.equal(again.isKept(other, near), false);
  again.setGoal(null); assert.equal(new Places(disk).goalOn(other), null);
  disk.setItem('deepspace.places.v1', '{broken'); assert.ok(new Places(disk).of(home).length >= 5, 'a spoilt record is begun anew');
}

// ---- what is pointed at on the table is what is drawn there, hills and all
{
  const camera = new PerspectiveCamera(52, 16 / 9, 0.03, 1e4); camera.updateMatrixWorld();
  const frame = new Matrix4().makeRotationZ(0.14).setPosition(-0.07, -0.127, -0.315), picture = frame.clone().invert().multiply(new Matrix4().makeTranslation(0, 0.004, -0.47));
  const scene = new HoloScene(), tall = (d) => 2400 + 900 * Math.sin(d.x * 18 * scene.zoom) * Math.cos(d.y * 14 * scene.zoom), seen = new Vector3(), at = new Vector3();
  for (const zoom of [6, 60, 400]) {
    Object.assign(scene, { here: unit(0.33, -0.34, -0.88), zoom, radius: 2.5e6, summit: 3300, floor: 1500 }); scene.begin(camera, frame, picture);
    assert.ok(scene.centre.distanceTo(at.set(0, 0.004, -0.47)) < 1e-6 && scene.y.y > 0.99, 'it hangs level where the arm says, however the arm is held');
    for (const [x, y] of [[0, 0], [0.04, 0.02], [-0.05, -0.02]]) {
      const ground = scene.groundAt(x, y, tall), place = scene.placeOf(ground, tall(ground), seen), line = scene.at(x, y, 0, at).normalize();
      assert.ok(place.clone().normalize().distanceTo(line) < 0.012, `a hillside pointed at is a hillside picked (${zoom}, ${x}, ${y})`);
    }
  }
}

// ---- what it says of a place
{
  const sun = unit(1, 0.2, 0);
  assert.ok(Math.abs(hourAt(unit(1, 0, 0), sun) - 12) < 1e-6);
  const later = hourAt(unit(0, 0, -1), sun); assert.ok(Math.abs(later - 18) < 1e-6, `a quarter turn east of noon is evening, not ${later}`);
  const R = 1e6, here = unit(1, 0, 0);
  assert.equal(wayTo(here, unit(1, 0.1, 0), R).way, 'n'); assert.equal(wayTo(here, unit(1, -0.1, 0), R).way, 's');
  const { way, metres } = wayTo(here, unit(1, 0, -0.1), R); assert.equal(way, 'e'); assert.ok(Math.abs(metres - Math.atan(0.1) * R) < 1);
  assert.match(whereabouts(unit(1, 1, 0)), /45\.0/);
}

// ---- the sheet lies on the globe where it says it does
for (const centre of [unit(0.3, 0.2, 0.9), unit(0, 1, 0.001), unit(-1, 0, 0)]) {
  const frame = compass(centre), { east: e, north: n } = frame, out = {};
  assert.ok(angleTo(sheetDirection(centre, frame, 0.4, 0, 0, out), centre) < 1e-6, 'its middle is the place asked for');
  assert.ok(angleTo(unit(e.y * n.z - e.z * n.y, e.z * n.x - e.x * n.z, e.x * n.y - e.y * n.x), centre) < 1e-6, 'and it is no mirror image');
}

// ---- every kind has a name in both languages
for (const table of [zh, en]) {
  const words = table.messages ?? table;
  for (const kind of [...KINDS, 'meadow', 'slope', 'spot']) assert.ok(words['place.' + kind], 'place.' + kind);
}
for (let face = 0; face < 6; face++) {
  const d = {}, back = {}; faceDirection(face, 0.4, -0.7, d); faceOf(d, back);
  assert.ok(back.face === face && Math.abs(back.s - 0.4) < 1e-9 && Math.abs(back.t + 0.7) < 1e-9, 'a face of the globe is read where it was written');
}
// Where one is bound is reached without a search for it, and not where it has only just been picked
const there = (away, high, foot, named, from) => reached({ away, high, foot, named, from });
assert.ok(there(4000, 1500, false, false) && there(2500, 900, false, true), 'from the air a place is reached when it lies before one');
assert.ok(there(800, 0, true, false) && !there(1400, 0, true, false) && there(500, 0, true, true), 'on foot a point on a globe is reached within a kilometre');
assert.ok(!there(3000, 9000, false, false) && !there(9000, 200, false, false), 'it is not reached from far above, nor from far off');
assert.ok(!there(700, 0, true, false, 720) && there(250, 0, true, false, 720) && !there(300, 0, true, false, 310), 'one picked close by is walked to first');
// Plates change their size all day long: none lies on another or over the edge, and what is left is used again
{
  const shelves = new Shelves(2048, 2048), held = []; let sizes = 7, laid = 0;
  const next = (n) => (sizes = (sizes * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 4000; i++) {
    if (held.length > 30) shelves.give(held.splice(next(held.length), 1)[0]);
    const w = 60 + next(860), h = 40 + next(80), place = shelves.take(w, h); if (!place) { shelves.clear(); held.length = 0; laid++; continue; }
    assert.ok(place.w >= w && place.h >= h && place.x + place.w <= 2048 && place.y + place.h <= 2048, 'a plate lies on the canvas');
    assert.ok(held.every((o) => o.x >= place.x + place.w || o.x + o.w <= place.x || o.y >= place.y + place.h || o.y + o.h <= place.y), 'no plate lies on another');
    held.push(place);
  }
  assert.ok(laid < 40, `laid out anew ${laid} times in 4000`);
}
console.log('atlas ok');
