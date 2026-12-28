// The ground of the third-person lab: a flat square with ramps, stairs, rough
// land and things to step over round it. Everything is a height over a place,
// in metres; -z is north.

const { floor, max, min, abs, sqrt, tan, cos, sin, PI, hypot } = Math;
const clamp = (x, a, b) => max(a, min(b, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const RAD = PI / 180;

function hash(i, j) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z) {
  const i = floor(x), j = floor(z), u = x - i, v = z - j;
  const a = u * u * u * (u * (u * 6 - 15) + 10), b = v * v * v * (v * (v * 6 - 15) + 10);
  const p = hash(i, j), q = hash(i + 1, j), r = hash(i, j + 1), s = hash(i + 1, j + 1);
  return ((p + (q - p) * a) * (1 - b) + (r + (s - r) * a) * b) * 2 - 1;
}

export const ROUGH = { x0: -46, x1: -16, z0: -18, z1: 18 };

// Boulders sunk in the rough land, and pebbles between them.
export const rocks = [];
for (let k = 0; k < 120; k++) {
  const big = k < 34, r = big ? .35 + .75 * hash(k, 5) : .12 + .20 * hash(k, 5);
  const x = ROUGH.x0 + 3 + hash(k, 1) * (ROUGH.x1 - ROUGH.x0 - 7), z = ROUGH.z0 + 2 + hash(k, 2) * (ROUGH.z1 - ROUGH.z0 - 4);
  if (big && rocks.some((o) => hypot(o.x - x, o.z - z) < o.r + r + .5)) continue;
  rocks.push({ x, z, r, long: 1 + .5 * hash(k, 6), turn: hash(k, 7) * PI, h: r * (big ? .30 + .28 * hash(k, 3) : .5) });
}

// What people built: { x0, x1, z0, z1, h } flat on top, or `to`: a slope
// from h at the side it starts from to `to` at the other, along `axis`.
export const blocks = [];
const box = (x0, x1, z0, z1, h) => blocks.push({ x0, x1, z0, z1, h });

// North: four ramps up to one platform
const TOP = 2.6;
export const RAMPS = [10, 17, 24, 31];
RAMPS.forEach((deg, i) => {
  const x0 = -8.2 + i * 4.2, long = TOP / tan(deg * RAD);
  blocks.push({ x0, x1: x0 + 3.6, z0: -34, z1: -34 + long, h: TOP, to: 0, axis: 'z', deg });
});
box(-9, 9, -40, -34, TOP);
// down off the back of it by steps
for (let i = 0; i < 15; i++) box(-3, 3, -40 - .30 * (i + 1), -40 - .30 * i, TOP - (i + 1) * (TOP / 16));

// East: three flights up to one landing
const LAND = 2.31;
const flight = (z0, z1, rise, tread) => { const n = Math.round(LAND / rise); for (let i = 0; i < n; i++) box(23 - (n - i) * tread, 23 - (n - i - 1) * tread, z0, z1, (i + 1) * rise); };
flight(-6, -2, .165, .30);
flight(-1, 2.5, .21, .26);
flight(3.5, 8, .33, .92);
box(23, 28, -6, 8, LAND);

// South: kerbs, a slope to cross, a corrugated piece, things to jump
[.10, .18, .28, .38].forEach((h, i) => box(-3.4, 1.4, 17 + i * 2.1, 17.8 + i * 2.1, h));
blocks.push({ x0: 4, x1: 10, z0: 17, z1: 31, h: 0, to: 6 * tan(17 * RAD), axis: 'x', deg: 17 });
[[.55, 0], [.85, 2.6], [.85, 6.4], [.55, 10.2]].forEach(([h, d]) => box(12.5, 16, 17 + d, 18.8 + d, h));
for (let i = 0; i < 9; i++) box(-13 + (i % 2) * .75, -12.45 + (i % 2) * .75, 17 + i * .78, 17.55 + i * .78, .16);
export const RIDGES = { x0: -10.5, x1: -5.5, z0: 17, z1: 29 };

function land(x, z) {
  const far = smooth(hypot(x * .9, z), 52, 82);
  let h = far > 0 ? far * (2.4 * noise(x * .035 + 7, z * .035) + 1.1 * noise(x * .09, z * .09 + 3) + 1.6) : 0;
  const { x0, x1, z0, z1 } = ROUGH;
  const w = smooth(x, x0, x0 + 3) * (1 - smooth(x, x1 - 4, x1)) * smooth(z, z0, z0 + 3) * (1 - smooth(z, z1 - 3, z1));
  if (w > 0) {
    h += w * (.34 * noise(x * .32, z * .32) + .15 * noise(x * .85 + 9, z * .85) + .045 * noise(x * 2.3, z * 2.3 + 5) + .10);
    for (const r of rocks) {
      const dx = x - r.x, dz = z - r.z, reach = r.r * r.long;
      if (abs(dx) > reach || abs(dz) > reach) continue;
      const a = (dx * cos(r.turn) + dz * sin(r.turn)) / reach, b = (dz * cos(r.turn) - dx * sin(r.turn)) / r.r, d = a * a + b * b;
      if (d < 1) h += w * r.h * sqrt(1 - d) * (1 - .25 * noise(x * 4 + r.x, z * 4));
    }
  }
  const c = RIDGES;
  if (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1) {
    const edge = smooth(x, c.x0, c.x0 + .6) * (1 - smooth(x, c.x1 - .6, c.x1)) * smooth(z, c.z0, c.z0 + .8) * (1 - smooth(z, c.z1 - .8, c.z1));
    h += edge * (.13 - .13 * cos((z - c.z0) * 2 * PI / 1.7) + .05 * sin(x * 2.2));
  }
  return h;
}

/** The height of the ground itself, without what is built on it. */
export const landAt = land;

/** What a boot stands on. */
export function height(x, z) {
  let top = land(x, z);
  for (const b of blocks) {
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
    const h = b.axis === 'z' ? b.h + (b.to - b.h) * (z - b.z0) / (b.z1 - b.z0) : b.axis === 'x' ? b.h + (b.to - b.h) * (x - b.x0) / (b.x1 - b.x0) : b.h;
    if (h > top) top = h;
  }
  return top;
}

const RING = [[0, 0, 2]];
for (let k = 0; k < 8; k++) RING.push([.26 * cos(k * PI / 4), .26 * sin(k * PI / 4), 1]);

/** What the body goes over: the same with the edges taken off, so that stairs are a slope. */
export function level(x, z, near = NaN) {
  const mid = Number.isFinite(near) ? near : height(x, z);
  let sum = 0, n = 0;
  for (const [dx, dz, w] of RING) {
    const h = height(x + dx, z + dz);
    if (abs(h - mid) > .5) continue;
    sum += h * w; n += w;
  }
  return n ? sum / n : height(x, z);
}

/** Rise over run going along (dx, dz). */
export function grade(x, z, dx, dz, y = height(x, z), reach = .42) {
  const on = level(x + dx * reach, z + dz * reach, y), back = level(x - dx * reach, z - dz * reach, y);
  // an edge is no slope: what is over it is not gone down to
  return clamp(((on < y - .5 ? y : on) - (back < y - .5 ? y : back)) / (2 * reach), -.9, .9);
}

export const PLACES = [
  { name: '平地', at: [0, 6], yaw: 0 },
  { name: '斜坡', at: [-2.2, -15], yaw: 0 },
  { name: '楼梯', at: [13, -4], yaw: -PI / 2 },
  { name: '乱石', at: [-15, 2], yaw: PI / 2 },
  { name: '沟垄', at: [-8, 14], yaw: PI },
  { name: '侧坡', at: [7, 18], yaw: PI },
  { name: '路沿', at: [-1, 14.5], yaw: PI },
  { name: '跳台', at: [14.2, 13.5], yaw: PI },
  { name: '丘陵', at: [0, 50], yaw: PI },
];
