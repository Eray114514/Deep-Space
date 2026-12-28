// ARGALI against the parked ship. Query the same hull, wing, gear and ramp
// intervals as a walker, in their own frames. All distances in metres.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { getShipCollisionShape, shipAttachments } from '../ship-collision.js';
import { RADIUS } from './chassis.js';

const V = Vector3, Q = Quaternion, up = new V(0, 1, 0), identity = new Q();
const _p = new V(), _at = new V(), _q = new Q(), _basis = new Matrix4(), _corner = new V();
const _step = new V(), _turn = new Q(), _trial = new V(), _dir = new V(), _normal = new V();
const { abs, max, min } = Math;
// Measured sections of the model, nose to tail: half width, bottom, top,
// front, back. The two high points are the cab and the equipment on the roof.
const SHELL = [
  [1.70, .48, 1.70, -3.2, 3.28], [1.25, 1.69, 2.2, -2.52, 3.04],
  [1.10, 2.19, 2.47, -2.03, 2.52], [.99, 2.46, 2.72, -1.65, 1.98],
  [.90, 2.71, 2.92, -.15, 1.52],
];
const SKIN = .045;

export class ShipContact {
  constructor() {
    this.active = false;
    this.origin = new V();
    this.into = new Q();
    this.out = new Q();
    this.solids = [];
    this.start = new V();
    this.rotation = new Q();
    this.trialRotation = new Q();
    this.escape = new V();
    this.normal = new V();
    this.impact = 0;
  }

  // Called before the tree cache can return early. A floating hull changes
  // its transform even while a parked chassis is asleep.
  bind(frame, ship, at) {
    this.active = !!ship?.local && ship.planet === frame.planet && ship.local.distanceToSquared(at) < 48 ** 2;
    if (!this.active) { this.escape.setScalar(0); return; }
    frame.toPatch(ship.local, this.origin);
    this.into.copy(ship.turn).invert().multiply(frame.turn);
    this.out.copy(this.into).invert();
    const model = ship.model ?? ship;
    this.shape = getShipCollisionShape(model);
    shipAttachments(this.shape, model, ship.view?.rampTipLocal() ?? { y: 2.47, z: 18.59 }, this.solids);
  }

  // A column for a person, a possible route or the vertical path of a load.
  occupied(x, y, z, half, height) {
    if (!this.active) return false;
    _at.set(x, y + height * .5, z);
    return this.query(_at, identity, null, half, height * .5, true);
  }

  intersects(p, q, wheels) {
    return this.active && this.query(p, q, wheels, 0, 0);
  }

  query(p, q, wheels, width, tall, any = false) {
    this.any = any;
    this.depth = 0;
    _p.copy(p).sub(this.origin).applyQuaternion(this.into);
    _q.copy(this.into).multiply(q);
    this.part(this.shape.hullGrid, _p, _q, wheels, width, tall, null);
    for (const wing of this.shape.wings) {
      if (any && this.depth > 0) return true;
      const angle = wing.node.rotation.y;
      _corner.set(_p.x - wing.pivotX, _p.y - wing.pivotY, _p.z - wing.pivotZ);
      _turn.setFromAxisAngle(up, -angle);
      _corner.applyQuaternion(_turn);
      this.part(wing.grid, _corner, _turn.multiply(_q), wheels, width, tall, wing);
    }
    if (this.depth > 0) this.normal.applyQuaternion(this.out).setY(0).normalize();
    return this.depth > 0;
  }

  part(grid, p, q, wheels, width, tall, wing) {
    const reach = width ? width * 1.5 + tall : 5.3;
    if (wing && (p.x + reach < grid.minX || p.z + reach < grid.minZ || p.x - reach > grid.maxX || p.z - reach > grid.maxZ)) return;
    this.grid = grid; this.wing = wing; this.p = p;
    this.a = _basis.makeRotationFromQuaternion(q).elements;
    if (width) { this.box(0, 0, 0, width, tall, width); return; }
    for (let i = 0; i < SHELL.length; i++) {
      if (this.any && this.depth > 0) return;
      const s = SHELL[i];
      this.box(0, (s[1] + s[2]) * .5, (s[3] + s[4]) * .5, s[0], (s[2] - s[1]) * .5, (s[4] - s[3]) * .5);
    }
    for (const w of wheels) {
      if (this.any && this.depth > 0) return;
      const c = abs(Math.cos(w.angle)), s = abs(Math.sin(w.angle)), r = RADIUS + .01;
      // Steering is about the inboard knuckle. Allow the shoulder to sweep
      // out and the hub to move fore and aft as well as up on its spring.
      this.box(w.x, RADIUS + w.q, w.z + w.side * .28 * Math.sin(w.angle), .28 * c + r * s, r, r * c + .28 * s);
    }
  }

