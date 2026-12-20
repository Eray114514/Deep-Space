// Crater centres are projected onto the sphere. Intersecting a sphere of
// influence with the ground instead gives an uplifted ring with no cavity
// whenever the original lattice point falls just above or below the ground.
import { frequencyBlend, smoothstep } from './noise.js';
import { hash3i, hashFloat } from './rng.js';

// Keep the two original site populations and their seeds. The older flood
// basins precede them, then progressively younger, smaller impacts cut across
// their floors. Distances inside a layer are in units of its lattice spacing.
const SCALES = [0, 1, 4.7, 18, 68, 250, 950, 3600];
const STRIDE = 8;
// Wrapped 1D noise along a crater's circumference. Each site takes a
// different stretch of the table. Neither resolution nor view changes the
// number of lobes, and the final segment interpolates back to the first.
const arc = Float32Array.from({ length: 2048 }, (_, i) => 2 * hashFloat(hash3i(i, 17, -9, 0x7d31)) - 1);
function sector(direction, count, key) {
  const p = direction * count;
  const i = Math.floor(p), t = p - i;
  const a = arc[(key + (i & (count - 1))) & 2047];
  const b = arc[(key + ((i + 1) & (count - 1))) & 2047];
  return a + (b-a)*t*t*(3-2*t);
}

function layer() {
  return { x: NaN, y: NaN, z: NaN, seed: NaN, frequency: NaN, end: 0, sites: new Float64Array(27 * STRIDE) };
}

function populate(slot, x, y, z, seed, f, basin) {
  slot.x = x; slot.y = y; slot.z = z; slot.seed = seed; slot.frequency = f;
  let end = 0;
  const sites = slot.sites;
  // The maximum chord is .89 and the projection moves a site radially
  // by at most .28. Its original distance squared from a query is at most
  // .28² + .89² * (1 + .28 / f) < 1. One neighbour per axis is enough.
  for (let k = z - 1; k <= z + 1; k++) {
    for (let j = y - 1; j <= y + 1; j++) {
      for (let i = x - 1; i <= x + 1; i++) {
        const hash = hash3i(i, j, k, seed);
        const a = i + hashFloat(hash, 0), b = j + hashFloat(hash, 1), c = k + hashFloat(hash, 2);
        const r2 = a*a + b*b + c*c;
        if (r2 < (f-.28)*(f-.28) || r2 > (f+.28)*(f+.28)) continue;
        const scale = f / Math.sqrt(r2);
        const u = a * scale, v = b * scale, w = c * scale;
        const radius = (basin ? .35 : .16) + ((hash >>> 4) & 63) / 64 * .26;
        const extent = Math.min(.89, radius * (basin ? 1.45 : 2.45));
        const dx = Math.max(0, Math.abs(u - x - .5) - .5);
        const dy = Math.max(0, Math.abs(v - y - .5) - .5);
        const dz = Math.max(0, Math.abs(w - z - .5) - .5);
        if (dx*dx + dy*dy + dz*dz > extent*extent + 1e-12) continue;
        const age = hash3i(i, j, k, seed ^ 0x752ab);
        sites[end++] = u;
        sites[end++] = v;
        sites[end++] = w;
        sites[end++] = extent * extent;
        sites[end++] = 1 / radius;
        sites[end++] = hashFloat(age, 0);
        sites[end++] = age >>> 10;
        sites[end++] = .35 + ((hash >>> 10) & 63) / 64 * .65;
      }
    }
  }
  slot.end = end;
}

export class ImpactTerrain {
  constructor() {
    this.layers = SCALES.map(layer);
  }

