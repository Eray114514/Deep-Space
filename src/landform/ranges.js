// Mountains that stand in a sheet of ice. A range is a crest that wanders across the country, highest
// somewhere along it and lower by degrees to both ends, steep on the side it was pushed towards and long
// on the other, with a lesser crest beside it for part of the way. There are a few great ones and many
// small, and most of the small lie about the great. Their valleys are cut by spurs.js.
import { grain } from './grain.js';
import { Nearby, turned } from './bed.js';
import { admit, clamp, mix, smooth, upper } from './shape.js';
import { ACROSS, AGE, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, passes } from './strip.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

export const HIGH = OWN, STRIDE = OWN + 3;
const SIDE = OWN + 1, TWIN = OWN + 2;
const STEEP = 0.62, LONGER = 1.30;                // how wide the two sides are, in half widths
const ROUND = 1700;                               // how far on either side of a crest the ground is not yet on its way down, metres
const JOIN = 260;                                 // metres of height over which two of them run together
const WANDER = [4.3, 0.050], SWAY = [15, 0.014];  // of all crests alike: how often on the globe, and how far
export const UNDER = 420;                         // how far below the ice they are followed, metres
const NOTCH = [6400, 800];                       // and in the small, metres
const _a = { x: 0, y: 0, z: 0 }, _b = { ..._a }, _c = { ..._a };

export class Ranges {
  // `ring` gives a place for a direction, all round a shore: then the great ones stand along part of it.
  constructor({ seed, R, chains, small, high, most = 0.8, wide = 1, bent = 1.1, ring = null }) {
    const rng = makeRng(seed + ':ranges:1'), count = chains + small, a = this.data = new Float64Array(count * STRIDE); this.R = R; this.count = count;
    this.nA = new TerrainSimplex(makeRng(seed + ':ranges:A')); this.nB = new TerrainSimplex(makeRng(seed + ':ranges:B'));
    const place = (share) => { const y = (2 * rng() - 1) * share, t = rng() * Math.PI * 2, r = Math.sqrt(1 - y * y); return { x: r * Math.cos(t), y, z: r * Math.sin(t) }; };
    let along = ring ? rng() * Math.PI * 2 : 0; const beside = ring ? 0.9 : 0.62;
    for (let i = 0; i < count; i++) {
      const w = i * STRIDE, great = i < chains; let p, turn = rng(), host = -1;
      if (great && ring) { along += 0.42 + 0.5 * rng(); p = ring(along); } else if (great) { p = place(most); for (let k = 0; k < 6 && this.crowded(p, w); k++) p = place(most); }
      else if (chains && rng() < beside) { // beside a great one or off its end, and much as that lies
        host = Math.floor(rng() * chains) * STRIDE; const u = (2 * rng() - 1) * 1.25 * a[host + LONG], v = a[host + BEND] * u * u + (rng() < 0.5 ? -1 : 1) * a[host + HALF] * (1.5 + 3.2 * rng() * rng());
        const q = (n) => a[host + n] + u * a[host + ALONG + n] + v * a[host + ACROSS + n], X = q(0), Y = q(1), Z = q(2), m = 1 / Math.hypot(X, Y, Z); p = { x: X * m, y: Y * m, z: Z * m };
      } else p = place(0.95);
      turned(a, w + ALONG, p, turn); if (host >= 0) this.follow(w, p, host, 0.7 * (rng() - 0.5));
      // few are large
      const size = rng() ** (great ? 1 : 2.6), long = great ? 0.34 + 0.50 * size : 0.045 + 0.17 * size * (0.6 + 0.8 * rng()), half = great ? wide * (0.040 + 0.045 * rng()) : Math.min(long * (0.14 + 0.18 * rng()), 0.045 * wide);
      if (great && ring) this.aim(w, p, ring(along + 0.12), ring(along - 0.12));
      a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = great && ring ? 0.45 * long : long; a[w + HALF] = half; a[w + BEND] = (rng() - 0.5) * (great ? bent : 0.5 / long) + (great && ring ? this.turned : 0); a[w + KEY] = Math.floor(rng() * 1e9); a[w + AGE] = rng();
      a[w + HIGH] = high * (great ? 0.70 + 0.30 * rng() : 0.55 + 0.35 * rng()) * (1 - Math.exp(-half * R / 11000)); a[w + SIDE] = rng() < 0.5 ? -1 : 1; a[w + TWIN] = great ? 0.45 + 0.4 * rng() : rng() < 0.25 ? 0.5 : 0; a[w + EDGE] = 3 * half + 0.066 * clamp(half / 0.04);
    }
    this.near = new Nearby({ n: 20, count, touches: (i, c, far) => passes(a, i * STRIDE, c.x, c.y, c.z, far) });
    this.rise = -UNDER; this.top = this.seam = 0; this.ax = this.ay = this.az = this.ux = this.uy = this.uz = 0; this.gx = this.gy = this.gz = 0;
  }