  box(x, y, z, w, h, l) {
    const { grid: g, a, p } = this;
    this.x = p.x + a[0] * x + a[4] * y + a[8] * z;
    this.y = p.y + a[1] * x + a[5] * y + a[9] * z;
    this.z = p.z + a[2] * x + a[6] * y + a[10] * z;
    this.w = w + SKIN; this.h = h + SKIN; this.l = l + SKIN;
    const rx = this.rx = abs(a[0]) * this.w + abs(a[4]) * this.h + abs(a[8]) * this.l;
    const ry = this.ry = abs(a[1]) * this.w + abs(a[5]) * this.h + abs(a[9]) * this.l;
    const rz = this.rz = abs(a[2]) * this.w + abs(a[6]) * this.h + abs(a[10]) * this.l;
    if (!this.wing) for (const b of this.solids) {
      if (this.x + rx < b.x0 || this.x - rx > b.x1 || this.z + rz < b.z0 || this.z - rz > b.z1 || this.y + ry < b.minY || this.y - ry > b.maxY) continue;
      this.cell((b.x0 + b.x1) * .5, (b.z0 + b.z1) * .5, b.minY, b.maxY, (b.x1 - b.x0) * .5, (b.z1 - b.z0) * .5);
    }
    if (!g || this.any && this.depth > 0) return;
    const ix = max(0, Math.ceil((this.x - rx - g.minX) * g.invStep - .5));
    const iz = max(0, Math.ceil((this.z - rz - g.minZ) * g.invStep - .5));
    const endX = min(g.nx - 1, Math.floor((this.x + rx - g.minX) * g.invStep + .5));
    const endZ = min(g.nz - 1, Math.floor((this.z + rz - g.minZ) * g.invStep + .5));
    if (ix > endX || iz > endZ) return;
    const low = this.y - ry, high = this.y + ry, half = g.step * .5;
    for (let j = iz; j <= endZ; j++) {
      let k = j * g.nx + ix;
      for (let i = ix; i <= endX; i++, k++) {
        if (g.minY[k] >= high || g.maxY[k] <= low) continue;
        this.cell(g.minX + i * g.step, g.minZ + j * g.step, g.minY[k], g.maxY[k], half, half);
        if (this.any && this.depth > 0) return;
      }
    }
  }

  // Separate on the faces of both boxes. A wheel or corner meeting the
  // underside must not lift the chassis, so respond only in the ground plane.
  cell(x, z, low, high, hx, hz) {
    const a = this.a, dx = this.x - x, dz = this.z - z, dy = this.y - (low + high) * .5, hy = (high - low) * .5;
    const px = hx + this.rx - abs(dx), pz = hz + this.rz - abs(dz);
    if (min(px, pz) <= this.depth) return;
    const side = dx * a[0] + dy * a[1] + dz * a[2], along = dx * a[8] + dy * a[9] + dz * a[10];
    const across = this.w + hx * abs(a[0]) + hy * abs(a[1]) + hz * abs(a[2]) - abs(side);
    const length = this.l + hx * abs(a[8]) + hy * abs(a[9]) + hz * abs(a[10]) - abs(along);
    if (across <= 0 || length <= 0 || abs(dx * a[4] + dy * a[5] + dz * a[6]) >= this.h + hx * abs(a[4]) + hy * abs(a[5]) + hz * abs(a[6])) return;
    let d = min(px, pz), nx = px < pz ? Math.sign(dx) || 1 : 0, nz = px < pz ? 0 : Math.sign(dz) || 1;
    if (across < d && abs(a[1]) < .8) {
      d = across; nx = a[0] * Math.sign(side); nz = a[2] * Math.sign(side);
    }
    if (length < d && abs(a[9]) < .8) {
      d = length; nx = a[8] * Math.sign(along); nz = a[10] * Math.sign(along);
    }
    if (d <= this.depth) return;
    this.depth = d; this.normal.set(nx, 0, nz);
    if (this.wing) this.normal.applyAxisAngle(up, this.wing.node.rotation.y);
  }

