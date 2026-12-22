// The scripted landing in Node, on a level world: how long it takes, how hard
// it sets the ship down, what the legs do, and that nothing jumps.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHoverEntrySequence, createLandingSequence, createRecallFlyInSequence, createTakeoffSequence, evaluateTripodPad, findRecallSite } from '../src/ship-landing.js';
import { aroundParked, chooseObserver, comeDown, hiddenShare, takes, turnTo, viewOfParked } from '../src/landing-camera.js';
import { hullDistance } from '../src/vegetation/ship-hull-shape.js';

const V = THREE.Vector3, Q = THREE.Quaternion, R = 2000000, DT = 1 / 32, EYE = { eyeY: 1.5, eyeZ: -7.7 };

const same = (v, o = new V()) => o.copy(v);
/** A world as flat as a table but for `height(x, z)`, metres round its pole. */
const world = (height, gravity = 9.8) => {
  const at = (d) => height(d.x * R / d.length(), d.z * R / d.length());
  return {
    posUniv: new V(), frameOrientation: new Q(), R, gravity, atmoDensity: 1, hasLiquid: false, fullMaxFreq: 1e4,
    surfaceRadius: (d) => R + at(d), height: at, sunDirLocal: new V(0.3, 0.8, 0.4).normalize(),
    worldPositionToLocal: same, localPositionToWorld: same, localOffsetToWorld: same, worldOffsetToLocal: same,
  };
};
const horizonQuat = (up, fwd, out = new Q()) => {
  const z = fwd.clone().addScaledVector(up, -fwd.dot(up)).normalize().negate(), x = new V().crossVectors(up, z).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up.clone().normalize(), z));
};
const parkedShip = () => ({
  def: { dims: EYE }, group: { position: new V(), quaternion: new Q(), visible: true }, gearOffsets: [0, 0, 0], parkedPosUniv: new V(), parkedQuat: new Q(), landingPose: null,
  setLandingPose(p, q) { this.landingPose = { p: p.clone(), q: q.clone() }; }, finishLanding() { this.landingPose = null; },
});
const HULL = [[0, -1.7, -17.7], [0, -1.1, 15.2], [7, -0.9, 18.1], [-7, -0.9, 18.1], [11.9, 0.3, 10.1], [-11.9, 0.3, 10.1]], probe = new V();
/** Least height of the hull over the ground. */
const clearance = (planet, { p, q }) => Math.min(...HULL.map(([x, y, z]) => { probe.set(x, y, z).applyQuaternion(q).add(p); return probe.length() - planet.surfaceRadius(probe); }));

function land({ metres, ahead = 0, view = 'chase', bump = 0, gravity = 9.8, trees = null }) {
  const planet = world((x, z) => (z < -34 ? bump : 0), gravity), surface = planet.surfaceRadius, ship = parkedShip();
  ship.group.position.set(0, -12.4, -40);
  const shipView = {
    isCockpit: () => view === 'cockpit', viewMode: view, chaseZoom: 1, returnLens: null, landingLens: null, parkedCamBlend: 1,
    parkedCamFrom: { p: new V(), q: new Q() }, resetLookSway() {}, captureShipLocalCamera: () => ({ p: new V(0, 12, 38), q: new Q() }),
    closeRamp() {}, openRamp() {}, rampT: 0,
  };
  const nav = { pos: new V(0, R + metres + 2.26 + 12.4, 40), quat: new Q(), vel: new V(0, 0, -ahead) };
  const up = new V(0, R, -0.2 * metres - ahead * ahead / 14).normalize(), pad = up.clone().multiplyScalar(R + 2.26);
  const level = new Q().setFromUnitVectors(new V(0, 1, 0), up);
  const landing = { padLocal: pad, padUniv: pad.clone(), parkedLocalQuat: level, parkedWorldQuat: level.clone(), gearOffsets: [0, 0, 0] };
  ship.parkedLocal = pad; ship.parkedPosUniv.copy(pad); ship.parkedQuat.copy(level);
  const seen = { touch: null, nose: null };
  let t = 0;
  const seq = createLandingSequence({ planet, ship, shipView, nav, camera: { position: new V(), quaternion: new Q() }, landing, trees: trees && (() => trees), onTouchdown: () => { seen.touch = t; }, onNoseDown: () => { seen.nose = t; } });
  const frames = [], nose = new V();
  const record = () => {
    if (!ship.landingPose) return;
    nose.set(0, -1.7, -17.7).applyQuaternion(ship.landingPose.q).add(ship.landingPose.p);
    frames.push({ t, y: ship.landingPose.p.length() - R - 2.26, room: nose.length() - surface(nose), legs: [...ship.gearOffsets], cam: nav.pos.clone(), hull: ship.landingPose.p.clone(), pitch: Math.asin(new V(0, 0, -1).applyQuaternion(ship.landingPose.q).dot(up)) * 180 / Math.PI });
  };
  for (; t < seq.duration; t += DT) { seq.step(t / seq.duration); record(); }
  seq.step(1); t = seq.duration;
  shipView.returnLens = 0;
  for (let n = 0; n < 640 && seq.after(DT); n++) { t += DT; record(); shipView.returnLens = null; }
  assert.equal(ship.landingPose, null, 'the sequence comes to its end and lets go of the ship');
  for (const f of frames) assert.ok([...f.cam.toArray(), f.y, ...f.legs].every(Number.isFinite), 'every frame is a number');
  return { seconds: seq.duration, frames, post: seq.observer, ...seen };
}

