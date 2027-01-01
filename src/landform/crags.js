// Broken rock on whatever is steep: ribs with lesser ones on their flanks, and beds that stand as
// cliffs with a ledge above each.
import { hash3 } from './lattice.js';
import { admit, clamp, mix, smooth, unit } from './shape.js';

export class Crags {
  constructor({ nA, nB, R, salt, lead }) { Object.assign(this, { nA, nB, R, salt, lead }); this.steep = 0; }

  // Metres to add to ground `h` metres up that climbs by `slope`, where `much` of it may break. Leaves in
  // `steep` how much steeper than its slope says a place holds snow.
  break(x, y, z, h, much, see) {
    const { nA, nB, R } = this, f2 = R / 420, rough = admit(f2, see) * much; this.steep = 0; if (!(rough > 0)) return 0;
    const n0 = nA.noise(x * f2, y * f2, z * f2), r0 = 1 - 2.3 * Math.abs(n0), a = 0.35 * n0; let s = 26 * r0, part = 0.55 + 0.45 * r0;
    for (let k = 1, q = f2 * 2.7, m = 11; k < 5; k++, q *= 2.7, m *= 0.32) { const on = admit(q, see); if (!on) break; const n = (k & 1 ? nB : nA).noise(x * q + a, y * q + k, z * q - a), r = k & 1 ? 0.95 - 2.2 * Math.sqrt(n * n + 0.004) : 1.5 * n; s += on * m * part * r; part = clamp(0.5 * part + 0.5 * (0.5 + 0.5 * r) + 0.1, 0.25, 1); }
    const beds = admit(R / 45, see); let ledge = 0;
    if (beds > 0) { const { lead } = this, t = (h + s + 0.13 * R * (x * lead.y - y * lead.x + 0.4 * z) + 45 * n0) / 74, i = Math.floor(t), u = t - i, hard = unit(hash3(i, 5, this.salt)); s += beds * 74 * (0.10 + 0.85 * hard * hard) * (smooth(0.34, 0.66, u) - u) * part; ledge = beds * (0.15 + 0.85 * hard * hard) * (0.30 - 0.60 * smooth(0.15, 0.25, Math.abs(u - 0.5))); }
    this.steep = rough * (0.10 * r0 + 0.45 * ledge); return rough * s;
  }
}
