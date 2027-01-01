import * as THREE from 'three';
import { keys } from './controls.js';
import { padWalkStick } from './pad-state.js';
import { SHIP_WALK_EYE_HEIGHT } from './ship-view.js';
import { getShipCollisionShape } from './ship-collision.js';
import { Floater } from './spacewalk/float.js';

// Outside, where nothing pulls. The ship waits where she stopped, and everything here is
// told in her axes (x to starboard, y up, z aft): she may be carried round a world and the
// walker with her. Stepping off the end of the ramp is stepping out of the pull of her deck;
// coming back over it is stepping into it.

export const EVA = Object.freeze({
  push: 2.6, hard: 5.2,        // m/s² that the pack gives, and with the run key
  pace: 4.2, fast: 9,          // m/s it settles at
  still: 1.7,                  // m/s² it brakes with, once let go of
  leash: 140,                  // metres from the ship it will not go beyond
  radius: .52, middle: -.42,   // the body as a ball, and how far below the eye
  takes: 1.0,                  // seconds outside before the deck may take hold again
});

const V = THREE.Vector3, Q = THREE.Quaternion;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const _a = new V(), _b = new V(), _c = new V(), _n = new V(), _q = new Q(), _e = new THREE.Euler(), _m = new THREE.Matrix4();
const around = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Push a ball out of columns that are solid from minY to maxY (ship-collision.js). Returns how deep it was. */
export function outOfColumns(grid, p, radius, out) {
  if (!grid || p.x < grid.minX - radius || p.z < grid.minZ - radius) return 0;
  const { step, nx, nz, minX, minZ, minY, maxY } = grid, half = step / 2;
  let deep = 0;
  const x0 = Math.max(0, Math.floor((p.x - radius - minX) / step)), x1 = Math.min(nx - 1, Math.ceil((p.x + radius - minX) / step));
  const z0 = Math.max(0, Math.floor((p.z - radius - minZ) / step)), z1 = Math.min(nz - 1, Math.ceil((p.z + radius - minZ) / step));
  for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
    const k = iz * nx + ix, lo = minY[k], hi = maxY[k]; if (!(lo < hi + 1e-6) || !Number.isFinite(lo)) continue;
    const cx = minX + ix * step, cz = minZ + iz * step;
    const dx = p.x - clamp(p.x, cx - half, cx + half), dz = p.z - clamp(p.z, cz - half, cz + half), dy = p.y - clamp(p.y, lo, hi);
    const d = Math.hypot(dx, dy, dz); if (d >= radius) continue;
    if (d > 1e-4) { if (radius - d > deep) { deep = radius - d; out.set(dx, dy, dz).multiplyScalar(1 / d); } }
    else {
      // inside of it: out by the nearer skin
      const up = hi - p.y < p.y - lo, far = (up ? hi - p.y : p.y - lo) + radius;
      if (far > deep) { deep = far; out.set(0, up ? 1 : -1, 0); }
    }
  }
  return deep;
}