for (const [name, most, how] of [['100 m', 11, { metres: 100 }], ['20 m', 7, { metres: 20 }], ['60 m/s', 12.5, { metres: 90, ahead: 60 }]]) {
  const { seconds, frames, touch, nose } = land(how), at = (t) => frames.findIndex((f) => f.t >= t);
  assert.ok(seconds <= most, `${name}: the player has the ship back in ${seconds.toFixed(2)} s`);
  assert.ok(touch && nose > touch, `${name}: the main legs touch before the nose leg`);
  const i = at(touch), sink = (frames[i - 4].y - frames[i].y) / (4 * DT);
  assert.ok(sink > 0.3 && sink < 1.2, `${name}: set down at walking speed (${sink.toFixed(2)} m/s)`);
  const main = frames.map((f) => f.legs[1]), front = frames.map((f) => f.legs[0]);
  assert.ok(Math.max(...main) - Math.min(...main) > 0.3, `${name}: the main legs travel`);
  assert.ok(Math.max(...front) - Math.min(...front) > 0.3, `${name}: the nose leg travels`);
  const low = Math.min(...frames.slice(at(nose)).map((f) => f.pitch)), end = frames.at(-1).pitch;
  assert.ok(end - low > 0.5, `${name}: the nose dips and comes back (${(end - low).toFixed(1)} degrees)`);
  assert.ok(Math.abs(frames.at(-1).y) < 0.02, `${name}: it ends on its pad`);
  for (let k = 2; k < frames.length; k++) {
    const jerk = (key) => frames[k][key].clone().sub(frames[k - 1][key]).sub(frames[k - 1][key].clone().sub(frames[k - 2][key])).length() / DT;
    assert.ok(jerk('hull') < 1.6, `${name}: the hull never jumps (${jerk('hull').toFixed(2)} m/s at ${frames[k].t.toFixed(2)} s)`);
    if (frames[k].t < seconds) assert.ok(jerk('cam') < 3, `${name}: the camera never jumps (${jerk('cam').toFixed(2)} m/s at ${frames[k].t.toFixed(2)} s)`);
  }
}
for (const bump of [0.25, 0.4]) assert.ok(Math.min(...land({ metres: 40, bump }).frames.map((f) => f.room)) > 0, `the nose stays off ground that swells ${bump} m under it`);
for (const gravity of [1.6, 3.7]) { const { seconds } = land({ metres: 100, gravity }); assert.ok(seconds < 11.8, `a small moon does not keep the player waiting (${seconds.toFixed(1)} s)`); }
const seat = land({ metres: 100, view: 'cockpit' });
assert.ok(seat.seconds < 7, `from the seat it stays short (${seat.seconds.toFixed(2)} s)`);

// Off a hillside the wing on the uphill side comes round over the ground, not through it.
for (const [name, rise] of [['across', (x, z) => 0.21 * x], ['nose uphill', (x, z) => -0.2 * z], ['nose downhill', (x, z) => 0.2 * z], ['level', () => 0]]) {
  const planet = world(rise), ship = parkedShip(), pad = evaluateTripodPad(planet, new V(0, 1, 0), new V(0, 0, -1), { horizonQuat });
  assert.ok(pad, `${name}: a place to stand`);
  Object.assign(ship, { parkedLocal: pad.padLocal, parkedLocalQuat: pad.parkedLocalQuat, gearOffsets: pad.gearOffsets });
  const view = { isCockpit: () => false, viewMode: 'chase', chaseZoom: 1, captureShipLocalCamera: () => ({ p: new V(0, 12, 38), q: new Q() }) };
  const seq = createTakeoffSequence({ planet, ship, shipView: view, nav: { pos: new V(), quat: new Q(), vel: new V() } });
  let least = Infinity, stood = 0;
  for (let t = 0; t <= seq.duration; t += DT) { seq.step(t / seq.duration); const c = clearance(planet, ship.landingPose); if (!t) stood = c; least = Math.min(least, c); }
  assert.ok(least > Math.min(0.1, stood - 0.06), `take-off ${name}: the hull stays off the ground (${least.toFixed(2)} m, parked ${stood.toFixed(2)} m)`);
}

