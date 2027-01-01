// The real controls over the real ground of the home world, without a browser: what main.js
// tells them each frame, and nothing else. Used by worldflighttest.js.
import { Quaternion, Vector3 } from 'three';
import { SpaceControls, keys } from '../src/controls.js';
import { WorldPilot, bearing, endOf, worldPace } from '../src/world-flight.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function homeWorld() {
  const { spec, tuning } = canonicalHomeBody();
  return new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
}
export const barren = (R) => ({ R, posUniv: new Vector3(), hAmp: 0, atmoHeight: 0, atmoDensity: 0, surfaceRadius: () => R, altitudeAt: (v) => v.length() - R });

export class Rig {
  constructor(body, from, { high = 60, heading = null, hz = 60 } = {}) {
    const surface = { addEventListener() {}, removeEventListener() {} }, { window: w, document: d } = globalThis;
    globalThis.window = globalThis.document = surface;
    this.nav = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion() };
    this.ctl = new SpaceControls(surface, this.nav); this.ctl.dispose();
    for (const [k, v] of [['window', w], ['document', d]]) if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
    this.body = body; this.dt = 1 / hz; this.seconds = 0; this.turn = new Quaternion();
    this.up = from.clone().normalize();
    this.nav.pos.copy(this.up).multiplyScalar(this.ground(this.up) + high);
    const ahead = heading ? bearing(this.up, heading, new Vector3()) : bearing(this.up, new Vector3(.3, .9, -.2).normalize(), new Vector3());
    this.nav.quat.setFromUnitVectors(new Vector3(0, 0, -1), ahead);
    const top = new Vector3(0, 1, 0).applyQuaternion(this.nav.quat), side = new Vector3().crossVectors(top, this.up).dot(ahead);
    this.nav.quat.premultiply(new Quaternion().setFromAxisAngle(ahead, Math.atan2(side, top.dot(this.up))));
    this.ctl.forecast = (ctl) => ctl.course.scan(this.nav, ctl.course.axis, ctl.speed, [this.body], this.body, 1);
    for (const k in keys) delete keys[k];
  }

  ground(up) { const { body } = this; return Math.max(body.surfaceRadius(up), body.hasLiquid ? body.seaRadius : 0); }

  tell() {
    const { body, ctl, nav } = this, r = nav.pos.length(), high = r - body.R;
    this.up.copy(nav.pos).divideScalar(r); this.clear = r - (high < 14000 ? this.ground(this.up) : body.R); this.high = high;
    const h = Math.max(1, body.atmoHeight), air = body.atmoHeight ? 1 - smoothstep(.42, 1.12, this.clear / h) : 0;
    ctl.atmosphereFactor = air; ctl.atmoHeight = body.atmoHeight; ctl.density = Math.min(1.4, body.atmoDensity);
    ctl.surfaceUp.copy(this.up); ctl.altitude = this.clear;
    ctl.horizonAssist = Math.max(1 - smoothstep(.16, .95, this.clear / h), .8 * (1 - smoothstep(.6, 1.2, high / body.R)));
    ctl.world = { body, R: body.R, high, pace: worldPace(high, body.R) };
  }

  bound(place, view = null) {
    const { body } = this, end = endOf((d) => this.ground(d), body.R, place, this.up, view);
    return (this.ctl.program = new WorldPilot({ body, place: end.place, end }));
  }

  step() {
    const { ctl, nav, dt } = this; this.tell();
    ctl.program?.fly(dt, { rel: nav.pos, quat: nav.quat, turn: this.turn, speed: ctl.speed, ground: nav.pos.length() - this.clear });
    ctl.update(dt); this.seconds += dt; this.tell();
  }

  get pitch() { return Math.asin(new Vector3(0, 0, -1).applyQuaternion(this.nav.quat).dot(this.up)); }
  get roll() { const q = this.nav.quat, right = new Vector3(1, 0, 0).applyQuaternion(q); return Math.asin(right.dot(this.up)); }
  hold(...codes) { for (const k in keys) delete keys[k]; for (const k of codes) keys[k] = true; }
}
