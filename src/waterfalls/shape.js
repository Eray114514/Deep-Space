// The way the water of one fall takes through the air and down the rock, worked
// out from the ground itself: across the lip a row of streams, each let go with
// the speed the river has there and followed until it is in the pool. Where the
// wall stands out it strikes it, whitens and goes on. Metres, in the frame of the
// fall: x to the left as one looks down the river, y up from the lip, z down the
// river. No three.js in here, so that a worker or a test can run it too.

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const G = 9.81, FASTEST = 27;           // m/s²; what the air lets a mass of falling water reach
const CELL = 1.1, ABOVE = 9;            // of the grid the ground is read on; how far above the brink it begins
export const ROWS = 56, LIP = 9;        // rows of a sheet, and how many of them are still on the river
// Three sheets, one behind the other: what clings to the rock, the body of the
// water, and what is thrown furthest out. Speed at the lip, metres it keeps off the rock,
// and how much of the width it takes.
export const SHEETS = [{ speed: 1.5, off: 0.35, wide: 1 }, { speed: 2.9, off: 0.75, wide: 0.97 }, { speed: 4.1, off: 1.25, wide: 0.86 }];
const STREAM = 11;                      // numbers per vertex: place 3, flow 4, look 4

// `ground(x, z, out)` tells the height over the lip in `out.h` and how far a place is
// outside the river's edge in `out.river`. Yields now and then, so that it can be spread
// over frames; returns nothing where the river turns out to be dry or the step is gone.
export function* fallShape(fall, ground) {
  const o = {}, reach = fall.high / 5.2 + 26, side = 3 * fall.half + 24;
  // where the water is, a little above the brink: the arm of the river nearest to where it should be
  let left = 0, right = 0, level = 0, best = 1e9, from = null, sum = 0;
  let n = 0; for (let x = -side; x <= side; x += 0.75) {
    if (++n % 24 === 0) yield; ground(x, -4, o); if (o.river < 0) { from ??= x; sum += o.h; continue; }
    if (from !== null && x - from > 5) { const off = Math.max(0, from, 0.75 - x); if (off < best) { best = off; right = from; left = x - 0.75; level = sum / (Math.round((left - right) / 0.75) + 1); } }
    from = null; sum = 0;
  }
  if (best > 1e8) return null; yield;
  const x0 = Math.floor(right / CELL) * CELL - 5 * CELL, nx = Math.ceil((left - right) / CELL) + 11, nz = Math.ceil((ABOVE + reach) / CELL) + 1, H = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) { for (let i = 0; i < nx; i++) { ground(x0 + i * CELL, -ABOVE + j * CELL, o); H[j * nx + i] = o.h - level; } yield; }
  const h = (x, z) => {
    const a = clamp((x - x0) / CELL, 0, nx - 1.001), b = clamp((z + ABOVE) / CELL, 0, nz - 1.001), i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, k = j * nx + i;
    return mix(mix(H[k], H[k + 1], s), mix(H[k + nx], H[k + nx + 1], s), t);
  };
  // the pool: the lowest there is below the brink
  let floor = 0; for (const v of H) floor = Math.min(floor, v); if (floor > -0.6 * fall.high) return null;
  let pool = 0, m = 0; for (const v of H) if (v < floor + 1.2) { pool += v; m++; } pool /= m;
  // the brink of every column, smoothed: the lip of the sheet must not jump
  const wide = left - right, columns = Math.round(clamp(wide / 0.55, 14, 72)) + 1; let brink = new Float32Array(columns);
  for (let i = 0; i < columns; i++) { const x = right + wide * i / (columns - 1); let z = -ABOVE + 1; while (z < reach - 2 && h(x, z) > -0.9) z += 0.2; brink[i] = z; }
  for (let k = 0; k < 2; k++) brink = brink.map((z, i) => 0.25 * brink[Math.max(0, i - 1)] + 0.5 * z + 0.25 * brink[Math.min(columns - 1, i + 1)]);
  const count = columns * ROWS * SHEETS.length, data = new Float32Array(count * STREAM), index = new Uint32Array((columns - 1) * (ROWS - 1) * 6 * SHEETS.length), foot = []; let q = 0, slowest = 0;
  for (let s = 0; s < SHEETS.length; s++) {
    const { speed, off, wide: share } = SHEETS[s], paths = [];
    for (let i = 0; i < columns; i++) paths.push(stream(h, right + wide * (0.5 + share * (i / (columns - 1) - 0.5)), brink[i], speed, off, pool));
    yield;
    // neighbours fall together
    const long = Math.max(...paths.map((p) => p.length)); slowest = Math.max(slowest, long * STEP);
    for (let i = 0; i < columns; i++) {
      const u = wide * share * (i / (columns - 1) - 0.5), edge = 0.5 * wide * share - Math.abs(u);
      for (let r = 0; r < ROWS; r++) {
        const at = q * STREAM; q++; let x = 0, y = 0, z = 0, t = 0, v = 0, hit = 0, all = 0;
        for (let k = -2; k <= 2; k++) {
          const p = paths[clamp(i + k, 0, columns - 1)], w = [0.4, 0.24, 0.06][Math.abs(k)]; all += w;
          if (r < LIP) { const a = (r - LIP) / LIP, f = p[0]; z += w * (f.z + 8 * a); y += w * (clamp(h(f.x, f.z + 8 * a), -0.35, 0.05) + 0.05); t += w * a * 8 / speed; v += w * speed; continue; }
          const e = (r - LIP) / (ROWS - 1 - LIP) * (p.length - 1), j = Math.min(Math.floor(e), p.length - 2), c = e - j, A = p[j], B = p[j + 1];
          y += w * mix(A.y, B.y, c); z += w * mix(A.z, B.z, c); t += w * e * STEP; v += w * mix(A.v, B.v, c); hit += w * mix(A.hit, B.hit, c);
        }
        x = right + wide / 2 + u; const down = clamp(-y / Math.max(-pool, 1)); x += u * [0.06, 0.18, 0.26][s] * down;
        data.set([x, y / all, z / all, u, t / all, -y / all, edge, hit / all, v / all, s, i / (columns - 1)], at);
        if (s === 1 && r === ROWS - 1) foot.push([x, z / all]);
      }
    }
    const from = s * columns * ROWS; let e = s * (columns - 1) * (ROWS - 1) * 6;
    for (let i = 0; i < columns - 1; i++) for (let r = 0; r < ROWS - 1; r++) { const a = from + i * ROWS + r, b = a + ROWS; index[e++] = a; index[e++] = b; index[e++] = a + 1; index[e++] = a + 1; index[e++] = b; index[e++] = b + 1; }
    yield;
  }
  let z = 0; for (const p of foot) z += p[1] / foot.length;
  return { data, index, stride: STREAM, level, pool, left, right, wide, middle: (left + right) / 2, foot: z, time: slowest, high: -pool };
}