  sample(p, x, y, z, cutoff, height, material, flow = 0) {
    let fill = 0, floor = 0, ejecta = 0;
    for (let lane = 0; lane < SCALES.length; lane++) {
      const basin = lane === 0;
      const f = basin ? 2.45 : p.craterFreq * SCALES[lane];
      const blend = frequencyBlend(f * (basin ? 1.8 : 3.9), cutoff);
      if (!blend) break;
      const sx = x*f, sy = y*f, sz = z*f;
      const cx = Math.floor(sx), cy = Math.floor(sy), cz = Math.floor(sz);
      const seed = p.intSeed + (lane - 1) * 7919, slot = this.layers[lane];
      if (cx !== slot.x || cy !== slot.y || cz !== slot.z || seed !== slot.seed || f !== slot.frequency) {
        populate(slot, cx, cy, cz, seed, f, basin);
      }
      const sites = slot.sites;
      for (let i = 0; i < slot.end; i += STRIDE) {
        const dx = sx - sites[i], dy = sy - sites[i+1], dz = sz - sites[i+2];
        const d2 = dx*dx + dy*dy + dz*dz;
        if (d2 >= sites[i+3]) continue;
        const invR = sites[i+4], t = Math.sqrt(d2) * invR;
        if (!material && t > 1.76) continue;
        const age = sites[i+5], key = sites[i+6];
        // Only scars older than the local resurfacing are buried. The
        // same attenuation applies to excavated material and ejecta rays.
        const buried = flow * smoothstep(.08, .42, age);
        // A young, mobile shell has erased old scars, not merely made all
        // their floors shallower. Keep the youngest impacts on every crust.
        const preserved = smoothstep(age - .09, age + .09, .09 + (p.crust?.retention ?? 1));
        const strength = sites[i+7] * (1 - buried) * preserved;
        if (strength <= 0) continue;
        const radius = p.R / (invR * f);
        const detail = frequencyBlend(13 * f, cutoff);
        // Body-fixed azimuth about this centre, including across cube edges.
        const u = dz * sites[i] - dx * sites[i+2];
        const v = (dy * (sites[i]**2 + sites[i+2]**2)
          - sites[i+1] * (dx * sites[i] + dz * sites[i+2])) / f;
        const az = u / Math.max(1e-20, Math.abs(u) + Math.abs(v));
        const turn = v < 0 ? .75 + .25*az : .25 - .25*az;
        const lobe = sector(turn, 8, key);
        const fracture = detail * sector(turn, 32, key + 13);
        const r = t * (1 + .028 * lobe + .014 * fracture);
        const size = smoothstep(2200, 12000, radius);
        if (basin) {
          // Old lowlands partially flooded by dark melt. Broad, worn scarps
          // have survived on only part of the outer circumference.
          const sea = (1 - smoothstep(.57, 1.02, r)) * blend;
          const scarp = smoothstep(.72, 1, r) * (1 - smoothstep(1, 1.29, r));
          fill = Math.max(fill, sea * (.33 * preserved * (1 - buried) + .67 * strength));
          height += p.craterAmp * strength * (scarp * (.18 + .12*lobe) * blend - .37 * sea);
          continue;
        }
        const fresh = 1 - age;
        const wall = smoothstep(.08 + .48*size, 1, r);
        const inner = 1 - wall;
        const lip = smoothstep(.66, .99, r) * (1 - smoothstep(.99, 1.45 + .22*age, r));
        const breakUp = smoothstep(.34, .72, r) * (1 - smoothstep(1.05, 1.67, r));
        // Wall slumping develops into discontinuous benches on large rims.
        const bench = size * detail * wall * inner;
        const slump = bench ? bench * Math.sin(r * 40 + 2.6*lobe + 1.2*fracture) : 0;
        const peak = size * (1 - smoothstep(.04, .31, r)) * (.31 + .29*fresh);
        const depth = Math.min(radius * (.258 - .105*size), p.craterAmp * 1.08)
          * strength * (.54 + .46*fresh) * blend;
        height += depth * (-inner + lip * (.235 + .1*fresh)
          + breakUp * (.069*lobe + .072*fracture) + .16*slump + peak);
        if (!material) continue;
        const deposits = blend * strength;
        floor = Math.max(floor, inner * deposits * (1 - peak));
        if (r < .46) continue;
        const rays = sector(turn, 64, key + 59);
        const spray = smoothstep(.46, 1.04, r) * (1 - smoothstep(1.01, Math.sqrt(sites[i+3])*invR, t));
        const streaks = smoothstep(.13, .94, rays*.77 + .39*fracture + .23*lobe) * fresh*fresh;
        const fan = lip * (.34 + .14*lobe + .08*fracture) + spray * (.13 + .09*lobe + 1.64*streaks);
        ejecta = Math.max(ejecta, Math.min(1, deposits * fan));
      }
    }
    if (material) {
      material.floor = floor;
      material.ejecta = ejecta;
      // Fractured lowlands carry melt beyond a basin; other depressions
      // never flooded. A connected field breaks the circular mare outlines.
      const province = p.nC.fbm(x + 16.7, y - 5.3, z + 8.6, 2.7, 4, .58, 2.14, cutoff);
      const flood = .18 * ((p.intSeed >>> 12 & 255) / 255);
      material.fill = smoothstep(.035 + flood, .42 + flood, province + .29*fill) * frequencyBlend(2.7, cutoff);
    }
    return height;
  }
}