  crowded(p, end) { const a = this.data; for (let w = 0; w < end; w += STRIDE) if (p.x * a[w] + p.y * a[w + 1] + p.z * a[w + 2] > 0.8) return true; return false; }

  // Lies as its host does there, but for `off` radians.
  follow(w, p, host, off) { const a = this.data, h = host + ALONG, c = Math.cos(off), s = Math.sin(off); this.lay(w, p, a[h] * c + a[h + 3] * s, a[h + 1] * c + a[h + 4] * s, a[h + 2] * c + a[h + 5] * s); }

  // Runs from one place past p to another; in `turned` how much it must bend for that.
  aim(w, p, q, r) {
    const a = this.data, i = w + ALONG; this.lay(w, p, q.x - r.x, q.y - r.y, q.z - r.z); let bend = 0;
    for (const o of [q, r]) { const u = o.x * a[i] + o.y * a[i + 1] + o.z * a[i + 2], v = o.x * a[i + 3] + o.y * a[i + 4] + o.z * a[i + 5]; bend += 0.5 * v / (u * u + 1e-6); } this.turned = clamp(bend, -2.5, 2.5);
  }

  lay(w, p, x, y, z) {
    const a = this.data, i = w + ALONG;
    const d = x * p.x + y * p.y + z * p.z; x -= d * p.x; y -= d * p.y; z -= d * p.z; const q = 1 / Math.sqrt(x * x + y * y + z * z); x *= q; y *= q; z *= q;
    a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = p.y * z - p.z * y; a[i + 4] = p.z * x - p.x * z; a[i + 5] = p.x * y - p.y * x;
  }

