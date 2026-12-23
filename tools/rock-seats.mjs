// How deep each scanned stone sits best (SEAT in src/rock-placement.js): past the
// part where its sides draw in below, or it hangs over a gap, and short of the
// one where they lean in above, or the ground cuts off a flat cap with a thin edge.
//   node tools/rock-seats.mjs
import { scannedStones } from './scanned-stones.mjs';

const BINS = 48;
for (const { id, geometries, about, flat, wood } of scannedStones().sort((a, b) => (a.id < b.id ? -1 : 1))) {
  if (flat || wood) continue;
  // how far out the stone reaches each way, a twentieth of its height at a time
  const g = geometries[Math.min(1, geometries.length - 1)], p = g.attributes.position, index = g.index.array, high = about.size[1], slices = [];
  let mx = 0, mz = 0; for (let i = 0; i < p.count; i++) { mx += p.getX(i) / p.count; mz += p.getZ(i) / p.count; }
  for (let f = 0; f <= 0.75; f += 0.05) {
    const y = f * high, r = new Float32Array(BINS);
    for (let t = 0; t < index.length; t += 3) {
      const v = [index[t], index[t + 1], index[t + 2]], cut = [];
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const ya = p.getY(v[a]), yb = p.getY(v[b]); if ((ya > y) !== (yb > y)) { const k = (y - ya) / (yb - ya); cut.push([p.getX(v[a]) + (p.getX(v[b]) - p.getX(v[a])) * k - mx, p.getZ(v[a]) + (p.getZ(v[b]) - p.getZ(v[a])) * k - mz]); } }
      if (cut.length === 2) for (let s = 0; s <= 4; s++) { const x = cut[0][0] + (cut[1][0] - cut[0][0]) * s / 4, z = cut[0][1] + (cut[1][1] - cut[0][1]) * s / 4, bin = Math.floor((Math.atan2(z, x) / 2 / Math.PI + 1) * BINS) % BINS; r[bin] = Math.max(r[bin], Math.hypot(x, z)); }
    }
    slices.push(r);
  }
  const cost = [], told = [];
  for (let i = 0; i + 2 < slices.length; i++) {
    let under = 0, lies = 0, n = 0;
    for (let k = 0; k < BINS; k++) { const a = slices[i][k], b = Math.max(slices[i + 1][k], slices[i + 2][k]), c = slices[i + 2][k]; if (!a && !b) continue; n++; if (b - a > 0.045 * high) under++; if (a - c > 0.1 * high / 1.19) lies++; }
    const [u, f] = [under, lies].map((v) => Math.round(v / Math.max(1, n) * 100)); cost.push(u + f); told.push(u + '/' + f);
  }
  const best = cost.indexOf(Math.min(...cost.slice(1, 11))), ok = cost.map((c, i) => c <= cost[best] + 12 && i >= 1 && i <= 11); let lo = best, hi = best; while (lo > 1 && ok[lo - 1]) lo--; while (hi < 11 && ok[hi + 1]) hi++;
  console.log(`${id}: [${(lo * 0.05).toFixed(2)}, ${(hi * 0.05).toFixed(2)}]`.padEnd(44), told.slice(0, 12).join(' '));
}