export class Spacewalk {
  constructor(dom = null, { lookScale = () => 1, onTouch = null, onLeash = null } = {}) {
    this.active = false; this.floater = new Floater();
    this.pos = new V(); this.vel = new V(); this.yaw = 0; this.pitch = 0;
    this.body = new Q(); this.look = new Q(); this.eye = new Q(); this.spin = new V(); this.push = new V(); this.wish = new V();
    this.power = 0; this.time = 0; this.homing = false; this.leashed = false; this.aboard = false; this.roll = 0; this.away = 0;
    this.onTouch = onTouch; this.onLeash = onLeash;
    this.turning = new V(); this._was = new Q(); this._drag = null;
    if (!dom) return;
    const move = (e) => {
      if (!this.active) return; let mx = 0, my = 0;
      if (document.pointerLockElement) { mx = e.movementX; my = e.movementY; }
      else if (this._drag?.id === e.pointerId) { mx = e.clientX - this._drag.x; my = e.clientY - this._drag.y; this._drag.x = e.clientX; this._drag.y = e.clientY; }
      else return;
      this.turn(mx, my, .0024 * lookScale());
    };
    const up = (e) => { if (this._drag?.id === e.pointerId) this._drag = null; };
    dom.addEventListener('pointermove', move);
    dom.addEventListener('pointerdown', (e) => { if (this.active && !document.pointerLockElement && !this._drag) this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
    dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
  }

  turn(mx, my, scale) {
    this.yaw = around(this.yaw - mx * scale); this.pitch = clamp(this.pitch - my * scale, -1.5, 1.5);
    if (Math.hypot(mx, my) > 1.5) this.minded = 0;
  }

  /** From the end of the ramp: pos the eye, vel its way, both in the ship's axes. */
  enter(ship, view, { pos, vel, yaw, pitch }) {
    this.active = true; this.ship = ship; this.view = view; this.time = 0; this.homing = this.leashed = this.aboard = false; this.minded = 1;
    this.pos.copy(pos); this.vel.copy(vel); this.yaw = yaw; this.pitch = pitch; this.power = 0; this.roll = 0;
    this.shape = getShipCollisionShape(ship); this.floater.reset(); this.spin.setScalar(0); this.push.setScalar(0);
    this.lookUp = pitch; this.lookAside = 0; this.body.setFromAxisAngle(Y, yaw); this._was.copy(this.body); this.#sight();
  }
  exit() { this.active = false; this.homing = false; this.power = 0; this._drag = null; }
  goHome() { this.homing = !this.homing; this.minded = 1; return this.homing; }

  #sight() {
    this.look.setFromEuler(_e.set(this.pitch, this.yaw, 0, 'YXZ'));
    this.eye.copy(this.look).multiply(_q.setFromAxisAngle(Z, this.roll));
  }

  /** The same two sticks a player has, moved toward the open door. */
  #home(wish) {
    const { pos } = this, tip = this.view.rampTipLocal(), clear = tip.z + 7, floor = tip.y + SHIP_WALK_EYE_HEIGHT;
    const inZ = tip.z - 1.6, inY = this.view.rampFloorY(inZ, 0) + SHIP_WALK_EYE_HEIGHT, outY = floor + .3;
    const lineY = outY + (inY - outY) * clamp((clear - pos.z) / (clear - inZ), 0, 1);
    // Over or under her first, then behind her, then in along the ramp.
    const goal = _b;
    if (pos.z < tip.z + 1.5 && !(Math.abs(pos.x) < 1.6 && pos.z > this.ship.def.dims.rampHingeZ && pos.y > tip.y)) {
      const side = pos.y >= 1 ? 1 : -1, high = side > 0 ? 10 : -7;
      if (side * (pos.y - high) < -1 && Math.abs(pos.x) < 24) goal.set(pos.x, high, pos.z); else goal.set(pos.x * .6, high, clear + 2);
    } else if (pos.z > clear + 3 || Math.hypot(pos.x, pos.y - lineY) > .5 + .22 * Math.max(0, pos.z - tip.z)) goal.set(0, outY, clear);
    else goal.set(0, inY, inZ);
    const way = _a.subVectors(goal, pos), far = way.length();
    const last = goal.z < clear;
    wish.copy(way).multiplyScalar(1 / Math.max(far, 1e-3));
    if (this.minded) {
      const see = far > 2 && !last ? way : _c.set(-pos.x, floor - pos.y - .3, tip.z - 6 - pos.z);
      this.toward = [Math.atan2(-see.x, -see.z), clamp(Math.atan2(see.y, Math.hypot(see.x, see.z)), -.9, .9)];
    } else this.toward = null;
    return last ? 1.5 : Math.min(EVA.fast, .8 + Math.sqrt(2 * EVA.push * .55 * Math.max(0, far - .6)));
  }

