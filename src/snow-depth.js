// How far one goes into the snow that lies at a place: what a boot and a wheel sink by,
// and so how deep the print is that they leave. Nothing on bare ground, a finger's
// breadth where it is thinning, and over the ankle where it lies whole; the wind packs it
// harder in some places than in others.
import { smoothstep } from './noise.js';

const THIN = 0.018, WHOLE = 0.165, FROST = 0.034;

// Where so much snow lies, rivers and lakes are shut: ice has grown over them and it snows on that
// as on the land (as drawn: "Where snow lies the water is shut" in terrain-wgsl.js).
const SHUT = 0.5;
export const frozenOver = (planet, dir, h) => !planet.bare && (planet.snowWeightAt?.(dir, h) ?? 0) > SHUT;
function overWater(planet, dir) {
  if (!planet.landform || !planet.hasLiquid || !planet.groundAt || planet.liquid === 'lava') return false;
  const { rel, h } = planet.groundAt(dir, planet.fullMaxFreq); return rel < 0 && h > planet.seaLevel;
}

/** Metres a boot sinks at a planet-local direction; h: height of the ground there. */
export function snowSink(planet, dir, h) {
  if (!planet) return 0;
  if (planet.bare) return planet.bare.spec?.form === 'ice' ? FROST : 0;
  if (planet.hasLiquid && planet.liquid !== 'lava' && h < planet.seaLevel + 0.3) return 0;
  const lies = planet.snowWeightAt?.(dir, h) ?? 0; if (!(lies > 0.35)) return 0;
  if (lies > SHUT && overWater(planet, dir)) return FROST;
  const k = planet.R / 5.5, packed = planet.nD ? 0.5 + 0.5 * planet.nD.noise(dir.x * k, dir.y * k, dir.z * k) : 0.5;
  return THIN * smoothstep(0.35, 0.5, lies) + (WHOLE - THIN) * smoothstep(0.50, 0.92, lies) * (0.74 + 0.40 * packed);
}
/**
 * How much of its snow a slope of a living world keeps, 0..1; tilt: what it rises by a metre.
 * As drawn (landCover in land-cover-wgsl.js): the steep faces have shed theirs and are bare rock.
 */
export function snowHeld(planet, dir, tilt) {
  if (!planet.landform || planet.bare || tilt < 0.2) return 1;
  const N = (x, y, z) => planet.fieldAt(x, y, z), { R } = planet, x = dir.x * R, y = dir.y * R, z = dir.z * R, at = (k, o) => N(x * k + o, y * k + o, z * k + o);
  const a = at(0.00041, 5.3), b = N(y * 0.0027 + a * 1.6, z * 0.0027 + a * 1.6, x * 0.0027 + a * 1.6), c = N(z * 0.017 + b * 1.3, x * 0.017 + b * 1.3, y * 0.017 + b * 1.3), d = at(0.094, c * 1.1);
  const steep = tilt + 0.5 * (d - 0.5) + 0.4 * (c - 0.5) + 0.3 * (b - 0.5); if (steep < 0.44) return 1;
  return 1 - 0.96 * smoothstep(0.80, 1.34, steep + 0.30 * Math.min(Math.max(planet.groundAt(dir).crease, -0.8), 1.2));
}
/** The part of that a wheel sinks, whose weight is on a wider and longer patch. */
export const WHEEL_SINKS = 0.62;
