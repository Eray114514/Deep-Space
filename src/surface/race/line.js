// The way down of a race: a line on the snow, a point of it every few metres.
const { atan2, cos, sin, hypot, max, min } = Math;
const wrap = (a) => atan2(sin(a), cos(a)), clamp = (x, a, b) => min(b, max(a, x));
export const PACE = 4;                               // metres between two points

export class Line {
  /** points: [{ x, z }] some metres apart; they are laid evenly here. */
  constructor(points) {
    const xs = [], zs = []; let left = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i], b = points[i + 1], long = hypot(b.x - a.x, b.z - a.z); let d = left; for (; d < long; d += PACE) { xs.push(a.x + (b.x - a.x) * d / long); zs.push(a.z + (b.z - a.z) * d / long); } left = d - long;
    }
    this.n = xs.length; this.x = Float64Array.from(xs); this.z = Float64Array.from(zs); this.yaw = new Float64Array(this.n); this.k = new Float64Array(this.n); const { n, x, z, yaw, k } = this;
    for (let i = 0; i < n; i++) { const a = max(0, i - 2), b = min(n - 1, i + 2); yaw[i] = atan2(-(x[b] - x[a]), -(z[b] - z[a])); }
    for (let i = 0; i < n; i++) { const a = max(0, i - 3), b = min(n - 1, i + 3); k[i] = wrap(yaw[b] - yaw[a]) / max(1, (b - a) * PACE); }
  }
  get long() { return (this.n - 1) * PACE; }

  /** The point s metres along it: { x, z, yaw }. */
  at(s, out = {}) {
    const { n, x, z, yaw } = this, u = clamp(s / PACE, 0, n - 1.001), i = Math.floor(u), f = u - i; out.x = x[i] + (x[i + 1] - x[i]) * f; out.z = z[i] + (z[i + 1] - z[i]) * f; out.yaw = yaw[i] + wrap(yaw[i + 1] - yaw[i]) * f;
    const past = s - (n - 1) * PACE; if (past > 0) { out.x -= sin(out.yaw) * past; out.z -= cos(out.yaw) * past; } return out;
  }
  /** s metres along and `off` to the right of it. */
  beside(s, off, out = {}) { this.at(s, out); out.x += off * cos(out.yaw); out.z -= off * sin(out.yaw); return out; }
  /** How sharply it bends there, 1 / metres. */
  bend(s) { return Math.abs(this.k[clamp(Math.round(s / PACE), 0, this.n - 1)]); }
  turnsAt(s) { return this.k[clamp(Math.round(s / PACE), 0, this.n - 1)]; }

  /** The point nearest to (x, z), looked for from the i-th on; all of it, if i is not told. */
  near(px, pz, i = -1) {
    const { n, x, z } = this; let best = max(0, i), least = Infinity; const a = i < 0 ? 0 : max(0, i - 12), b = i < 0 ? n : min(n, i + 40);
    for (let k = a; k < b; k++) { const d = (x[k] - px) ** 2 + (z[k] - pz) ** 2; if (d < least) { least = d; best = k; } } return best;
  }
  /** How far along (x, z) is, near the i-th point; before its beginning less than nothing. */
  along(px, pz, i) { const { x, z, yaw } = this; return i * PACE - (px - x[i]) * sin(yaw[i]) - (pz - z[i]) * cos(yaw[i]); }
  /** And how far to the right of it. */
  across(px, pz, i) { const { x, z, yaw } = this; return (px - x[i]) * cos(yaw[i]) - (pz - z[i]) * sin(yaw[i]); }
}
export { wrap };