// Nowhere to land: it stops in the air instead, and tells the engines what to
// do all the way. The ship keeps a NaN for good, and goes black with it.
for (const view of ['chase', 'cockpit']) {
  const planet = world(() => 0), ship = parkedShip(), nav = { pos: new V(0, R + 100, 40), quat: new Q(), vel: new V(0, 0, -30) };
  ship.group.position.set(0, -12.4, -40);
  const seq = createHoverEntrySequence({ planet, ship, nav, camera: { position: new V(), quaternion: new Q() }, horizonQuat,
    shipView: { isCockpit: () => view === 'cockpit', resetLookSway() {}, captureShipLocalCamera: () => ({ p: new V(0, 12, 38), q: new Q() }) } });
  for (let t = 0; t <= seq.duration; t += DT) {
    const { lift, drive, height } = seq.step(t / seq.duration);
    assert.ok([lift, drive, height, ...nav.pos.toArray(), ...ship.landingPose.p.toArray()].every(Number.isFinite), `every order is a number (${lift}, ${drive}, ${height})`);
  }
  assert.ok(ship.landingPose.p.length() - R > 80, 'it hovers well up');
}

// A recall rather goes to a gap in the wood than into the trees, and not behind a rise.
const called = (height, trees = []) => {
  const planet = world(height), player = new V(0, R + height(0, 0), 0), look = new V(0, 0, -1), ship = parkedShip();
  const site = findRecallSite(planet, player, look, { horizonQuat, rampTipAt: () => ({ y: -2.26, z: 19.59 }), trees });
  const view = { closeRamp() {}, openRamp() {}, rampT: 0, rampMax: 1 };
  const seq = createRecallFlyInSequence({ planet, ship, shipView: view, playerPosLocal: player, playerLookFwd: look, target: site, trees });
  let cut = 0, least = Infinity;
  for (let t = 0; t <= seq.duration; t += DT) {
    seq.step(t / seq.duration);
    const { p, q } = ship.landingPose, inv = q.clone().invert();
    least = Math.min(least, clearance(planet, ship.landingPose));
    if (Math.hypot(p.x - site.padLocal.x, p.z - site.padLocal.z) > 20) for (const tree of trees) { probe.copy(tree.root).sub(p).applyQuaternion(inv); if (Math.abs(probe.x) < 17 && Math.abs(probe.z) < 20 && p.y - 1.7 < tree.root.y + tree.height) cut++; }
  }
  // whoever called it walks up the ramp: the tail faces them, wherever it stands
  const tail = player.clone().sub(site.padLocal).applyQuaternion(site.parkedLocalQuat.clone().invert());
  if (site.mode === 'landed') assert.ok(Math.abs(Math.atan2(tail.x, tail.z)) < 0.12, `the tail faces the player (${(Math.atan2(tail.x, tail.z) * 57.3).toFixed(0)} degrees off)`);
  return { x: site.padLocal.x, z: site.padLocal.z, far: Math.hypot(site.padLocal.x, site.padLocal.z), mode: site.mode, seconds: seq.duration, touch: seq.touchdownTime, cut, least };
};
const grove = (hole) => {
  const trees = [];
  for (let i = -14; i <= 14; i++) for (let j = -14; j <= 14; j++) {
    const n = Math.abs(Math.sin(i * 12.9898 + j * 78.233 + 1) * 43758.5453) % 1, x = 7 * i + 3 * n, z = 7 * j - 3 * n;
    if (n < 0.6 && Math.hypot(x, z) > 3 && !(hole && Math.hypot(x - hole[0], z - hole[1]) < 24)) trees.push({ root: new V(x, R, z), height: 14 + 15 * n, crown: 3 });
  }
  return trees;
};
for (const hole of [[30, 40], [-35, -5], [-42, 26]]) {
  const got = called(() => 0, grove(hole));
  assert.ok(Math.hypot(got.x - hole[0], got.z - hole[1]) < 13, `the ship takes the gap in the wood at ${hole} (${got.x.toFixed(0)}, ${got.z.toFixed(0)})`);
  assert.equal(got.cut, 0, 'it passes over the crowns on the way');
}
// Landing in it: the camera goes over the crowns, clear of the ship, without a jump.
{
  const { frames, post, seconds } = land({ metres: 100, trees: grove(null) });
  assert.ok(post?.y > 30, 'a closed wood is watched from above');
  for (let k = 2; k < frames.length; k++) {
    const { t, cam, hull } = frames[k], jerk = cam.clone().sub(frames[k - 1].cam).sub(frames[k - 1].cam.clone().sub(frames[k - 2].cam)).length() / DT;
    if (t > seconds) break;
    assert.ok(cam.distanceTo(hull) > 33, `the camera keeps clear of the hull (${cam.distanceTo(hull).toFixed(0)} m at ${t.toFixed(1)} s)`);
    assert.ok(jerk < 3, `it never jumps (${jerk.toFixed(1)} m/s at ${t.toFixed(1)} s)`);
    assert.ok(cam.length() - R > 28, 'it stays out of the crowns');
  }
}
// Parked in it, with what stood under the hull lying round it: seen from under
// the crowns, and the camera gets there through the hole.
{
  const planet = world(() => 0), ship = { parkedLocal: new V(0, R + 2.26, 0), parkedLocalQuat: new Q() }, from = { p: new V(-7, 60, 11), q: new Q() };
  const trees = grove(null).map(({ root, height, crown }) => {
    const down = takes(root.x, root.z, crown);
    return { root, axis: down ? new V(root.x, 0, root.z).normalize() : new V(0, 1, 0), height, crown, radius: 0.35 };
  });
  assert.equal(viewOfParked(planet, ship, []), null, 'in the open it stays astern');
  assert.equal(viewOfParked(planet, ship, trees.filter((tree) => tree.root.z < -25)), null, 'trees beyond the bow change nothing');
  const home = viewOfParked(planet, ship, trees, { from: from.p });
  assert.ok(home?.pitch < 0 && home.hidden <= 0.4 && Math.abs(home.yaw) <= 1.23, `parked in a wood it is seen from under the crowns (${home && `${(100 * home.hidden).toFixed(0)} % hidden`})`);
  const to = { p: aroundParked(home.yaw, home.pitch, home.reach, new V()), q: new Q() }, was = new V(), at = new V(), q = new Q();
  assert.ok(to.p.y > 0 && to.p.y < 4, 'at eye height, or a little above');
  const back = turnTo(to.p);
  assert.ok(Math.abs(back.yaw - home.yaw) + Math.abs(back.pitch - home.pitch) + Math.abs(back.zoom - home.reach) < 1e-6, 'a place gives back the turn that led to it');
  for (let k = 0; k <= 200; k++) {
    comeDown(from, to, k / 200, at, q);
    assert.ok(hullDistance(at.x, at.y, at.z, null) > 4, `on the way down it clears the hull (${hullDistance(at.x, at.y, at.z, null).toFixed(1)} m)`);
    assert.ok(k === 0 || at.distanceTo(was) < 1, 'without a jump');
    was.copy(at);
  }
}
const thick = called(() => 0, grove(null));
assert.ok(thick.mode === 'landed' && thick.cut === 0 && thick.touch < 12, `into a closed wood it comes straight down (${thick.touch.toFixed(1)} s, ${thick.cut} cut)`);
const crest = (x, z) => (z > 0 ? 0 : z > -12 ? 2.5 - 2.5 * Math.cos(Math.PI * z / 12) : z > -34 ? 5 - 7 * (1 - Math.cos(Math.PI * (z + 12) / 22)) : -9);
assert.ok(called(crest).z > -12, 'it does not land behind a rise');
const open = called(() => 0);
assert.ok(open.far < 24 && open.z < -18 && open.least > 0 && open.seconds < 12.5, `in the open it lands in front of the player (${open.seconds.toFixed(1)} s)`);

