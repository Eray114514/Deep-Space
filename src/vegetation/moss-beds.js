// Where moss has hold of a thing: places strewn over its skin, so many to a
// square metre whatever its triangles are, gathered in patches half a metre wide.
// The places of a patch come in no order, so that the first so many of them are a
// thinner sward of the same shape: that is how it goes to nothing far off.
//
// Nothing here knows of a graphics card. The one who draws the shoots
// (webgpu/world/moss-shoots.js) sends the words on as they are.

/** The places of one run at most, and the words of one: where it is, ten bits an axis, and how much of a scan's own moss is there, two; which way the skin faces, eight and eight, and the colour of that moss, 565. */
export const BED_RUN = 256, BED_WORDS = 2;
/** Metres from the middle of a patch to the furthest a place can lie from it, along each axis. */
export const BED_SPAN = 0.5;
const CELL = 0.5, PAUSE = 2500;

const scramble = (n) => { let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; };
const word = (v) => Math.min(1023, Math.max(0, Math.round((v / BED_SPAN * 0.5 + 0.5) * 1023)));
const linear = (v) => ((v / 255 + 0.055) / 1.055) ** 2.4; const byte = (v) => Math.min(255, Math.max(0, Math.round((v * 0.5 + 0.5) * 255)));

// How much of a colour (as a picture has it, 0 to 255) is moss: greener than it is red and blue by the half
export const mossiness = (r, g, b) => { const t = Math.min(1, Math.max(0, ((g - 0.5 * (r + b)) / Math.max(30, r + g + b) - 0.035) / 0.085)); return t * t * (3 - 2 * t); };
/** The colours of a scan, small: what was mossy when it was photographed is to have shoots. */
export async function mossPicture(image, size = 512) {
  if (typeof OffscreenCanvas === 'undefined' || !(image?.width > 0)) return null; const small = await createImageBitmap(image, { resizeWidth: size, resizeHeight: size, resizeQuality: 'medium' });
  const canvas = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true }); canvas.drawImage(small, 0, 0); small.close(); const { data } = canvas.getImageData(0, 0, size, size);
  let some = 0; for (let i = 0; i < data.length; i += 4) some += mossiness(data[i], data[i + 1], data[i + 2]); return some > 0.004 * size * size ? { data, size } : null;
}

/** 1 where the shoots themselves are drawn: the bark under them is then as dark as the foot of a sward is. */
export const mossShown = { value: 0 };
/** The light from the sky and from the ground that bark has on top of the lamps, and how much of it: moss on a bole is lit as the bole is. */
export const barkLight = { sky: [0.42, 0.60, 0.86], ground: [0.18, 0.22, 0.12], share: 0.16 };
/** The colour of moss on a world's trees, and in w how much of it they have. */
export function treeMoss(planet, out, otherwise = { r: 0.06, g: 0.08, b: 0.03 }) {
  const canopy = planet.floraPal?.canopy || otherwise, light = Math.max(1e-3, 0.2126 * canopy.r + 0.7152 * canopy.g + 0.0722 * canopy.b) / 0.075;
  return out.set(canopy.r / light * 1.05, canopy.g / light, canopy.b / light * 0.6, planet.type === 'lush' || planet.type === 'ocean' ? 0.75 : 0.3);
}

// (what is over one's head is never so near)
const LOFTY = 2.2, FEWER = 0.4;

/** Square metres of what strewBed strews: of a tree its bark alone, for its leaves are many times as much */
export function bedArea({ position: P, index: I, uv: U }, { scale: [sx, sy, sz], from = -Infinity, to = Infinity, wood = false }) {
  const corners = (I ? I.length : P.length / 3) - 2; let area = 0;
  for (let t = 0; t < corners; t += 3) {
    const a = I ? I[t] : t, b = I ? I[t + 1] : t + 1, c = I ? I[t + 2] : t + 2;
    if (U && U[2 * a] < -50 || wood && !(U[2 * a] < 0 && U[2 * a] >= -8 && U[2 * b] < 0 && U[2 * c] < 0)) continue;
    const ay = P[3 * a + 1] * sy, by = P[3 * b + 1] * sy, cy = P[3 * c + 1] * sy, low = Math.min(ay, by, cy), high = Math.max(ay, by, cy); if (high < from || low > to) continue;
    const ax = P[3 * a] * sx, az = P[3 * a + 2] * sz, ex = P[3 * b] * sx - ax, ey = by - ay, ez = P[3 * b + 2] * sz - az, fx = P[3 * c] * sx - ax, fy = cy - ay, fz = P[3 * c + 2] * sz - az;
    // (of a long one that reaches out of the heights asked for, about so much is within them)
    area += 0.5 * Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx) * (low > LOFTY ? FEWER : 1) * (Math.min(high, to) - Math.max(low, from) + 1e-3) / (high - low + 1e-3);
  }
  return area;
}