  begin(car) {
    this.start.copy(car.position);
    this.rotation.copy(car.quaternion);
    this.impact = 0;
  }

  // An old save, a moving ramp or a wave can put a stationary car inside
  // the hull. Pick a clear way out once and walk it out without adding energy.
  recover(car, dt) {
    const { position: p, quaternion: q, wheels } = car, way = this.escape;
    if (!way.lengthSq()) {
      const yaw = Math.atan2(p.x - this.origin.x, p.z - this.origin.z);
      outer: for (let r = 1; r <= 27; r += 2) for (let i = 0; i < 12; i++) {
        const a = yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 6;
        _dir.set(Math.sin(a), 0, Math.cos(a));
        if (!this.query(_trial.copy(p).addScaledVector(_dir, r), q, wheels, 0, 0, true)) {
          way.copy(_dir); break outer;
        }
      }
      if (!way.lengthSq()) way.set(1, 0, 0);
    }
    p.x = this.start.x + way.x * dt * 2.4;
    p.z = this.start.z + way.z * dt * 2.4;
    car.speed = car.velocity.x = car.velocity.z = car.spin.y = 0;
    car.asleep = false; car.still = 0;
  }

  resolve(car, dt) {
    const { position: p, quaternion: q, wheels, velocity, spin } = car;
    if (!this.active || dt <= 0) return;
    const n = Math.max(1, Math.ceil((this.start.distanceTo(p) + 4 * this.rotation.angleTo(q)) / .32));
    _step.copy(p).sub(this.start).divideScalar(n);
    _dir.copy(this.start);
    let touched = false;
    for (let i = 1; i <= n; i++) {
      _trial.copy(_dir).add(_step);
      const turn = i === n ? q : this.trialRotation.slerpQuaternions(this.rotation, q, i / n);
      if (!this.intersects(_trial, turn, wheels)) { this.escape.setScalar(0); _dir.copy(_trial); continue; }
      touched = true;
      if (this.escape.lengthSq()) { this.recover(car, dt); return; }
      if (this.depth > .06) {
        if (this.intersects(this.start, this.rotation, wheels) && this.depth > .06) { this.recover(car, dt); return; }
        this.intersects(_trial, turn, wheels);
      }
      // Remove only the inward velocity. A glancing hit keeps its tangent.
      // Never use a penetration spring against a ship weighing many tonnes.
      let blocked = true;
      for (let k = 0; k < 4; k++) {
        _normal.copy(this.normal);
        const into = -velocity.dot(_normal);
        if (into > 0) {
          velocity.addScaledVector(_normal, into);
          // Sustained throttle against a wall is not a new blow each frame.
          if (into > max(.6, dt * 10)) {
            this.impact = max(this.impact, into);
            car.hit = max(car.hit, into);
            spin.x -= _normal.z * min(.32, into * .026);
            spin.z += _normal.x * min(.32, into * .026);
          }
        }
        spin.y *= .45;
        if (this.depth > .4) break;
        _trial.addScaledVector(_normal, this.depth + .002);
        if (!this.intersects(_trial, turn, wheels)) { blocked = false; break; }
      }
      if (blocked) {
        // A bank can lift the roof into a low wing. Keep the last clear pose.
        q.copy(this.rotation); velocity.x = velocity.z = 0;
        spin.multiplyScalar(.25);
        break;
      }
      _dir.copy(_trial);
      if (i !== n) { q.copy(turn); break; }
    }
    p.copy(_dir);
    if (touched) car.speed = velocity.dot(_normal.set(0, 0, -1).applyQuaternion(q));
  }
}

// Reserve a vertical path through the candidate footprint, including room
// to unfold the ramp. No terrain sampling or live chassis state is changed.
const landing = new ShipContact(), offset = new V();
export function shipOverCar(model, local, turn, at) {
  if (local.distanceToSquared(at) > 40 ** 2) return false;
  offset.copy(at).sub(local).applyQuaternion(_turn.copy(turn).invert());
  landing.active = true;
  landing.shape = getShipCollisionShape(model);
  shipAttachments(landing.shape, model, { y: -2.3, z: 20 }, landing.solids);
  return landing.occupied(offset.x, -10, offset.z, 4.6, 20);
}
