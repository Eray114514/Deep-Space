// The scripted landing in Node, on a level world: how long it takes, how hard
// it sets the ship down, what the legs do, and that nothing jumps.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHoverEntrySequence, createLandingSequence, createRecallFlyInSequence, createStandAsideSequence, createTakeoffSequence, evaluateTripodPad, findLandingSite, findRecallSite } from '../src/ship-landing.js';
import { aroundParked, chooseObserver, comeDown, hiddenShare, turnTo, viewOfParked } from '../src/landing-camera.js';
import { STRIDE, X, Y, Z, clearGround, flyDescent } from '../src/landing-dynamics.js';
import { beyondHull, laidFlat, takes, wayOver } from '../src/landing-clearing.js';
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
/** One step, whose every order to the engines has to be a number: the ship keeps a NaN for good. */
const run = (seq, k) => { const o = seq.step(k); assert.ok([o.lift, o.drive, o.height].every(Number.isFinite), `the engines are told what to do (${o.lift}, ${o.drive}, ${o.height})`); return o; };
const HULL = [[0, -1.7, -17.7], [0, -1.1, 15.2], [7, -0.9, 18.1], [-7, -0.9, 18.1], [11.9, 0.3, 10.1], [-11.9, 0.3, 10.1]], probe = new V();
/** Least height of the hull over the ground. */
const clearance = (planet, { p, q }) => Math.min(...HULL.map(([x, y, z]) => { probe.set(x, y, z).applyQuaternion(q).add(p); return probe.length() - planet.surfaceRadius(probe); }));

function land({ metres, ahead = 0, view = 'chase', bump = 0, gravity = 9.8, trees = null, strikes = null }) {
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
  const seq = createLandingSequence({ planet, ship, shipView, nav, camera: { position: new V(), quaternion: new Q() }, landing, trees: trees && (() => trees), strikes, onTouchdown: () => { seen.touch = t; }, onNoseDown: () => { seen.nose = t; } });
  const frames = [], nose = new V();
  const record = () => {
    if (!ship.landingPose) return;
    nose.set(0, -1.7, -17.7).applyQuaternion(ship.landingPose.q).add(ship.landingPose.p);
    frames.push({ t, y: ship.landingPose.p.length() - R - 2.26, room: nose.length() - surface(nose), legs: [...ship.gearOffsets], cam: nav.pos.clone(), hull: ship.landingPose.p.clone(), pitch: Math.asin(new V(0, 0, -1).applyQuaternion(ship.landingPose.q).dot(up)) * 180 / Math.PI });
  };
  for (; t < seq.duration; t += DT) { run(seq, t / seq.duration); record(); strikes?.frame?.(t, frames.at(-1)); }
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
  for (let t = 0; t <= seq.duration; t += DT) { run(seq, t / seq.duration); const c = clearance(planet, ship.landingPose); if (!t) stood = c; least = Math.min(least, c); }
  assert.ok(least > Math.min(0.1, stood - 0.06), `take-off ${name}: the hull stays off the ground (${least.toFixed(2)} m, parked ${stood.toFixed(2)} m)`);
  // With nobody aboard, out of the way: over everybody's head soon, out of sight at the end, and never through the hill.
  Object.assign(ship, { gearOffsets: pad.gearOffsets, landingPose: null });
  const aside = createStandAsideSequence({ planet, ship, shipView: { closeRamp() {} } });
  let free = null; least = Infinity;
  for (let t = 0; t <= aside.duration; t += DT) { const { risen } = aside.step(t / aside.duration); if (risen > 14) free ??= t; least = Math.min(least, clearance(planet, ship.landingPose)); }
  assert.ok(least > Math.min(0.1, stood - 0.06), `out of the way ${name}: the hull stays off the ground (${least.toFixed(2)} m)`);
  assert.ok(free < 4.6, `out of the way ${name}: in ${free?.toFixed(1)} s`);
  assert.ok(ship.landingPose.p.distanceTo(pad.padLocal) > 1500, `out of the way ${name}: a speck at the end (${ship.landingPose.p.distanceTo(pad.padLocal).toFixed(0)} m)`);
}

