// One plant as voxels, at sizes from `size` metres up by doublings: what a tree is
// drawn from when its leaves are smaller than a pixel (voxel-trees.js). Plain
// data in and out, so that a worker can do it.
//
// The mesh is sampled all over. A cell keeps what the samples in it are like and
// how much of its square they cover seen along each axis, so that a voxel can be
// drawn as large as the leaves it stands for: a crown keeps its gaps however few
// voxels are left of it. A coarse cell is told by its finest ones, those that can
// be seen counting for most: what stands deep in a crown is dark, and nobody
// sees it.
//
// A record is four words:
//   0  where its leaves are, in the plant's box: x 10, y 12, z 10 bits
//   1  how much of its square they cover, from the side 6 and from above 6 bits;
//      how much of it is leaf 4
//   2  its normal as an octahedron 8 + 8; the roots of its colour 5 6 5
//   3  how far its normals agree 5; what light comes to it through the rest of
//      the plant from the six sides, roots, 4 each; the scale of its colour 3
// Of the records of a batch the first two words come first, then the other two: whoever puts them on the screen has no use for those.
export const BATCH = 64;          // records that are drawn together
const HIDDEN = 0.02;              // a voxel of which no more than that share shows from anywhere is left out
// Twenty-six ways out of a cell, along which the light is followed
const WAYS = [];
for (let y = 1; y >= -1; y--) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (x || y || z) { const l = Math.hypot(x, y, z); WAYS.push([x / l, y / l, z / l]); }
// what each of those tells of a side: [way, share], ...
const SIDES = [0, 1, 2, 3, 4, 5].map((f) => { const w = WAYS.map((d) => { const k = d[f >> 1] * (f & 1 ? -1 : 1); return k > 0.55 ? k * k : 0; }), sum = w.reduce((a, b) => a + b, 0); return w.map((x, i) => [i, x / sum]).filter(([, x]) => x); });
const told = (shares, light) => { let sum = 0; for (let i = 0; i < shares.length; i++) sum += shares[i][1] * light[shares[i][0]]; return sum; };

