// Ranges with everything on them: what ranges.js raises, spurs.js cuts valleys into, and on its steep
// sides the broken rock. For any world whose plains they stand out of.
import { hash3 } from './lattice.js';
import { UNDER } from './ranges.js';
import { admit, clamp, mix, smooth, unit } from './shape.js';
import { Spurs } from './spurs.js';

export { UNDER };
export class Massif {
  constructor({ ranges, nA, nB, R, salt, lead, first, sizes = 7, strength = 0.07 }) { Object.assign(this, { ranges, nA, nB, R, salt, lead }); this.spurs = new Spurs({ R, salt: salt + 31337, first, sizes, strength }); this.bare = this.foot = 0; }

  // A range as the ice and the falling stones have left it: metres over the ice round it. Leaves in `bare`
  // how much of it is too steep to hold snow, and in `foot` how far into the mountains the place lies.
  sample(x, y, z, at, see) {
    const G = this.ranges, R = this.R; this.bare = 0; this.foot = 0; if (!G.find(x, y, z, at, see)) return -UNDER;
    const S = this.spurs, rise = G.rise, { nA, nB } = this, tall = smooth(-UNDER, 1700, rise), f = R / 21000, g = R / 5200, much = tall * (0.75 + 0.5 * nB.noise(x * f, y * f + 21, z * f)) * (1 - 0.55 * G.seam), k = 0.34;
    this.foot = smooth(-UNDER, 900, rise); let h = rise - 0.25 * G.seam * Math.max(0, rise) + S.carve(x, y, z, at, G.gx, G.gy, G.gz, G.ax, G.ay, G.az, k * G.ux, k * G.uy, k * G.uz, see, much);
    const slope = Math.sqrt(S.gx * S.gx + S.gy * S.gy + S.gz * S.gz), blur = Math.sqrt(S.rough) * much; let steep = slope + 0.10 * S.crest + 0.10 * nA.noise(x * g, y * g + 7, z * g) * admit(g, see) + 0.55 * blur;
    const f2 = R / 420, rough = admit(f2, see) * smooth(0.28, 0.62, slope) * smooth(-UNDER, 0, h);
    if (rough > 0) { // broken rock on the steep: ribs with lesser ones on their flanks, and beds that stand as cliffs with a ledge above each
      const n0 = nA.noise(x * f2, y * f2, z * f2), r0 = 1 - 2.3 * Math.abs(n0), a = 0.35 * n0; let s = 26 * r0, part = 0.55 + 0.45 * r0;
      for (let k = 1, q = f2 * 2.7, m = 11; k < 5; k++, q *= 2.7, m *= 0.32) { const on = admit(q, see); if (!on) break; const n = (k & 1 ? nB : nA).noise(x * q + a, y * q + k, z * q - a), r = k & 1 ? 0.95 - 2.2 * Math.sqrt(n * n + 0.004) : 1.5 * n; s += on * m * part * r; part = clamp(0.5 * part + 0.5 * (0.5 + 0.5 * r) + 0.1, 0.25, 1); }
      const beds = admit(R / 45, see); let ledge = 0;
      if (beds > 0) { const { lead } = this, t = (h + s + 0.13 * R * (x * lead.y - y * lead.x + 0.4 * z) + 45 * n0) / 74, i = Math.floor(t), u = t - i, hard = unit(hash3(i, 5, this.salt)); s += beds * 74 * (0.10 + 0.85 * hard * hard) * (smooth(0.34, 0.66, u) - u) * part; ledge = beds * (0.15 + 0.85 * hard * hard) * (0.30 - 0.60 * smooth(0.15, 0.25, Math.abs(u - 0.5))); }
      h += rough * s; steep += rough * (0.10 * r0 + 0.45 * ledge);
    }
    this.bare = smooth(0.30 - 0.35 * blur, 0.54 + 0.35 * blur, steep) * smooth(-UNDER, -100, h); return h;
  }
}