// One stream: free fall held back by the air, and along the rock where that is in the way
const STEP = 0.05;
function stream(h, x, z0, speed, off, pool) {
  let y = Math.min(0, h(x, z0)) + 0.05, z = z0, vy = 0.6, vz = speed, hit = 0; const path = [{ x, y, z, v: speed, hit }];
  const most = 1.9 * (Math.sqrt(-2 * pool / G) - pool / 60) / STEP; // (one that gets stuck on a ledge ends there)
  for (let k = 0; k < most && y > pool + 0.1; k++) {
    const v = Math.hypot(vy, vz), hold = G * v / (FASTEST * FASTEST); vy += (G - hold * vy) * STEP; vz -= hold * vz * STEP;
    const was = y; y -= vy * STEP; z += vz * STEP; const low = h(x, z) + off * smooth(0, 5, -y);
    if (y < low && low < was + 0.4) {
      // on the rock: it goes on as steeply as that lies, and is broken up the more the harder it struck
      const next = Math.min(low, was); hit = Math.min(1.5, hit + 0.02 * Math.max(0, vy - (was - next) / STEP)); vy = mix(vy, (was - next) / STEP, 0.55); vz = Math.max(mix(vz, 0.22 * v, 0.2), 1.6); y = next;
      if (y < 0.88 * pool && vy < 6) { path.push({ x, y, z, v: 5, hit: 1.5 }); break; }
    } else hit *= 0.94;
    path.push({ x, y: Math.max(y, pool), z, v: Math.hypot(vy, vz), hit });
  }
  if (path.length < 2) path.push({ ...path[0], y: Math.min(path[0].y, pool), v: 3 });
  return path;
}
