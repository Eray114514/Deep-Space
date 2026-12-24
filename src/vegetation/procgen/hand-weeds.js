// The broad leaves and small flowers of a meadow within arm's reach, for hand-blades.js.
// What meadow.js lays down as a flat leaf of eight triangles is grown here as the plant it
// stands for: plantain, dandelion, white clover, a creeping sprig, a leaf off a tree. Past a
// few paces each lies on that flat leaf again, or is shut on a point of it.
const TURN = 2 * Math.PI;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a, f = [0, 1, 0]) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : f; };
const mix = (a, b, f) => a + (b - a) * f;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// What the shader draws on a leaf goes by its lot, which is 2 more than the number of its sort (weedSkin).
export const WEEDS = { plantain: 0, dandelion: 1, trefoil: 2, sprig: 3, litter: 4, petal: 5, heart: 6, stalk: 7 };

// The flat leaf of the near mesh: where on it (across, along) each vertex is, and its faces.
export const FLAT = { at: (curl) => [[0, 0], [0.65 + 0.14 * curl, 0.26], [-0.65, 0.24], [1, 0.58], [0, 0.55], [-0.96, 0.52], [0.68, 0.84 + 0.07 * curl], [-0.61, 0.82], [0, 1]],
  faces: [0, 1, 2, 1, 4, 2, 1, 3, 4, 2, 4, 5, 3, 6, 4, 4, 7, 5, 4, 6, 7, 6, 8, 7], wide: [[0, 0], [0.25, 0.69], [0.55, 0.98], [0.83, 0.65], [1, 0]] };
export const LOBE = { at: () => [[0, 0], [-0.46, 0.54], [0.46, 0.54], [-0.28, 0.97], [0, 0.85], [0.28, 0.97]],
  faces: [0, 2, 1, 1, 2, 4, 1, 4, 3, 2, 5, 4], wide: [[0, 0], [0.54, 0.46], [0.97, 0.28], [1, 0.25]] };
export const STRAW = { at: () => [[0, 0], [-1, 0.5], [1, 0.5], [0, 1]], faces: [0, 1, 2, 2, 1, 3], wide: [[0, 0], [0.5, 1], [1, 0]] };
export const STALK = { at: () => [[-1, 0], [1, 0], [-1, 1], [1, 1]], faces: [0, 1, 3, 0, 3, 2], wide: [[0, 1], [1, 1]] };
export const HEAD = { at: (n) => [[0, 0], ...Array.from({ length: n }, (_, i) => [Math.cos(i / n * TURN), Math.sin(i / n * TURN)])], faces: Array.from({ length: 6 }, (_, i) => [0, 1 + ((i + 1) % 6), 1 + i]).flat() };
const through = (points, t) => { let i = 0; while (i < points.length - 2 && t > points[i + 1][0]) i++; const [a, u] = points[i], [b, v] = points[i + 1]; return mix(u, v, Math.min(1, Math.max(0, (t - a) / (b - a)))); };