const mix = (x) => { x = Math.imul(x ^ x >>> 16, 0x7feb352d); x = Math.imul(x ^ x >>> 15, 0x846ca68b); return (x ^ x >>> 16) >>> 0; };
const lot = (seed, lane) => (mix((seed + Math.imul(lane, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const bits = (x, n) => Math.round(clamp(x, 0, 1) * ((1 << n) - 1));
const STRIDE = 11;                // of what is summed up in a cell: area, normal, colour, leaf, middle

/**
 * @param mesh    { position, normal, uv, color, index }, uv.x below 0 on wood
 * @param leaves  { data, n, m }: linear colour and cover of the leaves' atlas, n texels across and m down
 * @param size    metres to a cell of the finest level
 * @param step    metres between two samples of the mesh
 * @param fine    squares to a side of a finest cell, by which its cover is told
 * @param scatter how far a voxel is moved from the middle of its leaves toward one of them, picked by
 *                lot: all in the middles of their cells they stand in rows, and a crown seen along a row is a comb
 * @returns { size, origin, box, height, levels: [{ size, count, batches, first }], records, bounds }, the batches of all levels in one row
 */
export function bakeVoxels({ position, normal, uv, color, index }, { data: texels, n: across, m: down = across }, { size = 0.25, levels = 6, step = 0.18 * size, fine = 6, scatter = 0.35 } = {}) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], FACE = fine * fine;
  for (let i = 0; i < position.length; i++) { const k = i % 3; if (position[i] < lo[k]) lo[k] = position[i]; if (position[i] > hi[k]) hi[k] = position[i]; }
  const round = 1 << levels - 1, dims = lo.map((v, k) => Math.ceil((hi[k] - v) / (size * round) + 1e-6) * round), origin = lo.map((v, k) => (v + hi[k] - dims[k] * size) / 2);
  origin[1] = Math.min(lo[1], 0) - 0.01; dims[1] = Math.ceil((hi[1] - origin[1]) / (size * round)) * round;
  const [X, Y, Z] = dims, box = dims.map((d) => d * size), where = new Int32Array(X * Y * Z).fill(-1);

  // What each cell with anything in it holds, and how full its squares are along x, y and z
  let room = 1 << 15, count = 0, sums = new Float64Array(room * STRIDE), full = new Float32Array(room * FACE * 3), cells = new Int32Array(room);
  const slotOf = (c) => {
    if (count === room) { const grown = (a) => { const b = new a.constructor(a.length * 2); b.set(a); return b; }; room *= 2; sums = grown(sums); full = grown(full); cells = grown(cells); }
    cells[count] = c; return where[c] = count++;
  };
  const scale = 1 / size, [ox, oy, oz] = origin.map((v) => v * scale), right = across - 1, bottom = down - 1;
  for (let t = 0; t < index.length; t += 3) {
    // (in cells from the corner of the box)
    const ia = index[t], ib = index[t + 1], ic = index[t + 2], a = ia * 3, b = ib * 3, c = ic * 3, ax = position[a] * scale - ox, ay = position[a + 1] * scale - oy, az = position[a + 2] * scale - oz;
    const ex = position[b] * scale - ox - ax, ey = position[b + 1] * scale - oy - ay, ez = position[b + 2] * scale - oz - az, fx = position[c] * scale - ox - ax, fy = position[c + 1] * scale - oy - ay, fz = position[c + 2] * scale - oz - az;
    const hx = ey * fz - ez * fy, hy = ez * fx - ex * fz, hz = ex * fy - ey * fx, twice = Math.sqrt(hx * hx + hy * hy + hz * hz); if (!(twice > 1e-9)) continue;
    const longest = Math.sqrt(Math.max(ex * ex + ey * ey + ez * ez, fx * fx + fy * fy + fz * fz, (ex - fx) ** 2 + (ey - fy) ** 2 + (ez - fz) ** 2)) * size, n = clamp(Math.ceil(longest / step), 1, 400), q = 1 / n;
    // what one sample is of the whole, and of a square what it hides seen along each axis
    const each = 0.5 * twice * q * q, hide = 0.5 * FACE * q * q, wx = Math.abs(hx) * hide, wy = Math.abs(hy) * hide, wz = Math.abs(hz) * hide, leaf = uv[ia * 2] >= 0;
    const s0 = uv[ia * 2] * across, s1 = uv[ib * 2] * across - s0, s2 = uv[ic * 2] * across - s0, p0 = uv[ia * 2 + 1] * down, p1 = uv[ib * 2 + 1] * down - p0, p2 = uv[ic * 2 + 1] * down - p0;
    const nx0 = normal[a], ny0 = normal[a + 1], nz0 = normal[a + 2], nx1 = normal[b] - nx0, ny1 = normal[b + 1] - ny0, nz1 = normal[b + 2] - nz0, nx2 = normal[c] - nx0, ny2 = normal[c + 1] - ny0, nz2 = normal[c + 2] - nz0;
    const r0 = color[a], g0 = color[a + 1], b0 = color[a + 2], r1 = color[b] - r0, g1 = color[b + 1] - g0, b1 = color[b + 2] - b0, r2 = color[c] - r0, g2 = color[c + 1] - g0, b2 = color[c + 2] - b0;
    for (let k = 1; k < 3; k++) for (let i = 0; i <= n - k; i++) {
      const v = (i + k / 3) * q, most = n - i - k;
      for (let j = 0; j <= most; j++) {
        const w = (j + k / 3) * q; let cover = 1, r = r0 + v * r1 + w * r2, g = g0 + v * g1 + w * g2, bl = b0 + v * b1 + w * b2;
        if (leaf) {
          const s = s0 + v * s1 + w * s2 | 0, p = p0 + v * p1 + w * p2 | 0, o = ((p > bottom ? bottom : p) * across + (s > right ? right : s)) * 4; cover = texels[o + 3]; if (!(cover >= 0.02)) continue;
          r *= texels[o]; g *= texels[o + 1]; bl *= texels[o + 2];
        }
        const px = ax + v * ex + w * fx, py = ay + v * ey + w * fy, pz = az + v * ez + w * fz, cx = px | 0, cy = py | 0, cz = pz | 0; if (cx >= X || cy >= Y || cz >= Z) continue;
        const at = (cz * Y + cy) * X + cx; let s = where[at]; if (s < 0) s = slotOf(at);
        const nx = nx0 + v * nx1 + w * nx2, ny = ny0 + v * ny1 + w * ny2, nz = nz0 + v * nz1 + w * nz2, bit = each * cover, one = bit / Math.sqrt(nx * nx + ny * ny + nz * nz + 1e-12), o = s * STRIDE, m = s * FACE * 3;
        sums[o] += bit; sums[o + 1] += nx * one; sums[o + 2] += ny * one; sums[o + 3] += nz * one; sums[o + 4] += r * bit; sums[o + 5] += g * bit; sums[o + 6] += bl * bit; if (leaf) sums[o + 7] += bit;
        sums[o + 8] += px * bit; sums[o + 9] += py * bit; sums[o + 10] += pz * bit;
        const qx = (px - cx) * fine | 0, qy = (py - cy) * fine | 0, qz = (pz - cz) * fine | 0; full[m + qz * fine + qy] += wx * cover; full[m + FACE + qz * fine + qx] += wy * cover; full[m + 2 * FACE + qy * fine + qx] += wz * cover;
      }
    }
  }
  const flat = new Float32Array(count * 3), deep = new Float32Array(count * 3);
  for (let s = 0; s < count * 3; s++) { let sum = 0; for (let i = s * FACE, end = i + FACE; i < end; i++) { if (full[i] > 1) full[i] = 1; sum += full[i]; } flat[s] = sum / FACE; deep[s] = -Math.log(1 - Math.min(0.985, sum / FACE)); }

  // How much of the light from each way comes to each cell: through what stands in the next cell that way, and behind that
  const ways = WAYS.length, lit = new Float32Array(count * ways), seen = new Float32Array(count), thick = new Float32Array(X * Y * Z), behind = new Float32Array(X * Y * Z);
  for (let w = 0; w < ways; w++) {
    const [dx, dy, dz] = WAYS[w], sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz), far = Math.sqrt(sx * sx + sy * sy + sz * sz), kx = dx * dx * far, ky = dy * dy * far, kz = dz * dz * far, hop = (sz * Y + sy) * X + sx, back = sx > 0 ? -1 : 1, up = dy >= -0.01;
    for (let s = 0; s < count; s++) thick[cells[s]] = deep[s * 3] * kx + deep[s * 3 + 1] * ky + deep[s * 3 + 2] * kz;
    for (let i = 0; i < Z; i++) for (let j = 0; j < Y; j++) {
      const z = sz > 0 ? Z - 1 - i : i, y = sy > 0 ? Y - 1 - j : j, row = (z * Y + y) * X; if ((sz && !i) || (sy && !j)) { behind.fill(0, row, row + X); continue; }
      let c = row + (sx > 0 ? X - 1 : 0), k = 0; if (sx) { behind[c] = 0; c += back; k = 1; } for (; k < X; k++, c += back) behind[c] = behind[c + hop] + thick[c + hop];
    }
    for (let s = 0; s < count; s++) { const c = cells[s], through = lit[s * ways + w] = Math.exp(-behind[c] - 0.5 * thick[c]); if (up) seen[s] += through / 17; }
  }

  const all = Array.from({ length: levels }, (_, level) => levelOf(level)), total = all.reduce((sum, l) => sum + l.batches, 0), records = new Uint32Array(total * BATCH * 4), bounds = new Uint32Array(total), made = { size, origin, box, height: hi[1], levels: [], records, bounds }; let first = 0;
  all.forEach((l, level) => { made.levels.push({ size: size * (1 << level), count: l.count, batches: l.batches, first }); bounds.set(l.bounds, first);
    for (let i = 0; i < l.batches * BATCH; i++) { const to = (first * BATCH + i - i % BATCH) * 4 + i % BATCH * 2; for (const [k, at] of [to, to + 1, to + 2 * BATCH, to + 2 * BATCH + 1].entries()) records[at] = l.records[i * 4 + k]; }
    first += l.batches; });
  return made;

  // The records of one level, in their batches
  function levelOf(level) {
    const side = 1 << level, W = X >> level, H = Y >> level, span = side * fine, cell = size * side, head = new Int32Array(W * H * (Z >> level)).fill(-1), next = new Int32Array(count), keys = [];
    for (let s = 0; s < count; s++) { const c = cells[s], z = c / (X * Y) | 0, y = (c / X | 0) % Y, key = ((z >> level) * H + (y >> level)) * W + (c % X >> level); if (head[key] < 0) keys.push(key); next[s] = head[key]; head[key] = s; }
    const wall = new Float32Array(span * span), shows = new Float32Array(ways), mean = new Float64Array(STRIDE), cover = [0, 0, 0], out = new Uint32Array(Math.ceil(keys.length / BATCH) * BATCH * 4); let found = 0;
    for (const key of keys) {
      const list = head[key]; let whole = 0, pick = list; shows.fill(0); mean.fill(0);
      for (let s = list; s >= 0; s = next[s]) {
        const k = 0.02 + seen[s], w = sums[s * STRIDE] * k; whole += w; if (lot(s, 40 + level) * whole < w) pick = s;
        for (let i = 1; i < STRIDE; i++) mean[i] += sums[s * STRIDE + i] * k; for (let v = 0; v < ways; v++) shows[v] += lit[s * ways + v] * w;
      }
      for (let i = 1; i < STRIDE; i++) mean[i] /= whole; for (let v = 0; v < ways; v++) shows[v] /= whole;
      if (!shows.some((share) => share > HIDDEN)) continue;
      for (let axis = 0; axis < 3; axis++) {
        if (!level) { cover[axis] = flat[list * 3 + axis]; continue; }
        wall.fill(1); let open = 0;
        for (let s = list; s >= 0; s = next[s]) {
          const c = cells[s], x = c % X & side - 1, y = (c / X | 0) % Y & side - 1, z = (c / (X * Y) | 0) & side - 1, along = (axis ? x : y) * fine, down_ = (axis === 2 ? y : z) * fine; let from = (s * 3 + axis) * FACE;
          for (let j = 0; j < fine; j++) { const to = (down_ + j) * span + along; for (let i = 0; i < fine; i++) wall[to + i] *= 1 - full[from++]; }
        }
        for (let i = 0; i < wall.length; i++) open += wall[i]; cover[axis] = 1 - open / wall.length;
      }
      // toward one of its leaves, but no further out of its cell than it is small
      const slack = (1 - Math.sqrt((cover[0] + cover[1] + cover[2]) / 3)) * side / 2, place = [0, 1, 2].map((k) => {
        const m = mean[8 + k], corner = k === 0 ? key % W : k === 1 ? (key / W | 0) % H : key / (W * H) | 0, one = level ? sums[pick * STRIDE + 8 + k] / sums[pick * STRIDE] : m + (lot(key, 80 + k) - 0.5) * 2 * slack, centre = (corner + 0.5) * side;
        return clamp(m + (one - m) * scatter, centre - slack, centre + slack) / dims[k];
      });
      writeRecord(out, found++ * 4, place, cover, mean, shows);
    }
    // Those near each other go into a batch, and it is told where they are: x, y and z of the middle in the box and how far
    // they reach from there, over half its longest way through, 8 bits each.
    const batches = Math.ceil(found / BATCH), order = new Float64Array(found), records = new Uint32Array(batches * BATCH * 4), bounds = new Uint32Array(batches), half = Math.hypot(...box) / 2;
    for (let i = 0; i < found; i++) { const at = out[i * 4]; let key = 0; for (let b = 9; b >= 0; b--) key = key * 8 + ((at >>> b & 1) << 2 | (at >>> b + 12 & 1) << 1 | at >>> b + 22 & 1); order[i] = key * 2 ** 22 + i; }
    order.sort(); for (let i = 0; i < found; i++) { const from = order[i] % 2 ** 22 * 4; records.set(out.subarray(from, from + 4), i * 4); }
    for (let b = 0; b < batches; b++) {
      const lo_ = [2, 2, 2], hi_ = [-1, -1, -1], at = (i, k) => (records[i * 4] >>> [0, 10, 22][k] & [1023, 4095, 1023][k]) / [1023, 4095, 1023][k], end = Math.min(found, (b + 1) * BATCH); let far = 0;
      for (let i = b * BATCH; i < end; i++) for (let k = 0; k < 3; k++) { lo_[k] = Math.min(lo_[k], at(i, k)); hi_[k] = Math.max(hi_[k], at(i, k)); }
      const middle = lo_.map((v, k) => Math.round((v + hi_[k]) / 2 * 255)); for (let i = b * BATCH; i < end; i++) far = Math.max(far, Math.hypot(...middle.map((m, k) => (at(i, k) - m / 255) * box[k])));
      bounds[b] = middle[0] | middle[1] << 8 | middle[2] << 16 | Math.min(255, Math.ceil((far + 0.87 * cell) / half * 255)) << 24;
    }
    return { count: found, batches, records, bounds };
  }
}

function writeRecord(out, at, place, cover, mean, shows) {
  const [, nx, ny, nz, r, g, b, leaf] = mean, sum = Math.max(1e-9, Math.abs(nx) + Math.abs(ny) + Math.abs(nz)); let u = nx / sum, v = ny / sum; if (nz < 0) [u, v] = [(1 - Math.abs(v)) * (u >= 0 ? 1 : -1), (1 - Math.abs(u)) * (v >= 0 ? 1 : -1)];
  const scale = clamp(Math.ceil(Math.log2(Math.max(r, g, b, 1e-5) / 0.6) + 6), 0, 7), most = 0.6 * 2 ** (scale - 6); let sides = 0;
  for (let f = 0; f < 6; f++) sides |= bits(Math.sqrt(told(SIDES[f], shows)), 4) << 5 + 4 * f;
  out[at] = bits(place[0], 10) | bits(place[1], 12) << 10 | bits(place[2], 10) << 22;
  out[at + 1] = Math.max(1, bits((cover[0] + cover[2]) / 2, 6)) | Math.max(1, bits(cover[1], 6)) << 6 | bits(leaf, 4) << 12;
  out[at + 2] = bits(u * 0.5 + 0.5, 8) | bits(v * 0.5 + 0.5, 8) << 8 | bits(Math.sqrt(r / most), 5) << 16 | bits(Math.sqrt(g / most), 6) << 21 | bits(Math.sqrt(b / most), 5) << 27;
  out[at + 3] = bits(Math.hypot(nx, ny, nz), 5) | sides | scale << 29;
}