  update(dt) {
    if (!this.active || !(dt > 0)) return;
    this.time += dt;
    const { pos, vel, wish } = this, stick = padWalkStick();
    const fore = clamp((keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + (stick?.y || 0), -1, 1), side = clamp((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + (stick?.x || 0), -1, 1);
    const rise = (keys.Space ? 1 : 0) - (keys.ControlLeft || keys.ControlRight || keys.KeyC ? 1 : 0), run = !!(keys.ShiftLeft || keys.ShiftRight);
    const own = Math.hypot(fore, side) > .15 || rise !== 0;
    if (own) this.homing = false;
    let pace, most;
    if (this.homing) { pace = this.#home(wish); most = EVA.push * 1.25; } else {
      this.toward = null;
      wish.set(side, 0, -fore).applyQuaternion(this.look); wish.y += rise;
      if (wish.lengthSq() > 1) wish.normalize();
      pace = run ? EVA.fast : EVA.pace; most = own ? run ? EVA.hard : EVA.push : EVA.still;
    }
    if (this.toward) {
      const ease = 1 - Math.exp(-1.6 * dt), turn = 1.1 * dt;
      this.yaw = around(this.yaw + clamp(around(this.toward[0] - this.yaw) * ease, -turn, turn)); this.pitch += clamp((this.toward[1] - this.pitch) * ease, -turn, turn);
    }

    // The pack gives what is missing of the way that is asked for, and no more than it has.
    const goal = _a.copy(wish).multiplyScalar(pace);
    const off = _b.copy(pos); off.z -= clamp(off.z, -14, 14); const far = this.away = off.length();
    const room = Math.max(0, EVA.leash - far) * .45, outward = far > 1 ? goal.dot(_c.copy(off).divideScalar(far)) : 0;
    const held = far > EVA.leash * .5 && outward > room;
    if (held) { goal.addScaledVector(_c, room - outward); if (own && room < 1.2 && !this.leashed) { this.leashed = true; this.onLeash?.(); } }
    else if (far < EVA.leash * .8) this.leashed = false;
    const give = _c.subVectors(goal, vel), need = give.length(), can = (held ? Math.max(most, EVA.hard) : most) * dt;
    if (need > can) give.multiplyScalar(can / need);
    // (the first moment off the ramp it only drifts)
    if (!own && !this.homing) give.multiplyScalar(smooth(this.time, .7, 1.8));
    vel.add(give);
    const pushed = give.divideScalar(dt);          // m/s², in the ship's axes
    const burn = pushed.length();
    this.power += (Math.min(1, burn / EVA.hard) - this.power) * (1 - Math.exp(-dt * 12)); if (this.power < 1e-3) this.power = 0;

    const parts = Math.max(1, Math.ceil(vel.length() * dt / .2));
    for (let i = 0; i < parts; i++) { pos.addScaledVector(vel, dt / parts); this.#keepOut(); }

    // The body comes after the look, and the head goes on ahead of it.
    this.#sight();
    // (looking down one bends the neck and sees oneself; going that way the whole body turns to it)
    const along = this.pitch > 0 ? .62 : .26 + .5 * clamp(this.floater.lie.x.x * 1.6, 0, 1);
    _q.setFromEuler(_e.set(this.pitch * along, this.yaw, 0, 'YXZ'));
    this.body.slerp(_q, 1 - Math.exp(-dt * (this.time < 1 ? 5 : 2.6)));
    // (no neck turns further than this)
    const left = this.body.angleTo(_q); if (left > 1.05) this.body.slerp(_q, 1 - 1.05 / left);
    _q.copy(this._was).invert().multiply(this.body); this._was.copy(this.body);
    const s = _q.w < 0 ? -2 : 2; this.spin.lerp(_b.set(_q.x * s, _q.y * s, _q.z * s).divideScalar(dt).clampLength(0, 4), 1 - Math.exp(-10 * dt));
    _q.copy(this.body).invert();
    this.push.lerp(_b.copy(pushed).divideScalar(EVA.hard).applyQuaternion(_q), 1 - Math.exp(-14 * dt));
    this.floater.update(dt, { push: this.push, way: _b.copy(vel).divideScalar(EVA.fast).applyQuaternion(_q), spin: this.spin, stand: 1 - smooth(this.time, .05, 1.4), external: this.watched });
    const lean = clamp(-_a.copy(pushed).applyQuaternion(_q.copy(this.look).invert()).x / EVA.hard * .05 - this.spin.y * .018, -.07, .07);
    this.roll += (lean - this.roll) * (1 - Math.exp(-2.6 * dt));
    this.#sight();
    _e.setFromQuaternion(_q.copy(this.body).invert().multiply(this.look), 'YXZ'); this.lookUp = _e.x; this.lookAside = -_e.y;
    this.aboard = this.time > EVA.takes && this.#overRamp();
  }

  // Nothing of her can be gone through: hull, wings and the open door.
  #keepOut() {
    const { pos, shape, view, ship } = this, at = _a.copy(pos).addScaledVector(Y, EVA.middle), dims = ship.def.dims;
    for (let turn = 0; turn < 3; turn++) {
      let deep = outOfColumns(shape.hullGrid, at, EVA.radius, _n);
      if (deep < 1e-3) for (const wing of shape.wings) {
        wing.node.updateMatrix(); _b.copy(at).applyMatrix4(_m.copy(wing.node.matrix).invert());
        deep = outOfColumns(wing.grid, _b, EVA.radius, _n);
        if (deep > 1e-3) { _n.transformDirection(wing.node.matrix); break; }
      }
      if (deep < 1e-3 && view.rampT > .3) {
        const tip = view.rampTipLocal(), half = dims.rampTipHalfW ?? 2.38;
        if (Math.abs(at.x) < half + EVA.radius && at.z > dims.rampHingeZ && at.z < tip.z + EVA.radius) {
          const slope = (tip.y - dims.rampHingeY) / Math.max(.2, tip.z - dims.rampHingeZ), over = at.y - (dims.rampHingeY + (Math.min(at.z, tip.z) - dims.rampHingeZ) * slope);
          // (from above it is the deck that holds one up; it is only solid from below)
          if (over < -.05 && over > -.35 - EVA.radius) { deep = over + .35 + EVA.radius; _n.set(0, -1, 0); }
        }
      }
      if (deep < 1e-3) return;
      at.addScaledVector(_n, deep); this.pos.addScaledVector(_n, deep);
      const into = this.vel.dot(_n); if (into < 0) { this.vel.addScaledVector(_n, -into * 1.12); if (into < -.5) this.onTouch?.(-into); }
    }
  }

  /** Something else that is solid, in the ship's axes. */
  stopAgainst(way, by) { this.pos.addScaledVector(way, by); const into = this.vel.dot(way); if (into < 0) this.vel.addScaledVector(way, -into * 1.12); }

  // Low enough over the lowered door for its pull to take hold
  #overRamp() {
    const { pos, vel, view } = this; if (!view.rampWalkable(true)) return false;
    const tip = view.rampTipLocal(), hinge = this.ship.def.dims.rampHingeZ;
    if (Math.abs(pos.x) > 1.7 || pos.z > tip.z - .35 || pos.z < hinge - .5 || vel.z > .4) return false;
    const over = pos.y - (view.rampFloorY(pos.z, pos.x) + SHIP_WALK_EYE_HEIGHT);
    return over > -.75 && over < 1.0;
  }

  /** What the deck is told of whoever comes back on to it (ship-view.js, enterFromRamp). */
  landing() {
    const { pos, vel, view } = this;
    return { x: pos.x, z: pos.z, yaw: this.yaw, pitch: this.pitch, roll: this.roll, velocity: vel.clone(), stepPhase: 0, running: false,
      eyeOffset: pos.y - (view.rampFloorY(pos.z, pos.x) + SHIP_WALK_EYE_HEIGHT) };
  }
}
