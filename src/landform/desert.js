// Dry country: beds worn down to steps, tables and long scarps, cut by the
// valleys of floods that are over, with sand seas lying in the low ground.
import { createDunes } from './dunes.js';
import { Pans } from './pans.js';
import { admit, clamp, mix, smooth } from './shape.js';
import { createStrata, salted } from './strata.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const _p = [0, 0];
export function createDesert(options) { return new Desert(options); }

export class Desert {
  constructor({ seed, R, gravity = 0.4, sand = 0.4, floods = 1, pans = 0, brine = 0.5, ...options }) {
    this.R = R; this.floods = floods; this.nA = new TerrainSimplex(makeRng(seed + ':desert:A')); this.nB = new TerrainSimplex(makeRng(seed + ':desert:B'));
    this.base = createStrata({ seed: seed + ':desert', R, gravity, thick: 1100, domes: 0.3, necks: 0.1, craters: 0.16, dust: 0.5, ...options });
    this.dunes = createDunes({ seed: seed + ':desert', R, share: sand, length: 1100, steep: 0.09, sand: 0.62 });
    // frost and dust have settled on the poles for ages, the one cap wider than the other
    const rng = makeRng(seed + ':desert:poles'), wide = 0.23 + 0.10 * rng(), turn = rng() < 0.5; this.caps = [turn ? wide : 0.55 * wide, turn ? 0.55 * wide : wide]; this.whirl = (rng() < 0.5 ? -1 : 1) * (2.2 + rng());
    this.ground = { rise: 0, broad: 0, gx: 0, gy: 0, gz: 0 }; this.mark = {};
    this.pans = pans > 0 ? new Pans({ seed: seed + ':desert', R, share: pans, wet: brine, heightAt: (x, y, z, see) => this.dry(x, y, z, see, null) }) : null;
  }

  // Depth of the valley floods left here, 0 to 1. They run where the ground
  // gave way first, a trunk and its tributaries.
  valley(x, y, z, see) {
    const f = this.R / 210000, { nA, nB } = this; if (see < f * 6) return 0;
    const px = x + 0.05 / f * nB.noise(x * f * 3, y * f * 3, z * f * 3), py = y + 0.05 / f * nA.noise(x * f * 3, y * f * 3 + 7, z * f * 3), from = smooth(0.1, 0.5, nA.noise(x * 1.9 + 7, y * 1.9, z * 1.9));
    if (from <= 0) return 0;
    const trunk = Math.abs(nA.noise(px * f, py * f, z * f)), side = Math.abs(nB.noise(px * f * 3.7, py * f * 3.7, z * f * 3.7)) + 0.5 * trunk;
    return from * Math.max((1 - smooth(0.012, 0.034, trunk)) * admit(f * 22, see), 0.6 * (1 - smooth(0.03, 0.085, side)) * admit(f * 45, see));
  }

  // How much of the frost of a pole lies here, and in _p how high it stands, and how deep in one
  // of its valleys: the wind that falls from the top of the cap has turned them into a spiral.
  pole(x, y, z, see) {
    const size = this.caps[y > 0 ? 1 : 0], q = Math.hypot(x, z); _p[0] = _p[1] = 0; if (q > 1.6 * size || !size) return 0;
    const { nA, nB } = this, ragged = 0.16 * nA.noise(x * 13, y * 13 + 5, z * 13) + 0.07 * nB.noise(x * 41, y * 41, z * 41) + 0.035 * admit(130, see) * nA.noise(x * 130, y * 130, z * 130 + 3), t = q / size * (1 + ragged);
    if (t >= 1.12) return 0; const way = Math.atan2(z, x), turns = 4.6 * t + this.whirl * way / (2 * Math.PI) * 2 + 0.5 * nB.noise(x * 9 + 4, y * 9, z * 9), f = turns - Math.floor(turns);
    const own = smooth(0.12, 0.34, t) * (1 - smooth(0.80, 1.0, t)) * smooth(-0.35, 0.15, nA.noise(x * 21 + 8, y * 21, z * 21)); _p[1] = own * smooth(0, 0.22, f) * (1 - smooth(0.26, 0.52, f));
    _p[0] = 1700 * Math.sqrt(Math.max(0, 1 - Math.min(1, t) ** 2)) - 420 * _p[1]; return 1 - smooth(0.90, 1.10, t);
  }

  sample(x, y, z, see = 1e12, out = null) {
    this.pans?.find(x, y, z); const h = this.dry(x, y, z, see, out); if (out) out.salt = out.wet = out.shore = 0; if (!this.pans?.bed.count) return h;
    const laid = this.pans.lay(h, x, y, z, see); if (out && this.pans.salt + this.pans.fringe > 0) salted(out, this.pans); return laid;
  }

  // The same with no salt in it.
  dry(x, y, z, see, out) {
    const dry = this.floods > 0 ? this.valley(x, y, z, see) : 0, h = this.base.sample(x, y, z, see, out) - 240 * this.floods * dry * (1 - this.base.mount), g = this.ground;
    g.rise = Math.max(0, h - this.base.floor); g.broad = Math.max(0, this.base.rise);
    const sand = this.dunes.sample(x, y, z, see, out ? this.mark : null, g);
    if (out) { out.sand = this.mark.sand * (1 - 0.7 * dry) * (1 - 0.92 * smooth(0.05, 0.45, out.fell) * (1 - smooth(5, 26, this.mark.thickness))); out.slip = this.mark.slip; out.rock *= 1 - out.sand; out.fell *= 1 - out.sand; out.pale = Math.max(out.pale * (1 - out.sand), 0); out.green = out.green * (1 - out.sand) * (1 - dry); out.light = out.light + (this.mark.albedo - out.light) * out.sand; }
    if (Math.abs(y) < 0.9) return h + sand;
    const frost = this.pole(x, y, z, see); if (!frost && !_p[0]) return h + sand;
    if (out) { const white = frost * (1 - 0.72 * _p[1]); out.pale = mix(out.pale, 1, white); out.sand *= 1 - white; out.green *= 1 - white; out.light = mix(out.light, 1.62 + 0.10 * this.nB.noise(x * 60, y * 60, z * 60), white); }
    return mix(h + sand, this.base.floor + 0.35 * (h + sand - this.base.floor), clamp(_p[0] / 900)) + _p[0];
  }
}
