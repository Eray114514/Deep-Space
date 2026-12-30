// What the tyres leave behind. Under every wheel lies a length of rut that begins where
// the tyre came down and grows with every frame as far as it has rolled; when it is long
// enough, or the way bends, the next one goes on from there. A wheel that rolls in a rut
// this car has just made adds nothing to it. All places are in the planet's own axes, so
// that nothing has to be told when the patch of ground under the car is laid afresh.
import { Vector3 } from 'three';

const LUG = .118;                    // from one block of the tread to the next (track-wgsl.js): a length ends on a whole one, so that they go on in the next
const MOST = 20 * LUG, SAG = .014;   // the longest length, and how far a bend may leave its middle
const OUT = .09, IN = .05;           // how far aside of a rut a wheel begins one of its own, and how far aside of another it gives its own up
const FIRST = 1.45;                  // the wheels in the middle only press what the ones behind them have still to come over
const HOP = .35;                     // off the ground for no longer a way than this, a wheel has not left it
const KEEPS = 48;                    // as many of the last ones are looked at for a wheel to be in

const _p = new Vector3(), _d = new Vector3(), _f = new Vector3(), _u = new Vector3(), _e = new Vector3();

export class Ruts {
  constructor(tracks) {
    this.tracks = tracks; this.laid = [];
    this.wheels = Array.from({ length: 6 }, () => ({ rut: null, last: new Vector3(), on: false, off: 0, far: 0, slip: 0 }));
  }

  /** The car is lifted, or set down somewhere else. */
  end() { for (const s of this.wheels) this.#leave(s); }
  #leave(s) { s.rut = null; s.on = false; }

  update(dt, chassis, patch) {
    if (!this.tracks?.rut) return;
    this.planet = patch.planet.bodyId || patch.planet.seed; this.under = patch.under; this.rise = patch.rise; this.sunk = patch.soft;
    for (const [i, w] of chassis.wheels.entries()) {
      const s = this.wheels[i];
      if (this.under == null || chassis.wading > .1) { this.#leave(s); continue; }
      if (!w.contact) { if ((s.off += Math.abs(chassis.speed) * dt) > HOP) this.#leave(s); continue; }
      patch.toLocal(w.point, _p); _u.copy(_p).normalize(); s.off = 0; s.slip += (w.slip - s.slip) * Math.min(1, dt * 3);
      const far = s.on ? this.#from(s.last).length() : 0; if (far > 3) this.#leave(s);
      s.far = s.on ? s.far + far : 0;
      if (w.axle === 1 && s.far > FIRST) s.rut = null; else this.#roll(s, () => _f.set(Math.sin(w.angle), 0, -Math.cos(w.angle)).applyQuaternion(chassis.quaternion).applyQuaternion(patch.turn));
      s.last.copy(_p); s.on = true;
    }
  }

  /** The level way from a place to where the wheel is. (Where the ground is drawn anew it may stand higher or lower.) */
  #from(at) { _d.copy(_p).sub(at); return _d.addScaledVector(_u, -_d.dot(_u)); }

  #roll(s, heading) {
    const rut = s.rut;
    if (rut) {
      const far = this.#from(rut.from).length(), along = _d.dot(rut.way), aside = Math.sqrt(Math.max(0, far * far - along * along));
      if (typeof rut.ground !== typeof this.under || typeof rut.ground === 'string' && rut.ground !== this.under) { this.#lay(rut, Math.max(along, rut.long), false); s.rut = this.#begin(s.last, rut.way, false); return; }
      // (where it has only stood one end is as good as the other)
      if (along < 0 && rut.long < .06 && rut.open[0]) { rut.way.negate(); this.#lay(rut, rut.long, true); return; }
      if (along >= rut.long && (rut.long < .12 || aside < .06 + .1 * along)) { this.#grow(s, rut, far, along); return; }
      if (along > -.03 && along < rut.long && aside < OUT) return;
    }
    const way = heading().addScaledVector(_u, -_f.dot(_u)).normalize(); s.rut = null;
    if (this.#beneath(way, OUT)) return;
    // out of a rut it was in, the new one goes on from there; come down from above it is there all by itself
    if (s.on && this.#from(s.last).dot(way) < 0) way.negate();
    s.rut = this.#begin(s.on ? s.last : _p, way, !s.on); if (s.on) this.#grow(s, s.rut, this.#from(s.last).length(), _d.dot(way));
  }

  #grow(s, rut, far, along) {
    if (along - rut.long < .004 && this.sunk < rut.sunk + .004) return;
    if (this.#beneath(rut.way, IN, rut)) { this.#lay(rut, along, true, s.slip); s.rut = null; return; }
    this.#from(rut.from); if (far > .15) rut.way.copy(_d).divideScalar(far);
    if (far > .3) rut.first ??= rut.way.clone();
    if (far < MOST && !(far > 3 * LUG && far * rut.first.angleTo(rut.way) / 4 > SAG)) { this.#lay(rut, far, true, s.slip); return; }
    const whole = Math.floor(far / LUG) * LUG; this.#lay(rut, whole, false, s.slip);
    s.rut = this.#begin(_e.copy(rut.from).addScaledVector(rut.way, whole), rut.way, false); this.#lay(s.rut, far - whole, true, s.slip);
  }

  #begin(from, way, open) {
    const rut = { from: from.clone(), way: way.clone(), long: 0, open: [open, true], first: null, mark: null, ground: this.under, sunk: 0, slip: 0 };
    this.laid.push(rut); if (this.laid.length > KEEPS) this.laid.shift();
    this.#lay(rut, 0, true); return rut;
  }

  /** As far as it goes by now. What is pressed stays pressed: it only ever gets deeper. */
  #lay(rut, long, open, slip = 0) {
    rut.long = long; rut.open[1] = open; rut.sunk = Math.max(rut.sunk, this.sunk); rut.slip = Math.max(rut.slip, slip);
    this.tracks.setPlanet(this.planet); rut.mark = this.tracks.rut({ ...rut, rise: this.rise });
  }

  /** The fresh rut that goes this way under the wheel. */
  #beneath(way, aside, own = null) {
    for (let i = this.laid.length - 1; i >= 0; i--) {
      const rut = this.laid[i]; if (rut === own || rut.mark.gone > .25 || Math.abs(rut.way.dot(way)) < .97) continue;
      const along = this.#from(rut.from).dot(rut.way); if (along > -.02 && along < rut.long + .02 && _d.addScaledVector(rut.way, -along).length() < aside) return rut;
    }
    return null;
  }
}
