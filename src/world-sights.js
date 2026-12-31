// What lies ahead of a ship over a world and is worth turning aside for: one thing at a time,
// offered for a while and then let go. Looked for on the maps' own thread (atlas/around.js),
// but for a storm, which is wherever the weather has one at the time.
// It is not written on the map: that is for places one has been near.
import { Vector3 } from 'three';

export const SIGHTS = { lowest: 350, highest: 460000, every: 6, offered: 26, quiet: 24, first: 7, most: 4 };
const S = SIGHTS, TAU = .42;
// From high up a wall or a fall is nothing to make for: there it is the great things.
const SMALL = ['falls', 'gorge', 'crag', 'cliff', 'slope', 'flowers', 'canyon', 'marsh'];
const _up = new Vector3(), _way = new Vector3(), _to = new Vector3(), _side = new Vector3(), _at = new Vector3();

/** How far ahead to look, metres: beyond what she would have passed by the time one has made up one's mind. */
export function reachOf(high, speed) {
  const from = Math.max(4500, 2.2 * high, 9 * speed);
  return { from, to: from * 2.8 + 14000 };
}

/** The worst of the weather in the country ahead, as a direction, or null. */
export function stormAhead(body, up, way, { from, to }, wide = TAU) {
  let worst = .5, found = null; _side.crossVectors(up, way);
  for (let row = 0; row < 9; row++) for (let k = -4; k <= 4; k++) {
    const far = (from + (to - from) * (row + .5) / 9) / body.R, turn = wide * k / 4;
    _at.copy(up).multiplyScalar(Math.cos(far)).addScaledVector(way, Math.sin(far) * Math.cos(turn)).addScaledVector(_side, Math.sin(far) * Math.sin(turn));
    const { kind, storm } = body.weatherAt(_at); if (kind === 'storm' && storm > worst) { worst = storm; found = _at.clone(); }
  }
  return found;
}

export class WorldSights {
  /** g: { ask(question, then) → began, marks() → places already known there, heard(sight), storm?(up, way, reach) → direction } */
  constructor(g) { this.g = g; this.sight = null; this.wait = S.first; this.look = 0; this.told = []; this.body = null; this.serial = 0; }

  drop() { this.sight = null; this.wait = S.quiet; }

  /** pose: the ship. ground: where its nose points over the world counts, not up or down. busy: this is no moment for it.
   *  left: metres to where she is bound, past which nothing is on the way. */
  update(dt, { world, pose, speed, busy = false, left = Infinity }) {
    if (!world || busy || world.high < S.lowest || world.high > S.highest || speed < 60) {
      if (this.sight) this.drop(); if (!world) { this.told.length = 0; this.serial++; } this.body = world?.body ?? null; this.wait = Math.max(this.wait, S.first); return;
    }
    const { body, high } = world; if (body !== this.body) { this.body = body; this.told.length = 0; this.sight = null; this.serial++; }
    body.worldPositionToLocal(pose.pos, _up).normalize();
    body.worldPositionToLocal(_way.set(0, 0, -1).applyQuaternion(pose.quat).multiplyScalar(1000).add(pose.pos), _way).normalize();
    _way.addScaledVector(_up, -_way.dot(_up));
    if (this.sight) {
      const { sight } = this, metres = _up.angleTo(sight.dir) * body.R; sight.metres = metres; sight.left -= dt;
      _to.copy(sight.dir).addScaledVector(_up, -sight.dir.dot(_up));
      // passed, flown away from, or nobody cares
      if (sight.left <= 0 || metres < 1500 || _to.dot(_way) < 0 && metres > 4000) this.drop();
      return;
    }
    if ((this.wait -= dt) > 0 || (this.look -= dt) > 0 || _way.lengthSq() < 1e-14) return;
    this.look = S.every; _way.normalize();
    const { serial } = this, great = high > 45000, reach = reachOf(high, speed), { from } = reach, to = Math.min(reach.to, .9 * left), kept = this.g.marks();
    if (to < from * 1.25) return;
    const offer = ({ kind, figure, dir }) => {
      const sight = { kind, figure, dir: new Vector3(dir.x, dir.y, dir.z), left: S.offered, metres: 0 };       // (a plain one, off the maps' thread)
      sight.metres = _up.angleTo(sight.dir) * body.R;
      sight.radius = Math.max(body.surfaceRadius(sight.dir), body.hasLiquid ? body.seaRadius : 0) + (kind === 'storm' ? 5000 : 0);
      this.told.push(sight); if (this.told.length > S.most) this.told.shift();
      this.sight = sight; this.g.heard(sight);
    };
    // From high up a storm is the first thing one sees; lower down it does where there is nothing else.
    const storm = high > 3000 && !this.told.slice(-2).some(({ kind }) => kind === 'storm') && this.g.storm?.(_up, _way, { from, to });
    if (storm && great) return void offer({ kind: 'storm', figure: 0, dir: storm });
    this.g.ask({
      dir: { x: _up.x, y: _up.y, z: _up.z }, way: { x: _way.x, y: _way.y, z: _way.z }, from, to, wide: TAU,
      not: [...this.told.slice(-2).map(({ kind }) => kind), ...(great ? SMALL : [])],
      keep: [...kept, ...this.told.map(({ dir }) => dir)].map(({ x, y, z }) => ({ x, y, z })),
    }, (found) => {
      if (serial !== this.serial || this.sight || this.body !== body) return;
      if (found) offer(found); else if (storm) offer({ kind: 'storm', figure: 0, dir: storm });
    });
  }
}