// Half its width along a leaf, as a share of the greatest.
const OUTLINE = {
  // a stalk with a gutter for the first third, then a broad blade
  plantain: (t) => t < 0.24 ? 0.13 + 0.05 * (t / 0.24) : Math.max(0.13 * (1 - t) * 4, Math.pow(Math.sin(Math.PI * Math.pow((t - 0.2) / 0.8, 0.80)), 0.78)),
  trefoil: (t) => Math.pow(t, 0.72) * Math.sqrt(Math.max(0, 1.02 - Math.pow(t, 5))) * 1.12,
  sprig: (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.72),
  // a stalk, an egg and a drawn-out point
  litter: (t) => t < 0.09 ? 0.04 : Math.pow(Math.sin(Math.PI * Math.pow((t - 0.07) / 0.93, 0.80)), 0.80) * (1 - 0.42 * smooth(0.70, 0.98, t)),
};
// The rows of the teeth of a dandelion, which point back to its heart: along, half width, how far back its edge is
// and by how much further on one side.
function teeth(many, rng, palm) {
  const rows = [[0, 0.07, 0], [0.16, 0.10, 0]];
  for (let k = 0; k < many; k++) {
    const f = k / many, t = 0.20 + 0.56 * f, long = 0.56 / many, wide = mix(0.36, 0.92, Math.sqrt(f)) * (0.80 + 0.4 * rng());
    if (palm) {
      // hollow behind, full in front
      const neck = 0.13 + 0.13 * f, askew = 0.30 * long * (2 * rng() - 1), back = (0.34 + 0.22 * rng()) * long + 0.012;
      rows.push([t + 0.04 * long, neck, 0, 0.6 * askew], [t + 0.24 * long, neck + 0.42 * (wide - neck), 0.55 * back, askew], [t + 0.40 * long, wide, back, askew], [t + 0.58 * long, neck + 0.74 * (wide - neck), 0.50 * back, askew], [t + 0.80 * long, neck + 0.32 * (wide - neck), 0.10 * back, 0.8 * askew]);
    } else rows.push([t + 0.05 * long, 0.15 + 0.13 * f, 0], [t + 0.34 * long, wide, 0.40 * long + 0.02], [t + 0.72 * long, 0.30 + 0.30 * f, 0]);
  }
  if (palm) rows.push([0.785, 0.30, 0], [0.815, 0.64, 0.030], [0.845, 0.88, 0.034], [0.885, 0.80, 0.016], [0.93, 0.56, 0], [0.97, 0.28, 0]);
  else rows.push([0.79, 0.34, 0], [0.84, 0.86, 0.035], [0.93, 0.56, 0]);
  return rows;
}

/**
 * @param {Builder} b what the near mesh was built from, whose `weeds` say what grew where
 * @param {object} near the arrays of that mesh, graded
 * @param {(seed: number) => () => number} makeRng
 * @param {number} seed
 * @param {boolean} palm the nearest level, or the one round it
 * @param {(vertex: object) => number} put takes a vertex and gives its number
 * @param {number[]} index
 */