// In a wood the trees fall towards whoever stands round the pad: the place has
// to look over them. In the open it stays low, where the ship is big.
const wood = (gap, keep, seed) => {
  const trees = [];
  for (let i = -12; i <= 12; i++) for (let j = -12; j <= 12; j++) {
    const n = Math.abs(Math.sin(i * 12.9898 + j * 78.233 + seed) * 43758.5453) % 1;
    if (n < keep) trees.push({ x: i * gap + 3 * n, z: j * gap - 3 * n, height: 13 + 11 * n / keep });
  }
  return trees.filter((tree) => Math.hypot(tree.x, tree.z) < 60);
};
const stand = (trees) => chooseObserver({ floor: () => -2.26, from: { x: 0, y: 100, z: 60 }, sun: { x: 0.5, y: 0.55, z: 0.67 }, trees });
assert.ok(stand([]).y < 4, 'in the open the camera stands low');
for (const [gap, keep] of [[10, 0.35], [7, 0.6], [6, 0.9]]) for (let seed = 1; seed < 9; seed++) {
  const trees = wood(gap, keep, seed), post = stand(trees);
  assert.ok(post, 'a wood still has a place to look from');
  const blind = hiddenShare(post.x, post.y, post.z, trees.map((tree) => ({ ...tree, from: Math.hypot(tree.x, tree.z), foot: -2.26 })));
  assert.ok(blind < 0.25, `trees leave the hull in view (${(100 * blind).toFixed(0)} % hidden, gap ${gap} seed ${seed})`);
}
console.log('PASS landing: time, touchdown, legs, nose, no jumps, ground clearance, seat, slopes, recall, view in a wood');
