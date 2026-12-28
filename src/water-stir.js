// Tells the water, once a frame, who is in it: whoever walks or swims, the car, the
// hounds, and a ship that comes down on it or hangs low over it.
import * as THREE from 'three';
import { waterAt, waterBodies, stirWalker, stirRover, hullSlices } from './water-bodies.js';
import { waterRipples } from './webgpu/world/water-ripples.js';
import { getShipCollisionShape } from './ship-collision.js';
import { SHIP_WATERLINE_Y } from './ship-float.js';
import { hullOutline, layHull } from './hull-lee.js';
import { WaterSpray } from './water-spray.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { smoothstep } = THREE.MathUtils;
const LEGS_UP = .42;                 // metres of a hound's leg over its foot
const KEEL = -2.4;                   // of the ship with nothing let down, under its deck
const NEAR = 140;                    // metres off from where on nobody sees what a thing does to the water
const BLOWS = 46;                    // metres up from where its jets still tell on the water

const own = { person: {}, rover: {}, ship: {}, hound: {} }, who = { person: null, rover: null, ship: null };
const spot = () => ({ at: new V(), speed: new V(), water: null });
const spots = { person: spot(), rover: spot(), ship: spot(), hound: spot() };
const _eye = new V(), _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _shipBefore = new V();
let spray = null, slices = null, slicesOf = null, shipSeen = false;

/**
 * planet: the one the player is at; origin: where rendering measures from, in the universe; walker: { control, body }
 * on foot, or null; rover, robots: as they are; ship: { group, afloat, thrust: 0..1 of its lift jets, speed } or null.
 */
export function stirWater(dt, { device, scene, light, planet, origin, walker = null, rover = null, robots = [], ship = null }) {
  if (!(dt > 0)) return;
  const bodies = waterBodies, liquid = planet?.hasLiquid && (planet.liquid === 'water' || planet.liquid === 'toxic');
  if (!liquid) { if (bodies.planet) { bodies.forget(); if (spray?.mesh) { spray.clear(); spray.mesh.visible = false; } } shipSeen = false; layHull(null); return; }
  spray ??= new WaterSpray(scene);
  bodies.begin(planet, dt);
  const toLocal = (world, out) => planet.worldPositionToLocal(out.copy(world).add(origin), out);
  who.person = who.rover = who.ship = null; toLocal(_b.set(0, 0, 0), _eye);
  // (a car left in the sea, and the water it stands in, are their own affair)
  if (rover?.where !== 'ground' || rover.patch.planet !== planet || !rover.aboard && rover.stand.local.distanceTo(_eye) > NEAR) rover = null;

  if (walker) {
    const { control, body } = walker, water = waterAt(planet, control.posLocal, own.person), feet = control.posLocal.length() - control.eyeHeight;
    if (water && (control.swimming || feet < water.radius + .60)) {
      const { root, rig } = body, turn = root.quaternion, at = root.position;
      const place = (from, out) => toLocal(_a.copy(from).applyQuaternion(turn).add(at), out);
      const s = spots.person; place(rig.at.pelvis, _b).setLength(water.radius);
      follow(s, _b, dt); s.water = water; who.person = s;
      if (root.visible || body.enabled) stirWalker(bodies, 'you ', rig, place, water);
    }
  }
  if (rover && (rover.chassis.wading > .02 || rover.chassis.afloat)) {
    const water = waterAt(planet, rover.stand.local, own.rover);
    if (water) {
      const s = spots.rover; follow(s, _b.copy(rover.stand.local).setLength(water.radius), dt); s.water = water; who.rover = s;
      stirRover(bodies, rover, water);
    }
  }
  for (const pack of robots) {
    if (!pack?.root?.visible || pack.planet !== planet) continue;
    for (const u of pack.fleet?.list ?? []) {
      if (u.type !== 'hound' || !u.alive || !u.feet) continue;
      pack.localToPlanet(u.pos.x, u.pos.y, u.pos.z, _a);
      if (who.person && _a.distanceTo(who.person.at) > 14) continue;
      const water = waterAt(planet, _a, own.hound); if (!water || _a.length() - .3 > water.radius) continue;
      if (!who.person && !who.rover) { const s = spots.hound; follow(s, _b.copy(_a).setLength(water.radius), dt); s.water = water; who.person = s; }
      u.feet.forEach((f, i) => {
        pack.localToPlanet(f.p.x, f.p.y, f.p.z, _b); pack.localToPlanet(f.p.x, f.p.y + LEGS_UP, f.p.z, _c);
        const p = bodies.limb(`hound ${pack.root.name}${u.id} ${i}`, water, _b, _c, .035); p.white = .5 * smoothstep(p.speed.length(), 1, 3); p.top = .10;
      });
    }
  }
  if (ship) stirShip(dt, planet, ship, toLocal); else { shipSeen = false; layHull(null); }

  const { person, rover: car, ship: craft } = who, gravity = planet.gravity || 9.81;
  spray.begin(planet, dt, (person || car || craft)?.at);
  for (const p of bodies.list) if (p.kind === 0 && p.throws && !p.half[0]) splash(p, dt, gravity);
  if (car && rover) wheelsThrow(rover, car.water, dt, gravity);
  if (craft) hullThrows(bodies, dt, gravity);
  spray.update(light, (local, out) => planet.localPositionToWorld(local, out).sub(origin), planet.frameOrientation, gravity, 1);
  bodies.end(waterRipples(device), { gravity, centre: person || car, vehicle: rover?.aboard && craft && car && car.at.distanceTo(craft.at) > 70 ? car : craft || car });
}

