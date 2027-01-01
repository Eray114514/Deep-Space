// Wind-blown sand. Each sand sea has its own wind and is worked out on a plane
// laid along that wind. How steady the wind blows chooses between ridges
// across it, ridges along it and stars; how much sand there is decides whether
// the ridges close up or break into crescents with bare rock between them.
import { hash3, locate } from './lattice.js';
import { Nearby } from './bed.js';
import { grain, grainD } from './grain.js';
import { admit, clamp, mix, smooth, unit, upper } from './shape.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const REPOSE = Math.tan(32 * Math.PI / 180);      // sand on a lee face stands at 32 degrees
// A sand sea's record.
const ALONG = 3, ACROSS = 6, SIZE = 9, KEY = 10, SPACING = 11, TALL = 12, STEADY = 13, SAND = 14, LONE = 15, STRIDE = 16;
const _d = new Float64Array(2);

export function createDunes(options) { return new Dunes(options); }

export class Dunes {
  constructor({ seed, R, ...options }) {
    const o = this.options = {
      share: 0.35,         // share of the globe in sand seas
      sand: 0.6,           // how full of sand they are: 0.3 leaves lone crescents, 0.9 closed ridges
      steady: 0.7,         // 1: one wind the year round, 0.5: two that take turns, 0: from everywhere
      spread: 0.35,        // how much one sand sea differs from another in both
      length: 900,         // metres from one dune to the next
      steep: 0.085,        // height of a full dune as a share of that
      ripples: 1,          // strength of the small waves on them
      ...options,
    };
    this.R = R; this.tall = o.length * o.steep; const rng = makeRng(seed + ':dunes:1'), salt = Math.floor(rng() * 0x7fffffff);
    // they overlap, each covers a hundredth on average
    const count = o.share > 0 ? Math.max(1, Math.round(-Math.log(1 - Math.min(0.95, o.share)) / 0.0095)) : 0; this.seas = new Float64Array(count * STRIDE);
    const vary = (v, by) => clamp(v + (rng() * 2 - 1) * by, 0.02, 1);
    for (let i = 0, w = 0; i < count; i++, w += STRIDE) {
      const a = this.seas, y = clamp((rng() * 2 - 1) * 0.92, -0.95, 0.95), t = rng() * Math.PI * 2, r = Math.sqrt(1 - y * y), x = r * Math.cos(t), z = r * Math.sin(t);
      // trade winds and westerlies, each bent at random
      const lat = Math.asin(y), blow = (Math.abs(lat) < 0.55 ? Math.PI : 0) + (rng() - 0.5) * 1.5 + 0.5 * Math.sin(lat * 6), ex = -z / r, ez = x / r, nx = -y * x / r,
        ny = r, nz = -y * z / r, c = Math.cos(blow), s = Math.sin(blow);
      a[w] = x; a[w + 1] = y; a[w + 2] = z; a[w + ALONG] = ex * c + nx * s; a[w + ALONG + 1] = ny * s; a[w + ALONG + 2] = ez * c + nz * s;
      a[w + ACROSS] = y * a[w + ALONG + 2] - z * a[w + ALONG + 1]; a[w + ACROSS + 1] = z * a[w + ALONG] - x * a[w + ALONG + 2];
      a[w + ACROSS + 2] = x * a[w + ALONG + 1] - y * a[w + ALONG];
      a[w + SIZE] = 0.13 + 0.26 * rng() ** 1.5; a[w + KEY] = hash3(i, 3, salt) >>> 1; a[w + SPACING] = o.length * (0.65 + 0.9 * rng()); a[w + TALL] = a[w + SPACING] * o.steep;
      a[w + STEADY] = vary(o.steady, o.spread); a[w + SAND] = vary(o.sand, 0.7 * o.spread); a[w + LONE] = 1 - smooth(0.35, 0.7, a[w + SAND]);
    }
    this.near = new Nearby({ n: 16, count: Math.max(1, count),
      touches: (i, c, far) => { const a = this.seas, w = i * STRIDE; return i < count && Math.hypot(a[w] - c.x, a[w + 1] - c.y, a[w + 2] - c.z) < a[w + SIZE] * 1.5 + far; } });
    this.at = {}; this.form = { slip: 0 }; this.clear = { rise: 0, broad: 0, gx: 0, gy: 0, gz: 0 };
  }

