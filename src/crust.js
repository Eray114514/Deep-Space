// All spatial queries use the same body-fixed sphere, in the CPU height
// authority. No chart seams, per-tile seeds or dependence on camera altitude.
import { clamp, frequencyBlend, smoothstep } from './noise.js';
import { makeRng } from './rng.js';

function volcanicCentres(p, activity) {
  const rng = makeRng(p.seed + ':hotspots:1');
  const list = [];
  // Migrating volcanic centres. The older end of each track is lower,
  // broader and more deeply cut. A dot test rejects most caps immediately.
  for (let i = 0; i < Math.round(6*activity); i++) {
    let lon = rng()*Math.PI*2;
    const lat = Math.asin((rng()-.5)*1.78), strike = (rng()-.5)*1.9;
    const angle = Math.min(.25, 115000 / p.R) * (.58+.54*rng());
    const n = 2 + Math.floor(3*rng());
    for (let j = 0; j < n; j++) {
      const age = j/n, tilt = lat + j*angle*strike;
      const width = angle*(.83+.18*rng()+.23*age);
      list.push({ x: Math.cos(tilt)*Math.cos(lon), y: Math.sin(tilt), z: Math.cos(tilt)*Math.sin(lon),
        extent: 1 - Math.cos(width), age, peak: Math.min(p.hAmp*.61, width*p.R*.13)*(1-.68*age) });
      lon += angle*(.77+.47*rng());
    }
  }
  return list;
}

export function crustFor(p, f) {
  const size = clamp(p.R / 1500000, .28, 1);
  const relief = Math.min(p.hAmp, 11200 * size);
  const extension = f.extension, strength = f.tectonicActivity;
  const resistant = clamp(.24 + f.metal + .33 * f.ridges, 0, 1);
  const sediment = f.erosion * (1 - .5 * strength);
  const active = p.liquid === 'water' ? .35 : .11;
  const compress = (active + (1 - active) * strength) * (.44 + .83 * f.ridges);
  const ice = p.iceFraction ?? 0;
  const foundering = (.35 + .65 * extension) * (.5 + .5 * strength);
  const length = clamp(p.R * .093, 38000, 246000) * (.67 + .68 * resistant);
  return {
    domain: p.R / length,
    strike: p.R / (length * (.41 + .38 * extension)),
    compress, resistant, sediment, extension, strength, retention: f.impactRetention,
    rise: relief * (.12 + .254 * compress) * (1 - .72 * ice),
    table: relief * (.043 + .145 * extension) * (1 - .81 * ice),
    split: relief * .118 * foundering,
    renewal: f.recycling, molten: p.liquid === 'lava',
    vents: volcanicCentres(p, p.liquid === 'lava' ? 1 : f.volcanicActivity),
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
  o.rise = o.fold = o.scarp = o.flow = 0;
  if (!margin) return;
  for (let i = 0; i < g.vents.length; i++) {
    const vent = g.vents[i];
    const q = 1 - (x*vent.x+y*vent.y+z*vent.z);
    if (q >= vent.extent) continue;
    const t = Math.sqrt(Math.max(0, q)/vent.extent);
    const f = 1/Math.sqrt(vent.extent), blend = frequencyBlend(f*2, cap);
    const rock = p.nD.noise(x*f*3, y*f*3, z*f*3) * frequencyBlend(f*5, cap);
    const r = t*(1+.14*rock);
    const apron = (1-smoothstep(.03, 1, r)) * (1-smoothstep(.83, 1, t));
    const caldera = 1-smoothstep(.065, .18, r);
    const lift = apron*(1-.68*t) - .38*caldera*frequencyBlend(f*8, cap);
    o.rise = Math.max(o.rise, lift * vent.peak * blend);
    o.flow = Math.max(o.flow, apron * (1-vent.age) * blend);
  }
  // The abyss still gets seamounts. Continental deformation is exactly
  // zero here, so water depth grids can skip all four province samples.
  const ocean = p.hasLiquid && !g.molten;
  const land = ocean ? smoothstep(-.075, .26, above / p.contAmp) : 1;
  if (!land) return;
  const province = p.nC.noise(x*u - 5.3, y*u + 10, z*u + 29);
  const lateral = p.nD.noise(x*v, y*v - 15.8, z*v + 8.3);
  const small = frequencyBlend(v * 3, cap);
  const branch = small ? p.nB.noise(x*v*3.1 + 4, y*v*3.1 - 30, z*v*3.1) * small : 0;
  const k = x*u + .205*lateral + .069*branch;
  const seam = p.nA.noise(k + 36, y*u - .11*lateral, z*u + .09*province + .044*branch);
  const shift = seam + .17*province;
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
  o.rise += lift * g.rise + bench * g.table * (.8 + .2*shoulder)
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
