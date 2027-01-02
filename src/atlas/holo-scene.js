// Where everything in the wrist's hologram stands, for one picture. The globe and a
// list of plates about it, in a frame of its own: metres, x to the reader's right,
// y up, z toward the eye. holo-pass.js draws it; pointing at it is asked here too.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { compass } from './chart-tiles.js';

export const KIND = { ink: 0, ring: 1, line: 2, spot: 3, beam: 4, lozenge: 5, ticks: 6, arrow: 7, sight: 8 };
export const GLOBE = 0.096, TABLE = 0.118;     // radius of the globe, and of the table of land it opens into
const STRIDE = 20, MOST = 340, NONE = [0, 0, 0, 0], WHITE = [1, 1, 1, 1];
const POLE = 0.985;      // how near a pole may come to the middle
const { abs, min, max, sin, cos, tan, sqrt, hypot } = Math;
const smooth = (a, b, v) => { const t = min(1, max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const _v = new Vector3(), _w = new Vector3(), _o = new Vector3(), _d = new Vector3(), _q = new Quaternion(), _part = new Quaternion(), _m = new Matrix4();

export class HoloScene {
  constructor() {
    this.quads = new Float32Array(STRIDE * MOST);
    this.count = this.under = 0; this.box = null;
    this.chart = this.sheet = this.ink = null; this.inkSerial = 0; this.fresh = []; this.sheetShare = 0;
    this.eye = new Vector3(); this.centre = new Vector3(); this.foot = new Vector3();
    this.x = new Vector3(1, 0, 0); this.y = new Vector3(0, 1, 0); this.z = new Vector3(0, 0, 1);
    this.table = [new Vector3(), new Vector3(), new Vector3()];
    this.here = { x: 1, y: 0, z: 0 }; this.zoom = 1; this.radius = 1; this.highest = 0; this.summit = 0; this.floor = 0; this.sea = true; this.night = 0.3; this.sun = { x: 1, y: 0, z: 0 };
    this.amount = 1; this.seconds = 0; this.gain = 1; this.opacity = 1; this.air = [0.36, 0.52, 0.68]; this.deep = 0.80;
    this.veil = { half: 0.3, top: 0.15, foot: -0.15, amount: 0 };   // where the world behind goes dim
    this.right = new Vector3(); this.up = new Vector3(); this.ahead = new Vector3(); this.inverse = new Matrix4();
    this.hits = [];
  }

  /**
   * Stand the hologram up over the wrist. frame: Matrix4 of the projector; picture: from it
   * to the middle of the hologram, which stands level there and turns to the eye.
   */
  begin(camera, frame, picture) {
    const e = camera.matrixWorld.elements, p = camera.projectionMatrix.elements, f = frame.elements;
    this.eye.set(e[12], e[13], e[14]);
    this.wide = 1 / p[0]; this.high = 1 / p[5];
    this.right.set(e[0], e[1], e[2]).normalize(); this.up.set(e[4], e[5], e[6]).normalize(); this.ahead.set(-e[8], -e[9], -e[10]).normalize();
    this.inverse.copy(camera.projectionMatrixInverse);
    this.foot.set(f[12], f[13], f[14]).sub(this.eye);
    const at = _m.multiplyMatrices(frame, picture).elements; _v.set(at[4], at[5], at[6]).normalize();
    this.centre.set(at[12], at[13], at[14]).sub(this.eye);
    // (farther off in a narrow window, that all of it is to be seen)
    this.centre.multiplyScalar(max(1, 0.335 / (this.wide * this.centre.length()), 0.212 / (this.high * this.centre.length())));
    this.z.copy(this.centre).negate().normalize();
    this.y.copy(_v).addScaledVector(this.z, -_v.dot(this.z)).normalize();
    this.x.crossVectors(this.y, this.z);
    this.count = this.under = 0; this.hits.length = 0;
    // The nearer the land, the more it is a table and the less a ball.
    const lean = 0.92 * smooth(1.4, 5, this.zoom), [tx, ty, tz] = this.table;
    tx.copy(this.x); ty.copy(this.y).multiplyScalar(cos(lean)).addScaledVector(this.z, -sin(lean)); tz.crossVectors(tx, ty);
    this.frame = compass(this.here);
    this.whole = 1 - smooth(1.02, 1.5, this.zoom);
    this.cut = GLOBE * 1.06 + (TABLE - GLOBE * 1.06) * smooth(1, 2.2, this.zoom);
    // On the ball a mountain is a grain; on the table what is in view stands so much over the
    // lowest of it, though never lower than it is, nor plains as if they were mountains.
    const over = max((this.summit || this.highest) - this.floor, 1), round = 13 / this.radius;
    const tall = max(min(0.021 / (GLOBE * this.zoom * over), 40 / this.radius), 1.25 / this.radius);
    this.relief = round + (tall - round) * smooth(1.3, 4, this.zoom);
    this.middle ??= new Vector3(); this.middle.copy(this.centre).addScaledVector(tz, -GLOBE * (this.zoom - 1 / this.zoom));
    return this;
  }

  /** A place in the hologram's own metres, as one from the eye. */
  at(x, y, z = 0, out = new Vector3()) {
    return out.copy(this.centre).addScaledVector(this.x, x).addScaledVector(this.y, y).addScaledVector(this.z, z);
  }

  #push(kind, at, u, v, uv, tint, extra) {
    if (this.count >= MOST) return;
    const q = this.quads, i = STRIDE * this.count++;
    q[i] = at.x; q[i + 1] = at.y; q[i + 2] = at.z; q[i + 3] = kind;
    q[i + 4] = u.x; q[i + 5] = u.y; q[i + 6] = u.z; q[i + 7] = extra;
    q[i + 8] = v.x; q[i + 9] = v.y; q[i + 10] = v.z; q[i + 11] = 0;
    q.set(uv, i + 12); q.set(tint, i + 16);
  }

  /**
   * A flat thing. turn: about its upright, in radians, its right edge coming forward;
   * lean: its top going back. hit: a name under which pointing at it is told.
   */
  plate({ x = 0, y = 0, z = 0, w, h, turn = 0, lean = 0, kind = KIND.ink, uv = NONE, tint = WHITE, extra = 0, hit = null, on = null }) {
    const at = on ?? this.at(x, y, z), u = new Vector3(), v = new Vector3();
    u.copy(this.x).multiplyScalar(cos(turn) * w / 2).addScaledVector(this.z, sin(turn) * w / 2);
    v.copy(this.y).multiplyScalar(cos(lean) * h / 2).addScaledVector(this.z, -sin(lean) * h / 2);
    this.#push(kind, at, u, v, uv, tint, extra);
    if (hit) this.hits.push({ hit, at: at.clone(), u, v });
    return at;
  }

  /** A flat thing facing the reader with its top towards (x, y), as wide and as high as 2 s. */
  pointing(kind, on, x, y, s, tint, extra = 0) {
    const l = hypot(x, y) || 1, a = x / l * s, b = y / l * s;
    this.#push(kind, on, new Vector3().copy(this.x).multiplyScalar(b).addScaledVector(this.y, -a), new Vector3().copy(this.x).multiplyScalar(a).addScaledVector(this.y, b), NONE, tint, extra);
  }

  /** A line between two places seen from the eye, so many metres wide. */
  line(a, b, width, tint, fade = 1) {
    const mid = new Vector3().addVectors(a, b).multiplyScalar(0.5), v = new Vector3().subVectors(b, a).multiplyScalar(0.5);
    const u = new Vector3().crossVectors(v, mid).normalize().multiplyScalar(width / 2);
    this.#push(KIND.line, mid, u, v, NONE, tint, fade);
  }

  /** A ring or a spot lying in the plane the globe stands on, or facing the reader. */
  disc({ x = 0, y = 0, z = 0, r, kind = KIND.ring, tint, extra = 0.98, flat = 0 }) {
    const u = new Vector3().copy(this.x).multiplyScalar(r), v = new Vector3().copy(this.y).multiplyScalar(cos(flat) * r).addScaledVector(this.z, -sin(flat) * r);
    this.#push(kind, this.at(x, y, z), u, v, NONE, tint, extra);
  }

  /** The light that carries it up out of the tube: as wide there as the glass is, and then just as wide as the picture. */
  beam(tint) {
    const v = new Vector3().subVectors(this.centre, this.foot), long = v.length(), { cut, whole } = this;
    // (it lies against a ball short of its middle, and against a table at its rim)
    const touch = whole * Math.asin(min(0.95, GLOBE * 1.02 / long)) + (1 - whole) * Math.atan(cut / long), open = tan(touch), back = 0.0088 / open;
    const reach = whole * long * cos(touch) + (1 - whole) * long; v.multiplyScalar(reach / long / 2);
    const at = new Vector3().addVectors(this.foot, v), across = (reach + back) * 1.15 * 1.3, u = new Vector3().crossVectors(v, at).normalize().multiplyScalar(across);
    this.#push(KIND.beam, at, u, v, [open, back, reach, 1.15], tint, across);
    this.#motes(v, reach, back, open, tint);
    this.#push(KIND.spot, this.foot.clone(), _w.copy(this.x).multiplyScalar(0.02).clone(), _w.copy(this.y).multiplyScalar(0.02).clone(), NONE, [tint[0], tint[1], tint[2], tint[3] * 0.8], 0);
  }

  // Dust in the light: a grain is seen while it is in it, and the brighter the nearer it is to the glass
  #motes(axis, reach, back, open, tint) {
    const n = _v.copy(axis).normalize(), side = _o.crossVectors(n, this.z).normalize().clone(), front = _w.crossVectors(side, n).clone(), up = n.clone(), t = this.seconds;
    for (let i = 0; i < 22; i++) {
      const a = (i * 0.618034) % 1, b = (i * 0.754878) % 1, c = (i * 0.569840) % 1, life = (t * (0.035 + 0.03 * b) + a) % 1, z = (0.10 + 0.86 * life) * reach, turn = 6.2832 * (c + 0.06 * sin(t * 0.21 + 9 * a)) + 0.25 * t * (b - 0.5);
      const r = (z + back) * open * (0.35 + 0.75 * sqrt(b)) + 0.004 * sin(t * (0.4 + a) + 20 * c), within = 1 - smooth(0.92, 1.06, r / ((z + back) * open)), glint = 0.45 + 0.55 * sin(t * (0.9 + 1.7 * c) + 40 * a) ** 2;
      const shown = within * glint * smooth(0, 0.12, life) * (1 - smooth(0.8, 1, life)) * min(3, 0.05 / z); if (shown < 0.02) continue;
      const at = new Vector3().copy(this.foot).addScaledVector(up, z).addScaledVector(side, r * cos(turn)).addScaledVector(front, r * sin(turn)), size = 0.0011 + 0.0008 * a;
      this.#push(KIND.spot, at, new Vector3().copy(this.x).multiplyScalar(size), new Vector3().copy(this.y).multiplyScalar(size), NONE, [tint[0] * 1.5, tint[1] * 1.4, tint[2] * 1.3, tint[3] * 3.2 * shown], 0);
    }
  }

  /** What has been laid so far goes behind the globe. */
  behind() { this.under = this.count; }

  /** Where a direction of the planet stands, from the eye; .seen: how far it is in view. */
  placeOf(dir, height = 0, out = new Vector3()) {
    const { east, north } = this.frame, [tx, ty, tz] = this.table, r = GLOBE * this.zoom * (1 + max(0, height - this.floor) * this.relief), { here } = this;
    const a = dir.x * east.x + dir.y * east.y + dir.z * east.z, b = dir.x * north.x + dir.y * north.y + dir.z * north.z, c = dir.x * here.x + dir.y * here.y + dir.z * here.z;
    out.copy(this.middle).addScaledVector(tx, a * r).addScaledVector(ty, b * r).addScaledVector(tz, c * r);
    _v.copy(tx).multiplyScalar(a).addScaledVector(ty, b).addScaledVector(tz, c);
    const facing = -_v.dot(_w.copy(out).normalize());
    const inside = 1 - smooth(0.90, 0.99, hypot(a, b) * r / this.cut);
    out.seen = smooth(0.02, 0.16, facing) * (c > 0 ? max(inside, this.whole) : this.whole);
    out.out = c > 0 ? hypot(a, b) * r / this.cut : 9;
    return out;
  }

  /** The way the reader points: x and y where the line of sight crosses the hologram's own plane. */
  ray(x, y, out = _d) { return this.at(x, y, 0, out).normalize(); }

  /** Which plate is pointed at, the last laid first. */
  hitAt(x, y) {
    const d = this.ray(x, y);
    for (let i = this.hits.length; i--;) {
      const { hit, at, u, v } = this.hits[i], n = _v.crossVectors(u, v), k = n.dot(d); if (Math.abs(k) < 1e-12) continue;
      const t = n.dot(at) / k; if (!(t > 0)) continue;
      _w.copy(d).multiplyScalar(t).sub(at);
      if (Math.abs(_w.dot(u)) <= u.lengthSq() && Math.abs(_w.dot(v)) <= v.lengthSq()) return hit;
    }
    return null;
  }

  /** The direction of the planet that is pointed at, or null beside it. tall: its height in metres
      by direction, for the place on a hillside; without, the place on the ball under it. */
  groundAt(x, y, tall = null) {
    const ball = GLOBE * this.zoom, low = this.#under(x, y, ball); if (!tall) return low;
    // down through the shells of height, from the highest land in view, to the first that is ground
    const over = max(0, (this.summit || this.highest) - this.floor), at = (h) => this.#under(x, y, ball * (1 + h * this.relief)), above = (h, d) => !d || max(0, tall(d) - this.floor) < h;
    let hi = over, lo = 0, found = null;
    for (let i = 1; i <= 40; i++) { const h = over * (1 - i / 40), d = at(h); if (!above(h, d)) { lo = h; hi = over * (1 - (i - 1) / 40); found = d; break; } }
    if (!found) return low;
    for (let i = 0; i < 7; i++) { const h = (lo + hi) / 2, d = at(h); if (above(h, d)) hi = h; else { lo = h; found = d; } }
    return found;
  }

  #under(x, y, rad) {
    const d = this.ray(x, y), m = _o.copy(this.middle), b = d.dot(m), q = b * b - m.lengthSq() + rad * rad;
    if (q < 0) return null;
    const p = _w.copy(d).multiplyScalar(b - sqrt(q)).sub(m).divideScalar(rad), [tx, ty, tz] = this.table, a = p.dot(tx), c = p.dot(ty), e = p.dot(tz);
    if (hypot(a, c) * rad > this.cut) return null;
    const { east, north } = this.frame, { here } = this;
    return { x: east.x * a + north.x * c + here.x * e, y: east.y * a + north.y * c + here.y * e, z: east.z * a + north.z * c + here.z * e };
  }

  /** Turn the globe so that `dir` is found where the reader points. Good for a drag. */
  carry(from, x, y) {
    const to = this.groundAt(x, y); if (!to || !from) return;
    _v.set(to.x, to.y, to.z); _w.set(from.x, from.y, from.z);
    _q.setFromUnitVectors(_v.normalize(), _w.normalize());
    _d.set(this.here.x, this.here.y, this.here.z).applyQuaternion(_q);
    const over = this.#overPole(_q); if (over) { const { x, z } = this.here, k = sqrt(1 - POLE * POLE) / hypot(x, z); _d.set(x * k, over * POLE, z * k); }
    this.here = { x: _d.x, y: _d.y, z: _d.z };
  }

  /** Would the globe, turned so, show a pole nearer than it may, or go over it? North stays up: it stops there. 1, -1, or 0. */
  #overPole(turn) {
    for (let i = 1; i <= 8; i++) { _v.set(this.here.x, this.here.y, this.here.z).applyQuaternion(_part.identity().slerp(turn, i / 8)); if (abs(_v.y) > POLE) return Math.sign(_v.y); }
    return 0;
  }

  /** The numbers of the pass, laid out as in holo-wgsl.js; and what of the picture the globe may touch. */
  write(n, width, height) {
    const put = (i, v, w) => { n[4 * i] = v.x; n[4 * i + 1] = v.y; n[4 * i + 2] = v.z; n[4 * i + 3] = w; };
    const [tx, ty, tz] = this.table, { east, north } = this.frame, i = this.inverse.elements, { sheet } = this, pixel = 2 * this.high / height;
    const grid = this.zoom < 3 ? 15 : this.zoom < 9 ? 5 : this.zoom < 30 ? 1 : this.zoom < 120 ? 0.25 : 0.05;
    put(0, _v.copy(this.right).multiplyScalar(this.wide), 1 / this.wide ** 2); put(1, _v.copy(this.up).multiplyScalar(this.high), 1 / this.high ** 2);
    put(2, this.ahead, pixel); put(3, this.centre, GLOBE);
    put(4, tx, this.zoom); put(5, ty, this.cut); put(6, tz, this.relief);
    put(7, east, max(0.0005, (max(this.summit, this.zoom < 1.6 ? this.highest : 0) - this.floor) * this.relief)); put(8, north, Math.PI / 2 / (this.chart?.n ?? 64)); put(9, this.here, this.#contour());
    put(10, this.sun, this.night);
    if (sheet) {
      const about = compass(sheet.centre);
      put(11, about.east, this.sheetShare); put(12, about.north, sheet.span / sheet.n); put(13, sheet.centre, tan(sheet.span / 2));
    } else for (let k = 44; k < 56; k++) n[k] = 0;
    n.set([...this.air, this.deep, this.gain, this.amount, this.seconds, this.opacity, i[10], i[14], i[11], i[15], grid * Math.PI / 180, 0.16, width, height, this.floor, this.sea ? 1 : 0, 0, 0, this.veil.half, (this.veil.top - this.veil.foot) / 2, (this.veil.top + this.veil.foot) / 2, this.veil.amount], 56);
    // (the picture of a ball is no wider than that of the box about it)
    const r = max(GLOBE * 1.3 * this.whole, this.cut * 1.02), far = this.centre.dot(this.ahead);
    if (far < r * 1.05) { this.box = null; return; }
    const cx = this.centre.dot(this.right), cy = this.centre.dot(this.up), near = far - r;
    const x0 = (cx - r) / (near * this.wide), x1 = (cx + r) / (near * this.wide), y0 = (cy - r) / (near * this.high), y1 = (cy + r) / (near * this.high);
    const l = max(0, Math.floor((x0 * 0.5 + 0.5) * width)), rgt = min(width, Math.ceil((x1 * 0.5 + 0.5) * width));
    const t = max(0, Math.floor((0.5 - y1 * 0.5) * height)), b = min(height, Math.ceil((0.5 - y0 * 0.5) * height));
    this.box = rgt > l && b > t ? [l, t, rgt - l, b - t] : null;
  }

  // Metres between contours: about a dozen over the land in view
  #contour() {
    const span = this.zoom < 1.6 ? this.highest : max((this.summit || this.highest) - this.floor, 8), step = 10 ** Math.floor(Math.log10(max(span / 8, 1))), k = max(span / 8, 1) / step;
    return step * (k < 2 ? 2 : k < 5 ? 5 : 10);
  }
}
