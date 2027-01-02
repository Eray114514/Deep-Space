// The ship among the rocks of a ring: finds the ring it is in, lets ring-strikes.js say what it
// ran into, and hands that on to the eye, the ear, the hands and the ship's own way.
import * as THREE from 'three';
import { rumble } from './gamepad.js';
import { rockShape, HULLS } from './ring-chip-hull.js';
import { LooseRocks, RingShots } from './ring-shots.js';
import { RingStrikes, Shield } from './ring-strikes.js';
import { RingWreck, ShieldGlow } from './ring-wreck.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, len = Math.hypot;
const REACH = 900;                   // metres from the plane; no rock stands farther out
const SOUNDS = ['rock_crack', 'rock_thud', 'rock_rubble', 'ice_ping'];
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class RingEncounter {
  constructor(scene, audio, felt, shipLayer = 0) {
    RingWreck.shipLayer = shipLayer;
    this.scene = scene; this.audio = audio; this.felt = felt;     // TreesFelt: one set of springs for all that knocks the hull
    this.shield = new Shield(); this.glow = new ShieldGlow(scene);
    this.strikes = new WeakMap(); this.ring = null; this.last = null; this.was = new THREE.Vector3();
    this.since = {}; this.time = 0; this.owed = 0; this.events = []; this.warm = false; this.met = 0;
    this.here = null;                // the ring and the ship's place in it, for the gun (ship-cannon.js)
    this.among = false;               // is there a rock that could stand between the eye and the ship
  }

  // Before the frame is drawn: the layer of the ship when she is drawn after the world and among it, or 0.
  front(layer) {
    const { mesh } = this.glow;
    if (mesh?.visible) mesh.layers.set(layer);
    if (this.last) this.struck = this.last;
    this.struck?.wreck.veil(this.scene, this.last ? layer : 0);
  }

  // Once a frame, when everything stands where it will be drawn. `free` is whether the ship flies by
  // itself, so that a blow can turn it from its way.
  update(dt, bodies, { ship, nav, hull, free, inside, right }) {
    this.events = []; this.among = false; this.here = null;
    for (const body of bodies) body.ring?.debris.wreck.update(dt);
    const level = this.shield.update(dt);
    this.time += dt;
    let ring = null, body = null;
    _p.copy(nav.pos).add(ship.position);
    if (free) for (const b of bodies) {
      const field = b.ring?.debris;
      if (!field?.mesh.visible || field.range > 30000 + REACH) continue;
      body = b; ring = b.ring;
    }
    if (!ring) { this.last = null; this.glow.update(dt, ship, level, inside); return; }
    const { debris: field, material } = ring;
    // the ship in the ring's own frame, and how it came there
    const at = body.worldPositionToLocal(_p, _v).applyQuaternion(field.inverse);
    const moved = _w.subVectors(at, this.was), new_ = this.last !== field;
    this.was.copy(at); this.last = field; this.among = Math.abs(at.y) < REACH;
    if (field.range < 30000 && !this.warm) { this.warm = true; this.audio.sfx?.prewarm?.(SOUNDS); this.glow.build(); }
    if (new_ || !(dt > 0) || Math.abs(at.y) > REACH) { this.glow.update(dt, ship, level, inside); return; }
    let s = this.strikes.get(field);
    if (!s) {
      const shapes = Array.from({ length: HULLS }, (_, n) => field.hulls[n]?.shape ?? rockShape(field.spec.seed + ':' + n));
      this.strikes.set(field, s = new RingStrikes(field.rocks, n => shapes[n]));
      s.shots = new RingShots(field.rocks, n => shapes[n], s.worn); s.loose = new LooseRocks();
    }
    const r = len(at.x, at.z), cos = at.x / r, sin = at.z / r, angle = Math.atan2(at.z, at.x), place = { x: at.x, y: at.y, z: at.z, angle };
    s.loose.update(dt);
    // from the ship's axes into (outward, pole, along)
    _q.copy(field.inverse).multiply(body._invFrame).multiply(ship.quaternion); _m.makeRotationFromQuaternion(_q);
    const e = _m.elements, axes = [];
    for (let k = 0; k < 3; k++) { const x = e[k * 4], y = e[k * 4 + 1], z = e[k * 4 + 2]; axes.push(x * cos + z * sin, y, z * cos - x * sin); }
    const way = [moved.x * cos + moved.z * sin, moved.y, moved.z * cos - moved.x * sin];
    const events = this.events = s.sweep({ r, y: at.y, turn: (angle / (2 * Math.PI) + 1) % 1, moved: way, velocity: way.map(c => c / dt), axes, dt, time: material.uniforms.uSlab.value.z, loose: s.loose.list.length ? s.loose.from(place) : null }).slice();
    if (events.length) {
      for (const blow of events) {
        field.wreck.follow(blow, place);
        if (blow.loose?.gone) blow.loose.held?.drop();
        this.shield.take(blow.energy);
        const local = [0, 1, 2].map(k => axes[k * 3] * blow.at[0] + axes[k * 3 + 1] * blow.at[1] + axes[k * 3 + 2] * blow.at[2]);
        const speed = [0, 1, 2].map(k => axes[k * 3] * blow.out[0] + axes[k * 3 + 1] * blow.out[1] + axes[k * 3 + 2] * blow.out[2]);
        const force = clamp(.10 + .17 * Math.log10(1 + blow.energy / 3e5), .1, 1);
        this.glow.strike(local, force);
        this.knock(local, speed, blow, force);
        this.hear(blow, force, right, inside, cos, sin, field, body);
        this.met++;
      }
      const { push, shift } = s;
      const world = (v) => body.localOffsetToWorld(_v.set(v[0] * cos - v[2] * sin, v[1], v[0] * sin + v[2] * cos).applyQuaternion(field.axis), _w);
      hull.vel.add(world(push));
      if (len(...shift) > 0) {
        hull.pos.add(world(shift));
        if (hull.pos !== nav.pos) nav.pos.add(_w);
        this.was.add(_v.set(shift[0] * cos - shift[2] * sin, shift[1], shift[0] * sin + shift[2] * cos));
      }
    }
    this.here = { body, field, place, r, cos, sin, strikes: s, time: material.uniforms.uSlab.value.z };
    this.grains(s.grit, dt, inside);
    this.glow.update(dt, ship, level, inside);
  }

  // The hull is thrown and turned by where it was struck, and the hands feel how hard.
  knock(at, out, blow, force) {
    const { speed } = this.felt, k = clamp(.10 + .9 * force * force + .05 * blow.push.reduce((n, c) => n + Math.abs(c), 0) ** .5, 0, 1.3);
    const x = clamp(at[0] / 18, -1, 1), y = clamp(at[1] / 4, -1, 1), z = clamp(at[2] / 20, -1, 1);
    for (let i = 0; i < 3; i++) speed[i] = clamp(speed[i] + 3.1 * k * out[i], -4.5, 4.5);
    // a lever and the way it is pushed: the turn that comes of it
    speed[3] = clamp(speed[3] + .20 * k * (y * out[2] - z * out[1]) + .05 * k * (blow.seed & 1 ? 1 : -1), -.34, .34);
    speed[4] = clamp(speed[4] + .24 * k * (z * out[0] - x * out[2]), -.34, .34);
    speed[5] = clamp(speed[5] + .30 * k * (x * out[1] - y * out[0]) + .05 * k * (blow.seed & 2 ? 1 : -1), -.42, .42);
    if (this.time > (this.since.pad || 0) || force > this.padForce) {
      this.since.pad = this.time + .09; this.padForce = force;
      rumble(clamp(.12 + .85 * force, 0, 1), 70 + 190 * force, clamp(.25 + .5 * force, 0, .9));
    }
  }

  hear(blow, force, right, inside, cos, sin, field, body) {
    const { sfx, ready, paused } = this.audio;
    if (!ready || paused || !sfx) return;
    const held = blow.kind === 'graze' || blow.kind === 'chip', big = blow.radius;
    const pan = clamp(.06 * body.localOffsetToWorld(_v.set(blow.at[0] * cos - blow.at[2] * sin, blow.at[1], blow.at[0] * sin + blow.at[2] * cos).applyQuaternion(field.axis), _w).dot(right), -.7, .7);
    const play = (name, gain, pitch, gap, delay = 0) => {
      const last = this.since[name];
      if (last && this.time < last.until && gain < last.gain * 1.35) return;
      this.since[name] = { until: this.time + gap, gain };
      sfx.play(name, { gain: gain * (inside ? 1 : .8), pitch: pitch * (.94 + .12 * (blow.seed >>> 8 & 255) / 255), delay, pan, lowpass: inside ? 5200 : 2600 });
    };
    if (held && blow.closing > 6) play('rock_thud', clamp(.25 + .75 * force, .1, 1), clamp(1.25 - .5 * force, .7, 1.2), .16);
    if (!held || blow.kind === 'chip') play('rock_crack', clamp(.12 + .85 * force, .1, 1), clamp(1.5 - .34 * Math.log2(1 + big), .55, 1.5), .045);
    if (!held && big > 1.4) play('rock_thud', clamp(.8 * force, .1, .9), clamp(1.4 - .06 * big, .8, 1.35), .16);
    if (big > .7) play('rock_rubble', clamp(.10 + .55 * force, .1, .7), clamp(1.3 - .08 * big, .7, 1.3), .3, .05);
  }

  // Grains by the dozen: heard one by one, and felt as a tremble.
  grains(rate, dt, inside) {
    const { sfx, ready, paused } = this.audio;
    if (!(rate > .2)) { this.owed = 0; return; }
    this.owed = Math.min(2, this.owed + Math.min(rate * .35, 11) * dt * (.5 + ((this.time * 7.3) % 1)));
    if (this.owed < 1 || !ready || paused || !sfx) return;
    this.owed--;
    const lot = (Math.sin(this.time * 9127.3) * 43758.5) % 1, l = Math.abs(lot);
    sfx.play('ice_ping', { gain: (.05 + .16 * l * l) * (inside ? 1 : .6), pitch: .75 + .8 * l, pan: lot * .8, lowpass: inside ? 6500 : 3200 });
    if (l > .8) rumble(.05, 30, .16);
  }
}
