// The marks on the maps, and what the map on the wrist says about them. No browser.
import assert from 'node:assert/strict';
import { Places, angleTo } from '../src/atlas/places.js';
import { WristMap, hourAt, wayTo, whereabouts } from '../src/atlas/wrist.js';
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

// ---- old marks are held against the ground: where no water comes down it is no waterfall any more
{
  const disk = store(), places = new Places(disk), key = Places.key('MW-0010', 'planet-1'), at = (a) => unit(Math.cos(a), 0.2, Math.sin(a)), fall = (dir, high = 52) => ({ dir, high });
  places.begin(key, [{ kind: 'falls', figure: 62, dir: Object.values(at(0)) }, { kind: 'peak', figure: 5000, dir: [0, 1, 0] }]);
  places.meet(key, { kind: 'falls', figure: 40 }, at(1)); places.meet(key, { kind: 'falls', figure: 33 }, at(2)); places.meet(key, { kind: 'falls' }, at(3)); places.toggle(key, 'falls', 30, at(4)); places.toggle(key, 'falls', 30, at(5));
  const dirs = places.doubtful(key); assert.equal(dirs.length, 6, 'all that are called so');
  const near = (a, b) => angleTo(a, b) < 3e-5, answer = (d) => (near(d, at(0)) ? { site: null, other: fall(at(0.01)) } : near(d, at(1)) ? { site: fall(at(1.0002)), other: null } : near(d, at(5)) ? { site: fall(at(5)), other: null } : { site: null, other: fall(at(2.01)) });
  assert.equal(places.mend(key, dirs, dirs.map(answer)), true); assert.deepEqual(places.doubtful(key), [], 'asked once'); const now = new Places(disk).of(key), falls = now.filter(({ kind }) => kind === 'falls');
  assert.deepEqual(falls.map(({ sort }) => sort), ['first', 'met', 'kept']); assert.ok(near(falls[0].dir, at(0.01)) && near(falls[1].dir, at(1.0002)) && near(falls[2].dir, at(5)), 'a true one in its place, or the mark on the brink');
  const spots = now.filter(({ kind }) => kind === null); assert.deepEqual(spots.map(({ sort }) => sort), ['met', 'kept'], 'where one has been, and what one kept, is still on the map'); assert.ok(near(spots[0].dir, at(3)) && near(spots[1].dir, at(4)));
  assert.ok(!now.some(({ dir }) => near(dir, at(2))), 'what was only flown past is not'); assert.ok(now.some(({ kind }) => kind === 'peak'));
  places.reload(); assert.equal(places.doubtful(key).length, 3, 'and another save is looked through anew'); assert.equal(places.mend(key, places.doubtful(key), falls.map(({ dir }) => ({ site: fall(dir) }))), false, 'nothing to mend');
}

// ---- what is pointed at on the table is what is drawn there, hills and all
const camera = new PerspectiveCamera(52, 16 / 9, 0.03, 1e4); camera.updateMatrixWorld();
const frame = new Matrix4().makeRotationZ(0.14).setPosition(-0.07, -0.127, -0.315), picture = frame.clone().invert().multiply(new Matrix4().makeTranslation(0, 0.004, -0.47));
{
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

// ---- turned by hand: all the way round, and no farther than the poles
{
  const scene = new HoloScene(), grab = (x0, y0, x1, y1, each = () => {}) => { scene.begin(camera, frame, picture); const held = scene.groundAt(x0, y0); for (let i = 1; i <= 40; i++) { scene.begin(camera, frame, picture); scene.carry(held, x0 + (x1 - x0) * i / 40, y0 + (y1 - y0) * i / 40); each({ ...scene.here }); } };
  const about = ({ x, z }) => Math.atan2(z, x), turned = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a)); let all = 0, was = about(scene.here);
  for (let i = 0; i < 5; i++) grab(-0.085, 0, 0.085, 0, (here) => { all += turned(was, about(here)); was = about(here); }); assert.ok(Math.abs(all) > 2 * Math.PI, `round and round: ${all.toFixed(1)}`);
  for (const way of [1, -1]) {
    scene.here = unit(1, 0, 0.3); const from = about(scene.here); let most = 0;
    for (let i = 0; i < 3; i++) grab(0, -0.08 * way, 0, 0.08 * way, (here) => { assert.ok(Math.abs(turned(from, about(here))) < 0.1, 'it does not swing about at a pole'); most = Math.max(most, Math.abs(here.y)); }); assert.ok(most > 0.98 && most < 0.9851, `${most}`);
    grab(0, 0.05 * way, 0, -0.05 * way); assert.ok(Math.abs(scene.here.y) < 0.9, 'and comes away from it again');
  }
}

// ---- pushed on at the edge of the picture, the hand turns whoever wears it
{
  const turns = [], map = new WristMap({ game: { look: (dx) => turns.push(dx) }, camera, charts: null, places: null }), total = () => turns.reduce((a, b) => a + b, 0);
  Object.assign(map, { wanted: true, open: 1, scene: new HoloScene() }); map.pointer = { x: 0, y: 0 };
  map.move(600, 0); assert.equal(total(), 0, 'as far as the edge it only points'); map.move(50, 0); assert.equal(total(), 0, 'nor by a slip of the hand');
  for (let i = 0; i < 20; i++) map.move(100, 0); assert.ok(total() > 1900 && total() < 2100, `${total()}`);
  turns.length = 0; map.move(-60, 0); assert.equal(total(), 0, 'back in the picture it points again'); for (let i = 0; i < 20; i++) map.move(-100, 0); assert.ok(total() < -500, 'and the other way');
  turns.length = 0; map.held = { x: 0, y: 0, far: 0 }; map.move(-500, 0); assert.equal(turns.length, 0, 'not with the globe in hand');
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
const sees = (seen, from) => reached({ away: seen, high: 200, foot: false, named: true, from, seen }); assert.ok(sees(600) && !sees(1400) && !sees(600, 700), 'what is looked at is reached when it fills some of the view');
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