// Nowhere to land: it stops in the air instead.
for (const view of ['chase', 'cockpit']) {
  const planet = world(() => 0), ship = parkedShip(), nav = { pos: new V(0, R + 100, 40), quat: new Q(), vel: new V(0, 0, -30) };
  ship.group.position.set(0, -12.4, -40);
  const seq = createHoverEntrySequence({ planet, ship, nav, camera: { position: new V(), quaternion: new Q() }, horizonQuat,
    shipView: { isCockpit: () => view === 'cockpit', resetLookSway() {}, captureShipLocalCamera: () => ({ p: new V(0, 12, 38), q: new Q() }) } });
  for (let t = 0; t <= seq.duration; t += DT) { run(seq, t / seq.duration); assert.ok([...nav.pos.toArray(), ...ship.landingPose.p.toArray()].every(Number.isFinite), 'the hover is somewhere'); }
  assert.ok(ship.landingPose.p.length() - R > 80, 'it hovers well up');
}

// A wide river is no place to land, unless it is ice.
for (const [snow, lands] of [[0, false], [1, true]]) {
  const planet = { ...world(() => 0), landform: {}, hasLiquid: true, groundAt: () => ({ river: -77, h: 0 }), snowWeightAt: () => snow };
  assert.equal(findLandingSite(planet, new V(0, R + 80, 0), new Q(), { horizonQuat }).landable, lands, lands ? 'it lands on the ice' : 'it does not land in the water');
}

