import { sampleField3 } from './cloud/sample-field3.js';
import { smoothstep } from './noise.js';

// Low-frequency envelope of column() in giant-volume-shaders. Sample the
// actual repeating level-zero volume. Omit small erosion to keep light on
// the ship stable across individual wisps. Units are 1/1000 of the radius.
function occupancy(field, air, x, y, z, offset, sx, sy, sz) {
  const r = Math.hypot(x, y, z);
  const h = (r - 1) * 1000;
  if (h > 17) return 0;
  const altitude = h - offset;
  const lean = .00035 * air.shear * altitude;
  const u = (x + z * lean) / r, v = y / r, w = (z - x * lean) / r;
  const a = u * 9 + sx, b = v * 9 + sy, c = w * 9 + sz;
  const red = sampleField3(field, a, b, c, 0) / 255;
  const blue = sampleField3(field, a, b, c, 2) / 255;
  const alpha = sampleField3(field, a, b, c, 3) / 255;
  const i = w * 26 + .21 * blue + sy, j = u * 26 + .21 * red + sz, k = v * 26 + .21 * alpha + sx;
  const cells = sampleField3(field, i, j, k, 0) / 255;
  const base = sampleField3(field, i, j, k, 2) / 255;
  const heads = sampleField3(field, i, j, k, 3) / 255;
  const swell = (blue - .49) * 1.6 + (alpha - .47) * .8;
  const mass = swell * .72 + (heads - .48) * 1.13 + (cells - .5) * .76;
  const anvil = smoothstep(1.8, 6.5, altitude) * (1 - smoothstep(6.5, 12, altitude));
  const core = mass + .34 * air.wall - 1.1 * air.eye + anvil * .061;
  const top = offset + .66 + 2.3 * swell + 6.2 * smoothstep(.11, .73, core) + 1.45 * air.wall;
  const floor = -1.6 + 2.1 * (base - .5) - 2.3 * air.wall + .21 * offset;
  const tower = Math.min(top - h, h - floor, 9.4 * (core - .042));
  const sea = -8.8 + .42 * offset + 4.5 * swell + 2.8 * (cells - .5) - h;
  return smoothstep(-1.25, 1.65, Math.max(tower, sea));
}

export function sampleGiantBank(env, air, local, field, sun, secondary) {
  const h = air.height / env.radius;
  if (h > .025) return;
  if (h < -.016) {
    air.sunlight = 0;
    // Match the broad rising/cooling folds in interior(). Omit the fast
    // erosion octaves so the cockpit doesn't flicker at cruise speed.
    const phase = env.interior.flow, scale = 4.7 / env.radius;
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
    local.y * scale + dir.y * t, local.z * scale + dir.z * t, offset, env.seed, sy, sz);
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
  air.extinction += delta * 175 * air.density / env.radius;
}
