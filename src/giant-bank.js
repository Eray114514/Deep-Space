import { sampleField3 } from './cloud/sample-field3.js';
import { smoothstep } from './noise.js';

// Low-frequency envelope of column() in giant-volume-shaders. Sample the
// actual repeating level-zero volume. Omit small erosion to keep light on
// the ship stable across individual wisps. Units are 1/1000 of the radius.
function occupancy(field, air, x, y, z, offset, sx, sy, sz, cellsPerBank) {
  const r = Math.hypot(x, y, z);
  const h = (r - 1) * 1000;
  if (h > 19) return 0;
  const altitude = h - offset;
  const lean = .00035 * air.shear * altitude;
  const u = (x + z * lean) / r, v = y / r, w = (z - x * lean) / r;
  const a = u * 9 + sx, b = v * 9 + sy, c = w * 9 + sz;
  const red = sampleField3(field, a, b, c, 0) / 255;
  const blue = sampleField3(field, a, b, c, 2) / 255;
  const alpha = sampleField3(field, a, b, c, 3) / 255;
  const rise = smoothstep(-1, 9, altitude);
  const height = .00055 * altitude;
  const shear = rise * .011 * (red - .5);
  const px = u * cellsPerBank + (x * height - z * shear) / r + rise * .0065 * (alpha - .5);
  const py = v * cellsPerBank + y * height / r + rise * .0065 * (red - .5);
  const pz = w * cellsPerBank + (z * height + x * shear) / r + rise * .0065 * (blue - .5);
  const i = pz * 26 + .21 * blue + sy, j = px * 26 + .21 * red + sz, k = py * 26 + .21 * alpha + sx;
  const cells = sampleField3(field, i, j, k, 0) / 255;
  const base = sampleField3(field, i, j, k, 2) / 255;
  const heads = sampleField3(field, i, j, k, 3) / 255;
  const swell = (blue - .49) * 1.6 + (alpha - .47) * .8;
  const mass = swell * .72 + (heads - .48) * 1.13 + (cells - .5) * .76;
  const cap = 4.3 + 3.8 * red + 2.4 * (base - .5) + 1.65 * swell;
  const anvil = smoothstep(0, .88, rise) * (1 - smoothstep(cap, cap + 4.6, altitude));
  const core = mass + .34 * air.wall - 1.1 * air.eye + anvil * (.042 + .31 * (red - .40));
  const top = offset + .58 + 2.5 * swell + cap / cellsPerBank * smoothstep(.085, .86, core) + 1.29 * air.wall;
  const floor = -1.7 + 2.9 * (base - .5) - 2.6 * air.wall + .21 * offset - 3.4 * swell;
  const tower = Math.min(top - h, h - floor, 9.4 * (core - .058));
  const updraft = air.eye * smoothstep(.055, .51, mass);
  const sea = -7.5 + .42 * offset + 5.2 * swell + 3.1 * (cells - .5) + 5.2 * updraft - h;
  return smoothstep(-1.25, 1.65, Math.max(tower, sea));
}

export function sampleGiantBank(env, air, local, field, sun, secondary) {
  const h = air.height / env.radius;
  if (h > .025) return;
  if (h < -.016) {
    air.sunlight = 0;
    // Match the broad rising/cooling folds in interior(). Omit the fast
    // erosion octaves so the cockpit doesn't flicker at cruise speed.
    const phase = env.interior.flow, scale = 4.7 / env.localLength;
    const x = local.x * scale + env.seed + .087 * Math.cos(phase);
    const y = local.y * scale + .025 * Math.sin(env.phase) + .087 * Math.sin(phase);
    const z = local.z * scale + .025 * Math.cos(env.phase) + .087 * Math.cos(phase + 1.8);
    const roll = sampleField3(field, x, y, z, 0) / 255 - .5;
    const fold = sampleField3(field, x, y, z, 2) / 255 - .5;
    const plume = smoothstep(-.31, .34, roll - .5 * fold);
    air.heat = smoothstep(.19, .78, -h + .14 * roll) * (.42 + .58 * plume);
    return;
  }
  const scale = 1 / env.radius;
  const offset = (air.height - air.cloudHeight) * 1000 * scale;
  const sy = .025 * Math.sin(env.phase), sz = .025 * Math.cos(env.phase);
  const probe = (dir, t) => occupancy(field, air, local.x * scale + dir.x * t,
    local.y * scale + dir.y * t, local.z * scale + dir.z * t, offset, env.seed, sy, sz, env.cellScale);
  const shade = dir => Math.exp(-1.05 * probe(dir, .0012) - 1.62 * probe(dir, .0042) - 1.34 * probe(dir, .0105));
  const inside = probe(sun, 0);
  let transmission = shade(sun);
  if (secondary?.irradianceFraction > 0) {
    transmission += secondary.irradianceFraction * (shade(secondary.localDirection) - transmission);
  }
  const fade = 1 - smoothstep(.017, .025, h);
  const beam = transmission * (1 - inside * .88) * smoothstep(-.016, -.006, h);
  air.sunlight += fade * (beam - air.sunlight);
  const delta = fade * (inside - air.immersion);
  air.immersion += delta;
  air.extinction += delta * 175 * air.density / env.localLength;
}
