// Small deterministic noise kit for the plant generators: integer-lattice
// value noise in 2D/3D, fbm, periodic variants for texture tiles, and
// Worley cells. Pure functions of their seed; no Math.random().

export function hash3(x, y, z, seed) {
  let h = (Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ (seed | 0)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const fade = (t) => t * t * (3 - 2 * t);

// value noise in -1..1
export function vnoise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const ux = fade(x - xi), uy = fade(y - yi), uz = fade(z - zi);
  const c000 = hash3(xi, yi, zi, seed), c100 = hash3(xi + 1, yi, zi, seed);
  const c010 = hash3(xi, yi + 1, zi, seed), c110 = hash3(xi + 1, yi + 1, zi, seed);
  const c001 = hash3(xi, yi, zi + 1, seed), c101 = hash3(xi + 1, yi, zi + 1, seed);
  const c011 = hash3(xi, yi + 1, zi + 1, seed), c111 = hash3(xi + 1, yi + 1, zi + 1, seed);
  const x00 = c000 + (c100 - c000) * ux, x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux, x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy, y1 = x01 + (x11 - x01) * uy;
  return (y0 + (y1 - y0) * uz) * 2 - 1;
}

export function fbm3(x, y, z, octaves, seed) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise3(x * f, y * f, z * f, seed + o * 131);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

// 2D value noise that repeats every `px` cells in x and `py` cells in y, -1..1
export function pnoise2(x, y, px, py, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const ux = fade(x - xi), uy = fade(y - yi);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
  const y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = hash3(x0, y0, 0, seed), b = hash3(x1, y0, 0, seed);
  const c = hash3(x0, y1, 0, seed), d = hash3(x1, y1, 0, seed);
  return ((a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy) * 2 - 1;
}

// periodic fbm on the unit square: `px`, `py` base cells across it
export function pfbm2(u, v, px, py, octaves, seed) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const m = 1 << o;
    sum += amp * pnoise2(u * px * m, v * py * m, px * m, py * m, seed + o * 977);
    norm += amp; amp *= 0.5;
  }
  return sum / norm;
}

// periodic Worley cells on the unit square: px x py jittered points.
// Returns { f1, f2, id } with distances in cell units.
export function pcells2(u, v, px, py, seed) {
  const x = u * px, y = v * py;
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const wx = ((cx % px) + px) % px, wy = ((cy % py) + py) % py;
      const fx = cx + hash3(wx, wy, 1, seed), fy = cy + hash3(wx, wy, 2, seed);
      const d = Math.hypot(fx - x, fy - y);
      if (d < f1) { f2 = f1; f1 = d; id = hash3(wx, wy, 3, seed); } else if (d < f2) f2 = d;
    }
  }
  return { f1, f2, id };
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