// Where the hull keeps the sea out of itself: near the water, upright, and not under it
function lieOnSea(planet, at, group, model) {
  const high = at.length() - planet.seaRadius, grid = high < 14 && high > -6 ? getShipCollisionShape(model)?.hullGrid : null;
  if (!grid) { layHull(null); return; }
  hullOutline(grid, model.dims?.holdEndZ ?? 15.15); _q.copy(planet._invFrame).multiply(group.quaternion);
  layHull(planet, at, _q, smoothstep(_c.set(0, 1, 0).applyQuaternion(_q).dot(_b.copy(at).normalize()), .80, .95));
}

function follow(s, at, dt) {
  if (s.water && s.at.distanceToSquared(at) < 100) s.speed.lerp(_c.subVectors(at, s.at).multiplyScalar(1 / dt), 1 - Math.exp(-dt * 6)); else s.speed.set(0, 0, 0);
  s.at.copy(at);
}

function stirShip(dt, planet, { group, model, thrust, afloat }, toLocal) {
  const at = toLocal(group.position, _a); lieOnSea(planet, at, group, model); const water = at.distanceTo(_eye) > NEAR ? null : waterAt(planet, at, own.ship);
  if (!water) { shipSeen = false; return; }
  const high = at.length() - water.radius;
  if (high > BLOWS) { shipSeen = false; return; }
  const s = spots.ship; if (!shipSeen) s.water = null; shipSeen = true;
  const turn = _q.copy(planet._invFrame).multiply(group.quaternion);
  follow(s, _b.copy(at).setLength(water.radius), dt); s.water = water;
  if (high + KEEL < .2) {
    const grid = getShipCollisionShape(model)?.hullGrid;
    if (grid && grid !== slicesOf) { slices = hullSlices(grid, SHIP_WATERLINE_Y); slicesOf = grid; }
    const v = s.speed.length(); who.ship = s;
    slices?.forEach((b, i) => waterBodies.add('hull ' + i, water, { at: _c.set(b.x, b.y, b.z).applyQuaternion(turn).add(at), turn, half: b.half, round: b.round, big: true, wide: true,
      share: .8, white: .10 + .6 * smoothstep(v, 1.5, 14), throws: .5 }));
  }
  if (thrust > .01 && !afloat || thrust > .05) {
    // The jets spread as they come down, and press the less for it. What they blow runs out over the water
    // under the wings and well beyond them.
    const reach = 34 + .7 * Math.max(0, high), press = .42 * thrust / (1 + high / 16) ** 1.5;
    if (press > .004) {
      who.ship = s;
      waterBodies.add('jets', water, { at: _c.copy(at).setLength(water.radius), turn, half: [0, 0, 0], round: .1, kind: 2, big: true, wide: true, reach, share: press, white: Math.min(.62, press * 3.4), throws: 0 });
    }
  }
}

/* ---- what they throw up */

const _at = new V(), _go = new V(), _u = new V(), _x = new V();
/** A limb that goes through the surface. */
function splash(p, dt, gravity) {
  const { water, ends, went } = p, a = ends[0].length() - water.radius, b = ends[1].length() - water.radius, low = Math.min(a, b), high = Math.max(a, b), round = p.round;
  p.wet = low < -.02 ? 1 : Math.max(0, p.wet - dt * .45);
  // Who turns about all at once has moved his hands a yard in one frame, and has not struck the water with them:
  // it has to go on for two
  const quick = p.follows ? Math.max(went[0].length(), went[1].length()) : 0, before = p.quick || 0; p.quick = quick;
  if (!p.follows) return;
  if (low < round && high > -round) {
    const t = a === b ? .5 : THREE.MathUtils.clamp(a / (a - b), 0, 1);
    _at.copy(ends[0]).lerp(ends[1], t); _u.copy(_at).normalize(); _at.setLength(water.radius + .012);
    _go.copy(went[0]).lerp(went[1], t).sub(water.flow); let fast = _go.length();
    if (fast > before + .8) { _go.multiplyScalar((before + .8) / fast); fast = before + .8; }
    if (fast < 14 && fast > .55) {
      const down = -_go.dot(_u), many = 3000 * round * (fast - .5) ** 1.6 * p.throws * dt;
      spray.burst(_at, _go, round * 1.1, many, { gravity, lift: down > 0 ? .62 : .50, out: down > .6 * fast ? .55 : .40, clumps: .14 + .05 * Math.min(2, fast / 3), mist: fast > 3 ? .008 : 0, size: Math.min(1.7, .55 + round * 4 + fast * .07) });
    }
  }
  // it runs off what has just come out
  if (p.wet > 0 && low > .01) {
    p.due += dt * p.wet * p.wet * 26 * Math.min(1, round / .06);
    while (p.due >= 1) {
      p.due--;
      const t = spray.random() ** 2, end = a < b ? 0 : 1; _at.copy(ends[end]).lerp(ends[1 - end], t * .8); _u.copy(_at).normalize();
      _go.copy(went[end]).multiplyScalar(.7).addScaledVector(_u, -.2);
      spray.burstless(_at, _go, .004 + .003 * spray.random(), Math.max(0, _at.length() - water.radius), gravity);
    }
  } else p.due = 0;
}