  // Ridges across the wind. The crest runs in arcs: where it lags it is high,
  // where it leads it is low, so with little sand only crescents are left.
  across(p, q, key, tall, spacing, sand, bend, lone) {
    const f = mix(0.36, 0.72, lone), k = mix(0.55, 0.62, lone), w1 = grainD(q * f, p * 0.17, key, _d), a1 = _d[0] * f, b1 = _d[1] * 0.17,
      w2 = grainD(q * 0.93 + 7, p * 0.31, key + 1, _d), a2 = _d[0] * 0.93, b2 = _d[1] * 0.31;
    const warp = k * w1 + 0.15 * w2, phase = p + warp + bend, i = Math.floor(phase), t = phase - i,
      steepness = Math.sqrt((1 + k * b1 + 0.15 * b2) ** 2 + (k * a1 + 0.15 * a2) ** 2) / spacing;
    // each ridge swells and thins by itself; both ends of the span are bare, so ridges may differ
    const crest = 0.74, room = 0.95 * (1 - crest) / steepness * REPOSE,
      high = Math.min(room, 1.1 * tall * smooth(0, 1,
        clamp(0.62 + mix(0.9, 1.5, lone) * warp + 0.45 * grain(q * 0.31 + i * 7.31, i * 0.77 + 0.5, key + 2) - 1.25 * (0.75 - sand), 0, 1.15)));
    if (high <= 0) return 0;
    const behind = (crest - t) / steepness;    // metres upwind of the crest
    if (behind < 0) {
      const h = high + behind * REPOSE; if (h > 0) this.form.slip = Math.max(this.form.slip, smooth(0, 0.1 * high, -behind) * smooth(0, 0.12 * high, h));
      return h > 0 ? h : 0;
    }
    const run = Math.min(crest / steepness, 8.5 * high), s = 1 - behind / run; return s <= 0 ? 0 : high * (s * (0.55 + s * (1.35 - 0.9 * s))) * Math.min(1, s * 6);
  }

  // Ridges along the wind, their steep side now on the left, now on the right.
  along(p, q, key, tall, spacing, sand, bend) {
    const w1 = grainD(q * 0.29, p * 0.10, key + 11, _d), a1 = _d[0] * 0.29, b1 = _d[1] * 0.10, w2 = grainD(q * 0.8, p * 0.42, key + 12, _d), a2 = _d[0] * 0.8, b2 = _d[1] * 0.42;
    const phase = q * 0.6 + 0.62 * w1 + 0.10 * w2 + bend, i = Math.floor(phase), t = phase - i - 0.5,
      steepness = Math.sqrt((0.6 + 0.62 * a1 + 0.1 * a2) ** 2 + (0.62 * b1 + 0.1 * b2) ** 2) / spacing;
    const high = 1.25 * tall * clamp(0.75 + 0.6 * grain(p * 0.21, i * 3.7 + 0.5, key + 13) - 1.1 * (0.6 - sand), 0, 1.15), off = t / steepness,
      turn = smooth(-0.35, 0.35, grain(p * 0.55, i * 5.3 + 0.5, key + 14)), far = Math.abs(off);
    if (high <= 0) return 0;
    const flank = mix(0.2, REPOSE, off > 0 ? turn : 1 - turn), blade = high - far * flank, foot = 0.5 * high * (1 - (far / (4.6 * high)) ** 2); // a sharp blade on a broad plinth
    if (blade > foot && flank > 0.5) this.form.slip = Math.max(this.form.slip, smooth(0.5, 0.6, flank) * smooth(0, 0.08 * high, far) * smooth(0, 0.12 * high, blade - foot));
    return Math.max(0, upper(blade, foot, 0.12 * high) - 0.03 * high) * (1 - smooth(0.42, 0.5, Math.abs(t)));
  }

