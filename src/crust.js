// All spatial queries use the same body-fixed sphere, in the CPU height
// authority. No chart seams, per-tile seeds or dependence on camera altitude.
import { clamp, frequencyBlend, smoothstep } from './noise.js';

export function crustFor(p, f) {
  const size = clamp(p.R / 1500000, .28, 1);
  const relief = Math.min(p.hAmp, 11200 * size);
  const extension = f.extension, strength = f.tectonicActivity;
  const resistant = clamp(.24 + f.metal + .33 * f.ridges, 0, 1);
  const sediment = f.erosion * (1 - .5 * strength);
  const compress = (.35 + .65 * strength) * (.44 + .83 * f.ridges);
  const ice = p.iceFraction ?? 0;
  const foundering = (.35 + .65 * extension) * (.5 + .5 * strength);
  const length = clamp(p.R * .093, 38000, 246000) * (.67 + .68 * resistant);
  return {
    domain: p.R / length,
    strike: p.R / (length * (.41 + .38 * extension)),
    compress, resistant, sediment, extension, strength,
    rise: relief * (.12 + .254 * compress) * (1 - .72 * ice),
    table: relief * (.043 + .145 * extension) * (1 - .81 * ice),
    split: relief * .118 * foundering,
    renewal: f.recycling, molten: p.liquid === 'lava',
    rain: f.climate.rain, wind: f.climate.wind,
    living: p.liquid === 'water',
  };
}

// A warped, signed fault surface separates two flanks. A broad compressive
// margin carries a narrow backbone. Extension instead produces a downthrown
// block and an asymmetric scarp. The same valley cuts the block and its cap.
export function deform(p, x, y, z, above, cap, o) {
  const g = p.crust;
  const u = g.domain, v = g.strike;
  const margin = frequencyBlend(u, cap);
  o.rise = o.fold = o.scarp = 0;
  if (!margin) return;
  const province = p.nC.noise(x*u - 5.3, y*u + 10, z*u + 29);
  const lateral = p.nD.noise(x*v, y*v - 15.8, z*v + 8.3);
  const small = frequencyBlend(v * 3, cap);
  const branch = small ? p.nB.noise(x*v*3.1 + 4, y*v*3.1 - 30, z*v*3.1) * small : 0;
  const k = x*u + .205*lateral + .069*branch;
  const seam = p.nA.noise(k + 36, y*u - .11*lateral, z*u + .09*province + .044*branch);
  const shift = seam + .17*province;
  const ocean = p.hasLiquid && !g.molten;
  const land = ocean ? smoothstep(-.075, .26, above / p.contAmp) : 1;
  if (!land) return;
  const compression = smoothstep(-.47, .47, province + .19 - .54*g.extension);
  const convergence = 1 - smoothstep(.025, .48, Math.abs(shift));
  const axis = 1 - smoothstep(.008, .22, Math.abs(shift + .075*branch));
  const ramp = smoothstep(-.24, .38, shift);
  const block = smoothstep(-.05, .09, shift - .09 + .065 * branch);
  const scarp = .36 * ramp + .64 * block;
  const taper = land * margin;
  const core = taper * compression * convergence;
  const shoulder = smoothstep(-.46, .63, lateral + .46*branch);
  o.fold = core * (.35 + .65*axis);
  o.scarp = taper * (1 - compression) * (1 - smoothstep(.02, .25, Math.abs(shift - .04)));
  const bench = taper * (1 - compression) * scarp;
  const notch = 1 - smoothstep(0, .16 + .14*g.extension, Math.abs(shift + .12));
  const valley = taper * (1 - compression) * notch;
  const lift = core * (.25 + .29*axis + .46*shoulder);
  o.rise = lift * g.rise + bench * g.table * (.8 + .2*shoulder)
    - valley * g.split * (.42 + .4*shoulder);
  // Shallow parallel valleys and branch heads further subdivide plateaux.
  if (small > 0) {
    const cut = 1 - smoothstep(.014, .21, Math.abs(lateral + .25*branch));
    o.rise -= small * cut * (.26*lift*g.rise + .49*bench*g.table);
  }
  if (o.rise < 0 && ocean) {
    const available = Math.max(0, above * .106);
    o.rise *= available / (available - o.rise);
  }
}
