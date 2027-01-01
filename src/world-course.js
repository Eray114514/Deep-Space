// A place on the world below, and getting to it over that world: by hand, with a word on when
// to start down, or with the ship's program at the stick until a hand takes it back.
// The law of it is world-flight.js; the game supplies what it can see and say (main.js).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { WORLD_FLIGHT, WorldPilot, endOf, holdsShip, timeThere, wayDown, worldPace } from './world-flight.js';
import { DRIVE } from './flight-drive.js';

const NEAR = 1200, CLOSE = 60, AGAIN = 4, TURNED = .35, HANDS = 2 | 1 | 4 | 8 | 16 | 32 | 64 | 128;
const _rel = new Vector3(), _up = new Vector3(), _dir = new Vector3(), _q = new Quaternion(), _m = new Matrix4();

/**
 * g: { ctl, place() → { body, dir, mark } | null, clear(), said(kind), arrived(place) }
 *   place   where the traveller is bound on a world: dir in its own frame, mark the same object while it is the same place,
 *           view the spot it is looked at from, where there is one (endOf)
 *   clear   metres to the land or the water under the ship
 */
export class WorldCourse {
  constructor(g) {
    this.g = g; this.world = { body: null, R: 1, high: 0, pace: 0 };
    this.end = this.mark = null; this.from = new Vector3();
    this.told = { at: -1e9, seconds: null, down: 0, left: 0, whole: 0 }; this.clock = 0; this.held = 0;
  }

  get flying() { return !!this.g.ctl.program; }

  /** Ahead of the controls, every step: the world that has her, and how fast she may go over it. */
  tell(body, pose) {
    const { ctl } = this.g, { world } = this, high = body ? _rel.subVectors(pose.pos, body.posUniv).length() - body.R : Infinity;
    if (!holdsShip(body, high)) { ctl.world = null; if (ctl.program) this.release(); return null; }
    world.body = body; world.R = body.R; world.high = high; world.pace = worldPace(high, body.R);
    return (ctl.world = world);
  }

  // Radius of the land or the sea, under a direction in the world's own frame.
  static ground = (body) => (dir) => Math.max(body.surfaceRadius(dir), body.hasLiquid ? body.seaRadius : 0);

  /** The place she is bound for, where it is on the world she is over. */
  #bound(pose) {
    const { ctl } = this.g, place = this.g.place();
    if (!place || !ctl.world || place.body !== ctl.world.body) return null;
    place.body.worldPositionToLocal(pose.pos, _up).normalize();
    // (from another side there are other hills before it)
    if (this.mark !== place.mark || _dir.copy(_up).angleTo(this.from) > TURNED) {
      this.mark = place.mark; this.from.copy(_up); this.told.at = -1e9; this.told.whole = 0;
      this.end = endOf(WorldCourse.ground(place.body), place.body.R, place.dir, _up, place.view);
    }
    return place;
  }

  /** How it stands with the way: { left, seconds, down, share } or null. down: metres of it left before she should start down, null where that does not matter. */
  way(pose) {
    const place = this.#bound(pose), { ctl } = this.g, { told, end } = this; if (!place) return null;
    const r = pose.pos.distanceTo(place.body.posUniv), left = Math.max(0, _up.angleTo(end.place) * end.R - end.short);
    if (this.clock - told.at > AGAIN || told.seconds == null) { told.at = this.clock; told.seconds = timeThere(left, r, ctl.speed, end); told.stamp = left; }
    told.whole = Math.max(told.whole, left);
    const seconds = Math.max(1, told.seconds - (this.clock - told.at)), high = r - end.R;
    // By hand there is a moment to be found in which to do it
    const down = high > 9000 && left > 6000 ? left - wayDown(r, end) - 5 * ctl.speed : null;
    return { left, seconds, down, share: told.whole ? 1 - left / told.whole : 0, dir: place.dir };
  }

  /** The program takes her there. False where there is nowhere to go; `said` gets why. */
  engage(pose, quiet = false) {
    const { g } = this, { ctl } = g, place = this.#bound(pose);
    if (!place || ctl.voyage) { if (!quiet) g.said('nowhere'); return false; }
    if (_up.angleTo(this.end.place) * place.body.R < (place.view ? CLOSE : NEAR)) { if (!quiet) g.said('near'); return false; }
    ctl.program = new WorldPilot({ body: place.body, place: this.end.place, end: this.end, goal: place.mark });
    this.held = ctl.handsOn(); ctl.steerInput.x = ctl.steerInput.y = 0;
    this.told.at = -1e9; g.said('engaged'); return true;
  }

  /** The controls are the pilot's again, with the ship as she flies. */
  release(why = null) {
    const { ctl } = this.g; if (!ctl.program) return;
    ctl.program = null; ctl.braking = false; ctl.steerInput.x = ctl.steerInput.y = 0;
    if (why) this.g.said(why);
  }

  /** Ahead of the controls while the program has them. `hands`: somebody sits at them. */
  fly(dt, pose, hands) {
    const { g } = this, { ctl } = g, { program } = ctl; if (!program) return;
    if (hands) {
      const now = ctl.handsOn(); this.held &= now;
      if (now & ~this.held & HANDS) return void this.release('taken');
    }
    const place = g.place(), { body } = program;
    // Bound for somewhere else since, or for nowhere
    if (place?.mark !== program.goal) { if (!place || place.body !== body || !this.engage(pose, true)) this.release('dropped'); if (!ctl.program) return; }
    _rel.subVectors(pose.pos, body.posUniv);
    ctl.program.fly(dt, { rel: _rel, quat: pose.quat, turn: _q.copy(body.frameOrientation), speed: ctl.speedOf(pose), ground: _rel.length() - g.clear() });
    if (ctl.program.done) { const { goal } = ctl.program; this.release(); ctl.cruise = false; g.arrived(goal); }
  }

  update(dt) { this.clock += dt; }

  /** For a traveller who sleeps through it: where she would be at the end of it, in the world's own frame. */
  static settle({ body, place, end }, from, pose) {
    const axis = new Vector3().crossVectors(place, from); if (axis.lengthSq() < 1e-12) axis.set(place.y, place.z, place.x).cross(place);
    const up = place.clone().applyAxisAngle(axis.normalize(), end.short / end.R), ahead = place.clone();
    pose.pos.copy(up).multiplyScalar(end.look ? end.hang : end.radius); let tip = 0;
    if (end.look) { ahead.copy(end.look).sub(pose.pos).normalize(); tip = Math.asin(ahead.dot(up)) - WORLD_FLIGHT.under; }
    ahead.addScaledVector(up, -ahead.dot(up)).normalize();
    const side = new Vector3().crossVectors(ahead, up).normalize();
    pose.quat.setFromRotationMatrix(_m.makeBasis(side, up, ahead.negate())).multiply(_q.setFromAxisAngle(_rel.set(1, 0, 0), tip));
    return pose;
  }
}

/** What a hand could have of her at this height, km/s, and what there is higher up. */
export const paceText = (pace) => (pace / 1000).toFixed(pace < 10000 ? 1 : 0);
export const canClimb = (world) => world.pace < WORLD_FLIGHT.most * .98 && world.pace >= DRIVE.boostLimit;