// A recall rather goes to a gap in the wood than into the trees, and not behind a rise.
const called = (height, trees = []) => {
  const planet = world(height), player = new V(0, R + height(0, 0), 0), look = new V(0, 0, -1), ship = parkedShip();
  const site = findRecallSite(planet, player, look, { horizonQuat, rampTipAt: () => ({ y: -2.26, z: 19.59 }), trees });
  const view = { closeRamp() {}, openRamp() {}, rampT: 0, rampMax: 1 };
  const seq = createRecallFlyInSequence({ planet, ship, shipView: view, playerPosLocal: player, playerLookFwd: look, target: site, trees });
  let cut = 0, least = Infinity;
  const way = [], nose = new V();
  for (let t = 0; t <= seq.duration; t += DT) {
    run(seq, t / seq.duration);
    nose.set(0, 0, -1).applyQuaternion(ship.landingPose.q);
    way.push({ t, y: ship.landingPose.p.length() - R, yaw: Math.atan2(nose.x, nose.z) });
    const { p, q } = ship.landingPose, inv = q.clone().invert();
    least = Math.min(least, clearance(planet, ship.landingPose));
    if (Math.hypot(p.x - site.padLocal.x, p.z - site.padLocal.z) > 20) for (const tree of trees) { probe.copy(tree.root).sub(p).applyQuaternion(inv); if (Math.abs(probe.x) < 17 && Math.abs(probe.z) < 20 && p.y - 1.7 < tree.root.y + tree.height) cut++; }
  }
  // whoever called it walks up the ramp: the tail faces them, wherever it stands
  const tail = player.clone().sub(site.padLocal).applyQuaternion(site.parkedLocalQuat.clone().invert());
  if (site.mode === 'landed') assert.ok(Math.abs(Math.atan2(tail.x, tail.z)) < 0.12, `the tail faces the player (${(Math.atan2(tail.x, tail.z) * 57.3).toFixed(0)} degrees off)`);
  // Tonnes of ship: it comes down one line without a drop and a catch, and does not spin round.
  const every = Math.round(0.25 / DT), rate = (key, k) => { const d = way[k + every][key] - way[k][key]; return (key === 'yaw' ? d - 2 * Math.PI * Math.round(d / (2 * Math.PI)) : d) / (every * DT); };
  if (site.mode === 'landed' && !trees.length) for (let k = 0; way[k + 2 * every]?.t < seq.touchdownTime - 0.3; k++) {
    const pull = (rate('y', k + every) - rate('y', k)) / (every * DT) / 9.81, spin = Math.abs(rate('yaw', k)) * 180 / Math.PI;
    assert.ok(Math.abs(pull) < 0.5, `it does not drop and catch itself (${pull.toFixed(2)} g at ${way[k].t.toFixed(1)} s)`);
    assert.ok(spin < 27, `nor spin round (${spin.toFixed(0)} degrees a second at ${way[k].t.toFixed(1)} s)`);
  }
  return { x: site.padLocal.x, z: site.padLocal.z, far: Math.hypot(site.padLocal.x, site.padLocal.z), mode: site.mode, seconds: seq.duration, touch: seq.touchdownTime, cut, least };
};
const grove = (hole, seed = 0) => {
  const trees = [];
  for (let i = -14; i <= 14; i++) for (let j = -14; j <= 14; j++) {
    const n = Math.abs(Math.sin(i * 12.9898 + j * 78.233 + 1 + seed) * 43758.5453) % 1, x = 7 * i + 3 * n, z = 7 * j - 3 * n;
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
// With jets that fell what is round the pad it is watched from the edge of the hole
// instead: over the crowns while they go, then down after the ship.
for (const seed of [0, 40, 80]) {
  const trees = grove(null, seed), hole = { blow: 0, told: false };
  let full = null, post = null;
  const strikes = {
    clearAround(at, right, aft, from) { post = from; return Object.assign(hole, { at, right, aft }); },
    frame(t, { y }) { assert.ok(hole.told, 'every frame says how hard it blows'); hole.told = false; if (hole.blow > 0.9) full ??= { t, y }; },
  };
  // (the pad is twenty metres ahead)
  const { frames, post: place, seconds, touch } = land({ metres: 100, trees, strikes }), flat = (tree) => laidFlat({ x: tree.root.x, z: tree.root.z + 20, crown: tree.crown }, post);
  assert.ok(place.edge && place.y < 15 && Math.hypot(place.x, place.z) > 30, 'the place is at the edge of the hole');
  assert.equal(place.clears, post !== null, 'which reaches as far as that where it has to');
  assert.ok(full.y > 25, `they blow at full strength before the hull is down among the crowns (${full.y.toFixed(0)} m)`);
  assert.ok(seconds < 14, `and nobody waits long for it (${seconds.toFixed(1)} s)`);
  const tall = Math.max(...trees.map((tree) => tree.height));
  for (let k = 2; k < frames.length; k++) {
    const { t, cam, hull, y } = frames[k], jerk = cam.clone().sub(frames[k - 1].cam).sub(frames[k - 1].cam.clone().sub(frames[k - 2].cam)).length() / DT;
    if (t > seconds) break;
    assert.ok(jerk < 3, `it never jumps (${jerk.toFixed(1)} m/s at ${t.toFixed(1)} s)`);
    assert.ok(cam.distanceTo(hull) > 33, `it keeps clear of the hull (${cam.distanceTo(hull).toFixed(0)} m at ${t.toFixed(1)} s)`);
    for (const tree of trees) {
      const up = cam.length() - R, aside = Math.hypot(cam.x - tree.root.x, cam.z - tree.root.z);
      if (flat(tree) && t > full.t + 2.6) continue;
      // (an egg of leaves, from 0.3 of the height up)
      assert.ok(((up / tree.height - 0.65) / 0.36) ** 2 + (aside / tree.crown) ** 2 > 1, `it is never in a crown (${up.toFixed(0)} m up in one of ${tree.height.toFixed(0)} m at ${t.toFixed(1)} s)`);
    }
    if (full && t > full.t && t < full.t + 1) assert.ok(cam.length() - R > tall, 'it is over them while they go');
    if (t > touch - 1) assert.ok(cam.length() - R < 16, `and down in the hole when the wheels touch (${(cam.length() - R).toFixed(0)} m)`);
  }
  const after = trees.map(({ root, height, crown }) => { const at = { x: root.x, z: root.z + 20, height, crown, foot: 0 }; return laidFlat(at, post) ? { ...at, lies: wayOver(at, post, 0.4) } : at; });
  const blind = hiddenShare(place.x, place.y + 2.26, place.z, after, [5, 0]);
  assert.ok(blind < 0.2, `the hull is in sight when it touches (${(100 * blind).toFixed(0)} % hidden)`);
}
// What goes over, and where to: all that is close to the hull, but no giant it does
// not touch; away from the hull, and past whoever is looking on.
for (const post of [{ x: 30, z: 28 }, { x: -36, z: -15 }]) for (let k = 0; k < 400; k++) {
  const x = (k % 20) * 5 - 48, z = Math.floor(k / 20) * 5 - 48, tree = { x, z, height: 26, crown: 5, radius: 0.3 }, [dx, dz] = wayOver(tree, post, 0.3), out = beyondHull(x, z);
  assert.ok(Math.abs(Math.hypot(dx, dz) - 1) < 1e-9, 'one direction');
  if (out < 6) assert.ok(laidFlat(tree, post) && laidFlat(tree), 'what is close to the hull goes');
  if (out > 11) assert.ok(!laidFlat(tree), 'the wood round it stays');
  assert.equal(laidFlat({ ...tree, radius: 1.4 }, post), takes(x, z, 5), 'a great one goes only under the hull');
  if (!laidFlat(tree, post) || Math.hypot(x - post.x, z - post.z) < 7) continue;
  const along = (post.x - x) * dx + (post.z - z) * dz, aside = Math.abs((post.x - x) * dz - (post.z - z) * dx);
  assert.ok(along < 0 || along > 24 || aside > 6, `it does not come down on the camera (${x}, ${z}: ${aside.toFixed(1)} m past it)`);
  if (out > 0) assert.ok(beyondHull(x + 12 * dx, z + 12 * dz) > out - 1, 'nor on the ship');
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
assert.ok(thick.mode === 'landed' && thick.cut === 0 && thick.touch < 13, `into a closed wood it comes straight down (${thick.touch.toFixed(1)} s, ${thick.cut} cut)`);
const crest = (x, z) => (z > 0 ? 0 : z > -12 ? 2.5 - 2.5 * Math.cos(Math.PI * z / 12) : z > -34 ? 5 - 7 * (1 - Math.cos(Math.PI * (z + 12) / 22)) : -9);
assert.ok(called(crest).z > -12, 'it does not land behind a rise');
const open = called(() => 0);
assert.ok(open.far < 24 && open.z < -18 && open.least > 0 && open.seconds < 13, `in the open it lands in front of the player (${open.seconds.toFixed(1)} s)`);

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
// Told to land in the middle of a dive close to the ground, it catches itself. The legs
// are springs: a hull driven into them on the way in is thrown back into the sky.
for (const gravity of [2, 9.8, 16]) for (const y of [2.2, 5.7, 12, 40, 200]) for (const z of [0, 20, 150]) for (const vy of [-5, -20, -90]) {
  const track = flyDescent({ start: { x: 0, y, z, vx: 0, vy, vz: -60, yaw: 0, pitch: -0.3, roll: 0 }, gravity });
  let top = 0, low = Infinity;
  for (let i = 0; i < track.count; i++) {
    const at = track.data[i * STRIDE + Y]; top = Math.max(top, at);
    if (Math.hypot(track.data[i * STRIDE + X], track.data[i * STRIDE + Z]) > 6) low = Math.min(low, at);
  }
  assert.ok(top < Math.max(y, 8) + 0.5 && low > 1.2, `from ${y} m at ${-vy} m/s down, gravity ${gravity}: between ${low.toFixed(2)} and ${top.toFixed(1)} m`);
}
// The cushion that carries a low flight over a rise may be throwing it upward as it is told
// to land. That is stopped in a few metres, as in flight, not flown out to treetop height.
for (const gravity of [2, 9.8, 16]) for (const vy of [7, 15, 24, 30]) for (const v of [0, 40, 80]) {
  const track = flyDescent({ start: { x: 0, y: 0.8, z: 4 + v, vx: 0, vy, vz: -v, yaw: 0, pitch: 0.06, roll: 0 }, gravity });
  let top = -Infinity; for (let i = 0; i < track.count; i++) top = Math.max(top, track.data[i * STRIDE + Y]);
  assert.ok(top < 8.5 + vy * 0.2 + vy * vy / 60, `rising at ${vy} m/s as it is told to land, gravity ${gravity}: up to ${top.toFixed(1)} m`);
}
// Skimming a slope towards a pad farther up, it starts below it. It climbs over the pad and
// settles: legs that count as pressed into the hill would throw it away.
for (const gravity of [2, 9.8, 16]) for (const y of [-40, -12, -3, 0, 1.5]) for (const far of [12, 30, 90, 260]) for (const v of [0, 30, 80]) {
  const z = Math.max(far, -y * 4), rise = Math.max(0, -y) / z, hill = (_, at) => -Math.max(0, at) * rise;
  const track = flyDescent({ start: { x: 0, y, z, vx: 0, vy: v * rise, vz: -v, yaw: 0, pitch: -0.3, roll: 0 }, gravity });
  clearGround(track, hill, [[0, -2.2, 0], [0, -1.8, -14], [0, -1.8, 12]]);
  let top = -Infinity, low = Infinity;
  for (let i = 144; i < track.count; i++) {
    const at = track.data[i * STRIDE + Y], out = Math.hypot(track.data[i * STRIDE + X], track.data[i * STRIDE + Z]);
    top = Math.max(top, at); if (out > 1) low = Math.min(low, at - hill(0, track.data[i * STRIDE + Z]));
  }
  const end = track.data[(track.count - 1) * STRIDE + Y];
  assert.ok(top < 14 + (v * rise) ** 2 / 10 && low > -0.3 && Math.abs(end) < 0.05 && track.touchdown > 0, `from ${-y} m below, ${z} m out at ${v} m/s, gravity ${gravity}: ${low.toFixed(1)} to ${top.toFixed(1)} m (over the hill, over the pad), ends at ${end.toFixed(2)}`);
}

// Skimming the ground with the nose held down, over the level and up a slope: the hull is taken
// over as it is, levels, and goes to its pad. It is not thrown up, nor off across the country.
for (const rise of [0, 0.135]) for (const pitch of [0, -0.17, -0.35]) for (const vz of [0, -20]) {
  const hill = (x, z) => -2.26 - rise * z, over = (o, d) => d[o + Y] + rise * d[o + Z], points = [[0, -1.7, -17.7], [0, -1.1, 15.2], [0, -2.26, -7.6], [6.15, -2.26, 9.7], [-6.15, -2.26, 9.7]];
  const track = flyDescent({ start: { x: 1, y: 2.4 + rise * 4.4, z: -4.4, vz, pitch, roll: 0.1 }, slope: [Math.atan(rise), 0] }), d = track.data;
  clearGround(track, hill, points);
  let top = 0, far = 0, turn = 0;
  for (let i = 0; i < track.count; i++) { const o = i * STRIDE; top = Math.max(top, over(o, d)); far = Math.max(far, Math.hypot(d[o + X], d[o + Z])); if (i && i < 240) turn = Math.max(turn, Math.abs(d[o + 4] - d[o + 4 - STRIDE]) * 120 * 57.3); }
  const name = `skimming with the nose ${(-pitch * 57.3).toFixed(0)} degrees down at ${-vz} m/s, rise ${rise}`;
  assert.ok(Math.abs(d[4] - pitch) < 1e-3 && Math.abs(d[5] - 0.1) < 1e-3 && turn < 40, `${name}: the attitude is taken over as it is (${(d[4] * 57.3).toFixed(1)} degrees, then ${turn.toFixed(0)} a second)`);
  assert.ok(top < (rise && vz ? 5.6 : 5.2), `${name}: it is not thrown up (${top.toFixed(1)} m)`);
  assert.ok(far < (vz ? 36 : 12), `${name}: nor off across the country (${far.toFixed(0)} m)`);
}

console.log('PASS landing: time, touchdown, legs, nose, no jumps, ground clearance, seat, slopes, hover, ice, recall, view in a wood');
