import { frequencyBlend } from './noise.js';
import { mixBits } from './vegetation/cell-grid.js';

// Smooth noise over metres, the same wherever it is asked.
function lattice(x, y, z, salt) {
  return (mixBits((Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ salt) >>> 0) >>> 8) / 16777216;
}
// Grid rows revisit the same eight corners at each wavelength. One cell
// per band and worker is enough. Include the salt so a planet switch
// or a second live terrain field cannot inherit another world's samples.
const bands = Array.from({ length: 3 }, () => ({
  x: NaN, y: NaN, z: NaN, salt: NaN, values: new Float64Array(8),
}));
const mix = (a, b, t) => a + (b - a) * t;

function noise(x, y, z, salt, band) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const c = band.values;
  if (band.x !== ix || band.y !== iy || band.z !== iz || band.salt !== salt) {
    band.x = ix; band.y = iy; band.z = iz; band.salt = salt;
    for (let i = 0; i < 8; i++) c[i] = lattice(ix + (i & 1), iy + ((i >> 1) & 1), iz + (i >> 2), salt);
  }
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  return mix(mix(mix(c[0], c[1], ux), mix(c[2], c[3], ux), uy),
    mix(mix(c[4], c[5], ux), mix(c[6], c[7], ux), uy), uz);
}

function patch(lo, hi, value) {
  const t = Math.min(1, Math.max(0, (value-lo)/(hi-lo)));
  return t*t*(3-2*t);
}

// Rock cells use the full distribution. For coarser terrain, blend each
// unresolved wavelength toward its mean before thresholding, and fade its
// weight. All size tiers use the same body-fixed impact apron.
export function rockPatch(p, dir, far, ejecta, cutoff = Infinity) {
  const { R, intSeed } = p;
  const x = dir.x * R, y = dir.y * R, z = dir.z * R;
  let scattered = 0;
  if (far) {
    const weight = frequencyBlend(R / 2400, cutoff);
    if (weight) scattered = weight * patch(.55, .78, noise(x / 2400, y / 2400, z / 2400, intSeed ^ 0x77, bands[0]));
  } else {
    const weight = frequencyBlend(R / 410, cutoff);
    if (weight) {
      const broad = noise(x / 410, y / 410, z / 410, intSeed ^ 0x33, bands[1]);
      const blend = frequencyBlend(R / 97, cutoff);
      const fine = blend ? noise(x / 97, y / 97, z / 97, intSeed ^ 0x55, bands[2]) : .5;
      const field = .62 * broad + .38 * (blend === 1 ? fine : .5 + (fine - .5) * blend);
      scattered = weight * patch(.6, .76, field);
    }
  }
  return scattered + (1 - scattered) * ejecta;
}

// Whether the stone of a world parts along its beds, or along its joints.
export function layered({ type, crust }) {
  if (!crust || crust.molten || type === 'lava') return type === 'desert';
  return type === 'desert' || (type === 'barren' ? crust.sediment > .46 && crust.resistant < .64
    : crust.sediment > .42 && crust.resistant < .7);
}

// Area occupied by exposed blocks and their broken apron. Use both
// wavelengths in the surface and in the cell producer. A 96 m cell
// straddles the two scales, while fine stones favour the local apron.
export function regolithCover(p, dir, ejecta, cutoff = Infinity, tier = null) {
  const broad = rockPatch(p, dir, true, ejecta, cutoff);
  const local = rockPatch(p, dir, false, ejecta, cutoff);
  const cover = .32 * broad + .68 * local;
  if (!tier) return cover;
  const core = tier.cell > 100 ? broad : local;
  // Preserve all existing seeds. Add a sparse fringe of intermediate
  // blocks around broad exposures even outside the ejecta maximum.
  return core + Math.max(0, cover - core) * (tier.blocks ? 1 : .42);
}