/** Six wheels: a sheet to both sides, and what they fling up behind. */
function wheelsThrow(rover, water, dt, gravity) {
  const { chassis, patch } = rover, { quaternion: q } = chassis;
  if (chassis.asleep) return;
  chassis.wheels.forEach((w, i) => {
    const p = waterBodies.pieces.get('rover-wheel' + i); if (!p?.follows) return;
    const over = p.at.length() - water.radius; if (over > .60 || over < -.75) return;
    const v = p.speed.length(), spin = Math.abs(w.omega) * .62, sunk = THREE.MathUtils.clamp((.62 - over) / .5, 0, 1);
    _u.copy(p.at).normalize();
    if (v > 1) {
      // aside, out from under the tread
      _x.set(Math.sign(w.x), 0, 0).applyQuaternion(q).applyQuaternion(patch.turn); _x.addScaledVector(_u, -_x.dot(_u)).normalize();
      _at.copy(p.at).addScaledVector(_x, .16).setLength(water.radius + .02);
      const first = w.axle === 0 ? 1 : .45;
      _go.copy(p.speed).multiplyScalar(.42).addScaledVector(_x, v * .55);
      spray.burst(_at, _go, .20, 420 * first * sunk * smoothstep(v, 1, 9) * dt * Math.min(3, .6 + v / 4), { gravity, out: .24, lift: .95, carry: .95, clumps: .34, mist: .02, size: 1.1 + .16 * Math.min(10, v) });
    }
    if (spin > 1.2 && over > -.2) {
      _x.copy(p.speed); if (_x.lengthSq() < .3) _x.set(0, 0, -1).applyQuaternion(q).applyQuaternion(patch.turn); _x.addScaledVector(_u, -_x.dot(_u)).normalize();
      _at.copy(p.at).addScaledVector(_x, -.52).setLength(water.radius + .05);
      _go.copy(_x).multiplyScalar(-.16 * spin + .55 * v).addScaledVector(_u, .52 * spin);
      spray.burst(_at, _go, .11, 260 * sunk * smoothstep(spin, 1.2, 8) * dt, { gravity, out: .12, lift: .8, carry: .9, clumps: .20, mist: .02, size: 1.1 });
    }
  });
  const tub = waterBodies.pieces.get('rover-tub');
  if (tub?.follows && tub.at.length() - water.radius < .62) {
    const v = tub.speed.length();
    if (v > 1.2) {
      _u.copy(tub.at).normalize(); _x.copy(tub.speed).addScaledVector(_u, -tub.speed.dot(_u)).normalize(); const side = _d.crossVectors(_x, _u);
      for (let k = -1; k <= 1; k++) {
        _at.copy(tub.at).addScaledVector(_x, 2.95).addScaledVector(side, k * .85).setLength(water.radius + .05);
        _go.copy(_x).multiplyScalar(v * .7).addScaledVector(side, k * v * .5).addScaledVector(_u, .3 * v);
        spray.burst(_at, _go, .42, 240 * smoothstep(v, 1.2, 7) * dt * Math.min(3, .5 + v / 4), { gravity, out: .28, lift: .7, carry: .8, clumps: .34, mist: .02, size: 1.6 + .1 * v });
      }
    }
  }
}
const _d = new V();

/** A hull as it is set down on the water. */
function hullThrows(bodies, dt, gravity) {
  for (const p of bodies.list) {
    if (!p.wide || p.kind !== 0 || !p.follows) continue;
    const bottom = p.over - p.half[1] - p.round, down = -p.speed.dot(_u.copy(p.at).normalize());
    if (Math.abs(bottom) > .7 || down < .35) continue;
    for (const k of [-1, 1]) {
      _x.set(k, 0, 0).applyQuaternion(p.turn); _at.copy(p.at).addScaledVector(_x, p.half[0] + p.round * .8).setLength(p.water.radius + .05);
      _go.copy(_x).multiplyScalar(1.2 + 1.7 * down).addScaledVector(_u, .8 + 1.1 * down);
      spray.burst(_at, _go, p.half[2] + .3, 900 * down * dt, { gravity, out: .25, lift: .8, carry: .9, clumps: .36, mist: .04, size: 2.6 });
    }
  }
}
