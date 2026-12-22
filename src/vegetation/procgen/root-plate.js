// What a tree blown over brings up with it: a plate of earth, thick under the
// stem and ragged at its rim, the roots woven through it, the thick ones out
// past the rim to where they tore, and the stones they held.
//
// It is grown as it lay, flat in the soil about the foot, a mesh beside the
// tree's own: only the trees that went over have one drawn (GpuFarFlora). The
// texture coordinate tells the tree material what is what (u under TORN is a
// root, under EARTH earth). A root that hangs free says how far it sags once
// the plate is up by the length of its normal, which is one more than that in
// metres.
import { fbm3, smoothstep, vnoise3 } from './noise.js';
import { add, cross, dot, len, madd, norm, perpendicular, scale, sub } from './vec3.js';

export const TORN = -64;
export const EARTH = -128;
const EARTH_TILE = 1.15;   // metres one repeat of the scanned earth covers
const TOP = 0.21;          // the soil's surface: a tree stands a quarter metre deep
const AROUND = 84;
const PALE = [0.34, 0.25, 0.15];   // wood where a root tore

// `from` the directions the thick roots leave in: { x, z, strength }.
// `wood(shade)` is the colour of the bark, `bark` the metres its scan covers.
export function meshRootPlate(builder, { radius, from, palm, bark, wood, seed }) {
  const hash = (k) => { const x = Math.sin((seed % 8191) * 7.317 + k * 61.873) * 43758.5453; return x - Math.floor(x); };
  // a palm stands on a ball of thin roots
  const wide = palm ? 0.3 + 1.7 * radius : Math.min(2.9, 0.5 + 3.9 * radius);
  const deep = palm ? 0.45 : 0.16 + 0.5 * Math.min(1, radius / 0.6);
  const rimAt = (x, z) => {
    const l = Math.hypot(x, z) || 1, c = x / l, s = z / l;
    let r = 0.94 + 0.2 * fbm3(c * 1.4, 0.5, s * 1.4, 2, seed + 3) + 0.07 * vnoise3(c * 4.7, 0.5, s * 4.7, seed + 4) + 0.045 * vnoise3(c * 11.3, 0.5, s * 11.3, seed + 10);
    for (const root of from) r += 0.07 * root.strength * Math.exp(-((1 - (c * root.x + s * root.z)) / 0.04));
    return wide * r;
  };
  // the underside: bellied under the stem, and hollow where the earth fell out between the roots
  const clods = (x, z) => 0.5 * vnoise3(x * 1.25, 3.7, z * 1.25, seed + 5) + 0.3 * vnoise3(x * 2.7, 1.5, z * 2.7, seed + 6) + 0.2 * vnoise3(x * 5.3, 2.5, z * 5.3, seed + 8);
  const under = (x, z) => {
    const s = Math.min(1, Math.hypot(x, z) / rimAt(x, z));
    return TOP - 0.12 - deep * Math.pow(1 - s * s, 0.7) - (0.22 + 0.3 * deep) * clods(x, z) * (1 - 0.6 * s * s);
  };

  // ---- the earth ----
  const rows = [[0.45, 1], [0.88, 1], [1, 0.4], [0.96, 0], [0.86, 0], [0.73, 0], [0.57, 0], [0.37, 0], [0.15, 0]];
  const points = rows.map(([s, top], k) => Array.from({ length: AROUND }, (_, i) => {
    const a = i / AROUND * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
    // (the rim tore: it is all notches and crumbs)
    const torn = k === 2 || k === 3, jag = k > 1 && k < 8 ? (torn ? 0.15 : 0.07) * (hash(i * 13 + k * 7) - 0.5) : 0;
    const r = rimAt(c, sn) * (s + jag), x = c * r, z = sn * r;
    const crust = TOP + 0.05 * vnoise3(x * 2.3, 0.5, z * 2.3, seed + 7) - 0.05 * s * s;
    return [x, (top === 1 ? crust : top ? crust - 0.07 : under(x, z)) + (torn ? 0.12 * (hash(i * 17 + k * 5 + 400) - 0.5) : 0), z];
  }));
  const first = builder.count;
  points.forEach((row, k) => {
    const above = points[Math.max(0, k - 1)], below = points[Math.min(points.length - 1, k + 1)];
    for (let i = 0; i <= AROUND; i++) {
      const m = i % AROUND, p = row[m];
      const n = norm(cross(sub(row[(m + 1) % AROUND], row[(m + AROUND - 1) % AROUND]), sub(below[m], above[m])), [0, 1, 0]);
      const shade = 0.42 + 1.05 * smoothstep(-0.55, 0.5, clods(p[0], p[2]) + 0.3 * (rows[k][0] - 0.5)) * (0.72 + 0.56 * hash(m * 3 + k * 41 + 700));
      const turf = 0.45 + 0.5 * hash(m * 3 + k * 41 + 700);
      // laid across the plate, and round its rim by how thick that is
      builder.vertex(p, n, EARTH - 9 - (p[0] + (k > 2 ? 0.31 : 0)) / EARTH_TILE, (p[2] + p[1] * 0.7) / EARTH_TILE + seed % 7, k < 3 ? [turf * 0.8, turf, turf * 0.55] : [shade * 1.06, shade, shade * 0.98]);
    }
  });
  for (let k = 0; k < points.length - 1; k++) for (let i = 0; i < AROUND; i++) {
    const a = first + k * (AROUND + 1) + i, b = a + 1, c = b + AROUND + 1, d = a + AROUND + 1;
    builder.idx.push(a, b, c, a, c, d);
  }
  const middle = first + (points.length - 1) * (AROUND + 1);
  for (let i = 1; i < AROUND - 1; i++) builder.idx.push(middle, middle + i, middle + i + 1);

  // ---- the roots ----
  // A tube round `path`, [point, radius, sag] a ring; `torn` ends it in a
  // splintered break. Its columns close on themselves: at this thickness the
  // seam of the bark is not seen.
  const tube = (path, sides, { torn, shade = 1, phase = 0 }) => {
    const base = builder.count, count = path.length, squeeze = Math.min(1, Math.max(0.12, 2 * Math.PI * path[0][1] / bark.width));
    let side = null, along = 0, ends;
    path.forEach(([p, radius_, sag], k) => {
      const tangent = norm(sub(path[Math.min(count - 1, k + 1)][0], path[Math.max(0, k - 1)][0]));
      side = side ? norm(sub(side, scale(tangent, dot(side, tangent))), perpendicular(tangent, 0)) : perpendicular(tangent, phase);
      if (k) along += len(sub(p, path[k - 1][0]));
      const up = cross(tangent, side);
      for (let m = 0; m < sides; m++) {
        const t = m / sides * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), out = add(scale(side, c), scale(up, s));
        const r = radius_ * (1 + 0.42 * vnoise3(c * 1.1 + phase, along * 4.3, s * 1.1, seed + 9));
        // (dark along the side that lies in the earth)
        const dark = shade * (0.6 + 0.4 * Math.min(1, Math.max(0, 0.55 - 0.75 * out[1] + 3 * sag)));
        builder.vertex(madd(p, out, r), scale(out, 1 + sag), TORN - 1 - 2 * Math.abs(m / sides - 0.5), along / (bark.length * squeeze) + phase, wood(dark));
      }
      ends = { p, tangent, side, up, sag, r: radius_ };
    });
    for (let k = 0; k < count - 1; k++) for (let m = 0; m < sides; m++) {
      const a = base + k * sides + m, b = base + k * sides + (m + 1) % sides, c = b + sides, d = a + sides;
      builder.idx.push(a, c, b, a, d, c);
    }
    if (!torn) return;
    const { p, tangent, side: a, up, sag, r } = ends, rim = builder.count, last = base + (count - 1) * sides;
    for (let m = 0; m < sides; m++) {
      const t = m / sides * Math.PI * 2, out = add(scale(a, Math.cos(t)), scale(up, Math.sin(t)));
      builder.vertex(madd(madd(p, out, r * 0.85), tangent, r * 3 * (hash(m * 5 + phase * 31) - 0.25)), scale(norm(madd(tangent, out, 0.5)), 1 + sag), TORN - 1 - m / sides, 0.1, PALE);
    }
    builder.vertex(madd(p, tangent, -r * 0.4), scale(tangent, 1 + sag), TORN - 1.5, 0.2, scale(PALE, 0.55));
    for (let m = 0; m < sides; m++) {
      const n = (m + 1) % sides;
      builder.idx.push(last + m, rim + m, rim + n, last + m, rim + n, last + n, rim + m, rim + sides, rim + n);
    }
  };
  // A root that crawls outward from (x, z), in and out of the underside, and
  // past the rim on its own.
  const crawl = (x, z, heading, reach, count, thick, k, end = 0.3) => {
    const path = [], step = reach / (count - 1);
    let y = 0, dip = 0, free = 0, turn = 0;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1), w = thick * (1 - (1 - end) * Math.pow(t, 0.7));
      if (Math.hypot(x, z) < rimAt(x, z) * 0.97) {
        // (it starts in the earth)
        y = under(x, z) + w * (i ? 0.9 * (hash(k + i * 5) - 0.75) : 1.6);
        free = 0;
      } else {
        free += step;
        dip = 0.6 * dip + 0.9 * (hash(k + i * 5) - 0.5);
        y += dip * step;
      }
      path.push([[x, y, z], w, Math.min(0.6, 0.42 * free * free * Math.min(1, 0.05 / w))]);
      turn = 0.55 * turn + 0.9 * (hash(k + i * 5 + 2) - 0.5);
      heading += turn;
      x += Math.cos(heading) * step; z += Math.sin(heading) * step;
    }
    return path;
  };
  from.forEach((root, k) => {
    const heading = Math.atan2(root.z, root.x), thick = radius * (0.15 + 0.17 * root.strength);
    const reach = rimAt(root.x, root.z) * (1.12 + 0.4 * hash(k * 3 + 50));
    const path = crawl(root.x * radius * 0.25, root.z * radius * 0.25, heading, reach, 10, thick, k * 17 + 51);
    tube(path, 6, { torn: true, phase: k * 1.7 });
    for (const [i, side] of [[2 + Math.floor(hash(k * 3 + 52) * 2), hash(k * 3 + 53) < 0.5 ? -1 : 1], [5, hash(k * 3 + 54) < 0.5 ? -1 : 1]]) {
      const [p, w] = path[i], arm = crawl(p[0], p[2], heading + side * (0.6 + 0.5 * hash(k * 3 + i + 55)), reach * (0.75 - 0.05 * i) * (0.7 + 0.5 * hash(k + i + 56)), 7, w * 0.7, k * 17 + i * 7 + 56);
      tube([[p, w * 0.7, path[i][2]], ...arm.slice(1)], i < 5 ? 5 : 4, { torn: i < 5, phase: k * 2.3 + i });
    }
  });
  // sinkers: they went straight down, and broke off short
  for (let k = 0; k < (palm ? 0 : 4); k++) {
    const a = hash(k * 5 + 100) * Math.PI * 2, l = wide * (0.12 + 0.45 * hash(k * 5 + 101)), w = radius * (0.09 + 0.08 * hash(k * 5 + 102));
    let p = [Math.cos(a) * l, 0, Math.sin(a) * l], d = norm([Math.cos(a) * 0.5, -1, Math.sin(a) * 0.5]);
    p[1] = under(p[0], p[2]) + 0.08;
    const path = [];
    for (let i = 0; i < 4; i++) {
      path.push([p, w * (1 - 0.18 * i), 0.02 * i]);
      p = madd(p, d, 0.07 + 0.09 * hash(k * 5 + 103));
      d = norm([d[0] + 0.9 * (hash(k * 5 + i + 104) - 0.5), d[1], d[2] + 0.9 * (hash(k * 5 + i + 108) - 0.5)]);
    }
    tube(path, 5, { torn: true, phase: k * 1.3 + 0.4 });
  }
  const thin = palm ? 28 : 24;
  for (let k = 0; k < thin; k++) {
    const a = (k + hash(k * 7 + 160)) / thin * Math.PI * 2, s = 0.15 + 0.7 * hash(k * 7 + 161), r = rimAt(Math.cos(a), Math.sin(a));
    const path = crawl(Math.cos(a) * r * s, Math.sin(a) * r * s, a + 2 * (hash(k * 7 + 162) - 0.5), r * (0.5 + 0.7 * hash(k * 7 + 163)), 7, 0.012 + 0.03 * hash(k * 7 + 164) ** 2, k * 19 + 165, 0.2);
    tube(path, 3, { shade: 1.15, phase: k * 0.9 });
  }

  // ---- the hairs: strips that hang and taper to nothing ----
  for (let k = 0; k < 90; k++) {
    const a = hash(k * 9 + 300) * Math.PI * 2, s = Math.sqrt(0.06 + 0.97 * hash(k * 9 + 301)), r = rimAt(Math.cos(a), Math.sin(a)) * Math.min(0.97, s);
    let p = [Math.cos(a) * r, 0, Math.sin(a) * r];
    p[1] = under(p[0], p[2]) + 0.02;
    const out = s > 0.8 ? 0.8 : 0.3, length = 0.16 + 0.5 * hash(k * 9 + 302) ** 2, w = 0.0035 + 0.004 * hash(k * 9 + 303);
    let d = norm([Math.cos(a) * out + (hash(k * 9 + 304) - 0.5), -0.6, Math.sin(a) * out + (hash(k * 9 + 305) - 0.5)]);
    const flat = perpendicular(d, hash(k * 9 + 306) * 6.28), n = cross(flat, d), base = builder.count, colour = wood(1.15);
    for (let i = 0; i < 3; i++) {
      const lit = scale(n, 1 + length * [0, 0.2, 0.8][i]);
      if (i < 2) builder.vertex(madd(p, flat, -w * (1 - 0.4 * i)), lit, TORN - 1, i * 0.1, colour);
      builder.vertex(i < 2 ? madd(p, flat, w * (1 - 0.4 * i)) : p, lit, TORN - 1.1, i * 0.1, colour);
      p = madd(p, d, length / 2);
      d = norm([d[0] + (hash(k * 9 + 307 + i) - 0.5), d[1] + 0.5 * (hash(k * 9 + 309 + i) - 0.5), d[2] + (hash(k * 9 + 311 + i) - 0.5)]);
    }
    builder.idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
  }

  // ---- shreds of turf round the rim, that hang from it ----
  for (let k = 0; k < (palm ? 0 : 64); k++) {
    const a = (k + hash(k * 13 + 1200)) / 64 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), r = rimAt(c, s), length = 0.1 + 0.34 * hash(k * 13 + 1201) ** 2, w = 0.012 + 0.036 * hash(k * 13 + 1202);
    let p = [c * r * 0.93, TOP + 0.02, s * r * 0.93], d = norm([c, 0.1 - 0.5 * hash(k * 13 + 1203), s]);
    const flat = norm([-s, 0.7 * (hash(k * 13 + 1204) - 0.5), c]), n = cross(flat, d), base = builder.count, green = 0.35 + 0.5 * hash(k * 13 + 1205);
    for (let i = 0; i < 3; i++) {
      const lit = scale(n[1] < 0 ? scale(n, -1) : n, 1 + length * [0, 0.25, 0.85][i]), dim = green * (1 - 0.2 * i), colour = [dim * 0.8, dim, dim * 0.55];
      for (const side of [-1, 1]) {
        const q = madd(p, flat, side * w * (1 - 0.28 * i) * (0.6 + 0.8 * hash(k * 13 + i * 2 + side + 1207)));
        builder.vertex(q, lit, EARTH - 9 - q[0] / EARTH_TILE, (q[2] + q[1] * 0.7) / EARTH_TILE + seed % 7, colour);
      }
      p = madd(p, d, 0.06 + length * 0.5 * (0.6 + 0.8 * hash(k * 13 + i + 1210)));
      d = norm([d[0] + 0.5 * (hash(k * 13 + i + 1213) - 0.5), d[1] - 0.25, d[2] + 0.5 * (hash(k * 13 + i + 1216) - 0.5)]);
    }
    builder.idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5, base + 2, base + 5, base + 4);
  }

  // ---- the stones it lifted ----
  for (let k = 0; k < (palm ? 0 : 7); k++) {
    const a = hash(k * 11 + 900) * Math.PI * 2, r = rimAt(Math.cos(a), Math.sin(a)) * (0.25 + 0.65 * hash(k * 11 + 901)), size = 0.035 + 0.08 * hash(k * 11 + 902) ** 2;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = under(x, z) - size * 0.2, base = builder.count;
    const shade = 2 + 1.1 * hash(k * 11 + 903), colour = [shade * 0.78, shade, shade * 1.45];
    STONE.points.forEach((v, i) => {
      const q = scale(v, size * (0.78 + 0.44 * hash(k * 11 + i * 3 + 904)));
      builder.vertex([x + q[0] * 1.25, y + q[1] * 0.8, z + q[2]], v, EARTH - 9 - (v[0] + v[1] * 0.6) * 0.09, (v[2] + v[1] * 0.4) * 0.09 + k * 0.37, colour);
    });
    for (const i of STONE.faces) builder.idx.push(base + i);
  }
}

// an icosahedron
const STONE = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const points = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((p) => norm(p));
  const faces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  return { points, faces };
})();
