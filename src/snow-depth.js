// How far one goes into the snow that lies at a place: what a boot and a wheel sink by,
// and so how deep the print is that they leave. Nothing on bare ground, a finger's
// breadth where it is thinning, and over the ankle where it lies whole; the wind packs it
// harder in some places than in others.
import { smoothstep } from './noise.js';
import { plotAt } from './scan-chart.js';

const THIN = 0.018, WHOLE = 0.165, FROST = 0.034;

/**
 * How much of the ground at a planet-local direction is under snow, 0..1, before the steep of it has shed its own
 * (snowHeld below); h: its height. This is the arithmetic of the picture (landCover in land-cover-wgsl.js), so that
 * nobody wades where ice is seen. The snowWeightAt of a planet is for whole countries, and its line lies elsewhere by
 * a hundred metres and more.
 */
export function snowLies(planet, dir, h) {
  if (!planet.landform || !planet.fieldAt || !planet.pal) return planet.snowWeightAt?.(dir, h) ?? 0;
  const { R, pal } = planet; if (!pal.snow || !(pal.snowLine < 1e8)) return 0;
  const lat = planet.beltAt(dir), line = planet.snowLineAt(lat), high = h - (planet.hasLiquid ? planet.seaLevel : -0.85 * planet.contAmp), over = (high - line) / (0.1 * planet.hAmp), cap = pal.capLat || 9;
  // (what follows moves the edge by two and a half bands at most)
  const near = lat + 0.10 * high / line; if (over > 3 || near > cap + 0.1) return 1; if (over < -3 && near < cap - 0.07) return 0;
  const N = (x, y, z) => planet.fieldAt(x, y, z), x = dir.x * R, y = dir.y * R, z = dir.z * R, g = planet.groundAt(dir, planet.fullMaxFreq);
  const a = N(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3), b = N(y * 0.0027 + a * 1.6, z * 0.0027 + a * 1.6, x * 0.0027 + a * 1.6);
  const c = N(z * 0.017 + b * 1.3, x * 0.017 + b * 1.3, y * 0.017 + b * 1.3), d = N(x * 0.094 + c * 1.1, y * 0.094 + c * 1.1, z * 0.094 + c * 1.1);
  const shade = -Math.sign(dir.y) * (g.gy || 0) / Math.hypot(1, g.gx || 0, g.gy || 0, g.gz || 0);
  const lying = over + 0.75 * shade - 0.6 * Math.min(Math.max(g.crease || 0, -0.8), 1.2) + 1.1 * ((b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45);
  return Math.max(smoothstep(-0.35, 0.55, lying), smoothstep(cap - 0.02, cap + 0.05, near + 0.09 * (N(dir.x * 9, dir.y * 9, dir.z * 9) - 0.5)));
}

// Where so much snow lies, rivers and lakes are shut: ice has grown over them and it snows on that
// as on the land (as drawn: "Where snow lies the water is shut" in terrain-wgsl.js).
const SHUT = 0.5;
export function frozenOver(planet, dir, h) {
  if (planet.bare) return false;
  const lies = snowLies(planet, dir, h);
  if (!planet.landform || !planet.fieldAt) return lies > SHUT;
  // (the last of it goes first where water runs past)
  const shut = lies * smoothstep(0.35, 0.75, lies); return shut > SHUT && shut * (1 - openLead(planet, dir, h)) > SHUT;
}
/** The dark thread of water that stays open down the middle, where a river runs too quick to freeze: 0..1, as drawn. */
function openLead(planet, dir, h) {
  const { river, fall, marsh } = planet.groundAt(dir, planet.fullMaxFreq), amid = smoothstep(0.35, 1.25, -river) * (1 - smoothstep(0, 0.25, marsh || 0)); if (!(amid > 0)) return 0;
  const r = planet.R + h, { x, y, z } = plotAt({ x: dir.x * r, y: dir.y * r, z: dir.z * r }), N = (k, o) => planet.fieldAt(x * k + o, y * k + o, z * k + o) - 0.5;
  const sway = 0.55 * N(0.027, 5) + 0.36 * N(0.11, 11) + 0.22 * N(0.47, 2), quick = smoothstep(0.003, 0.045, fall || 0);
  return amid * smoothstep(0, 0.05, sway - 0.085 + 0.115 * quick);
}
function overWater(planet, dir) {
  if (!planet.landform || !planet.hasLiquid || !planet.groundAt || planet.liquid === 'lava') return false;
  const { rel, h } = planet.groundAt(dir, planet.fullMaxFreq); return rel < 0 && h > planet.seaLevel;
}

/** Metres a boot sinks at a planet-local direction; h: height of the ground there. */
export function snowSink(planet, dir, h) {
  if (!planet) return 0;
  if (planet.bare) return planet.bare.spec?.form === 'ice' ? FROST : 0;
  if (planet.hasLiquid && planet.liquid !== 'lava' && h < planet.seaLevel + 0.3) return 0;
  const lies = snowLies(planet, dir, h); if (!(lies > 0.35)) return 0;
  if (overWater(planet, dir)) return frozenOver(planet, dir, h) ? FROST : 0;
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