/**
 * Strew a mesh. It pauses (yields) every few thousand places, and returns
 * { words, patches: [{ x, y, z, r, first, count, nx, ny, nz, wide }] }: the middle
 * and the reach of each in metres, its mean way of facing and how far the ways in
 * it stray from that (the cosine).
 * @param {{ position, normal, index, uv }} mesh  arrays of three (uv: two) numbers to a point
 * @param {{ scale: number[], per: number, from?: number, to?: number, wood?: boolean }} how
 *   scale: metres to a unit along each axis; per: places to a square metre; from, to:
 *   between which heights in metres; wood: only what has a u below nothing (procgen's bark);
 *   picture, mean: of a scan, its colours (mossPicture) and the mean of them, linear
 */
export function* strewBed({ position: P, normal: N, index: I, uv: U }, { scale: [sx, sy, sz], per, from = -Infinity, to = Infinity, wood = false, picture = null, mean = [0.2, 0.2, 0.2] }) {
  let room = 8192, n = 0, X = new Float32Array(3 * room), D = new Float32Array(3 * room), C = new Uint32Array(room), carry = 0.5, seen = 0, last = 0;
  const cells = new Map(), of = []; const corners = (I ? I.length : P.length / 3) - 2;
  for (let t = 0; t < corners; t += 3) {
    const a = I ? I[t] : t, b = I ? I[t + 1] : t + 1, c = I ? I[t + 2] : t + 2;
    if (++seen - last > 4 * PAUSE) { last = seen; yield; }
    if (U && U[2 * a] < -50) continue;   // (what a stone lays on the ground about it: rock-distance.js, and a plate of roots)
    if (wood && !(U[2 * a] < 0 && U[2 * a] >= -8 && U[2 * b] < 0 && U[2 * c] < 0)) continue;
    const ay = P[3 * a + 1] * sy, by = P[3 * b + 1] * sy, cy = P[3 * c + 1] * sy;
    if (Math.max(ay, by, cy) < from || Math.min(ay, by, cy) > to) continue;
    const ax = P[3 * a] * sx, az = P[3 * a + 2] * sz, ex = P[3 * b] * sx - ax, ey = by - ay, ez = P[3 * b + 2] * sz - az, fx = P[3 * c] * sx - ax, fy = cy - ay, fz = P[3 * c + 2] * sz - az;
    const kx = ey * fz - ez * fy, ky = ez * fx - ex * fz, kz = ex * fy - ey * fx; carry += 0.5 * Math.hypot(kx, ky, kz) * per * (Math.min(ay, by, cy) > LOFTY ? FEWER : 1);
    let many = Math.floor(carry); carry -= many; if (!many) continue;
    const start = scramble(t + 1); let turn = 0;
    for (; many > 0; many--, turn++) {
      // (a sequence that fills a square evenly, folded into the triangle)
      let u = (start / 4294967296 + turn * 0.7548776662466927) % 1, v = ((start * 7919 >>> 0) / 4294967296 + turn * 0.5698402909980532) % 1; if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const y = ay + ey * u + fy * v; if (y < from || y > to) continue;
      if (n === room) { room *= 2; const x = new Float32Array(3 * room), d = new Float32Array(3 * room), c = new Uint32Array(room); x.set(X); d.set(D); c.set(C); X = x; D = d; C = c; }
      const w = 1 - u - v, x = ax + ex * u + fx * v, z = az + ez * u + fz * v, o = 3 * n;
      let dx = (N[3 * a] * w + N[3 * b] * u + N[3 * c] * v) / sx, dy = (N[3 * a + 1] * w + N[3 * b + 1] * u + N[3 * c + 1] * v) / sy, dz = (N[3 * a + 2] * w + N[3 * b + 2] * u + N[3 * c + 2] * v) / sz; const l = Math.hypot(dx, dy, dz) || 1;
      X[o] = x; X[o + 1] = y; X[o + 2] = z; D[o] = dx /= l; D[o + 1] = dy /= l; D[o + 2] = dz /= l;
      if (picture) {
        const { data, size } = picture, wrap = (t) => Math.min(size - 1, Math.floor((t - Math.floor(t)) * size)), i = 4 * (wrap(U[2 * a + 1] * w + U[2 * b + 1] * u + U[2 * c + 1] * v) * size + wrap(U[2 * a] * w + U[2 * b] * u + U[2 * c] * v));
        const much = Math.round(3 * mossiness(data[i], data[i + 1], data[i + 2])), tone = (k, most) => Math.round(most * Math.sqrt(Math.min(1, mean[k] * (Math.max(0.01, linear(data[i + k]) / mean[k])) ** 0.78)));
        C[n] = much && (much << 16 | tone(0, 31) << 11 | tone(1, 63) << 5 | tone(2, 31));
      }
      const key = ((Math.floor(x / CELL) + 512) * 1024 + Math.floor(y / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
      let cell = cells.get(key); if (cell === undefined) { cells.set(key, cell = cells.size); of.push([]); } of[cell].push(n++);
      if (n % PAUSE === 0) yield;
    }
  }
  const words = new Uint32Array(BED_WORDS * n), patches = []; let first = 0;
  for (const list of of) {
    list.sort((a, b) => scramble(a) - scramble(b));
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], mean = [0, 0, 0];
    for (const i of list) for (let k = 0; k < 3; k++) { const v = X[3 * i + k]; if (v < low[k]) low[k] = v; if (v > high[k]) high[k] = v; mean[k] += D[3 * i + k]; }
    const at = low.map((v, k) => (v + high[k]) / 2), long = Math.hypot(...mean) || 1, face = mean.map((v) => v / long); let reach = 0, wide = 1;
    for (let j = 0; j < list.length; j++) {
      const i = list[j], o = 3 * i, x = X[o] - at[0], y = X[o + 1] - at[1], z = X[o + 2] - at[2], sum = Math.abs(D[o]) + Math.abs(D[o + 1]) + Math.abs(D[o + 2]);
      reach = Math.max(reach, Math.hypot(x, y, z)); wide = Math.min(wide, D[o] * face[0] + D[o + 1] * face[1] + D[o + 2] * face[2]);
      let p = D[o] / sum, q = D[o + 2] / sum; if (D[o + 1] < 0) { const s = (1 - Math.abs(q)) * (p < 0 ? -1 : 1); q = (1 - Math.abs(p)) * (q < 0 ? -1 : 1); p = s; }
      words[BED_WORDS * (first + j)] = (word(x) | (word(y) << 10) | (word(z) << 20) | ((C[i] >>> 16) << 30)) >>> 0; words[BED_WORDS * (first + j) + 1] = (byte(p) | (byte(q) << 8) | ((C[i] & 65535) << 16)) >>> 0;
    }
    patches.push({ x: at[0], y: at[1], z: at[2], r: reach, first, count: list.length, nx: face[0], ny: face[1], nz: face[2], wide }); first += list.length;
    if (first - last > PAUSE) { last = first; yield; }
  }
  return { words, patches, count: n };
}

/** A place back again, as the shader reads it: metres from the middle of its patch, and the way the skin faces. */
export function placeOf(words, i) {
  const a = words[BED_WORDS * i], b = words[BED_WORDS * i + 1], of = (v) => (v / 1023 * 2 - 1) * BED_SPAN;
  let p = (b & 255) / 255 * 2 - 1, q = ((b >>> 8) & 255) / 255 * 2 - 1; const y = 1 - Math.abs(p) - Math.abs(q);
  if (y < 0) { const s = (1 - Math.abs(q)) * (p < 0 ? -1 : 1); q = (1 - Math.abs(p)) * (q < 0 ? -1 : 1); p = s; }
  const l = Math.hypot(p, y, q); return { at: [of(a & 1023), of((a >>> 10) & 1023), of((a >>> 20) & 1023)], face: [p / l, y / l, q / l], moss: (a >>> 30) / 3, tone: [(b >>> 27) / 31, ((b >>> 21) & 63) / 63, ((b >>> 16) & 31) / 31].map((v) => v * v) };
}