export function* growWeeds(b, near, makeRng, seed, palm, put, index) {
  const { position: P, normal: N, color: C } = near;
  for (let w = 0; w < b.weeds.length; w++) {
    const weed = b.weeds[w], rng = makeRng(seed + 6151 * w), both = () => 2 * rng() - 1, { first, sort, flat, tone } = weed;
    const gain = [0, 1, 2].map((k) => b.col[3 * first + k] ? C[3 * first + k] / b.col[3 * first + k] : 1), graded = tone.map((v, k) => v * gain[k]);
    // whose leaf it is: where its plant shuts, and where the ground is worn or whole enough for it
    const { root, cover = 0 } = b.details.find((d) => first >= d.start && first < d.end), kept = cover === 2 ? 255 : cover ? Math.round((cover + 1) * 100) + 1 : 0;
    let where = kept && 65536 * kept + 256 * Math.round((root[0] + 0.64) * 199) + Math.round((root[2] + 0.64) * 199);
    // the near mesh at a place on its leaf
    const flatAt = flat?.at(weed.curl), here = new Float64Array(9);
    const onFlat = (x, t) => {
      let best = -9, face = 0, f0 = 0, f1 = 0, f2 = 0;
      for (let i = 0; i < flat.faces.length; i += 3) {
        const [ax, ay] = flatAt[flat.faces[i]], [bx, by] = flatAt[flat.faces[i + 1]], [cx, cy] = flatAt[flat.faces[i + 2]], d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        const p = ((by - cy) * (x - cx) + (cx - bx) * (t - cy)) / d, q = ((cy - ay) * (x - cx) + (ax - cx) * (t - cy)) / d, r = 1 - p - q, least = Math.min(p, q, r);
        if (least > best) { best = least; face = i; f0 = p; f1 = q; f2 = r; }
      }
      f0 = Math.max(0, f0); f1 = Math.max(0, f1); f2 = Math.max(0, f2); const sum = f0 + f1 + f2, i0 = 3 * (first + flat.faces[face]), i1 = 3 * (first + flat.faces[face + 1]), i2 = 3 * (first + flat.faces[face + 2]);
      [P, N, C].forEach((A, j) => { for (let k = 0; k < 3; k++) here[3 * j + k] = (A[i0 + k] * f0 + A[i1 + k] * f1 + A[i2 + k] * f2) / sum; });
    };
    const vertex = (position, normal, edge, u, t, lot, colour, open) => put({ position, normal, edge, lot, colour, open, code: (400 + Math.round(200 * Math.min(1, Math.max(0, t)))) * 256 + 127 + Math.round(127 * u),
      lodPosition: here.slice(0, 3), lodNormal: here.slice(3, 6), lodColor: here.slice(6, 9), where });
    // One leaf. surface(x, t): the place x metres off its midrib, t along it; rows: [t, half width, how far back the edge is];
    // shut: where on the flat leaf it goes, of those that have no part of it
    const leaf = (surface, rows, half, kind, colour, { cols = 3, shut = null, to = null, notch = 0, light = 1, tip = true } = {}) => {
      const lot = 2 + WEEDS[kind] + (80 + Math.floor(3900 * rng())) / 4096, begin = [];
      const at = (x, t, u, on, wide) => {
        const e = 0.0008, p = surface(x, t), dx = surface(x + e, t).map((v, k) => v - p[k]), dt = surface(x, t + 0.015).map((v, k) => v - p[k]);
        if (shut) onFlat(shut[0], shut[1]); else if (to) onFlat(...to(on, t)); else onFlat(on * through(flat.wide, t), t);
        const open = Math.min(1.25, Math.max(0.16, here[7] / Math.max(1e-6, colour[1]) * light));
        return vertex(p, norm(cross(dx, dt)), norm(dx).map((v) => v * Math.max(wide, 0.00002)), u, t, lot, colour, open);
      };
      rows.forEach(([t, wide, back = 0, askew = 0]) => {
        if (wide <= 0) { begin.push([at(0, t, 0, 0, 0)]); return; }
        const row = []; for (let c = 0; c < cols; c++) { const u = 2 * c / (cols - 1) - 1; row.push(at(u * wide * half, t - back * Math.abs(u) ** 1.3 + askew * u, u, u, wide * half)); } begin.push(row);
      });
      if (tip) begin.push([at(0, 1 - notch, 0, 0, 0)]);
      for (let r = 0; r + 1 < begin.length; r++) {
        const l = begin[r], m = begin[r + 1];
        if (l.length === 1 && m.length === 1) continue;
        if (l.length === 1) for (let c = 0; c + 1 < m.length; c++) index.push(l[0], m[c + 1], m[c]);
        else if (m.length === 1) for (let c = 0; c + 1 < l.length; c++) index.push(l[c], l[c + 1], m[0]);
        else for (let c = 0; c + 1 < l.length; c++) index.push(l[c], l[c + 1], m[c + 1], l[c], m[c + 1], m[c]);
      }
    };
    // a stem: a strip that is as broad from wherever it is seen as it can be with two edges
    const stem = (curve, half, rows, colour, light, shut = [0, 0.3]) => leaf((x, t) => { const p = curve(t), q = curve(t + 0.01), s = norm([-(q[2] - p[2]), 0, q[0] - p[0]], [1, 0, 0]), roll = 0.6, y = norm(cross(s, [q[0] - p[0], q[1] - p[1], q[2] - p[2]])); return p.map((v, k) => v + x * (s[k] * roll + y[k] * 0.8)); },
      rows, half, 'stalk', colour, { cols: 2, shut, light, tip: false });

    if (sort === 'none') continue;
    if (sort === 'stem') { const { base: a, top: z, half } = weed, bow = 0.12 * both() * Math.hypot(z[0] - a[0], z[1] - a[1], z[2] - a[2]); stem((t) => [mix(a[0], z[0], t) + bow * Math.sin(3.1416 * t), mix(a[1], z[1], t), mix(a[2], z[2], t) + bow * Math.sin(3.1416 * t)], half * 0.75, palm ? [[0, 1], [0.35, 1], [0.7, 0.9], [1, 0.8]] : [[0, 1], [1, 0.9]], graded, 1, null); yield; continue; }
    if (sort === 'flower') {
      const { kind, base: a, centre, across: [e0, e1], radius } = weed, petals = weed.petals.map((v, k) => v * gain[k]), green = weed.stem.map((v, k) => v * gain[k]), rise = [0, 1, 2].map((k) => centre[k] - a[k]), plus = (p, ...parts) => p.map((v, k) => parts.reduce((sum, [d, f]) => sum + d[k] * f, v));
      for (let one = 0; one < 3; one++) {
        // open in the sun, half open and leaning, and one past its best
        where = 65536 * (250 + one) + where % 65536;
        const tall = [1, 0.70, 0.88][one] * (0.95 + 0.1 * rng()), way = rng() * TURN, lean = [0.16, 0.42, 0.62][one] * (0.7 + 0.6 * rng()), out = [Math.cos(way), 0, Math.sin(way)], c = plus(a, [rise, tall], [out, lean * rise[1] * 0.30]), f = norm(plus(weed.facing, [out, 1.5 * lean])), s = norm(cross(f, e1), e0), q = cross(s, f), size = radius * [1.05, 0.95, 1][one];
        stem((t) => { const g = t * t; return [mix(a[0], c[0], g * 0.75 + t * 0.25), mix(a[1], c[1], 1 - (1 - t) * (1 - t) * 0.35 - (1 - t) * 0.65), mix(a[2], c[2], g * 0.75 + t * 0.25)]; }, 0.0011, palm ? [[0, 1.1], [0.35, 1], [0.7, 0.9], [1, 1]] : [[0, 1.1], [1, 1]], green, 1, [0, 0]);
        const ring = (many, from, long, wide, raise, curve, turned, colour, sort, rows, share) => { for (let k = 0; k < many; k++) {
          const w = turned + (k + 0.35 * both()) * TURN / many, d = plus([0, 0, 0], [s, Math.cos(w)], [q, Math.sin(w)]), e = cross(f, d), l = size * long * (0.90 + 0.18 * rng()), h = raise + 0.12 * both(), half = size * wide, twist = 0.5 * both(), home = k / many * TURN;
          leaf((x, t) => { const g = h - curve * t, r = from * size + l * t * Math.cos(h - 0.5 * curve * t), z = l * t * Math.sin(h - 0.5 * curve * t); return plus(c, [d, r - x * x / half * 0.25 * Math.sin(g)], [e, x], [f, z + x * twist * t + x * x / half * 0.25]); }, rows, half, sort, colour, { cols: 2, to: (u, t) => [Math.cos(home + u * 3.1416 / many) * mix(share[0], share[1], t), Math.sin(home + u * 3.1416 / many) * mix(share[0], share[1], t)] });
        } };
        const strap = palm ? [[0, 0.42], [0.45, 0.94], [0.86, 0.92]] : [[0, 0.5], [0.75, 1]];
        // its heart: a low dome, or none to speak of where it is all petals
        const dome = (wide, high, colour) => {
          const n = palm ? 9 : 5, round = (palm ? [[1, 0], [0.72, 0.62]] : [[1, 0]]).map(([r, l]) => Array.from({ length: n + 1 }, (_, i) => {
            const w = i / n * TURN, d = plus([0, 0, 0], [s, Math.cos(w)], [q, Math.sin(w)]); onFlat(0.35 * r * Math.cos(w), 0.35 * r * Math.sin(w));
            return vertex(plus(c, [d, wide * size * r], [f, size * high * (l + 0.02)]), norm(plus(f, [d, 1.6 * r])), cross(f, d).map((v) => v * 0.001), 2 * i / n - 1, r, 2 + WEEDS.heart + 0.5, colour, 1);
          }));
          onFlat(0, 0); const top = vertex(plus(c, [f, size * high]), f, s.map((v) => v * 0.001), 0, 0, 2 + WEEDS.heart + 0.5, colour, 1), [low, high_ = low] = round;
          for (let i = 0; i < n; i++) { if (palm) index.push(low[i], low[i + 1], high_[i + 1], low[i], high_[i + 1], high_[i]); index.push(high_[i], high_[i + 1], top); }
        };
        if (kind === 'daisy') {
          const open = [0.12, 0.95, -0.12][one];
          ring(palm ? 17 : 9, 0.26, 0.84, palm ? 0.125 : 0.23, open, [0.35, -0.35, 0.55][one], 0, petals, 'petal', strap, [0.2, 1]);
          dome([0.33, 0.24, 0.35][one], [0.24, 0.30, 0.34][one], graded);
        } else if (kind === 'dandelion') {
          const shut = one === 1 ? 0.85 : 0;
          ring(palm ? 17 : 8, 0.08, 0.98, palm ? 0.095 : 0.2, 0.10 + shut, 0.25 - 0.4 * shut, 0, petals, 'petal', strap, [0.1, 1]);
          ring(palm ? 13 : 6, 0.05, 0.74, palm ? 0.09 : 0.18, 0.45 + 0.7 * shut, 0.2, 0.2, petals, 'petal', palm ? strap.slice(0, 2) : strap.slice(1), [0, 0.7]);
          if (palm) ring(8, 0.02, 0.46, 0.085, 0.95 + 0.3 * shut, 0, 0.5, graded, 'petal', [[0, 0.6], [0.6, 1]], [0, 0.4]);
        } else {
          for (const [many, from, high] of palm ? [[5, 0.0, 1.40], [10, 0.03, 1.02], [14, 0.06, 0.62], [15, 0.07, 0.22], [12, 0.06, -0.18]] : [[5, 0, 1.2], [7, 0.12, 0.3]]) ring(many, from, 0.90, palm ? 0.165 : 0.30, high, 0.10, 3 * high, high < [0, -9, 0.5][one] ? petals.map((v, k) => v * [0.42, 0.30, 0.17][k]) : high > 1 ? petals.map((v, k) => v * [0.86, 0.92, 0.80][k]) : petals, 'petal', palm ? [[0.52, 0.74], [0.90, 1]] : [[0.3, 0.7], [0.85, 1]], [0, 1]);
        }
        if (kind === 'clover') dome(0.70, 0.74, petals.map((v, k) => v * [0.66, 0.72, 0.52][k]));
        // the green cup it sits in
        if (palm) ring(6, 0.02, 0.36, 0.17, -0.25 + (one === 1 ? 0.7 : 0), -0.5, 0.3, green, 'stalk', [[0, 0.8], [0.5, 1]], [0, 0.3]);
      }
      yield; continue;
    }
    if (sort === 'straw') { const [a, m, z] = weed.points, way = 0.02 * both(); leaf((x, t) => [0, 1, 2].map((k) => (1 - t) * (1 - t) * a[k] + 2 * t * (1 - t) * (m[k] * 1.5 - (a[k] + z[k]) * 0.25) + t * t * z[k] + (k === 1 ? -0.4 * Math.abs(x) : x * weed.edge[k]) + (k === 1 ? 0 : way * weed.edge[k] * Math.sin(5 * t))), (palm ? [0, 0.3, 0.6] : [0, 0.5]).map((t) => [t, t ? 1 - 0.4 * t : 0.7]), weed.half, 'stalk', graded, { cols: 2 }); yield; continue; }
    const { base, angle, lift, curl } = weed, shrunk = sort === 'litter' ? 0.72 + 0.2 * rng() : 1, length = weed.length * shrunk, width = weed.width * shrunk, axis = [Math.cos(angle), 0, Math.sin(angle)], side = [-axis[2], 0, axis[0]];
    const bites = rng() > 0.62 ? 0.30 + 0.5 * rng() : -1;   // (a caterpillar has been at one leaf in three)
    const bitten = ([t, wide, back, askew]) => [t, wide * (Math.abs(t - bites) < (palm ? 0.045 : 0.07) ? 0.62 : 1), back, askew];

    if (sort === 'plantain' || sort === 'dandelion' || sort === 'litter') {
      const dry = sort === 'litter', half = sort === 'dandelion' ? Math.min(0.46 * width, 0.165 * length) : 0.5 * width * (dry ? 1 : 1.04), roll = (dry ? 0.7 : 0.45) * both(), sway = 0.10 * both() * length, wave = (dry ? 0.10 : 0.13) * width * (0.5 + rng()), phase = rng() * TURN, beat = 11 + 7 * rng(), up = (dry ? 0.9 * (0.3 + rng()) : 0.42) * (rng() > 0.2 ? 1 : -0.6), droop = dry ? 0 : (0.18 + 0.35 * rng()) * length;
      const surface = (x, t) => {
        const q = x / half, h = Math.sin(t * (2.47 - 0.44 * curl)) * lift - droop * t * t * t * 0.4, tilt = roll * t, off = x * Math.cos(tilt) + sway * t * t + curl * t * t * 0.21 * width;
        const z = x * Math.sin(tilt) + half * up * q * q * (1 - 0.55 * t) + wave * q * q * Math.sin(beat * t + phase + 1.3 * q) * smooth(0.15, 0.45, t);
        return [base[0] + axis[0] * length * t + side[0] * off, Math.max(base[1] + h + z, 0.002), base[2] + axis[2] * length * t + side[2] * off];
      };
      const rows = sort === 'dandelion' ? teeth(palm ? 5 : 3, rng, palm) : (palm ? dry ? [0, 0.09, 0.16, 0.26, 0.38, 0.50, 0.62, 0.73, 0.83, 0.92] : [0, 0.13, 0.21, 0.27, 0.34, 0.42, 0.50, 0.58, 0.66, 0.74, 0.82, 0.89, 0.95] : dry ? [0, 0.12, 0.21, 0.33, 0.47, 0.61, 0.75, 0.88] : [0, 0.24, 0.42, 0.66, 0.87]).map((t) => bitten([t, OUTLINE[sort](t) * (dry ? 1 + 0.16 * both() * smooth(0.1, 0.3, t) : 1)]));
      leaf(surface, rows, half, sort, graded, { cols: palm ? 5 : sort === 'plantain' ? 3 : 2 });
    } else {
      // three leaflets at the head of a stalk, or a sprig of a pair and one more: small leaves for one broad one
      const three = sort === 'trefoil', lobe = weed.lobe, at = lobe ? 0 : three ? 0.42 : 0.40, high = lobe ? 0 : lift * 1.15 + 0.010 + 0.012 * rng(), head = lobe ? weed.top : [base[0] + axis[0] * length * at, base[1] + high, base[2] + axis[2] * length * at], size = lobe ? length * 1.02 : length * (three ? 0.43 + 0.07 * both() : 0.52);
      const lean = [0.30 * both(), 0.30 * both()], turn = 0.5 * both();
      if (!lobe) stem((t) => [mix(base[0], head[0], t), mix(base[1] - 0.004, head[1], Math.sin(t * 1.5708)), mix(base[2], head[2], t)], palm ? 0.0009 : 0.0012, palm ? [[0, 1], [0.5, 0.9], [1, 0.8]] : [[0, 1], [1, 0.8]], graded.map((v, k) => v * [1.05, 0.88, 0.8][k]), 0.8);
      for (let k = 0; k < (lobe ? 1 : 3); k++) {
        const way = lobe ? angle : angle + (three ? turn + k * TURN / 3 + 0.16 * both() : k ? (k === 1 ? 1.15 : -1.15) + 0.25 * both() : 0.2 * both()), a = [Math.cos(way), 0, Math.sin(way)], s = [-a[2], 0, a[0]], own = size * (three ? 1 : k ? 0.80 : 1) * (0.9 + 0.2 * rng()), half = own * (three ? 0.43 : 0.32), fold = (three ? 0.30 : 0.36) + 0.22 * rng(), rise = (three ? 0.16 : 0.34) * (0.4 + rng()), fall = 0.35 + 0.5 * rng(), start = three ? 0.0012 : 0.003, phase = rng() * TURN;
        const surface = (x, t) => {
          const q = x / half, along = start + own * t, y = own * (rise * t - fall * 0.5 * t * t) + Math.abs(x) * fold * (1 - 0.4 * t) + (three ? 0.03 : 0.06) * own * q * q * Math.sin(9 * t + phase + 2 * q), px = a[0] * along + s[0] * x, pz = a[2] * along + s[2] * x;
          return [head[0] + px, Math.max(head[1] + y + px * lean[0] + pz * lean[1], 0.002), head[2] + pz];
        };
        const rows = (palm ? three ? [0, 0.30, 0.62, 0.86] : [0, 0.22, 0.48, 0.74] : three ? [0, 0.52] : [0, 0.15, 0.44, 0.77]).map((t) => [t, t ? OUTLINE[sort](t) : 0]);
        if (three) rows.push([0.985, palm ? 0.46 : 0.62, 0]);
        leaf(surface, rows, half, sort, graded, { cols: palm || three ? 3 : 2, shut: k ? [0, 0.42] : null, notch: three ? 0.055 : 0 });
      }
    }
    yield;
  }
}
