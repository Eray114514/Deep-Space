// How far one goes into the snow that lies at a place: what a boot and a wheel sink by,
// and so how deep the print is that they leave. Nothing on bare ground, a finger's
// breadth where it is thinning, and over the ankle where it lies whole; the wind packs it
// harder in some places than in others.
import { smoothstep } from './noise.js';

const THIN = 0.018, WHOLE = 0.165, FROST = 0.034;

/** Metres a boot sinks at a planet-local direction; h: height of the ground there. */
export function snowSink(planet, dir, h) {
  if (!planet) return 0;
  if (planet.bare) return planet.bare.spec?.form === 'ice' ? FROST : 0;
  if (planet.hasLiquid && planet.liquid !== 'lava' && h < planet.seaLevel + 0.3) return 0;
  const lies = planet.snowWeightAt?.(dir, h) ?? 0; if (!(lies > 0.35)) return 0;
  const k = planet.R / 5.5, packed = planet.nD ? 0.5 + 0.5 * planet.nD.noise(dir.x * k, dir.y * k, dir.z * k) : 0.5;
  return THIN * smoothstep(0.35, 0.5, lies) + (WHOLE - THIN) * smoothstep(0.50, 0.92, lies) * (0.74 + 0.40 * packed);
}
/** The part of that a wheel sinks, whose weight is on a wider and longer patch. */
export const WHEEL_SINKS = 0.62;
