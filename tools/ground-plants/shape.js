// The mesh of a grown plant, put together from ribbons and stems.
import { add, cross, dot, madd, norm, rotate, scale, sub } from '../../src/vegetation/procgen/vec3.js';
export { add, cross, dot, madd, norm, rotate, scale, sub };

export class Shape {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.i = []; }
  get triangles() { return this.i.length / 3; }

  vertex(p, n, u, v, c) {
    this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.uv.push(u, v); this.c.push(c[0], c[1], c[2]);
    return this.p.length / 3 - 1;
  }

  /**
   * A sheet along rows of points. A row: { at, side, up, half, along, open, tint }.
   *   half   half its width there, metres
   *   along  where it is in the picture, 0 at the foot
   *   open   how much of the picture's height it shows there, 0 to 1
   * rect: the picture { x, y, w, h } in atlas shares, its foot at the left.
   * fold: how far the edges hang below the middle, in half widths; a row's
   * `edge` lifts its left and right edge again, the same way.
   */
  sheet(rows, rect, columns = 1, fold = 0) {
    const first = this.p.length / 3;
    for (const row of rows) for (let k = 0; k <= columns; k++) {
      const t = k / columns * 2 - 1, raise = row.edge ? row.edge[t < 0 ? 0 : 1] : 0, drop = fold * Math.abs(t) - raise * t * t, s = Math.sqrt(1 - Math.min(0.9, drop * drop));
      const at = madd(madd(row.at, row.side, t * row.half * s), row.up, -drop * row.half);
      const n = fold || raise ? norm(madd(row.up, row.side, t ? Math.sign(t) * (fold * 0.9 * Math.min(1, Math.abs(t) * 2) - 1.6 * raise * Math.abs(t)) : 0)) : row.up;
      this.vertex(at, n, rect.x + rect.w * row.along, rect.y + rect.h * (0.5 + 0.5 * t * (row.open ?? 1)), row.tint);
    }
    const w = columns + 1;
    for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k < columns; k++) {
      const a = first + r * w + k, b = a + 1, c = a + w, d = c + 1;
      this.i.push(a, c, b, b, c, d);
    }
    return this;
  }

  // A stem through points, `sides` faces about it, its thickness from r0 to r1.
  stem(points, r0, r1, rect, tint, sides = 3, tintEnd = tint) {
    const first = this.p.length / 3, last = points.length - 1;
    let ref = null;
    points.forEach((p, i) => {
      const d = norm(sub(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)]));
      ref = norm(sub(ref || (Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), scale(d, dot(ref || (Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), d))));
      const other = cross(d, ref), t = i / last, r = typeof r0 === 'function' ? r0(t) : r0 + (r1 - r0) * t;
      const c = [0, 1, 2].map((k) => tint[k] + (tintEnd[k] - tint[k]) * t);
      for (let k = 0; k <= sides; k++) {
        const a = k / sides * Math.PI * 2, n = add(scale(ref, Math.cos(a)), scale(other, Math.sin(a)));
        this.vertex(madd(p, n, r), n, rect.x + rect.w * t, rect.y + rect.h * (0.06 + 0.88 * k / sides), c);
      }
    });
    const w = sides + 1;
    for (let i = 0; i < last; i++) for (let k = 0; k < sides; k++) {
      const a = first + i * w + k, b = a + 1, c = a + w, d = c + 1;
      this.i.push(a, c, b, b, c, d);
    }
    return this;
  }

  // The same plant shaded by its own leaves. `seen` as skySeen gives it.
  shade(seen, floor = 0.4, power = 0.85) {
    for (let k = 0; k < seen.length; k++) {
      const v = floor + (1 - floor) * Math.min(1, seen[k] * 1.12) ** power;
      for (let c = 0; c < 3; c++) this.c[k * 3 + c] *= v;
    }
    return this;
  }

  // Every normal to the upper side and leaning to the sky a little: both faces
  // of a leaf are lit by the one normal, and a crown of them should not flicker.
  lean(by) {
    for (let k = 0; k < this.n.length; k += 3) {
      const s = this.n[k + 1] < 0 ? -1 : 1, n = norm([this.n[k] * s, this.n[k + 1] * s + by, this.n[k + 2] * s]);
      this.n[k] = n[0]; this.n[k + 1] = n[1]; this.n[k + 2] = n[2];
    }
    return this;
  }

  tinted(factor) { for (let k = 0; k < this.c.length; k++) this.c[k] *= factor[k % 3]; return this; }

  bounds() {
    let height = 0, reach = 0;
    for (let k = 0; k < this.p.length; k += 3) { height = Math.max(height, this.p[k + 1]); reach = Math.max(reach, Math.hypot(this.p[k], this.p[k + 2])); }
    return { height, reach };
  }
}

// A curve that leaves `from` at a tilt and bends over as it goes. tilt(s): the
// angle from upright; swing(s): how far it has turned about the upright.
export function arc(from, azimuth, length, steps, tilt, swing = () => 0) {
  const rows = []; let at = from.slice();
  for (let i = 0; i <= steps; i++) {
    const s = i / steps, a = azimuth + swing(s), t = tilt(s), out = [Math.cos(a), 0, Math.sin(a)];
    const along = [out[0] * Math.sin(t), Math.cos(t), out[2] * Math.sin(t)];
    const up = [-out[0] * Math.cos(t), Math.sin(t), -out[2] * Math.cos(t)], side = [-out[2], 0, out[0]];
    if (i) at = madd(at, rows.at(-1).along, length / steps);
    rows.push({ at, along, up, side, s });
  }
  return rows;
}
// Between the rows of an arc.
export function along(rows, s) {
  const x = Math.min(rows.length - 1.0001, Math.max(0, s * (rows.length - 1))), i = Math.floor(x), t = x - i, a = rows[i], b = rows[i + 1];
  const m = (k) => a[k].map((v, j) => v + (b[k][j] - v) * t);
  return { at: m('at'), along: norm(m('along')), up: norm(m('up')), side: norm(m('side')), s };
}