  // Stars: three to five arms, each a blade, meeting in a peak.
  stars(p, q, key, tall, spacing, sand) {
    const x = p * 0.55, y = q * 0.55, i0 = Math.floor(x), j0 = Math.floor(y); let best = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, key + 21), grown = smooth(0, 0.3, 0.5 + 0.8 * sand - unit(n, 20)); if (grown <= 0) continue;
      const u = (x - i - 0.2 - 0.6 * unit(n)) * spacing / 0.55, v = (y - j - 0.2 - 0.6 * unit(n, 10)) * spacing / 0.55, m = hash3(n, i, j),
        high = grown * tall * (1.0 + 1.3 * unit(m)), long = high * (4.0 + 1.4 * unit(m, 10)), r = Math.sqrt(u * u + v * v);
      if (r >= long) continue;
      // the arms wander
      const arms = 3 + (m >>> 20 & 1) + (m >>> 21 & 1),
        start = unit(m, 5) * 6.283 + ((unit(m, 15) - 0.5) * 1.1 + 0.6 * grain(u / long * 1.9, v / long * 1.9, key + 22)) * r / long;
      let h = 0;
      for (let k = 0; k < arms; k++) {
        const b = start + (k + 0.35 * (unit(m, 3 * k) - 0.5)) * 6.283 / arms, c = Math.cos(b), s = Math.sin(b), a = u * c + v * s,
          e = a > 0 ? Math.abs(v * c - u * s) : r, l = a > 0 ? 1 - a / (long * (0.65 + 0.35 * unit(m, 4 * k + 2))) : 1;
        if (l <= 0) continue;
        const top = high * l * (0.4 + 0.6 * l); h = Math.max(h, top - e * 0.6, 0.55 * top - e * (a > 0 ? 0.17 : 0.17 - 0.25 * a / r));
      }
      h *= 1 - smooth(0.85, 1, r / long); if (h > best) best = h;
    }
    return best;
  }

  // Small waves that ride on the dunes and cross the flats between them.
  waves(u, v, key, long, tall) {
    const p = u / long, q = v / long, phase = p + 0.8 * grain(q * 0.23, p * 0.11, key) + 0.3 * grain(q * 0.8, p * 0.3, key + 1), t = phase - Math.floor(phase),
      s = t < 0.68 ? t / 0.68 : (1 - t) / 0.32;
    return tall * (s * s * (3 - 2 * s) - 0.4) * clamp(0.7 + 0.8 * grain(p * 0.19, q * 0.13, key + 2), 0, 1.3);
  }

  // Metres of sand to add. `ground` may tell what it falls on: how far the rock
  // stands above the country around (rise, metres), how much of that is broader
  // than a dune (broad), and the slope of the broad part as a tangent vector
  // (gx, gy, gz; rise over run). Dunes ride on broad ground, bend round hills,
  // pile up before steep slopes and leave them and high tops bare; small knobs
  // stand through.
  sample(x, y, z, see = 1e12, out = null, ground = this.clear) {
    const R = this.R, near = this.near, form = this.form; near.find(locate(x, y, z, this.at));
    let bed = 0, left = 1, full = 0, small = 0, shade = 0, held = 0, told = 1, fray = 0; form.slip = 0;
    const slope = Math.sqrt(ground.gx * ground.gx + ground.gy * ground.gy + ground.gz * ground.gz), hold = 1 - smooth(0.16, 0.42, slope);
    for (let n = 0; n < near.count && left > 0.01; n++) {
      const a = this.seas, w = near.list[near.from + n] * STRIDE, dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], size = a[w + SIZE],
        r = Math.sqrt(dx * dx + dy * dy + dz * dz) / size;
      if (r >= 1.5) continue;
      const u = R * (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]), v = R * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]),
        key = a[w + KEY], wide = R * size;
      const rim = 1 - smooth(0.62, 1, r + 0.34 * grain(u / wide * 2.1, v / wide * 2.1, key + 31) + 0.12 * grain(u / wide * 7, v / wide * 7, key + 32)); if (rim <= 0) continue;
      const spacing = a[w + SPACING], tall = a[w + TALL], p = u / spacing, q = v / spacing,
        windward = ground.gx * a[w + ALONG] + ground.gy * a[w + ALONG + 1] + ground.gz * a[w + ALONG + 2];
      const spot = 0.16 * grain(p * 0.17, q * 0.23, key + 34), sand = left *
        (rim * (a[w + SAND] + 0.38 * grain(p * 0.045, q * 0.075, key + 33)  + spot) +
          0.25 * smooth(0.02, 0.2, windward) - 0.55 * smooth(0.6 * tall, 4 * tall, ground.broad)) *
        hold;
      const own = smooth(0, 1, rim * 1.6); full = Math.max(full, own); const left_ = left; left *= 1 - smooth(0, 0.5, own); if (sand <= 0.03) continue; // the next sea only gets what this one leaves free
      // (one kind gives out before the next begins: two sets of ridges are never drawn through each other)
      const steady = clamp(a[w + STEADY] + 0.14 * grain(p * 0.031, q * 0.031, key + 35)), star = 1 - smooth(0.20, 0.28, steady),
        side = smooth(0.28, 0.35, steady) * (1 - smooth(0.50, 0.57, steady)), cross = smooth(0.57, 0.64, steady);
      const lod = admit(R / spacing * 1.2, see), bend = 0.6 * smooth(0.4 * tall, 2.6 * tall, Math.abs(ground.broad)); let h = 0;
      if (lod > 0) {
        if (cross > 0) h = cross * this.across(p, q, key, tall, spacing, sand, bend, a[w + LONE]);
        if (side > 0) h = Math.max(h, side * this.along(p, q, key, tall, spacing, sand, bend));
        if (star > 0) h = Math.max(h, star * this.stars(p, q, key, tall, spacing, sand));
      }
      // the wind sorts it over many leagues: dark grains stay where it blows hardest, pale dust settles in its lee
      if (out) { const seen = admit(5 * R / (26 * spacing), see), wide_ = grain(p * 0.0027, q * 0.0066, key + 51), fine_ = seen > 0 ? seen * grain(p * 0.0062, q * 0.19, key + 52) : 0, thin_ = seen > 0 ? seen * grain(p * 0.021, q * 0.52, key + 53) : 0; shade += own * (0.26 * wide_ + 0.22 * fine_ + 0.13 * thin_);
        // (as much as they are found to cover, by a count: what is brown from afar is sand to who comes there)
        const s = Math.min(1, sand - (1 - admit(R / (6 * spacing), see)) * spot * left_ * hold); held += mix(s * (0.1 + 0.6 * s), 1, smooth(0.42, 0.78, s)); told = Math.min(told, lod);
        // at the foot of its windward side it runs out in streaks
        const near_ = admit(R / 45, see); if (near_ > 0) fray += near_ * own * (0.62 * grain(u / 190, v / 26, key + 54) + 0.38 * grain(u / 52, v / 7.5, key + 55)); }
      h *= smooth(0.03, 0.14, sand); if (lod < 1) h = mix(0.32 * tall * smooth(0.1, 0.9, sand), h, lod);
      // a sheet of sand lies under the dunes where there is enough of it
      const sheet = tall * 0.16 * smooth(0.5, 0.95, sand + 0.2 * grain(p * 0.7, q * 0.5, key + 36));
      if (this.options.ripples > 0 && lod > 0) {
        const cover = (1 - form.slip) * smooth(0, 0.03 * tall, h + sheet), long = spacing / 15, l1 = admit(1.4 * R / long, see);
        if (l1 > 0 && cover > 0) {
          small += l1 * cover * this.options.ripples * this.waves(u, v, key + 41, long, 0.055 * long * smooth(0.02, 0.3, (h + sheet) / tall));
          const l2 = admit(1.4 * R / 7, see); if (l2 > 0) small += l2 * cover * this.options.ripples * this.waves(u, v, key + 47, 7, 0.28);
        }
      }
      const next = h + sheet; bed = upper(bed, next, Math.min(0.05 * tall, bed, next) + 1e-9);
    }
    // thin sand only gathers between the stones, thick sand buries them
    const knob = ground.rise - ground.broad,
      top = bed > 0 ? full * Math.max(0, upper(bed + small - 3 * (1 - smooth(0, 0.12, bed / this.tall)), knob + 0.4, 1.2) - knob - 0.4) : 0,
      thick = Math.max(0, top - 0.15);
    if (out) {
      // (from where no dune can be told from the next, the ground between them still has its share)
      const loose = 1 - form.slip, cover = mix(Math.min(1, held), smooth(0.02 * loose, 1.2 + 0.055 * this.tall * loose, thick * Math.max(0, 1 + 1.5 * fray * loose)), told); out.sand = cover; out.rock = 1 - cover; out.slip = form.slip * cover;
      out.albedo = (1 + 0.06 * cover * smooth(0.1, 0.8, bed / this.tall)) * (1 + clamp(shade, -0.42, 0.3)); out.dusty = clamp(1.3 * shade - 0.06); out.thickness = thick;
    }
    return top;
  }
}
