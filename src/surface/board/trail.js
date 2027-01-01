// What a board leaves in the snow, told to the ground that keeps it (ground-tracks.js): as
// wide as itself where it runs flat, one thin line under an edge, a broad swept place where it
// slides. It runs out under the board (trackEnd in track-wgsl.js): where it ended behind the tail, an
// edge went across the snow after them. Places are the planet's own.
import { MathUtils, Vector3 } from 'three';
import { RUT_WIDE } from '../../webgpu/world/materials/track-wgsl.js';
import { BOARD } from './ride.js';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, max, sign, sin } = Math;
const MOST = 2.6, SAG = .016, EVERY = .09, TURN = .55;   // metres: of one length, its middle off a bend, from one look to the next, over what it grows wider
const _a = new Vector3(), _up = new Vector3();

/** What the snow sees go by: how wide of RUT_WIDE, how deep, and how far aside of the middle of the board. */
export function mark(ride, out = {}, size = BOARD) {
  const skid = abs(sin(ride.slip)), edge = abs(ride.edge) * (1 - skid);
  const half = lerp(lerp(size.wide - .02, .040, smoothstep(edge, .12, .50)), size.half * .90, smoothstep(skid, .16, .95));
  let wide = 1; for (let k = 2; k < RUT_WIDE.length; k++) if (abs(RUT_WIDE[k] - half) < abs(RUT_WIDE[wide] - half)) wide = k;
  out.wide = wide; out.half = half; out.deep = lerp(.015, .040, smoothstep(edge, .10, .65)) * (1 - .42 * skid) * clamp(ride.squeeze, .5, 1.4);
  out.aside = sign(ride.edge * ride.way || 1) * size.wide * smoothstep(edge, .12, .5) * (1 - skid);
  return out;
}

export class Trail {
  constructor(tracks, size = BOARD) { this.tracks = tracks; this.size = size; this.line = []; this.rut = null; this.mark = {}; }
  /** It has left the snow, or is somewhere else. */
  end() { this.rut = null; this.line.length = 0; this.gone = this.laid = 0; }

  /** Set down with nobody on it: it lies in a print of its own, not with the drifts across it. */
  rests(ride, ground) {
    if (!this.tracks?.rut || ground.under !== 'snow' || !ground.planet) return;
    const way = _a.set(0, 0, -1).applyQuaternion(ride.turn).setY(0).normalize(), at = (d) => { const p = _up.copy(way).multiplyScalar(d).add(ride.pos); p.y = ground.height(p.x, p.z); return ground.toLocal(p, new Vector3()); };
    const from = at(-this.size.half - .10), to = at(this.size.half + .06), long = to.distanceTo(from);
    this.tracks.setPlanet(ground.planet.bodyId || ground.planet.seed);
    this.tracks.rut({ from, way: to.sub(from).divideScalar(long), long, open: [true, true], ground: 'snow', wide: this.size.print ?? 4, press: .034, rise: Infinity });
  }

  update(ride, ground) {
    if (!this.tracks?.rut) return;
    if (!ride.grounded || ground.under !== 'snow' || ride.hung) { if (this.line.length) { this.#lay(this.gone); this.end(); } return; }
    const { line } = this, m = mark(ride, this.mark, this.size), side = _a.crossVectors(ride.travel, ride.normal).normalize().multiplyScalar(m.aside).add(ride.pos), last = line[line.length - 1];
    side.y = ground.height(side.x, side.z); const at = ground.toLocal(side, new Vector3());
    if (!last) { this.gone = this.laid = 0; line.push({ s: 0, at, wide: m.wide, deep: m.deep }); return; }
    const far = at.distanceTo(last.at); if (far < EVERY) return; if (far > 6) { this.end(); return; }
    this.gone += far; line.push({ s: this.gone, at, wide: m.wide, deep: m.deep }); this.ground = ground; this.planet = ground.planet;
    // (as far as the middle of it; lying across, as far as the edge that goes ahead)
    this.#lay(this.gone + this.size.wide * smoothstep(abs(sin(ride.slip)), .3, .9));
    while (line.length > 2 && line[1].s < this.laid - .4) line.shift();
  }

  #at(s) {
    const { line } = this; let i = 1; while (i < line.length - 1 && line[i].s < s) i++;
    const a = line[i - 1], b = line[i], t = clamp((s - a.s) / max(b.s - a.s, 1e-6), 0, 1); return { at: a.at.clone().lerp(b.at, t), wide: t < .5 ? a.wide : b.wide, deep: lerp(a.deep, b.deep, t) };
  }

  #lay(to) {
    if (!this.planet || this.line.length < 2 || to <= this.laid + .04) return;
    const { rut } = this, m = this.#at(to), way = _a;
    if (rut) {
      way.subVectors(m.at, rut.from); _up.copy(rut.from).normalize(); way.addScaledVector(_up, -way.dot(_up)); const long = way.length(); way.divideScalar(max(long, 1e-6));
      rut.first ??= long > .3 ? way.clone() : null;
      const bent = rut.first ? long * rut.first.angleTo(way) / 4 : 0;
      const same = rut.next === rut.wide ? m.wide === rut.next : m.wide === rut.next ? long < TURN : (m.wide - rut.next) * (rut.next - rut.wide) > 0 && long < TURN * 1.6;
      if (same && long < MOST && bent < SAG) { rut.way.copy(way); rut.long = long; rut.next = m.wide; rut.deep = max(rut.deep, m.deep); this.laid = to; this.#tell(rut, true); return; }
      this.#tell(rut, false); this.#begin({ ...this.#at(this.laid), wide: rut.next }, way, false); this.rut.next = m.wide; this.rut.long = m.at.distanceTo(this.rut.from); this.rut.deep = max(m.deep, rut.deep * .8); this.laid = to; this.#tell(this.rut, true); return;
    }
    const from = this.#at(this.laid); way.subVectors(m.at, from.at); this.#begin(from, way.normalize(), this.laid === 0); this.rut.next = m.wide; this.rut.long = m.at.distanceTo(from.at); this.laid = to; this.#tell(this.rut, true);
  }

  #begin(m, way, open) { this.rut = { from: m.at.clone(), way: way.clone(), long: .02, wide: m.wide, next: m.wide, deep: m.deep, open, first: null, mark: null }; }

  #tell(rut, open) {
    this.tracks.setPlanet(this.planet.bodyId || this.planet.seed);
    rut.mark = this.tracks.rut({ from: rut.from, way: rut.way, long: rut.long, open: [rut.open, open], ground: 'snow', wide: rut.wide, next: rut.next, press: rut.deep, rise: Infinity, mark: rut.mark });
  }
}
