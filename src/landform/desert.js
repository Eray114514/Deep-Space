// Dry country: beds worn down to steps, tables and long scarps, cut by the
// valleys of floods that are over, with sand seas lying in the low ground.
import { createDunes } from './dunes.js';
import { admit, smooth } from './shape.js';
import { createStrata } from './strata.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

export function createDesert(options) { return new Desert(options); }

export class Desert {
  constructor({ seed, R, gravity = 0.4, sand = 0.4, floods = 1, ...options }) {
    this.R = R; this.floods = floods; this.nA = new TerrainSimplex(makeRng(seed + ':desert:A')); this.nB = new TerrainSimplex(makeRng(seed + ':desert:B'));
    this.base = createStrata({ seed: seed + ':desert', R, gravity, thick: 1100, domes: 0.3, necks: 0.1, craters: 0.16, dust: 0.5, ...options });
    this.dunes = createDunes({ seed: seed + ':desert', R, share: sand, length: 1100, steep: 0.09, sand: 0.62 });
    this.ground = { rise: 0, broad: 0, gx: 0, gy: 0, gz: 0 }; this.mark = {};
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

  sample(x, y, z, see = 1e12, out = null) {
    const dry = this.floods > 0 ? this.valley(x, y, z, see) : 0, h = this.base.sample(x, y, z, see, out) - 240 * this.floods * dry, g = this.ground;
    g.rise = Math.max(0, h - this.base.floor); g.broad = Math.max(0, this.base.rise);
    const sand = this.dunes.sample(x, y, z, see, out ? this.mark : null, g);
    if (out) { out.sand = this.mark.sand * (1 - 0.7 * dry); out.slip = this.mark.slip; out.rock *= 1 - out.sand; out.fell *= 1 - out.sand; out.pale = Math.max(out.pale * (1 - out.sand), 0); out.green = out.green * (1 - out.sand) * (1 - dry); out.light = out.light + (this.mark.albedo - out.light) * out.sand; }
    return h + sand;
  }
}