  // The ground before any valley was cut. Leaves in `rise` its height over the plain in metres, -UNDER where
  // there is none, in gx, gy, gz how it climbs, metres a metre, and in `top` how high the crest above it is;
  // in ax, ay, az the line that lies square to the crest, either way along it; in ux, uy, uz the way up,
  // near 1 long on the sides and nought on the crest; and in `seam` 1 at the foot between two crests.
  // Returns whether there is a range here.
  find(x, y, z, at, see = 1e12) {
    const { data: a, near, R } = this; near.find(at); this.rise = -UNDER; this.top = this.seam = this.gx = this.gy = this.gz = 0; if (!near.count) return false;
    const f = WANDER[0], g = SWAY[0], push = WANDER[1] * this.nA.noiseD(x * f, y * f + 3, z * f, _a) + SWAY[1] * this.nB.noiseD(x * g, y * g, z * g + 2, _b), kf = WANDER[1] * f, kg = SWAY[1] * g, px = kf * _a.x + kg * _b.x, py = kf * _a.y + kg * _b.y, pz = kf * _a.z + kg * _b.z;
    const c = R / NOTCH[0], on = admit(c, see) * NOTCH[1] / R, jag = on && on * this.nA.noiseD(x * c + 9, y * c, z * c, _c), kc = on * c; let best = -UNDER, gx = 0, gy = 0, gz = 0, ux = 0, uy = 0, uz = 0, seam = 0, c2 = 0, s2 = 0;
    // (a line has no sense, so it is told by twice its angle in some frame, and two of them can be mixed)
    const flat = Math.abs(y) < 0.8, m0 = flat ? 1 / Math.sqrt(x * x + z * z) : 1 / Math.sqrt(y * y + z * z), e0 = flat ? z * m0 : 0, e1 = flat ? 0 : -z * m0, e2 = flat ? -x * m0 : y * m0, b0 = y * e2 - z * e1, b1 = z * e0 - x * e2, b2 = x * e1 - y * e0;
    for (let n = 0; n < near.count; n++) {
      const w = near.list[near.from + n] * STRIDE, u = x * a[w + ALONG] + y * a[w + ALONG + 1] + z * a[w + ALONG + 2], s = u / a[w + LONG]; if (s >= 1 || s <= -1 || x * a[w] + y * a[w + 1] + z * a[w + 2] < 0) continue;
      const half = a[w + HALF], great = clamp(half / 0.04), less = clamp(half * R / 12000), key = a[w + KEY], run = u / half, e = 1 - s * s, end = e * (1 + (a[w + AGE] - 0.5) * s) - 0.7 * smooth(0.6, 1, Math.abs(s)), broad = half * (0.55 + 0.45 * Math.sqrt(e)) * (1 + 0.28 * grain(run * 0.45, 0.5, key));
      const v = (x * a[w + ACROSS] + y * a[w + ACROSS + 1] + z * a[w + ACROSS + 2] - a[w + BEND] * u * u + push * great + jag * less + half * 0.22 * grain(run * 1.1, 7.5, key)) / broad * a[w + SIDE], t = Math.abs(v) / (v < 0 ? STEEP : LONGER); if (t > 1.75) continue;
      // peaks and passes, and whole stretches that never rose so far
      const crown = end * (0.80 + 0.26 * grain(run * 0.62, 2.5, key) + 0.20 * grain(run * 1.7, 4.5, key)), dull = clamp(ROUND / (broad * R), 0.03, 0.4), q = Math.sqrt(t * t + dull * dull), fall = 0.72 + 0.28 * Math.max(0, crown); const down = v < 0 ? t / q : -t / q; let rise = crown - (q - dull) * fall, lean = down * fall / (v < 0 ? STEEP : LONGER), way = down, own = 0;
      if (a[w + TWIN] > 0) {
        const c = 0.70 + 0.20 * grain(run * 0.38, 9.5, key), p = (v - c) / 0.42, soft = Math.min(0.5, dull / 0.42), m = Math.sqrt(p * p + soft * soft), r = end * a[w + TWIN] * (0.80 + 0.5 * grain(run * 0.55, 11.5, key)) - (m - soft) * 0.62;
        if (r > rise - 0.12) { const k = clamp(0.5 + (r - rise) / 0.24); lean = mix(lean, -p / m * 0.62 / 0.42, k); way = mix(way, -p / m, k); own = 4 * k * (1 - k); rise = upper(rise, r, 0.12); }
      }
      const high = a[w + HIGH], under = rise < 0 ? Math.max(0, 3000 - 2 * high) * rise : 0, h = rise * (high - under); if (h <= best - JOIN) continue;
      const k = clamp(0.5 + (h - best) / (2 * JOIN)); if (k > 0.5) this.top = Math.max(0, crown) * a[w + HIGH]; const slope = k * lean * (high - 2 * under) / (broad * R) * a[w + SIDE], bend = -2 * a[w + BEND] * u, l = 1 - k, turn = k * way * a[w + SIDE]; best = upper(best, h, JOIN); seam = clamp(seam * l + own * k + 4 * k * l);
      const vx = a[w + ACROSS] + bend * a[w + ALONG] + px * great + kc * less * _c.x, vy = a[w + ACROSS + 1] + bend * a[w + ALONG + 1] + py * great + kc * less * _c.y, vz = a[w + ACROSS + 2] + bend * a[w + ALONG + 2] + pz * great + kc * less * _c.z, p = vx * e0 + vy * e1 + vz * e2, r = vx * b0 + vy * b1 + vz * b2, one = Math.min(4, 1 / (p * p + r * r + 1e-12));    // (where the wandering has folded it no line holds)
      ux = ux * l + turn * vx; uy = uy * l + turn * vy; uz = uz * l + turn * vz; gx = gx * l + slope * vx; gy = gy * l + slope * vy; gz = gz * l + slope * vz; c2 = c2 * l + k * (p * p - r * r) * one; s2 = s2 * l + k * 2 * p * r * one;
    }
    if (best <= -UNDER) return false; const d = gx * x + gy * y + gz * z; this.gx = gx - d * x; this.gy = gy - d * y; this.gz = gz - d * z; this.rise = best; this.seam = seam;
    const r = Math.sqrt(c2 * c2 + s2 * s2) + 1e-12, up = c2 > 0, i = Math.sqrt((1 + Math.abs(c2) / r) / 2), j = s2 / (2 * r * i), p = r * (up ? i : j), t = r * (up ? j : i); this.ax = p * e0 + t * b0; this.ay = p * e1 + t * b1; this.az = p * e2 + t * b2;
    const o = ux * x + uy * y + uz * z; this.ux = ux - o * x; this.uy = uy - o * y; this.uz = uz - o * z; return true;
  }
}
